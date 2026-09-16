from __future__ import annotations

from typing import List, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.schedule import Schedule
from ..models.workflow import Workflow
from ..models.workflow_permission import WorkflowPermission
from ..schemas.schedule import ScheduleCreate, ScheduleUpdate


def list_schedules(
    db: Session,
    workflow_id: Optional[int] = None,
    owner_id: Optional[int] = None,
) -> List[Schedule]:
    stmt = select(Schedule).order_by(Schedule.id.desc())
    if workflow_id is not None:
        stmt = stmt.where(Schedule.workflow_id == workflow_id)
    if owner_id is not None:
        stmt = (
            stmt.join(Workflow, Workflow.id == Schedule.workflow_id)
            .outerjoin(WorkflowPermission, WorkflowPermission.workflow_id == Workflow.id)
            .where(
                (Workflow.owner_id == owner_id)
                | (WorkflowPermission.user_id == owner_id)
            )
            .distinct()
        )
    return list(db.scalars(stmt).all())


def get_schedule(
    db: Session, schedule_id: int, owner_id: Optional[int] = None
) -> Optional[Schedule]:
    schedule = db.get(Schedule, schedule_id)
    if schedule is None:
        return None
    if owner_id is not None and schedule.owner_id != owner_id:
        wf = db.get(Workflow, schedule.workflow_id)
        if not wf or wf.owner_id != owner_id:
            allowed = db.scalar(
                select(WorkflowPermission.id)
                .where(WorkflowPermission.workflow_id == schedule.workflow_id)
                .where(WorkflowPermission.user_id == owner_id)
            )
            if not allowed:
                return None
    return schedule


def create_schedule(
    db: Session, payload: ScheduleCreate, owner_id: Optional[int] = None
) -> Schedule:
    data = payload.model_dump()
    if not str(data.get("name") or "").strip():
        workflow = db.get(Workflow, int(data["workflow_id"]))
        data["name"] = workflow.name if workflow else "Schedule"
    schedule = Schedule(**data, owner_id=owner_id)
    db.add(schedule)
    db.commit()
    db.refresh(schedule)
    return schedule


def update_schedule(db: Session, schedule: Schedule, payload: ScheduleUpdate) -> Schedule:
    data = payload.model_dump(exclude_unset=True)
    if "name" in data and not str(data.get("name") or "").strip():
        workflow = db.get(Workflow, schedule.workflow_id)
        data["name"] = workflow.name if workflow else schedule.name
    for key, value in data.items():
        setattr(schedule, key, value)
    db.add(schedule)
    db.commit()
    db.refresh(schedule)
    return schedule


def delete_schedule(db: Session, schedule: Schedule) -> None:
    db.delete(schedule)
    db.commit()
