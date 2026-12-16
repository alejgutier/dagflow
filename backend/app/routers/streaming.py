"""Server-Sent Events (SSE) endpoint for live execution monitoring.

Streams three event types:

  event: log     -> data: ExecutionLog (single line)
  event: node    -> data: NodeExecution (status change)
  event: status  -> data: {status, started_at, finished_at, error_message}
  event: end     -> data: {} (sent once when the execution reaches a terminal state)

The client tails this with EventSource. The server keeps an in-memory cursor
per connection and polls the DB frequently for new rows.
"""
from __future__ import annotations

import asyncio
import json
from datetime import datetime
from typing import Any, AsyncGenerator, Dict, Optional

from fastapi import APIRouter, HTTPException, Query, Request
from sqlalchemy import or_, select
from sse_starlette.sse import EventSourceResponse

from ..auth import authenticate_request
from ..config import settings
from ..crud.executions import get_execution
from ..database import SessionLocal
from ..models.execution import (
    Execution,
    ExecutionLog,
    ExecutionStatus,
    NodeExecution,
    NodeXCom,
)
from ..models.workflow import Workflow
from ..models.user import User
from ..engine.execution_events import NODE_EVENT_LOG_PREFIX, parse_node_event_line
from ..engine.live_handoff import mark_execution_stream_observer_ready
from ..services.node_reuse import project_reused_node_timings
from ..services.development_access import unlocked


router = APIRouter(prefix="/api/executions", tags=["executions"])

TERMINAL = {
    ExecutionStatus.SUCCESS,
    ExecutionStatus.FAILED,
    ExecutionStatus.CANCELLED,
    ExecutionStatus.SKIPPED,
}

_SENSOR_EVENT_PREFIX = "::dagflow:sensor "
_LOG_BATCH_SIZE = 500
_LOOP_XCOM_KEY_MAP = {
    "quality_progress": "quality_progress",
    "loop_index": "loop_index",
    "loop_total": "loop_total",
    "loop_label": "loop_label",
    "_dagflow_loop_iteration": "loop_index",
    "_dagflow_loop_total": "loop_total",
    "_dagflow_loop_label": "loop_label",
    "_dagflow_loop_active": "loop_active",
}


def _iso(value: Optional[datetime]) -> Optional[str]:
    return value.isoformat() if value else None


def _node_elapsed_ms(row: NodeExecution) -> tuple[Optional[int], Optional[int]]:
    if not row.started_at:
        return None, None
    end = row.finished_at or datetime.utcnow()
    if end < row.started_at:
        return None, None
    elapsed = max(0, int((end - row.started_at).total_seconds() * 1000))
    return (elapsed, None) if row.finished_at else (None, elapsed)


def _serialize_log(row: ExecutionLog) -> dict:
    return {
        "id": row.id,
        "execution_id": row.execution_id,
        "node_key": row.node_key,
        "timestamp": _iso(row.timestamp),
        "stream": row.stream,
        "line": row.line,
    }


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


def _serialize_logged_node_transition(
    db,
    execution_id: int,
    payload: dict[str, Any],
) -> tuple[Optional[dict[str, Any]], bool]:
    """Hydrate an immutable runtime transition recorded by the worker.

    Database polling can observe only the latest row value, so a node that
    finishes between two ticks would otherwise jump from pending directly to
    success.  Runtime transition logs preserve the missing ``running`` event.
    """
    try:
        node_run_id = int(payload.get("node_run_id"))
    except (TypeError, ValueError):
        return None, False
    row = db.get(NodeExecution, node_run_id)
    if row is None or int(row.execution_id) != int(execution_id):
        return None, False
    status_value = str(payload.get("status") or "").strip().lower()
    if not status_value:
        return None, False
    event_timestamp = payload.get("event_timestamp") or payload.get("updated_at")
    persisted_status = row.status.value if hasattr(row.status, "value") else str(row.status)
    recovered_missed_running = (
        status_value == ExecutionStatus.RUNNING.value and persisted_status != status_value
    )
    progress = payload.get("progress_percent")
    try:
        progress_value = max(0, min(100, int(progress or 0)))
    except (TypeError, ValueError):
        progress_value = 0
    return {
        "id": row.id,
        "execution_id": row.execution_id,
        "node_run_id": row.id,
        "event_timestamp": event_timestamp,
        "updated_at": event_timestamp,
        "node_key": row.node_key,
        "node_name": row.node_name,
        "status": status_value,
        "state_changed_at": event_timestamp,
        "visual_status": status_value,
        "queued_at": _iso(row.queued_at),
        "started_at": _iso(row.started_at) if status_value == ExecutionStatus.RUNNING.value else None,
        "finished_at": None,
        "elapsed_ms": None,
        "live_elapsed_ms": 0 if status_value == ExecutionStatus.RUNNING.value else None,
        "return_code": None,
        "error_message": None,
        "attempt": row.attempt,
        "progress_percent": progress_value,
        "sla_seconds": row.sla_seconds,
        "deadline_seconds": row.deadline_seconds,
        "sla_missed": False,
        "deadline_missed": False,
        "cache_reused": False,
    }, recovered_missed_running


