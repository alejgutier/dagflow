from __future__ import annotations

import hashlib
import json
from datetime import datetime
from typing import Any, Mapping, Optional

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models.edge import Edge
from ..models.node import Node
from ..models.workflow import Workflow
from ..models.workflow_version import WorkflowVersion
from ..schemas.workflow import CanvasNoteIn, EdgeIn, GraphPayload, NodeIn


WORKFLOW_PARAMETERS_SNAPSHOT_KEY = "workflow_parameters"


def graph_payload_from_workflow(workflow: Workflow) -> GraphPayload:
    return GraphPayload(
        nodes=[
            NodeIn(
                node_key=node.node_key,
                name=node.name,
                type=node.type,
                config=node.config or {},
                position_x=node.position_x,
                position_y=node.position_y,
                max_retries=node.max_retries,
                retry_delay_seconds=node.retry_delay_seconds,
                retry_backoff_multiplier=node.retry_backoff_multiplier,
                retry_max_delay_seconds=node.retry_max_delay_seconds,
                retry_jitter_seconds=node.retry_jitter_seconds,
                pool_id=node.pool_id,
                pool_slots=node.pool_slots,
                queue_id=node.queue_id,
                timeout_seconds=node.timeout_seconds,
                sla_seconds=node.sla_seconds,
                deadline_seconds=node.deadline_seconds,
                description=node.description,
            )
            for node in sorted(workflow.nodes, key=lambda item: item.node_key)
        ],
        edges=[
            EdgeIn(
                source_node_key=edge.source_node_key,
                target_node_key=edge.target_node_key,
                condition=edge.condition,
                label=edge.label,
            )
            for edge in sorted(
                workflow.edges,
                key=lambda item: (item.source_node_key, item.target_node_key, item.condition),
            )
        ],
        canvas_notes=[
            CanvasNoteIn(**note)
            for note in (workflow.canvas_notes or [])
            if isinstance(note, dict)
        ],
    )


def snapshot_from_payload(payload: GraphPayload) -> dict[str, Any]:
    return {
        "nodes": [node.model_dump(mode="json") for node in payload.nodes],
        "edges": [edge.model_dump(mode="json") for edge in payload.edges],
        "canvas_notes": [note.model_dump(mode="json") for note in payload.canvas_notes],
    }


def snapshot_with_workflow_parameters(
    snapshot: Mapping[str, Any],
    parameters: Mapping[str, Any] | None,
) -> dict[str, Any]:
    enriched = dict(snapshot)
    enriched[WORKFLOW_PARAMETERS_SNAPSHOT_KEY] = dict(parameters or {})
    return enriched


def workflow_parameters_from_snapshot(
    snapshot: Mapping[str, Any] | None,
    *,
    fallback: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    raw = (snapshot or {}).get(WORKFLOW_PARAMETERS_SNAPSHOT_KEY)
    if isinstance(raw, Mapping):
        return dict(raw)
    return dict(fallback or {})


def payload_from_snapshot(snapshot: dict[str, Any]) -> GraphPayload:
    return GraphPayload(
        nodes=[NodeIn(**node) for node in snapshot.get("nodes", [])],
        edges=[EdgeIn(**edge) for edge in snapshot.get("edges", [])],
        canvas_notes=[CanvasNoteIn(**note) for note in snapshot.get("canvas_notes", []) if isinstance(note, dict)],
    )


def graph_checksum(snapshot: dict[str, Any]) -> str:
    raw = json.dumps(snapshot, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def next_version_number(db: Session, workflow_id: int) -> int:
    current = db.scalar(
        select(func.max(WorkflowVersion.version_number))
        .where(WorkflowVersion.workflow_id == workflow_id)
    )
    return int(current or 0) + 1


def create_workflow_version(
    db: Session,
    *,
    workflow_id: int,
    graph_snapshot: dict[str, Any],
    saved_by: Optional[int],
    comment: Optional[str] = None,
    source: str = "save",
    version_number: Optional[int] = None,
    saved_at: Optional[datetime] = None,
) -> WorkflowVersion:
    snapshot = dict(graph_snapshot)
    if WORKFLOW_PARAMETERS_SNAPSHOT_KEY not in snapshot:
        workflow = db.get(Workflow, workflow_id)
        snapshot = snapshot_with_workflow_parameters(
            snapshot,
            getattr(workflow, "parameters", None),
        )
    version = WorkflowVersion(
        workflow_id=workflow_id,
        version_number=version_number or next_version_number(db, workflow_id),
        graph_snapshot=snapshot,
        saved_by=saved_by,
        saved_at=saved_at or datetime.utcnow(),
        comment=comment,
        source=source,
        checksum=graph_checksum(snapshot),
    )
    db.add(version)
    db.flush()
    return version


def list_versions(db: Session, workflow_id: int) -> list[WorkflowVersion]:
    return list(
        db.scalars(
            select(WorkflowVersion)
            .where(WorkflowVersion.workflow_id == workflow_id)
            .order_by(WorkflowVersion.version_number.desc())
        ).all()
    )


def get_version(
    db: Session,
    workflow_id: int,
    version_number: int,
) -> Optional[WorkflowVersion]:
    return db.scalar(
        select(WorkflowVersion)
        .where(WorkflowVersion.workflow_id == workflow_id)
        .where(WorkflowVersion.version_number == version_number)
    )
