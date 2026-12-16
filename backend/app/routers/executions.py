from __future__ import annotations

import json
from datetime import date, datetime, time, timedelta, timezone
from typing import Annotated, Any, Optional
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..services.development_nodes import can_manage_development_nodes
from ..crud import executions as crud_executions, workflows as crud_workflows
from ..database import get_db
from ..engine import (
    cancel_execution,
    resume_paused_approval_execution,
    retry_execution,
    trigger_workflow_run,
)
from ..engine.execution_events import NODE_EVENT_LOG_PREFIX
from ..engine.runner import ExecutionConcurrencyError
from ..models.execution import Execution, ExecutionLog, ExecutionStatus, NodeExecution, NodeXCom
from ..models.approval_request import ApprovalRequest
from ..models.execution_recovery import ExecutionRecovery
from ..models.user import User
from ..services.execution_deletion import (
    ExecutionDeletionConflict,
    delete_terminal_execution,
    delete_terminal_executions,
)
from ..services.etl_response_cache import clear_etl_response_caches
from ..services.local_resource_policy import (
    assert_workflow_server_execution_allowed,
    can_use_server_local_resources,
)
from ..schemas.execution import (
    ExecutionBulkDeleteRead,
    ExecutionBulkDeleteRequest,
    ExecutionCanvasHistoryItem,
    ExecutionCanvasRead,
    ExecutionDetailRead,
    ExecutionHistoryRead,
    ExecutionLogRead,
    ApprovalDecisionRequest,
    ApprovalRequestRead,
    NodeXComRead,
    ExecutionRead,
    NodeExecutionRead,
)
from ..services.human_approval import (
    decide_approval_request,
    expire_due_approval_requests,
)
from ..schemas.recovery import (
    ExactRecoveryPlan,
    ExecutionRecoveryRead,
    PythonOperationMapRead,
    RecoveryCreateRequest,
    RecoveryCreateResponse,
)
from ..services.failed_execution_recovery import (
    build_exact_recovery_plan,
    cancel_scheduled_recovery,
    create_recovery_job,
    dispatch_recovery_job,
    recovery_rows_for_execution,
    workflow_recovery_policy,
)
from ..services.python_operation_recovery import build_python_operation_map
from ..services.node_reuse import project_reused_node_timings
from ..services.execution_canvas import execution_canvas

router = APIRouter(prefix="/api/executions", tags=["executions"])

_SENSOR_EVENT_PREFIX = "::dagflow:sensor "
_LOOP_XCOM_KEY_MAP = {
    "quality_progress": "quality_progress",
    "loop_total_duration_ms": "loop_total_duration_ms",
    "loop_index": "loop_index",
    "loop_total": "loop_total",
    "loop_label": "loop_label",
    "_dagflow_loop_iteration": "loop_index",
    "_dagflow_loop_total": "loop_total",
    "_dagflow_loop_label": "loop_label",
    "_dagflow_loop_active": "loop_active",
}


def _execution_owner_scope(user: User) -> int | None:
    return None if user.is_superuser else user.id


def _is_truthy_cache_marker(value: Any) -> bool:
    if value is True:
        return True
    if isinstance(value, str):
        return value.strip().lower() in {"1", "true", "yes", "si", "sí"}
    return False


def _parse_sensor_event_line(line: str) -> Optional[dict[str, Any]]:
    if not line.startswith(_SENSOR_EVENT_PREFIX):
        return None
    try:
        payload = json.loads(line[len(_SENSOR_EVENT_PREFIX):].strip())
    except json.JSONDecodeError:
        return None
    return payload if isinstance(payload, dict) else None


def _latest_sensor_log_states(
    db: Session, execution_id: int
) -> dict[str, tuple[str, datetime]]:
    states: dict[str, tuple[str, datetime]] = {}
    rows = db.scalars(
        select(ExecutionLog)
        .where(ExecutionLog.execution_id == execution_id)
        .order_by(ExecutionLog.id.desc())
        .limit(500)
    ).all()
    for row in rows:
        if not row.node_key:
            continue
        if row.node_key in states:
            continue
        payload = _parse_sensor_event_line(row.line)
        if not payload:
            continue
        state = payload.get("sensor_state") or payload.get("status")
        if isinstance(state, str) and state.strip():
            states[row.node_key] = (state.strip(), row.timestamp)
    return states


