from __future__ import annotations

from datetime import date, datetime, timezone
from uuid import uuid4
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..services.development_nodes import require_production_workflow
from ..crud import schedules as crud_schedules
from ..crud import workflows as crud_workflows
from ..database import get_db
from ..engine.scheduler import dagflow_scheduler
from ..engine import trigger_workflow_run
from ..engine.runner import ExecutionConcurrencyError
from ..config import settings
from ..engine.scheduler import build_trigger
from ..engine.backfill import (
    BackfillRangeTooLarge,
    as_naive_local,
    schedule_occurrences,
)
from ..services.local_resource_policy import (
    assert_schedule_server_execution_allowed,
    can_use_server_local_resources,
)
from ..services.runtime_locks import acquire_runtime_lock, release_runtime_lock
from ..services.schedule_activity import day_occurrences
from ..services.schedule_conditions import evaluate_schedule_condition
from ..services.runtime_security import sanitize_log_line
from ..services.workflow_parameters import logical_date_parameter_overrides
from ..models.execution import Execution
from ..models.workflow import Workflow
from ..models.workflow_permission import WorkflowPermission
from ..models.schedule import Schedule
from ..models.user import User
from ..schemas.execution import ExecutionRead
from ..schemas.schedule import (
    ScheduleBackfillRequest,
    ScheduleBackfillResponse,
    ScheduleCalendarEvent,
    ScheduleCreate,
    ScheduleDayRead,
    ScheduleOccurrenceRetryRequest,
    ScheduleRead,
    ScheduleUpdate,
)

try:
    from zoneinfo import ZoneInfo
except ImportError:  # pragma: no cover
    from backports.zoneinfo import ZoneInfo  # type: ignore

router = APIRouter(prefix="/api/schedules", tags=["schedules"])


def _is_mesh(value: str | None) -> bool:
    return str(value or "local").lower() == "mesh"


def _schedule_update_from_create(payload: ScheduleCreate, *, is_active: bool) -> ScheduleUpdate:
    data = payload.model_dump()
    data.pop("workflow_id", None)
    data["is_active"] = is_active
    return ScheduleUpdate(**data)


@router.get("", response_model=list[ScheduleRead])
def list_schedules(
    workflow_id: Optional[int] = Query(default=None),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    return crud_schedules.list_schedules(db, workflow_id=workflow_id, owner_id=user.id)


def _accessible_workflow_filter(user_id: int):
    return or_(
        Workflow.owner_id == user_id,
        WorkflowPermission.user_id == user_id,
    )


def _ensure_tz(value: datetime, tz: ZoneInfo) -> datetime:
    return value.astimezone(tz) if value.tzinfo else value.replace(tzinfo=tz)


def _utc_timestamp_as_local(value: datetime, tz: ZoneInfo) -> datetime:
    aware_utc = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    return aware_utc.astimezone(tz)


def _validate_condition_config_access(
    db: Session,
    *,
    user_id: int,
    condition_config: dict | None,
) -> None:
    config = condition_config or {}
    fallback_id = config.get("alternate_workflow_id")
    if not fallback_id:
        return
    try:
        workflow_id = int(fallback_id)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="El flujo alternativo no es válido.")
    if not crud_workflows.get_workflow(db, workflow_id, owner_id=user_id, min_permission="edit"):
        raise HTTPException(status_code=404, detail="Flujo alternativo no encontrado o sin permisos.")


