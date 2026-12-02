"""Reserve a graph revision before changing a workflow or deleting its artifacts."""
from __future__ import annotations

from datetime import datetime

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..models.workflow import Workflow


def reserve_graph_revision(db: Session, workflow: Workflow, base_revision: int | None = None) -> None:
    # A single conditional UPDATE is essential: a SELECT followed by an
    # unconditional write would let two processes accept the same revision.
    statement = update(Workflow).where(Workflow.id == workflow.id)
    if base_revision is not None:
        statement = statement.where(Workflow.graph_revision == base_revision)
    result = db.execute(statement.values(
        graph_revision=Workflow.graph_revision + 1, updated_at=datetime.utcnow(),
    ).execution_options(synchronize_session=False))
    if result.rowcount != 1:
        workflow_id = workflow.id
        db.rollback()
        current = db.scalar(select(Workflow.graph_revision).where(Workflow.id == workflow_id))
        raise HTTPException(status_code=409, detail={
            "code": "workflow_graph_conflict",
            "message": "El flujo cambió en otra pestaña. Conserva tus cambios como una copia o carga la versión actual.",
            "base_revision": base_revision,
            "current_revision": current,
        })
    # Legacy API writers may omit the precondition, but still invalidate every
    # editor based on the previous graph. All current editor writes send it.
    db.refresh(workflow)
