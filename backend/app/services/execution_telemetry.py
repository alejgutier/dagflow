"""OpenTelemetry-shaped execution diagnostics derived from Dagflow state."""
from __future__ import annotations

from datetime import datetime
import hashlib
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.edge import Edge
from ..models.execution import Execution, NodeExecution, NodeXCom
from ..models.execution_platform import ExecutionLease
from .dataset_handles import execution_dataset_handles


TELEMETRY_SCHEMA_VERSION = "1.0"
_RESOURCE_KEYS = {
    "resource_peak_rss_bytes",
    "resource_cpu_percent_avg",
    "resource_cpu_percent_peak",
    "resource_cpu_seconds",
    "resource_wall_seconds",
    "duration_seconds",
    "row_count",
    "memory_bytes",
}


def _duration_ms(started_at: datetime | None, finished_at: datetime | None) -> int | None:
    if not started_at or not finished_at or finished_at < started_at:
        return None
    return max(0, int((finished_at - started_at).total_seconds() * 1000))


def _span_id(trace_id: str, node_key: str) -> str:
    return hashlib.sha256(f"{trace_id}:{node_key}".encode("utf-8")).hexdigest()[:16]


def _critical_path(
    nodes: list[NodeExecution],
    edges: list[Edge],
) -> tuple[list[str], int]:
    durations = {node.node_key: int(_duration_ms(node.started_at, node.finished_at) or 0) for node in nodes}
    node_keys = set(durations)
    parents: dict[str, list[str]] = {key: [] for key in node_keys}
    children: dict[str, list[str]] = {key: [] for key in node_keys}
    indegree = {key: 0 for key in node_keys}
    for edge in edges:
        if edge.source_node_key not in node_keys or edge.target_node_key not in node_keys:
            continue
        parents[edge.target_node_key].append(edge.source_node_key)
        children[edge.source_node_key].append(edge.target_node_key)
        indegree[edge.target_node_key] += 1
    queue = sorted(key for key, degree in indegree.items() if degree == 0)
    order: list[str] = []
    while queue:
        key = queue.pop(0)
        order.append(key)
        for child in children[key]:
            indegree[child] -= 1
            if indegree[child] == 0:
                queue.append(child)
                queue.sort()
    if len(order) != len(node_keys):
        order = sorted(node_keys)
    distance: dict[str, int] = {}
    previous: dict[str, str | None] = {}
    for key in order:
        best_parent = max(parents[key], key=lambda parent: distance.get(parent, 0), default=None)
        distance[key] = durations[key] + (distance.get(best_parent, 0) if best_parent else 0)
        previous[key] = best_parent
    if not distance:
        return [], 0
    cursor = max(distance, key=distance.get)  # type: ignore[arg-type]
    path: list[str] = []
    while cursor:
        path.append(cursor)
        cursor = previous.get(cursor) or ""
    path.reverse()
    return path, distance[path[-1]] if path else 0


def execution_telemetry_payload(db: Session, execution_id: int) -> dict[str, Any] | None:
    execution = db.get(Execution, execution_id)
    if not execution:
        return None
    nodes = db.scalars(
        select(NodeExecution)
        .where(NodeExecution.execution_id == execution_id)
        .order_by(NodeExecution.id.asc())
    ).all()
    edges = db.scalars(
        select(Edge).where(Edge.workflow_id == execution.workflow_id).order_by(Edge.id.asc())
    ).all()
    xcoms = db.scalars(
        select(NodeXCom)
        .where(NodeXCom.execution_id == execution_id)
        .where(NodeXCom.key.in_(tuple(_RESOURCE_KEYS)))
    ).all()
    attributes: dict[str, dict[str, Any]] = {}
    for xcom in xcoms:
        attributes.setdefault(xcom.node_key, {})[xcom.key] = xcom.value
    handles = execution_dataset_handles(db, execution_id)
    handles_by_node = {str(handle.get("node_key")): handle for handle in handles}
    trace_id = hashlib.sha256(f"dagflow:{execution.run_id or execution.id}".encode("utf-8")).hexdigest()[:32]
    parent_keys: dict[str, list[str]] = {node.node_key: [] for node in nodes}
    for edge in edges:
        if edge.target_node_key in parent_keys:
            parent_keys[edge.target_node_key].append(edge.source_node_key)
    spans = []
    for node in nodes:
        node_attributes = dict(attributes.get(node.node_key, {}))
        handle = handles_by_node.get(node.node_key)
        if handle:
            node_attributes.update(
                {
                    "dataset.format": handle.get("format"),
                    "dataset.rows": handle.get("row_count"),
                    "dataset.columns": handle.get("column_count"),
                    "dataset.bytes": handle.get("size_bytes"),
                    "dataset.fingerprint": handle.get("fingerprint"),
                }
            )
        parent_spans = [_span_id(trace_id, key) for key in parent_keys.get(node.node_key, [])]
        spans.append(
            {
                "trace_id": trace_id,
                "span_id": _span_id(trace_id, node.node_key),
                "parent_span_ids": parent_spans,
                "name": node.node_name,
                "node_key": node.node_key,
                "status": node.status.value if hasattr(node.status, "value") else str(node.status),
                "started_at": node.started_at.isoformat() if node.started_at else None,
                "finished_at": node.finished_at.isoformat() if node.finished_at else None,
                "duration_ms": _duration_ms(node.started_at, node.finished_at),
                "queue_ms": _duration_ms(node.queued_at, node.started_at),
                "attempt": node.attempt,
                "attributes": node_attributes,
            }
        )
    critical_keys, critical_duration_ms = _critical_path(list(nodes), list(edges))
    lease = db.scalar(select(ExecutionLease).where(ExecutionLease.execution_id == execution_id))
    wall_ms = _duration_ms(execution.started_at, execution.finished_at)
    queue_ms = _duration_ms(execution.created_at, execution.started_at)
    return {
        "contract": "dagflow.execution_telemetry",
        "version": TELEMETRY_SCHEMA_VERSION,
        "trace_id": trace_id,
        "execution_id": execution.id,
        "status": execution.status.value if hasattr(execution.status, "value") else str(execution.status),
        "agent_key": lease.agent_key if lease else None,
        "summary": {
            "wall_ms": wall_ms,
            "queue_ms": queue_ms,
            "node_count": len(nodes),
            "dataset_count": len(handles),
            "critical_path": critical_keys,
            "critical_path_ms": critical_duration_ms,
            "peak_rss_bytes": max(
                (int((attributes.get(node.node_key) or {}).get("resource_peak_rss_bytes") or 0) for node in nodes),
                default=0,
            ),
            "cpu_seconds": round(
                sum(float((attributes.get(node.node_key) or {}).get("resource_cpu_seconds") or 0) for node in nodes),
                3,
            ),
        },
        "spans": spans,
    }

