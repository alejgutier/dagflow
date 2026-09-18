"""Original execution timing for reused results, separate from current wall time."""
from __future__ import annotations

import math
import re
from typing import Any, Iterable

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.execution import Execution, ExecutionLog, ExecutionStatus, NodeExecution, NodeXCom

REUSE_KEYS = ("cache_reused", "reused_duration_ms", "reused_from_execution_id", "frozen_source_execution_id")
_LEGACY_SOURCE = re.compile(r" reused (?:previous successful result|ETL cache) from execution #(\d+)(?: |$)")


def _truthy(value: Any) -> bool:
    return value is True or str(value).lower() in {"true", "1"}


def _duration(value: Any) -> int | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return int(value) if math.isfinite(value) and value >= 0 else None


class ReusedNodeTiming:
    """Request-local caches keep REST/SSE projection reads bounded per source run."""

    def __init__(self, db: Session, workflow_id: int):
        self.db = db
        self.workflow_id = workflow_id
        self.metadata: dict[int, dict[str, dict[str, Any]]] = {}
        self.legacy_sources: dict[int, dict[str, int]] = {}
        self.results: dict[int, dict[str, int | None]] = {}

    def resolve(self, row: NodeExecution, seen: frozenset[int] = frozenset()) -> dict[str, int | None]:
        unknown = {"reused_duration_ms": None, "reused_from_execution_id": None}
        if row.id in self.results:
            return self.results[row.id]
        if row.id in seen or len(seen) >= 32:
            return unknown
        execution = self.db.get(Execution, row.execution_id)
        if not execution or execution.workflow_id != self.workflow_id or row.status != ExecutionStatus.SUCCESS:
            return unknown
        if row.execution_id not in self.metadata:
            values: dict[str, dict[str, Any]] = {}
            for item in self.db.scalars(select(NodeXCom).where(
                NodeXCom.execution_id == row.execution_id, NodeXCom.key.in_(REUSE_KEYS),
            )).all():
                values.setdefault(item.node_key, {})[item.key] = item.value
            self.metadata[row.execution_id] = values
        meta = self.metadata[row.execution_id].get(row.node_key, {})
        reused = _truthy(meta.get("cache_reused")) or bool(row.reused_from_node_execution_id)
        if not reused:
            elapsed = None
            if row.started_at and row.finished_at and row.finished_at >= row.started_at:
                elapsed = int((row.finished_at - row.started_at).total_seconds() * 1000)
            result = {"reused_duration_ms": elapsed, "reused_from_execution_id": row.execution_id}
        elif "reused_duration_ms" in meta:
            # Snapshots survive source-history deletion. Never replace an unknown
            # original duration with the zero-cost cache lookup of this run.
            source_id = meta.get("reused_from_execution_id")
            result = {
                "reused_duration_ms": _duration(meta["reused_duration_ms"]),
                "reused_from_execution_id": source_id if isinstance(source_id, int) and 0 < source_id < row.execution_id else None,
            }
        else:
            source = self.db.get(NodeExecution, row.reused_from_node_execution_id) if row.reused_from_node_execution_id else None
            if source is None:
                source_id = meta.get("frozen_source_execution_id")
                if not source_id:
                    # Compatibility with old rows which only recorded provenance
                    # in a system log. This does not rewrite the user's history.
                    if row.execution_id not in self.legacy_sources:
                        sources = {}
                        logs = self.db.scalars(select(ExecutionLog).where(
                            ExecutionLog.execution_id == row.execution_id,
                            ExecutionLog.stream == "system",
                            ExecutionLog.line.like("% reused %from execution #%"),
                        ).order_by(ExecutionLog.id)).all()
                        for log in logs:
                            match = _LEGACY_SOURCE.search(log.line)
                            if match and log.node_key:
                                sources[log.node_key] = int(match.group(1))
                        self.legacy_sources[row.execution_id] = sources
                    source_id = self.legacy_sources[row.execution_id].get(row.node_key)
                if isinstance(source_id, int) and 0 < source_id < row.execution_id:
                    source = self.db.scalar(select(NodeExecution).where(
                        NodeExecution.execution_id == source_id,
                        NodeExecution.node_key == row.node_key,
                        NodeExecution.status == ExecutionStatus.SUCCESS,
                    ).order_by(NodeExecution.id.desc()).limit(1))
            if source and source.node_key == row.node_key and source.execution_id < row.execution_id:
                result = self.resolve(source, seen | {row.id})
            else:
                result = unknown
        self.results[row.id] = result
        return result


def project_reused_node_timings(
    db: Session, execution: Execution, rows: Iterable[NodeExecution], reused_keys: set[str],
) -> dict[int, dict[str, int | None]]:
    resolver = ReusedNodeTiming(db, execution.workflow_id)
    return {row.id: resolver.resolve(row) for row in rows if row.node_key in reused_keys}