def _node_event_timestamp(
    node_execution: Any,
    *,
    sensor_event_at: Optional[datetime] = None,
    sensor_xcom_at: Optional[datetime] = None,
    cache_xcom_at: Optional[datetime] = None,
) -> Optional[datetime]:
    candidates = [
        getattr(node_execution, "state_changed_at", None)
        if int(getattr(node_execution, "state_version", 0) or 0) > 0
        else None,
        getattr(node_execution, "finished_at", None),
        getattr(node_execution, "started_at", None),
        sensor_event_at,
        sensor_xcom_at,
        cache_xcom_at,
    ]
    valid = [value for value in candidates if value is not None]
    return max(valid) if valid else getattr(node_execution, "queued_at", None)


def _visual_status_for_node(
    status: ExecutionStatus | str,
    *,
    sensor_state: Optional[str] = None,
) -> str:
    status_value = status.value if hasattr(status, "value") else str(status)
    if status_value in {
        ExecutionStatus.SUCCESS.value,
        ExecutionStatus.FAILED.value,
        ExecutionStatus.CANCELLED.value,
        ExecutionStatus.SKIPPED.value,
    }:
        return status_value
    state = (sensor_state or "").strip().lower()
    if state in {"checking"}:
        return "checking"
    if state in {"waiting", "pending", "timeout"}:
        return "waiting"
    if state in {"condition_met", "matched"}:
        return "condition_met"
    if state in {"disabled", "paused"}:
        return "paused"
    return status_value


def _node_elapsed_ms(
    started_at: Optional[datetime],
    finished_at: Optional[datetime],
) -> tuple[Optional[int], Optional[int]]:
    if not started_at:
        return None, None
    end = finished_at or datetime.utcnow()
    if end < started_at:
        return None, None
    elapsed = max(0, int((end - started_at).total_seconds() * 1000))
    return (elapsed, None) if finished_at else (None, elapsed)


def _node_progress_percent(status: ExecutionStatus | str, progress_percent: Optional[int]) -> int:
    status_value = status.value if hasattr(status, "value") else str(status)
    if status_value in {ExecutionStatus.SUCCESS.value, ExecutionStatus.SKIPPED.value}:
        return 100
    try:
        return max(0, min(100, int(progress_percent or 0)))
    except (TypeError, ValueError):
        return 0


@router.get("", response_model=list[ExecutionRead])
def list_executions(
    workflow_id: Optional[int] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=1000),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    return crud_executions.list_executions(
        db, workflow_id=workflow_id, limit=limit, owner_id=user.id
    )


