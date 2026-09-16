from __future__ import annotations

import logging
from datetime import datetime
from time import perf_counter
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..crud import schedules as crud_schedules
from ..crud import workflows as crud_workflows
from ..database import get_db
from ..engine.scheduler import dagflow_scheduler
from ..models.admin_request import AdminRequest, AdminRequestStatus, AdminRequestType
from ..models.schedule import Schedule
from ..models.user import User
from ..schemas.admin_request import AdminRequestRead, AdminRequestReview, MyRequestsSummaryRead
from ..schemas.schedule import ScheduleRead
from ..schemas.workflow import WorkflowRead

router = APIRouter(prefix="/api/requests", tags=["requests"])
logger = logging.getLogger(__name__)


def _request_read(db: Session, request: AdminRequest) -> AdminRequestRead:
    requester = db.get(User, request.requester_id) if request.requester_id else None
    reviewer = db.get(User, request.reviewer_id) if request.reviewer_id else None
    return AdminRequestRead.model_validate(request).model_copy(
        update={
            "requester_username": requester.username if requester else None,
            "requester_full_name": requester.full_name if requester else None,
            "reviewer_username": reviewer.username if reviewer else None,
            "reviewer_full_name": reviewer.full_name if reviewer else None,
        }
    )


@router.get("", response_model=list[AdminRequestRead])
def list_my_requests(
    status: Optional[AdminRequestStatus] = Query(default=None),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    stmt = (
        select(AdminRequest)
        .where(AdminRequest.requester_id == user.id)
        .order_by(AdminRequest.created_at.desc(), AdminRequest.id.desc())
    )
    if status is not None:
        stmt = stmt.where(AdminRequest.status == status)
    return [_request_read(db, item) for item in db.scalars(stmt).all()]


@router.get("/summary", response_model=MyRequestsSummaryRead)
def my_requests_summary(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    started = perf_counter()
    requests = db.scalars(
        select(AdminRequest)
        .where(AdminRequest.requester_id == user.id)
        .order_by(AdminRequest.created_at.desc(), AdminRequest.id.desc())
    ).all()
    schedules = crud_schedules.list_schedules(db, owner_id=user.id)
    owner_scope = None if user.is_superuser else user.id
    workflows = crud_workflows.list_workflows(db, owner_id=owner_scope)
    summary = MyRequestsSummaryRead(
        requests=[_request_read(db, item) for item in requests],
        schedules=[ScheduleRead.model_validate(schedule) for schedule in schedules],
        workflows=[WorkflowRead.model_validate(workflow) for workflow in workflows],
    )
    logger.info(
        "My requests summary user_id=%s requests=%s schedules=%s workflows=%s elapsed_ms=%.1f",
        user.id,
        len(summary.requests),
        len(summary.schedules),
        len(summary.workflows),
        (perf_counter() - started) * 1000,
    )
    return summary


@router.get("/{request_id}", response_model=AdminRequestRead)
def get_my_request(
    request_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    request = db.get(AdminRequest, request_id)
    if not request or request.requester_id != user.id:
        raise HTTPException(status_code=404, detail="Solicitud no encontrada.")
    return _request_read(db, request)


@router.post("/{request_id}/cancel", response_model=AdminRequestRead)
def cancel_my_request(
    request_id: int,
    payload: AdminRequestReview,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    request = db.get(AdminRequest, request_id)
    if not request or request.requester_id != user.id:
        raise HTTPException(status_code=404, detail="Solicitud no encontrada.")
    if request.status not in {AdminRequestStatus.PENDING, AdminRequestStatus.IN_PROGRESS}:
        raise HTTPException(
            status_code=400,
            detail="Solo puedes cancelar solicitudes pendientes o en proceso.",
        )

    request.status = AdminRequestStatus.CANCELLED
    request.review_comment = payload.comment or "Solicitud cancelada por el solicitante."
    request.reviewed_at = datetime.utcnow()
    db.add(request)

    request_type = request.request_type.value if hasattr(request.request_type, "value") else str(request.request_type)
    if request_type == AdminRequestType.MESH_CONFIGURATION.value and request.schedule_id:
        schedule = db.get(Schedule, request.schedule_id)
        if schedule and schedule.owner_id == user.id:
            schedule.is_active = False
            db.add(schedule)
            dagflow_scheduler.remove_schedule(schedule.id)

    db.commit()
    db.refresh(request)
    return _request_read(db, request)
