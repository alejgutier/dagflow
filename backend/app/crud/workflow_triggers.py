from __future__ import annotations

from typing import List, Optional

from sqlalchemy import or_, select
from sqlalchemy.orm import Session, aliased

from ..models.workflow import Workflow
from ..models.workflow_trigger import WorkflowTrigger
from ..schemas.workflow_trigger import WorkflowTriggerCreate


def _owned_trigger_stmt(owner_id: int):
    source = aliased(Workflow)
    target = aliased(Workflow)
    return (
        select(WorkflowTrigger)
        .join(source, source.id == WorkflowTrigger.source_workflow_id)
        .join(target, target.id == WorkflowTrigger.target_workflow_id)
        .where(source.owner_id == owner_id)
        .where(target.owner_id == owner_id)
    )


def list_workflow_triggers(
    db: Session,
    owner_id: int,
    workflow_id: Optional[int] = None,
) -> List[WorkflowTrigger]:
    stmt = _owned_trigger_stmt(owner_id).order_by(WorkflowTrigger.id.desc())
    if workflow_id is not None:
        stmt = stmt.where(
            or_(
                WorkflowTrigger.source_workflow_id == workflow_id,
                WorkflowTrigger.target_workflow_id == workflow_id,
            )
        )
    return list(db.scalars(stmt).all())


def get_workflow_trigger(
    db: Session,
    trigger_id: int,
    owner_id: int,
) -> Optional[WorkflowTrigger]:
    stmt = _owned_trigger_stmt(owner_id).where(WorkflowTrigger.id == trigger_id)
    return db.scalar(stmt)


def create_workflow_trigger(
    db: Session,
    payload: WorkflowTriggerCreate,
) -> WorkflowTrigger:
    trigger = WorkflowTrigger(**payload.model_dump())
    db.add(trigger)
    db.commit()
    db.refresh(trigger)
    return trigger


def delete_workflow_trigger(db: Session, trigger: WorkflowTrigger) -> None:
    db.delete(trigger)
    db.commit()