@router.get("/history", response_model=ExecutionHistoryRead)
def execution_history(
    workflow_id: Annotated[int | None, Query(ge=1)] = None,
    q: Annotated[str, Query(max_length=255)] = "",
    kind: crud_executions.ExecutionKind | None = None,
    execution_status: Annotated[ExecutionStatus | None, Query(alias="status")] = None,
    started_from: date | None = None,
    started_to: date | None = None,
    page: Annotated[int, Query(ge=1, le=1_000_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 50,
    compact: bool = False,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if started_from and started_to and started_from > started_to:
        raise HTTPException(status_code=422, detail="La fecha final debe ser igual o posterior a la inicial.")
    if started_to == date.max:
        raise HTTPException(status_code=422, detail="La fecha final debe ser anterior a 9999-12-31.")
    bogota = ZoneInfo("America/Bogota")

    def utc_boundary(day: date | None) -> datetime | None:
        if day is None:
            return None
        return datetime.combine(day, time.min, bogota).astimezone(timezone.utc).replace(tzinfo=None)

    return crud_executions.execution_history(
        db, owner_id=user.id, workflow_id=workflow_id, query=q, kind=kind, status=execution_status,
        page=page, page_size=page_size, start_utc=utc_boundary(started_from),
        end_utc=utc_boundary(started_to + timedelta(days=1) if started_to else None), compact=compact,
    )


@router.get("/canvas-history", response_model=list[ExecutionCanvasHistoryItem])
def list_canvas_execution_history(
    workflow_id: int = Query(..., ge=1),
    limit: int = Query(default=51, ge=1, le=100),
    before_id: Optional[int] = Query(default=None, ge=1),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    return crud_executions.list_canvas_execution_history(
        db, workflow_id=workflow_id, limit=limit, owner_id=user.id, before_id=before_id
    )


@router.get("/recent-node", response_model=ExecutionDetailRead)
def get_recent_node_execution(
    workflow_id: int = Query(..., ge=1),
    node_key: str = Query(..., min_length=1, max_length=64),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    execution = crud_executions.latest_execution_for_node(
        db,
        workflow_id=workflow_id,
        node_key=node_key,
        owner_id=user.id,
    )
    if not execution:
        raise HTTPException(status_code=404, detail="Node execution not found")
    return project_execution_detail(db, execution)


@router.get("/{execution_id}", response_model=ExecutionDetailRead)
def get_execution(
    execution_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    execution = crud_executions.get_execution(db, execution_id, owner_id=user.id)
    if not execution:
        raise HTTPException(status_code=404, detail="Execution not found")
    return project_execution_detail(db, execution)


def project_execution_nodes(db: Session, execution: Execution, node_rows: list[NodeExecution]) -> list[NodeExecutionRead]:
    """Project selected node rows with the same timing and state as REST/SSE."""
    execution_id = int(execution.id)
    runtime_xcom_rows = db.scalars(
        select(NodeXCom)
        .where(NodeXCom.execution_id == execution_id)
        .where(
            NodeXCom.key.in_(
                ["cache_reused", "sensor_state", *_LOOP_XCOM_KEY_MAP]
            )
        )
    ).all()
    reused_node_keys: set[str] = set()
    cache_updated_at: dict[str, datetime] = {}
    sensor_xcom_states: dict[str, tuple[str, datetime]] = {}
    loop_xcom_states: dict[str, dict[str, Any]] = {}
    for row in runtime_xcom_rows:
        if row.key == "cache_reused":
            cache_updated_at[row.node_key] = row.created_at
            if _is_truthy_cache_marker(row.value):
                reused_node_keys.add(row.node_key)
        elif row.key == "sensor_state" and isinstance(row.value, str):
            sensor_xcom_states[row.node_key] = (row.value, row.created_at)
        elif row.key in _LOOP_XCOM_KEY_MAP:
            loop_xcom_states.setdefault(row.node_key, {})[
                _LOOP_XCOM_KEY_MAP[row.key]
            ] = row.value
    sensor_log_states = _latest_sensor_log_states(db, execution_id)
    node_reads = [NodeExecutionRead.model_validate(row) for row in node_rows]
    reused_timings = project_reused_node_timings(db, execution, node_rows, reused_node_keys)
    for node_execution in node_reads:
        node_execution.node_run_id = node_execution.id
        node_execution.cache_reused = node_execution.node_key in reused_node_keys
        timing = reused_timings.get(node_execution.id, {})
        node_execution.reused_duration_ms = timing.get("reused_duration_ms")
        node_execution.reused_from_execution_id = timing.get("reused_from_execution_id")
        sensor_state, sensor_event_at, sensor_xcom_at = None, None, None
        if node_execution.node_key in sensor_log_states:
            sensor_state, sensor_event_at = sensor_log_states[node_execution.node_key]
        if node_execution.node_key in sensor_xcom_states:
            xcom_state, sensor_xcom_at = sensor_xcom_states[node_execution.node_key]
            sensor_state = xcom_state
        node_execution.sensor_state = sensor_state
        loop_state = loop_xcom_states.get(node_execution.node_key, {})
        try:
            node_execution.loop_iteration = int(loop_state["loop_index"])
        except (KeyError, TypeError, ValueError):
            node_execution.loop_iteration = None
        try:
            node_execution.loop_total = int(loop_state["loop_total"])
        except (KeyError, TypeError, ValueError):
            node_execution.loop_total = None
        loop_label = loop_state.get("loop_label")
        node_execution.loop_label = str(loop_label) if loop_label is not None else None
        node_execution.loop_active = _is_truthy_cache_marker(loop_state.get("loop_active"))
        quality_progress = loop_state.get("quality_progress")
        node_execution.quality_progress = quality_progress if isinstance(quality_progress, dict) else None
        node_execution.visual_status = _visual_status_for_node(
            node_execution.status,
            sensor_state=sensor_state,
        )
        node_execution.event_timestamp = _node_event_timestamp(
            node_execution,
            sensor_event_at=sensor_event_at,
            sensor_xcom_at=sensor_xcom_at,
            cache_xcom_at=cache_updated_at.get(node_execution.node_key),
        )
        node_execution.updated_at = node_execution.event_timestamp
        node_execution.elapsed_ms, node_execution.live_elapsed_ms = _node_elapsed_ms(
            node_execution.started_at,
            node_execution.finished_at,
        )
        # Loop End stays pending while the body runs, so its own timestamps
        # measure only the close event. Show the persisted duration of the
        # complete loop instead of backdating its execution lifecycle.
        if node_execution.finished_at is not None:
            try:
                loop_duration_ms = int(loop_state["loop_total_duration_ms"])
            except (KeyError, TypeError, ValueError):
                loop_duration_ms = -1
            if loop_duration_ms >= 0:
                node_execution.elapsed_ms = loop_duration_ms
        node_execution.progress_percent = _node_progress_percent(
            node_execution.status,
            node_execution.progress_percent,
        )
    return node_reads


def project_execution_detail(db: Session, execution: Execution) -> ExecutionDetailRead:
    """Project an execution with the exact live fields consumed by the canvas."""
    detail = ExecutionDetailRead.model_validate(execution)
    detail.node_executions = project_execution_nodes(db, execution, execution.node_executions)
    return detail


@router.get("/{execution_id}/canvas", response_model=ExecutionCanvasRead)
def get_execution_canvas(
    execution_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> ExecutionCanvasRead:
    execution = crud_executions.get_execution(db, execution_id, owner_id=user.id)
    if not execution:
        raise HTTPException(status_code=404, detail="Execution not found")
    return execution_canvas(db, execution, project_execution_nodes(db, execution, execution.node_executions))


@router.post("/bulk-delete", response_model=ExecutionBulkDeleteRead)
def bulk_delete_execution_history(
    payload: ExecutionBulkDeleteRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    requested_ids = list(dict.fromkeys(execution_id for execution_id in payload.ids if execution_id > 0))
    if not requested_ids:
        raise HTTPException(status_code=400, detail="Selecciona al menos una ejecución válida.")

    for execution_id in requested_ids:
        execution = crud_executions.get_execution(
            db,
            execution_id,
            owner_id=_execution_owner_scope(user),
        )
        if not execution:
            raise HTTPException(
                status_code=404,
                detail=f"La ejecución #{execution_id} no existe o ya no está disponible.",
            )
        workflow = crud_workflows.get_workflow(
            db,
            execution.workflow_id,
            owner_id=_execution_owner_scope(user),
            min_permission="edit",
        )
        if not workflow:
            raise HTTPException(
                status_code=403,
                detail=f"No tienes permiso para eliminar la ejecución #{execution_id}.",
            )
    try:
        result = delete_terminal_executions(db, requested_ids)
        db.commit()
    except ExecutionDeletionConflict as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except HTTPException:
        db.rollback()
        raise
    except Exception:
        db.rollback()
        raise

    for workflow_id in result.workflow_ids:
        clear_etl_response_caches(workflow_id)
    return ExecutionBulkDeleteRead(
        deleted_ids=list(result.deleted_ids),
        deleted_count=len(result.deleted_ids),
        node_executions_deleted=result.node_executions_deleted,
        logs_deleted=result.logs_deleted,
        xcoms_deleted=result.xcoms_deleted,
    )


@router.delete("/{execution_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_execution_history(
    execution_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    execution = crud_executions.get_execution(
        db,
        execution_id,
        owner_id=_execution_owner_scope(user),
    )
    if not execution:
        raise HTTPException(status_code=404, detail="Execution not found")
    workflow = crud_workflows.get_workflow(
        db,
        execution.workflow_id,
        owner_id=_execution_owner_scope(user),
        min_permission="edit",
    )
    if not workflow:
        raise HTTPException(
            status_code=403,
            detail="No tienes permiso para eliminar ejecuciones de este flujo.",
        )

    try:
        result = delete_terminal_execution(db, execution_id)
        if result is None:
            raise HTTPException(status_code=404, detail="Execution not found")
        db.commit()
    except ExecutionDeletionConflict as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except HTTPException:
        db.rollback()
        raise
    except Exception:
        db.rollback()
        raise

    clear_etl_response_caches(result.workflow_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{execution_id}/recovery-plan", response_model=ExactRecoveryPlan)
def get_execution_recovery_plan(
    execution_id: int,
    mode: str = Query(default="exact_retry", pattern="^(exact_retry|current_retry)$"),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    execution = crud_executions.get_execution(
        db,
        execution_id,
        owner_id=_execution_owner_scope(user),
    )
    if not execution:
        raise HTTPException(status_code=404, detail="Execution not found")
    try:
        return build_exact_recovery_plan(db, execution.id, mode=mode)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get("/{execution_id}/python-operations", response_model=PythonOperationMapRead)
def get_execution_python_operations(
    execution_id: int,
    node_key: str = Query(min_length=1, max_length=64),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=500),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    execution = crud_executions.get_execution(
        db,
        execution_id,
        owner_id=_execution_owner_scope(user),
    )
    if not execution:
        raise HTTPException(status_code=404, detail="Execution not found")
    return build_python_operation_map(
        db,
        source_execution=execution,
        node_key=node_key,
        offset=offset,
        limit=limit,
    )


@router.post(
    "/{execution_id}/recover",
    response_model=RecoveryCreateResponse,
    status_code=202,
)
def recover_failed_execution(
    execution_id: int,
    payload: RecoveryCreateRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    execution = crud_executions.get_execution(
        db,
        execution_id,
        owner_id=_execution_owner_scope(user),
    )
    if not execution:
        raise HTTPException(status_code=404, detail="Execution not found")
    workflow = crud_workflows.get_workflow(
        db,
        execution.workflow_id,
        owner_id=_execution_owner_scope(user),
        min_permission="edit",
    )
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found or not editable")
    assert_workflow_server_execution_allowed(
        db,
        workflow,
        user,
        request,
        action="recuperar una ejecucion fallida en el servidor Dagflow",
    )
    try:
        job = create_recovery_job(
            db,
            execution.id,
            policy=workflow_recovery_policy(workflow),
            automatic=False,
            mode=payload.mode,
            plan_token=payload.plan_token,
            confirm_unknown_nodes=payload.confirm_unknown_nodes,
            confirm_current_changes=payload.confirm_current_changes,
            immediate=True,
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if job.status == "blocked":
        raise HTTPException(
            status_code=409,
            detail={
                "message": job.error_message or "Recovery plan is blocked.",
                "recovery_id": job.id,
                "plan": job.plan,
            },
        )

    child: Execution | None = None
    try:
        child = dispatch_recovery_job(
            db,
            job,
            server_local_resources_allowed=can_use_server_local_resources(user, request),
        )
    except ExecutionConcurrencyError as exc:
        # Preserve the durable request and let the coordinator dispatch it as
        # soon as the currently-held node locks become available.
        db.rollback()
        job = db.get(ExecutionRecovery, job.id)
        if job is None:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        job.status = "scheduled"
        job.claimed_at = None
        job.scheduled_at = datetime.utcnow() + timedelta(seconds=10)
        job.error_message = str(exc)
        db.commit()
        db.refresh(job)
    except ValueError as exc:
        db.rollback()
        job = db.get(ExecutionRecovery, job.id)
        if job is not None:
            job.status = "blocked"
            job.finished_at = datetime.utcnow()
            job.error_message = str(exc)
            db.commit()
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    db.expire_all()
    job = db.get(ExecutionRecovery, job.id) or job
    return RecoveryCreateResponse(
        recovery=ExecutionRecoveryRead.model_validate(job),
        execution_id=child.id if child else None,
    )


@router.get(
    "/{execution_id}/recovery-chain",
    response_model=list[ExecutionRecoveryRead],
)
def get_execution_recovery_chain(
    execution_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    execution = crud_executions.get_execution(
        db,
        execution_id,
        owner_id=_execution_owner_scope(user),
    )
    if not execution:
        raise HTTPException(status_code=404, detail="Execution not found")
    return recovery_rows_for_execution(db, execution)


@router.post(
    "/{execution_id}/recoveries/{recovery_id}/cancel",
    response_model=ExecutionRecoveryRead,
)
def cancel_execution_recovery(
    execution_id: int,
    recovery_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    execution = crud_executions.get_execution(
        db,
        execution_id,
        owner_id=_execution_owner_scope(user),
    )
    if not execution:
        raise HTTPException(status_code=404, detail="Execution not found")
    workflow = crud_workflows.get_workflow(
        db,
        execution.workflow_id,
        owner_id=_execution_owner_scope(user),
        min_permission="edit",
    )
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found or not editable")
    recovery = db.get(ExecutionRecovery, recovery_id)
    root_id = int(execution.root_execution_id or execution.id)
    if recovery is None or int(recovery.root_execution_id) != root_id:
        raise HTTPException(status_code=404, detail="Recovery not found")
    try:
        return cancel_scheduled_recovery(db, recovery)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get("/{execution_id}/diagnostics")
def get_execution_diagnostics(execution_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    execution = crud_executions.get_execution(db, execution_id, owner_id=user.id)
    if not execution:
        raise HTTPException(status_code=404, detail="Execution not found")
    from ..services.execution_diagnostics import execution_diagnostics
    return execution_diagnostics(db, execution)


@router.get("/{execution_id}/logs", response_model=list[ExecutionLogRead])
def get_execution_logs(
    execution_id: int,
    after_id: int = Query(default=0, ge=0),
    limit: int = Query(default=1000, ge=1, le=5000),
    node_key: Optional[str] = Query(default=None, min_length=1, max_length=64),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    execution = crud_executions.get_execution(db, execution_id, owner_id=user.id)
    if not execution:
        raise HTTPException(status_code=404, detail="Execution not found")
    return crud_executions.list_logs(
        db,
        execution_id,
        after_id=after_id,
        limit=limit,
        node_key=node_key,
    )


@router.get("/{execution_id}/logs/page")
def get_execution_log_page(
    execution_id: int,
    before_id: Optional[int] = Query(default=None, ge=1),
    limit: int = Query(default=500, ge=1, le=2000),
    search: str = Query(default="", max_length=500),
    node_key: Optional[str] = Query(default=None, max_length=64),
    errors_only: bool = False,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    exclude_runtime_events: bool = False,
):
    if not crud_executions.get_execution(db, execution_id, owner_id=user.id):
        raise HTTPException(status_code=404, detail="Execution not found")
    from sqlalchemy import or_, func
    stmt = select(ExecutionLog).where(ExecutionLog.execution_id == execution_id)
    if before_id is not None:
        stmt = stmt.where(ExecutionLog.id < before_id)
    if node_key:
        stmt = stmt.where(ExecutionLog.node_key == node_key)
    if exclude_runtime_events:
        runtime_event = or_(ExecutionLog.line.startswith(NODE_EVENT_LOG_PREFIX),
                            ExecutionLog.line.startswith(_SENSOR_EVENT_PREFIX))
        stmt = stmt.where(or_(ExecutionLog.stream != "system", ~runtime_event))
    if search.strip():
        # Literal substring search; '%' and '_' are not wildcard instructions.
        needle = search.strip().lower()
        stmt = stmt.where(or_(func.lower(ExecutionLog.line).contains(needle, autoescape=True),
                              func.lower(ExecutionLog.node_key).contains(needle, autoescape=True),
                              func.lower(ExecutionLog.stream).contains(needle, autoescape=True)))
    if errors_only:
        stmt = stmt.where(or_(ExecutionLog.stream == "stderr", *[
            func.lower(ExecutionLog.line).contains(word) for word in ("error", "failed", "exception", "traceback")
        ]))
    rows = list(db.scalars(stmt.order_by(ExecutionLog.id.desc()).limit(limit + 1)))
    has_more = len(rows) > limit
    rows = list(reversed(rows[:limit]))
    return {"logs": [ExecutionLogRead.model_validate(row) for row in rows],
            "has_more": has_more, "before_id": rows[0].id if rows else None}


@router.get("/{execution_id}/xcoms", response_model=list[NodeXComRead])
def get_execution_xcoms(
    execution_id: int,
    node_key: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    limit: Annotated[Optional[int], Query(ge=1, le=500)] = None,
):
    execution = crud_executions.get_execution(db, execution_id, owner_id=user.id)
    if not execution:
        raise HTTPException(status_code=404, detail="Execution not found")
    return crud_executions.list_xcoms(db, execution_id, node_key=node_key, limit=limit)


@router.post(
    "/{execution_id}/approvals/{approval_id}/decision",
    response_model=ApprovalRequestRead,
)
def decide_human_approval(
    execution_id: int,
    approval_id: int,
    payload: ApprovalDecisionRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    execution = crud_executions.get_execution(
        db,
        execution_id,
        owner_id=_execution_owner_scope(user),
    )
    if not execution:
        raise HTTPException(status_code=404, detail="Execution not found")
    workflow = crud_workflows.get_workflow(
        db,
        execution.workflow_id,
        owner_id=_execution_owner_scope(user),
        min_permission="edit",
    )
    if not workflow:
        raise HTTPException(
            status_code=403,
            detail="No tienes permiso para resolver aprobaciones de este flujo.",
        )
    approval = db.get(ApprovalRequest, approval_id)
    if approval is None or int(approval.execution_id) != int(execution_id):
        raise HTTPException(status_code=404, detail="Solicitud de aprobación no encontrada.")
    try:
        decide_approval_request(
            db,
            approval,
            decision=payload.decision,
            comment=payload.comment,
            user=user,
        )
        db.commit()
        db.refresh(approval)
    except PermissionError as exc:
        db.rollback()
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except TimeoutError as exc:
        db.rollback()
        for paused_execution_id in expire_due_approval_requests():
            resume_paused_approval_execution(paused_execution_id)
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    resume_paused_approval_execution(execution_id)
    return approval


@router.post("/{execution_id}/cancel", response_model=ExecutionRead)
def cancel(
    execution_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    execution = crud_executions.get_execution(db, execution_id, owner_id=user.id)
    if not execution:
        raise HTTPException(status_code=404, detail="Execution not found")
    cancelled = cancel_execution(execution_id)
    if not cancelled:
        raise HTTPException(
            status_code=409,
            detail="Execution is not currently running (already finished or never started).",
        )
    db.refresh(execution)
    return execution


@router.post("/{execution_id}/retry", response_model=ExecutionRead, status_code=202)
def retry(
    execution_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    execution = crud_executions.get_execution(db, execution_id, owner_id=user.id)
    if not execution:
        raise HTTPException(status_code=404, detail="Execution not found")
    workflow = crud_workflows.get_workflow(
        db, execution.workflow_id, owner_id=user.id, min_permission="edit"
    )
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found or not editable")
    assert_workflow_server_execution_allowed(
        db,
        workflow,
        user,
        request,
        action="reintentar ejecucion en el servidor Dagflow",
    )
    try:
        return retry_execution(
            db,
            execution_id,
            server_local_resources_allowed=can_use_server_local_resources(user, request),
            development_actor_id=user.id if workflow.development_mode and can_manage_development_nodes(user, request) else None,
        )
    except ExecutionConcurrencyError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.post("/{execution_id}/replay", response_model=ExecutionRead, status_code=202)
def replay(
    execution_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    execution = crud_executions.get_execution(db, execution_id, owner_id=user.id)
    if not execution:
        raise HTTPException(status_code=404, detail="Execution not found")

    workflow = crud_workflows.get_workflow(
        db, execution.workflow_id, user.id, min_permission="edit"
    )
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found or not editable")
    assert_workflow_server_execution_allowed(
        db,
        workflow,
        user,
        request,
        action="reproducir ejecucion en el servidor Dagflow",
    )

    replay_config = dict(execution.run_config or {})
    replay_config["replayed_from_execution_id"] = execution.id
    replay_config["replayed_from_run_id"] = execution.run_id
    replay_config["replay_requested_at"] = datetime.utcnow().isoformat()
    replay_config["original_trigger"] = execution.trigger
    run_id = f"replay-{execution.id}-{datetime.utcnow().strftime('%Y%m%d%H%M%S')}"
    try:
        return trigger_workflow_run(
            db,
            workflow.id,
            trigger="replay",
            run_id=run_id,
            logical_date=execution.logical_date,
            run_config=replay_config,
            server_local_resources_allowed=can_use_server_local_resources(user, request),
            development_actor_id=user.id if workflow.development_mode and can_manage_development_nodes(user, request) else None,
        )
    except ExecutionConcurrencyError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