def _latest_sensor_log_states(
    db, execution_id: int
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


def _runtime_xcom_state(
    db, execution_id: int
) -> tuple[
    set[str],
    dict[str, datetime],
    dict[str, tuple[str, datetime]],
    dict[str, dict[str, Any]],
]:
    cache_reused: set[str] = set()
    cache_updated_at: dict[str, datetime] = {}
    sensor_states: dict[str, tuple[str, datetime]] = {}
    loop_states: dict[str, dict[str, Any]] = {}
    rows = db.scalars(
        select(NodeXCom)
        .where(NodeXCom.execution_id == execution_id)
        .where(
            NodeXCom.key.in_(
                ["cache_reused", "sensor_state", *_LOOP_XCOM_KEY_MAP]
            )
        )
    ).all()
    for row in rows:
        if row.key == "cache_reused":
            cache_updated_at[row.node_key] = row.created_at
            if _is_truthy_cache_marker(row.value):
                cache_reused.add(row.node_key)
        elif row.key == "sensor_state" and isinstance(row.value, str):
            sensor_states[row.node_key] = (row.value, row.created_at)
        elif row.key in _LOOP_XCOM_KEY_MAP:
            loop_states.setdefault(row.node_key, {})[
                _LOOP_XCOM_KEY_MAP[row.key]
            ] = row.value
    return cache_reused, cache_updated_at, sensor_states, loop_states


def _node_event_timestamp(
    row: NodeExecution,
    *,
    sensor_event_at: Optional[datetime] = None,
    sensor_xcom_at: Optional[datetime] = None,
    cache_xcom_at: Optional[datetime] = None,
) -> Optional[datetime]:
    candidates = [
        row.state_changed_at if int(row.state_version or 0) > 0 else None,
        row.finished_at,
        row.started_at,
        sensor_event_at,
        sensor_xcom_at,
        cache_xcom_at,
    ]
    valid = [value for value in candidates if value is not None]
    return max(valid) if valid else row.queued_at


def _visual_status_for_node(
    status: ExecutionStatus | str,
    *,
    sensor_state: Optional[str] = None,
) -> str:
    status_value = status.value if hasattr(status, "value") else str(status)
    # Persisted terminal state is authoritative. Sensor telemetry may enrich an
    # active node, but a stale checking/waiting log must never repaint a final
    # result in the canvas or execution history.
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


def _node_progress_percent(status: ExecutionStatus | str, progress_percent: Optional[int]) -> int:
    status_value = status.value if hasattr(status, "value") else str(status)
    if status_value in {ExecutionStatus.SUCCESS.value, ExecutionStatus.SKIPPED.value}:
        return 100
    try:
        return max(0, min(100, int(progress_percent or 0)))
    except (TypeError, ValueError):
        return 0


def _serialize_node(
    row: NodeExecution,
    *,
    cache_reused: bool = False,
    sensor_state: Optional[str] = None,
    sensor_event_at: Optional[datetime] = None,
    sensor_xcom_at: Optional[datetime] = None,
    cache_xcom_at: Optional[datetime] = None,
    loop_state: Optional[dict[str, Any]] = None,
    reused_timing: Optional[dict[str, Any]] = None,
) -> dict:
    elapsed_ms, live_elapsed_ms = _node_elapsed_ms(row)
    event_timestamp = _node_event_timestamp(
        row,
        sensor_event_at=sensor_event_at,
        sensor_xcom_at=sensor_xcom_at,
        cache_xcom_at=cache_xcom_at,
    )
    loop_state = loop_state or {}
    try:
        loop_iteration = int(loop_state["loop_index"])
    except (KeyError, TypeError, ValueError):
        loop_iteration = None
    try:
        loop_total = int(loop_state["loop_total"])
    except (KeyError, TypeError, ValueError):
        loop_total = None
    loop_label_value = loop_state.get("loop_label")
    loop_active = _is_truthy_cache_marker(loop_state.get("loop_active"))
    quality_progress = loop_state.get("quality_progress")
    return {
        "id": row.id,
        "execution_id": row.execution_id,
        "node_run_id": row.id,
        "event_timestamp": _iso(event_timestamp),
        "updated_at": _iso(event_timestamp),
        "node_key": row.node_key,
        "node_name": row.node_name,
        "status": row.status.value if hasattr(row.status, "value") else str(row.status),
        "state_version": int(row.state_version or 0),
        "state_changed_at": _iso(row.state_changed_at),
        "sensor_state": sensor_state,
        "loop_iteration": loop_iteration,
        "loop_total": loop_total,
        "loop_label": str(loop_label_value) if loop_label_value is not None else None,
        "loop_active": loop_active,
        "quality_progress": quality_progress if isinstance(quality_progress, dict) else None,
        "visual_status": _visual_status_for_node(row.status, sensor_state=sensor_state),
        "queued_at": _iso(row.queued_at),
        "started_at": _iso(row.started_at),
        "finished_at": _iso(row.finished_at),
        "elapsed_ms": elapsed_ms,
        "live_elapsed_ms": live_elapsed_ms,
        "return_code": row.return_code,
        "error_message": row.error_message,
        "attempt": row.attempt,
        "progress_percent": _node_progress_percent(row.status, row.progress_percent),
        "sla_seconds": row.sla_seconds,
        "deadline_seconds": row.deadline_seconds,
        "sla_missed": row.sla_missed,
        "deadline_missed": row.deadline_missed,
        "cache_reused": cache_reused,
        "reused_from_node_execution_id": row.reused_from_node_execution_id,
        "reused_duration_ms": (reused_timing or {}).get("reused_duration_ms"),
        "reused_from_execution_id": (reused_timing or {}).get("reused_from_execution_id"),
    }


def _serialize_status(execution: Execution) -> dict:
    status = execution.status
    event_timestamp = (
        execution.state_changed_at
        or execution.finished_at
        or execution.started_at
        or execution.created_at
    )
    return {
        "execution_id": execution.id,
        "status": status.value if hasattr(status, "value") else str(status),
        "state_version": int(execution.state_version or 0),
        "state_changed_at": _iso(execution.state_changed_at),
        "started_at": _iso(execution.started_at),
        "finished_at": _iso(execution.finished_at),
        "error_message": execution.error_message,
        "event_timestamp": _iso(event_timestamp),
    }


async def _event_generator(
    request: Request, execution_id: int, development_user: User | None = None, *, include_logs: bool = True
) -> AsyncGenerator[dict, None]:
    # EventSourceResponse has already committed the stream response before it
    # advances this generator. Release the bounded manual-launch handoff now,
    # so the worker cannot outrun the browser's first authoritative update.
    mark_execution_stream_observer_ready(execution_id)
    # The paged console already fetched older lines. Legacy clients still get
    # the complete replay when no cursor is supplied.
    try:
        last_log_id = max(0, int(getattr(request, "query_params", {}).get("after_id", "0")))
    except (ValueError, TypeError):
        last_log_id = 0
    last_node_signature: Dict[int, str] = {}
    last_exec_signature: Optional[str] = None
    event_sequence = 0
    poll_interval = 0.15
    grace_after_terminal = 1.5  # seconds to keep polling after terminal status to flush logs

    grace_until: Optional[float] = None
    sensor_log_states: dict[str, tuple[str, datetime]] = {}
    sensor_log_states_initialized = False

    while True:
        if await request.is_disconnected() or (development_user is not None and not unlocked(development_user, request)):
            return

        db = SessionLocal()
        try:
            execution = db.get(Execution, execution_id)
            if not execution:
                yield {
                    "event": "error",
                    "data": json.dumps({"detail": "Execution not found"}),
                }
                return

            if not sensor_log_states_initialized:
                sensor_log_states = _latest_sensor_log_states(db, execution_id)
                sensor_log_states_initialized = True

            # A state-only client must also advance past plain output. Capture
            # the boundary before reading transitions so new rows stay eligible.
            state_log_boundary = last_log_id
            if not include_logs:
                state_log_boundary = db.scalar(
                    select(ExecutionLog.id).where(ExecutionLog.execution_id == execution_id)
                    .order_by(ExecutionLog.id.desc()).limit(1)
                ) or last_log_id
            log_query = (
                select(ExecutionLog)
                .where(ExecutionLog.execution_id == execution_id)
                .where(ExecutionLog.id > last_log_id)
                .order_by(ExecutionLog.id.asc())
                .limit(_LOG_BATCH_SIZE)
            )
            if not include_logs:
                log_query = log_query.where(
                    ExecutionLog.id <= state_log_boundary,
                    or_(
                        ExecutionLog.line.startswith(NODE_EVENT_LOG_PREFIX),
                        ExecutionLog.line.startswith(_SENSOR_EVENT_PREFIX),
                    ),
                )
            new_logs = db.scalars(log_query).all()
            for row in new_logs:
                last_log_id = row.id
                payload = _parse_sensor_event_line(row.line)
                if row.node_key and payload:
                    state = payload.get("sensor_state") or payload.get("status")
                    if isinstance(state, str) and state.strip():
                        sensor_log_states[row.node_key] = (state.strip(), row.timestamp)
                node_transition_payload = parse_node_event_line(row.line)
                if node_transition_payload:
                    node_transition, recovered_missed_running = _serialize_logged_node_transition(
                        db,
                        execution_id,
                        node_transition_payload,
                    )
                    if node_transition:
                        event_sequence += 1
                        yield {
                            "event": "node",
                            "data": json.dumps(
                                {**node_transition, "event_sequence": event_sequence}
                            ),
                        }
                        # When a sub-150 ms node already reached terminal state,
                        # allow the recovered running transition one browser
                        # frame before publishing the terminal DB snapshot.
                        if recovered_missed_running:
                            await asyncio.sleep(0.025)
                if include_logs:
                    event_sequence += 1
                    yield {
                        "event": "log",
                        "data": json.dumps(
                            {**_serialize_log(row), "event_sequence": event_sequence}
                        ),
                    }
            if not include_logs and len(new_logs) < _LOG_BATCH_SIZE:
                last_log_id = max(last_log_id, state_log_boundary)

            # Node status changes
            cache_reused, cache_updated_at, sensor_xcom_states, loop_xcom_states = _runtime_xcom_state(
                db, execution_id
            )
            node_rows = db.scalars(
                select(NodeExecution).where(NodeExecution.execution_id == execution_id)
            ).all()
            reused_timings = project_reused_node_timings(db, execution, node_rows, cache_reused)
            for node_exec in node_rows:
                sensor_state, sensor_event_at, sensor_xcom_at = None, None, None
                if node_exec.node_key in sensor_log_states:
                    sensor_state, sensor_event_at = sensor_log_states[node_exec.node_key]
                if node_exec.node_key in sensor_xcom_states:
                    xcom_state, sensor_xcom_at = sensor_xcom_states[node_exec.node_key]
                    sensor_state = xcom_state
                node_sig = _serialize_node(
                    node_exec,
                    cache_reused=node_exec.node_key in cache_reused,
                    sensor_state=sensor_state,
                    sensor_event_at=sensor_event_at,
                    sensor_xcom_at=sensor_xcom_at,
                    cache_xcom_at=cache_updated_at.get(node_exec.node_key),
                    loop_state=loop_xcom_states.get(node_exec.node_key),
                    reused_timing=reused_timings.get(node_exec.id),
                )
                node_sig_str = json.dumps(node_sig, sort_keys=True)
                if last_node_signature.get(node_exec.id) != node_sig_str:
                    last_node_signature[node_exec.id] = node_sig_str
                    event_sequence += 1
                    yield {
                        "event": "node",
                        "data": json.dumps({**node_sig, "event_sequence": event_sequence}),
                    }

            # Publish the aggregate lifecycle only after every node snapshot
            # from this database view. Otherwise React can briefly receive
            # `execution=success` while the final node is still `running`.
            sig = _serialize_status(execution)
            sig_str = json.dumps(sig, sort_keys=True)
            if sig_str != last_exec_signature:
                last_exec_signature = sig_str
                event_sequence += 1
                yield {
                    "event": "status",
                    "data": json.dumps({**sig, "event_sequence": event_sequence}),
                }

            terminal = execution.status in TERMINAL
        finally:
            db.close()

        if terminal and not new_logs:
            now = asyncio.get_event_loop().time()
            if grace_until is None:
                grace_until = now + grace_after_terminal
            elif now >= grace_until:
                yield {"event": "end", "data": "{}"}
                return
        elif new_logs:
            # A terminal execution may still have an arbitrarily large log
            # backlog. Start the grace window only after that backlog is fully
            # drained; otherwise the stream used to stop after a few batches.
            grace_until = None

        await asyncio.sleep(poll_interval)


@router.get("/{execution_id}/stream")
async def stream_execution(
    execution_id: int,
    request: Request,
    token: str | None = Query(default=None, description="Legacy JWT query token."),
    after_id: int = Query(default=0, ge=0),
    include_logs: bool = Query(default=True),
):
    """SSE stream of an execution. New clients authenticate with the session cookie."""
    db = SessionLocal()
    try:
        user = authenticate_request(request, db, token)
        execution = get_execution(db, execution_id, owner_id=user.id)
        if not execution:
            raise HTTPException(status_code=404, detail="Execution not found")
        workflow = db.get(Workflow, execution.workflow_id)
        if not workflow:
            raise HTTPException(status_code=404, detail="Execution not found")
        development_user = user if workflow.development_mode and settings.desktop_development_password_gate else None
    finally:
        db.close()
    return EventSourceResponse(
        _event_generator(request, execution_id, development_user, include_logs=include_logs),
        ping=15,
        # Starlette's global GZipMiddleware compresses streaming responses in
        # this runtime version and may buffer small SSE frames until the native
        # node returns. `identity` makes the middleware pass this stream through
        # byte-for-byte while every normal API/static response remains gzipped.
        headers={"Content-Encoding": "identity"},
    )