@router.get("/calendar", response_model=list[ScheduleCalendarEvent])
def calendar_events(
    start: datetime = Query(...),
    end: datetime = Query(...),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if end <= start:
        raise HTTPException(status_code=400, detail="end must be after start")

    tz = ZoneInfo(settings.timezone)
    start_tz = start if start.tzinfo else start.replace(tzinfo=tz)
    end_tz = end if end.tzinfo else end.replace(tzinfo=tz)
    start_tz = start_tz.astimezone(tz)
    end_tz = end_tz.astimezone(tz)
    local_start = start_tz.replace(tzinfo=None)
    local_end = end_tz.replace(tzinfo=None)
    utc_start = start_tz.astimezone(timezone.utc).replace(tzinfo=None)
    utc_end = end_tz.astimezone(timezone.utc).replace(tzinfo=None)
    now_tz = datetime.now(tz)
    window_start = max(start_tz, now_tz)
    events: list[ScheduleCalendarEvent] = []

    schedules = db.scalars(
        select(Schedule)
        .join(Workflow, Workflow.id == Schedule.workflow_id)
        .outerjoin(WorkflowPermission, WorkflowPermission.workflow_id == Workflow.id)
        .where(_accessible_workflow_filter(user.id))
        .distinct()
    ).all()
    workflows_by_id = {workflow.id: workflow for workflow in db.scalars(
        select(Workflow)
        .outerjoin(WorkflowPermission, WorkflowPermission.workflow_id == Workflow.id)
        .where(_accessible_workflow_filter(user.id))
        .distinct()
    ).all()}

    for schedule in schedules:
        workflow = workflows_by_id.get(schedule.workflow_id)
        if not workflow or not schedule.is_active:
            continue
        trigger = build_trigger(schedule, tz)
        if not trigger:
            continue
        previous = None
        current = trigger.get_next_fire_time(previous, window_start)
        count = 0
        while current and window_start <= current <= end_tz and count < 80:
            events.append(
                ScheduleCalendarEvent(
                    id=f"planned-{schedule.id}-{current.isoformat()}",
                    kind="planned",
                    title=schedule.name,
                    workflow_id=workflow.id,
                    workflow_name=workflow.name,
                    starts_at=current,
                    schedule_id=schedule.id,
                    schedule_name=schedule.name,
                    status="planned",
                )
            )
            previous = current
            current = trigger.get_next_fire_time(previous, current)
            count += 1

    executions = db.scalars(
        select(Execution)
        .join(Workflow, Workflow.id == Execution.workflow_id)
        .outerjoin(WorkflowPermission, WorkflowPermission.workflow_id == Workflow.id)
        .where(_accessible_workflow_filter(user.id))
        .where(
            or_(
                and_(
                    Execution.logical_date.is_not(None),
                    Execution.logical_date >= local_start,
                    Execution.logical_date <= local_end,
                ),
                and_(
                    Execution.logical_date.is_(None),
                    Execution.created_at >= utc_start,
                    Execution.created_at <= utc_end,
                ),
            )
        )
        .order_by(Execution.created_at.asc())
        .distinct()
    ).all()
    for execution in executions:
        workflow = workflows_by_id.get(execution.workflow_id)
        if not workflow:
            continue
        starts_at = (
            _ensure_tz(execution.logical_date, tz)
            if execution.logical_date is not None
            else _utc_timestamp_as_local(execution.started_at or execution.created_at, tz)
        )
        events.append(
            ScheduleCalendarEvent(
                id=f"execution-{execution.id}",
                kind="execution",
                title=workflow.name,
                workflow_id=workflow.id,
                workflow_name=workflow.name,
                starts_at=starts_at,
                schedule_id=execution.schedule_id,
                execution_id=execution.id,
                status=execution.status.value if hasattr(execution.status, "value") else str(execution.status),
                trigger=execution.trigger,
            )
        )

    return sorted(events, key=lambda event: _ensure_tz(event.starts_at, tz))


@router.post("", response_model=ScheduleRead, status_code=status.HTTP_201_CREATED)
def create_schedule(
    payload: ScheduleCreate,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = crud_workflows.get_workflow(
        db, payload.workflow_id, owner_id=user.id, min_permission="edit"
    )
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    require_production_workflow(workflow)
    _validate_condition_config_access(
        db,
        user_id=user.id,
        condition_config=payload.condition_config,
    )
    execution_mode = str(payload.execution_mode or "local").lower()
    if execution_mode != "mesh":
        assert_schedule_server_execution_allowed(
            db,
            workflow,
            payload.condition_config,
            user,
            request,
            action="calendarizar ejecucion local en el servidor Dagflow",
        )

    if execution_mode == "mesh" and settings.local_library_mode:
        schedule = crud_schedules.create_schedule(
            db,
            payload.model_copy(update={"is_active": False}),
            owner_id=user.id,
        )
        dagflow_scheduler.remove_schedule(schedule.id)
        db.commit()
        db.refresh(schedule)
        return schedule

    if execution_mode == "mesh" and not user.is_superuser:
        if not settings.admin_module_enabled:
            raise HTTPException(
                status_code=409,
                detail=(
                    "La calendarizacion de malla ya no crea tickets en esta version local. "
                    "Guarda la calendarizacion desde localhost para descargar el handoff JSON."
                ),
            )
        from ..services.admin_requests import (
            MUTABLE_MESH_CONFIGURATION_STATUSES,
            create_or_update_mesh_configuration_request,
            find_active_mesh_configuration_request,
        )

        requested_is_active = bool(payload.is_active)
        existing_request = find_active_mesh_configuration_request(
            db,
            workflow_id=payload.workflow_id,
            requester_id=user.id,
        )
        if existing_request and existing_request.schedule_id:
            existing_schedule = db.get(Schedule, existing_request.schedule_id)
            if existing_schedule:
                if existing_request.status in MUTABLE_MESH_CONFIGURATION_STATUSES:
                    schedule = crud_schedules.update_schedule(
                        db,
                        existing_schedule,
                        _schedule_update_from_create(payload, is_active=False),
                    )
                    create_or_update_mesh_configuration_request(
                        db,
                        schedule,
                        message="El usuario actualizó una calendarización de malla.",
                        requested_is_active=requested_is_active,
                    )
                    dagflow_scheduler.remove_schedule(schedule.id)
                    db.commit()
                    db.refresh(schedule)
                    return schedule
                return existing_schedule

        schedule = crud_schedules.create_schedule(
            db,
            payload.model_copy(update={"is_active": False}),
            owner_id=user.id,
        )
        create_or_update_mesh_configuration_request(
            db,
            schedule,
            message="El usuario solicitó ejecutar esta calendarización en malla.",
            requested_is_active=requested_is_active,
        )
        dagflow_scheduler.remove_schedule(schedule.id)
        db.commit()
        db.refresh(schedule)
        return schedule

    schedule = crud_schedules.create_schedule(db, payload, owner_id=user.id)
    dagflow_scheduler.sync_schedule(schedule)
    db.commit()
    db.refresh(schedule)
    return schedule


@router.get("/{schedule_id}", response_model=ScheduleRead)
def get_schedule(
    schedule_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    schedule = crud_schedules.get_schedule(db, schedule_id, owner_id=user.id)
    if not schedule:
        raise HTTPException(status_code=404, detail="Schedule not found")
    return schedule


@router.patch("/{schedule_id}", response_model=ScheduleRead)
def update_schedule(
    schedule_id: int,
    payload: ScheduleUpdate,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    schedule = crud_schedules.get_schedule(db, schedule_id, owner_id=user.id)
    if not schedule:
        raise HTTPException(status_code=404, detail="Schedule not found")
    workflow = crud_workflows.get_workflow(
        db, schedule.workflow_id, owner_id=user.id, min_permission="edit"
    )
    if not workflow:
        raise HTTPException(status_code=404, detail="Schedule not found")
    _validate_condition_config_access(
        db,
        user_id=user.id,
        condition_config=payload.condition_config,
    )
    requested_execution_mode = str(payload.execution_mode or schedule.execution_mode or "local").lower()
    requester_mesh_handoff = requested_execution_mode == "mesh" and (
        settings.local_library_mode or not user.is_superuser
    )
    if requester_mesh_handoff and schedule.owner_id not in (None, user.id):
        raise HTTPException(
            status_code=403,
            detail=(
                "Esta calendarización de malla ya está bajo control operativo del entorno destino. "
                "Exporta nuevamente el handoff de malla para pedir el ajuste."
            ),
        )

    was_active = bool(schedule.is_active)
    requested_is_active = bool(
        payload.is_active if payload.is_active is not None else schedule.is_active
    )
    if requester_mesh_handoff and not settings.local_library_mode and not settings.admin_module_enabled:
        raise HTTPException(
            status_code=409,
            detail=(
                "La calendarizacion de malla ya no crea tickets en esta instalacion. "
                "Exporta el handoff JSON del flujo para compartirlo con el entorno de malla."
            ),
        )
    effective_payload = (
        payload.model_copy(update={"is_active": False})
        if requester_mesh_handoff
        else payload
    )
    schedule = crud_schedules.update_schedule(db, schedule, effective_payload)
    execution_mode = str(schedule.execution_mode or "local").lower()
    if execution_mode == "mesh" and settings.local_library_mode:
        dagflow_scheduler.remove_schedule(schedule.id)
    elif execution_mode == "mesh" and not user.is_superuser:
        from ..services.admin_requests import create_or_update_mesh_configuration_request

        create_or_update_mesh_configuration_request(
            db,
            schedule,
            message="El usuario actualizó una calendarización malla.",
            requested_is_active=requested_is_active,
        )
        dagflow_scheduler.remove_schedule(schedule.id)
    else:
        assert_schedule_server_execution_allowed(
            db,
            workflow,
            schedule.condition_config,
            user,
            request,
            action="actualizar calendarizacion local en el servidor Dagflow",
        )
        dagflow_scheduler.sync_schedule(
            schedule,
            resume_without_backlog=(not was_active and bool(schedule.is_active)),
        )
    db.commit()
    db.refresh(schedule)
    return schedule


@router.delete("/{schedule_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_schedule(
    schedule_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    schedule = crud_schedules.get_schedule(db, schedule_id, owner_id=user.id)
    if not schedule:
        raise HTTPException(status_code=404, detail="Schedule not found")
    if not crud_workflows.get_workflow(
        db, schedule.workflow_id, owner_id=user.id, min_permission="edit"
    ):
        raise HTTPException(status_code=404, detail="Schedule not found")
    if settings.admin_module_enabled:
        from ..models.admin_request import AdminRequest, AdminRequestStatus, AdminRequestType

        for pending_request in db.scalars(
            select(AdminRequest)
            .where(AdminRequest.request_type == AdminRequestType.MESH_CONFIGURATION)
            .where(AdminRequest.schedule_id == schedule.id)
            .where(AdminRequest.status.in_((AdminRequestStatus.PENDING, AdminRequestStatus.IN_PROGRESS)))
        ).all():
            pending_request.status = AdminRequestStatus.CANCELLED
            pending_request.review_comment = "Calendarización eliminada por el solicitante."
            pending_request.reviewed_at = datetime.utcnow()
            db.add(pending_request)
    dagflow_scheduler.remove_schedule(schedule_id)
    crud_schedules.delete_schedule(db, schedule)
    return None


@router.get("/{schedule_id}/activity", response_model=ScheduleDayRead)
def schedule_activity(
    schedule_id: int,
    day: date,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    schedule = crud_schedules.get_schedule(db, schedule_id, owner_id=user.id)
    if not schedule:
        raise HTTPException(status_code=404, detail="Schedule not found")
    if not 2 <= day.year <= 9998:
        raise HTTPException(status_code=400, detail="Invalid schedule date")
    can_edit = crud_workflows.get_workflow(
        db, schedule.workflow_id, owner_id=user.id, min_permission="edit",
    ) is not None
    tz = ZoneInfo(settings.timezone)
    now = datetime.now(tz).replace(tzinfo=None)
    return ScheduleDayRead(
        day=day, timezone=settings.timezone, schedule_active=schedule.is_active,
        execution_mode=schedule.execution_mode or "local",
        occurrences=day_occurrences(db, schedule, day, tz, can_edit=can_edit, now=now),
    )


@router.post("/{schedule_id}/occurrence-runs", response_model=ExecutionRead, status_code=202)
def retry_schedule_occurrence(
    schedule_id: int,
    payload: ScheduleOccurrenceRetryRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    schedule = crud_schedules.get_schedule(db, schedule_id, owner_id=user.id)
    workflow = None if not schedule else crud_workflows.get_workflow(
        db, schedule.workflow_id, owner_id=user.id, min_permission="edit",
    )
    if not schedule or not workflow:
        raise HTTPException(status_code=404, detail="Schedule not found")
    if _is_mesh(schedule.execution_mode):
        raise HTTPException(status_code=409, detail="La fecha se reejecuta en el entorno de malla.")
    assert_schedule_server_execution_allowed(
        db, workflow, schedule.condition_config, user, request,
        action="reejecutar una fecha de calendarización en el servidor Dagflow",
    )
    tz = ZoneInfo(settings.timezone)
    if not 2 <= payload.logical_date.year <= 9998:
        raise HTTPException(status_code=400, detail="Invalid schedule date")
    logical = as_naive_local(payload.logical_date, tz)
    lock_key = f"schedule_occurrence:{schedule_id}:{logical.isoformat(timespec='seconds')}"
    lock_owner = uuid4().hex
    acquired, reservation = acquire_runtime_lock(
        db, lock_key=lock_key, owner_type="schedule_occurrence", node_key=lock_owner,
        execution_id=None, ttl_seconds=300,
    )
    if not acquired:
        raise HTTPException(status_code=409, detail="Ya se está procesando una reejecución de esta fecha.")
    if reservation is not None:
        db.expunge(reservation)
    try:
        now = datetime.now(tz).replace(tzinfo=None)
        slots = day_occurrences(db, schedule, logical.date(), tz, can_edit=True, now=now)
        occurrence = next((slot for slot in slots if as_naive_local(slot.logical_date, tz) == logical), None)
        if occurrence is None:
            raise HTTPException(status_code=409, detail="La fecha ya no corresponde a esta calendarización.")
        latest = occurrence.executions[-1] if occurrence.executions else None
        if not occurrence.can_retry or (latest.execution_id if latest else None) != payload.expected_latest_execution_id:
            raise HTTPException(status_code=409, detail="El estado cambió. Actualiza el historial antes de reejecutar.")
        date_parameters = logical_date_parameter_overrides(workflow.parameters, today=logical.date())
        condition = evaluate_schedule_condition(
            db, schedule, logical_date=logical,
            resolved_parameters={**(workflow.parameters or {}), **date_parameters},
        )
        if not condition.should_run:
            raise HTTPException(status_code=409, detail=sanitize_log_line(condition.reason)[:1000])
        return trigger_workflow_run(
            db, schedule.workflow_id, trigger="schedule_retry", schedule_id=schedule.id, logical_date=logical,
            run_config={
                "schedule_id": schedule.id, "schedule_name": schedule.name,
                "dagflow_parameters": date_parameters,
                **({"schedule_condition": condition.to_run_config()} if condition.checked else {}),
                **({"retry_of_execution_id": latest.execution_id} if latest else {}),
            },
            server_local_resources_allowed=can_use_server_local_resources(user, request),
        )
    except ExecutionConcurrencyError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    finally:
        db.rollback()
        release_runtime_lock(db, lock_key=lock_key, execution_id=None, node_key=lock_owner)


@router.post("/{schedule_id}/run-now", response_model=ExecutionRead, status_code=202)
def run_now(
    schedule_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Trigger an immediate run of the scheduled workflow (without affecting the schedule)."""
    schedule = crud_schedules.get_schedule(db, schedule_id, owner_id=user.id)
    if not schedule:
        raise HTTPException(status_code=404, detail="Schedule not found")
    workflow = crud_workflows.get_workflow(
        db, schedule.workflow_id, owner_id=user.id, min_permission="edit"
    )
    if not workflow:
        raise HTTPException(status_code=404, detail="Schedule not found")
    if str(schedule.execution_mode or "local").lower() == "mesh":
        raise HTTPException(
            status_code=409,
            detail="Esta calendarizacion es de malla: exporta el handoff y activala en el entorno de malla.",
        )
    assert_schedule_server_execution_allowed(
        db,
        workflow,
        schedule.condition_config,
        user,
        request,
        action="ejecutar calendarizacion manual en el servidor Dagflow",
    )
    try:
        return trigger_workflow_run(
            db,
            schedule.workflow_id,
            trigger="schedule_manual",
            schedule_id=schedule_id,
            server_local_resources_allowed=can_use_server_local_resources(user, request),
        )
    except ExecutionConcurrencyError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post(
    "/{schedule_id}/backfill",
    response_model=ScheduleBackfillResponse,
    status_code=202,
)
def backfill_schedule(
    schedule_id: int,
    payload: ScheduleBackfillRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Create historical DAG Runs for every occurrence of a schedule in a date range."""
    schedule = crud_schedules.get_schedule(db, schedule_id, owner_id=user.id)
    if not schedule:
        raise HTTPException(status_code=404, detail="Schedule not found")
    workflow = crud_workflows.get_workflow(
        db, schedule.workflow_id, owner_id=user.id, min_permission="edit"
    )
    if not workflow:
        raise HTTPException(status_code=404, detail="Schedule not found")
    if str(schedule.execution_mode or "local").lower() == "mesh":
        raise HTTPException(
            status_code=409,
            detail="Esta calendarizacion es de malla: el backfill debe gestionarse en el entorno de malla.",
        )
    assert_schedule_server_execution_allowed(
        db,
        workflow,
        schedule.condition_config,
        user,
        request,
        action="crear backfill en el servidor Dagflow",
    )

    tz = ZoneInfo(settings.timezone)
    try:
        occurrences = schedule_occurrences(
            schedule,
            payload.start,
            payload.end,
            tz=tz,
            max_runs=payload.max_runs,
        )
    except BackfillRangeTooLarge as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    created: list[Execution] = []
    skipped = 0
    for occurrence in occurrences:
        logical_date = as_naive_local(occurrence, tz)
        if payload.skip_existing:
            exists = db.scalar(
                select(Execution.id)
                .where(Execution.workflow_id == schedule.workflow_id)
                .where(Execution.schedule_id == schedule.id)
                .where(Execution.logical_date == logical_date)
                .limit(1)
            )
            if exists:
                skipped += 1
                continue

        try:
            execution = trigger_workflow_run(
                db,
                schedule.workflow_id,
                trigger="backfill",
                schedule_id=schedule.id,
                logical_date=logical_date,
                run_config={
                    "backfill": True,
                    "schedule_id": schedule.id,
                    "schedule_name": schedule.name,
                    "requested_by_user_id": user.id,
                    "range_start": payload.start.isoformat(),
                    "range_end": payload.end.isoformat(),
                },
                server_local_resources_allowed=can_use_server_local_resources(user, request),
            )
            created.append(execution)
        except ExecutionConcurrencyError as exc:
            raise HTTPException(status_code=409, detail=str(exc))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    return ScheduleBackfillResponse(
        schedule_id=schedule.id,
        workflow_id=schedule.workflow_id,
        requested_count=len(occurrences),
        created_count=len(created),
        skipped_count=skipped,
        executions=created,
    )
