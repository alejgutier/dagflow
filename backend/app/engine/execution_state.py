"""Canonical lifecycle contract for workflow and node executions.

This module is the *only* place allowed to mutate a persisted execution
``status``.  ``state_version`` is a durable, monotonic ordering token: HTTP
polling, SSE and historical reads may arrive out of order, but a consumer can
always keep the row with the greatest version.

Sensor details (waiting/checking/matched), retry labels and recovery labels are
presentation metadata.  They never replace the canonical lifecycle below.
"""
from __future__ import annotations

from datetime import datetime
from typing import Any, Optional, Union

from ..models.execution import Execution, ExecutionStatus, NodeExecution


EXECUTION_ACTIVE_STATUSES = {
    ExecutionStatus.QUEUED,
    ExecutionStatus.RUNNING,
    ExecutionStatus.PAUSED,
}
EXECUTION_TERMINAL_STATUSES = {
    ExecutionStatus.SUCCESS,
    ExecutionStatus.FAILED,
    ExecutionStatus.CANCELLED,
}
EXECUTION_VALID_TRANSITIONS: dict[ExecutionStatus, set[ExecutionStatus]] = {
    ExecutionStatus.PENDING: {
        ExecutionStatus.RUNNING,
        # Cancellation before claim is the only legal terminal shortcut: no
        # work was executed, so fabricating RUNNING would be misleading.
        ExecutionStatus.CANCELLED,
    },
    # Read compatibility for rows created by older versions. New code never
    # writes QUEUED as a canonical execution lifecycle state.
    ExecutionStatus.QUEUED: {
        ExecutionStatus.RUNNING,
        ExecutionStatus.CANCELLED,
    },
    ExecutionStatus.RUNNING: EXECUTION_TERMINAL_STATUSES | {ExecutionStatus.PAUSED},
    ExecutionStatus.SUCCESS: set(),
    ExecutionStatus.FAILED: set(),
    ExecutionStatus.CANCELLED: set(),
    # PAUSED is a durable orchestration state used by human approval gates.
    # External workers return it to PENDING; the embedded dispatcher resumes
    # it directly as RUNNING.
    ExecutionStatus.PAUSED: {
        ExecutionStatus.PENDING,
        ExecutionStatus.RUNNING,
        ExecutionStatus.CANCELLED,
    },
    # SKIPPED remains node-only.
    ExecutionStatus.SKIPPED: set(),
}

NODE_ACTIVE_STATUSES = {
    ExecutionStatus.QUEUED,
    ExecutionStatus.RUNNING,
    ExecutionStatus.PAUSED,
}
NODE_TERMINAL_STATUSES = {
    ExecutionStatus.SUCCESS,
    ExecutionStatus.FAILED,
    ExecutionStatus.CANCELLED,
    # A branch that was not selected is a valid terminal outcome, not a
    # temporary visual state.
    ExecutionStatus.SKIPPED,
}
NODE_VALID_TRANSITIONS: dict[ExecutionStatus, set[ExecutionStatus]] = {
    ExecutionStatus.PENDING: {
        ExecutionStatus.RUNNING,
        # A node may be cancelled or excluded without ever executing.
        ExecutionStatus.CANCELLED,
        ExecutionStatus.SKIPPED,
    },
    # Legacy compatibility only; queue placement belongs to dispatch metadata.
    ExecutionStatus.QUEUED: {
        ExecutionStatus.RUNNING,
        ExecutionStatus.CANCELLED,
        ExecutionStatus.SKIPPED,
    },
    ExecutionStatus.RUNNING: {
        ExecutionStatus.SUCCESS,
        ExecutionStatus.FAILED,
        ExecutionStatus.CANCELLED,
        ExecutionStatus.SKIPPED,
        ExecutionStatus.PAUSED,
    },
    ExecutionStatus.PAUSED: {
        ExecutionStatus.RUNNING,
        ExecutionStatus.CANCELLED,
        ExecutionStatus.SKIPPED,
    },
    ExecutionStatus.SUCCESS: set(),
    ExecutionStatus.FAILED: set(),
    ExecutionStatus.CANCELLED: set(),
    ExecutionStatus.SKIPPED: set(),
}


class InvalidExecutionTransition(RuntimeError):
    """Raised when code attempts to move an execution through an invalid edge."""


class InvalidNodeExecutionTransition(RuntimeError):
    """Raised when code attempts to move a node through an invalid state edge."""


_UNSET = object()


ExecutionRecord = Union[Execution, NodeExecution]


def _advance_version(record: ExecutionRecord, *, now: datetime) -> None:
    record.state_version = int(getattr(record, "state_version", 0) or 0) + 1
    record.state_changed_at = now


def _assign(record: ExecutionRecord, attribute: str, value: Any) -> bool:
    """Assign a persisted lifecycle field and report whether its value changed."""
    if getattr(record, attribute, None) == value:
        return False
    setattr(record, attribute, value)
    return True


def _finish_change(
    record: ExecutionRecord,
    *,
    changed: bool,
    now: datetime,
) -> bool:
    if changed:
        _advance_version(record, now=now)
    return changed


def transition_execution(
    execution: Execution,
    next_status: ExecutionStatus,
    *,
    allow_same: bool = False,
    reason: Optional[str] = None,
    error_message: Any = _UNSET,
    started_at: Any = _UNSET,
    finished_at: Any = _UNSET,
    now: Optional[datetime] = None,
) -> bool:
    """Apply one validated workflow transition.

    Returns ``True`` whenever the durable snapshot changed. Exact duplicate
    notifications are idempotent; same-state notifications that carry newer
    lifecycle metadata advance ``state_version`` exactly once.
    """
    current = execution.status or ExecutionStatus.PENDING
    changed_at = now or datetime.utcnow()
    same_status = current == next_status
    if same_status and not allow_same:
        raise InvalidExecutionTransition(
            reason or f"Execution #{execution.id} is already {next_status.value}."
        )
    if not same_status and next_status not in EXECUTION_VALID_TRANSITIONS.get(current, set()):
        raise InvalidExecutionTransition(
            reason
            or f"Invalid execution transition for #{execution.id}: {current.value} -> {next_status.value}."
        )

    changed = _assign(execution, "status", next_status)
    resolved_started_at = started_at
    if resolved_started_at is _UNSET and next_status == ExecutionStatus.RUNNING and execution.started_at is None:
        resolved_started_at = changed_at
    if resolved_started_at is not _UNSET:
        changed = _assign(execution, "started_at", resolved_started_at) or changed

    resolved_finished_at = finished_at
    if (
        resolved_finished_at is _UNSET
        and next_status in EXECUTION_TERMINAL_STATUSES
        and execution.finished_at is None
    ):
        resolved_finished_at = changed_at
    if resolved_finished_at is not _UNSET:
        changed = _assign(execution, "finished_at", resolved_finished_at) or changed

    resolved_error = error_message
    if resolved_error is _UNSET and next_status == ExecutionStatus.SUCCESS:
        resolved_error = None
    if resolved_error is not _UNSET:
        changed = _assign(execution, "error_message", resolved_error) or changed
    return _finish_change(execution, changed=changed, now=changed_at)


def transition_node_execution(
    node_execution: NodeExecution,
    next_status: ExecutionStatus,
    *,
    allow_same: bool = False,
    reason: Optional[str] = None,
    return_code: Any = _UNSET,
    error_message: Any = _UNSET,
    progress_percent: Any = _UNSET,
    attempt: Any = _UNSET,
    queued_at: Any = _UNSET,
    started_at: Any = _UNSET,
    finished_at: Any = _UNSET,
    now: Optional[datetime] = None,
) -> bool:
    """Apply one validated node transition and advance its durable version."""
    current = node_execution.status or ExecutionStatus.PENDING
    changed_at = now or datetime.utcnow()
    same_status = current == next_status
    if same_status and not allow_same:
        raise InvalidNodeExecutionTransition(
            reason
            or f"Node '{node_execution.node_key}' is already {next_status.value}; duplicate transition rejected."
        )
    if not same_status and next_status not in NODE_VALID_TRANSITIONS.get(current, set()):
        raise InvalidNodeExecutionTransition(
            reason
            or (
                f"Invalid node execution transition for '{node_execution.node_key}': "
                f"{current.value} -> {next_status.value}."
            )
        )

    current_attempt = max(1, int(node_execution.attempt or 1))
    attempt_advanced = False
    if attempt is not _UNSET:
        normalized_attempt = max(1, int(attempt))
        if normalized_attempt < current_attempt:
            raise InvalidNodeExecutionTransition(
                f"Attempt for node '{node_execution.node_key}' cannot decrease "
                f"from {current_attempt} to {normalized_attempt}."
            )
        attempt_advanced = normalized_attempt > current_attempt
        attempt = normalized_attempt

    changed = _assign(node_execution, "status", next_status)
    resolved_queued_at = queued_at
    if resolved_queued_at is _UNSET and next_status == ExecutionStatus.QUEUED and node_execution.queued_at is None:
        resolved_queued_at = changed_at
    resolved_started_at = started_at
    if resolved_started_at is _UNSET and next_status == ExecutionStatus.RUNNING and node_execution.started_at is None:
        resolved_started_at = changed_at
    resolved_finished_at = finished_at
    if (
        resolved_finished_at is _UNSET
        and next_status in NODE_TERMINAL_STATUSES
        and node_execution.finished_at is None
    ):
        resolved_finished_at = changed_at

    for attribute, value in (
        ("attempt", attempt),
        ("queued_at", resolved_queued_at),
        ("started_at", resolved_started_at),
        ("finished_at", resolved_finished_at),
    ):
        if value is not _UNSET:
            changed = _assign(node_execution, attribute, value) or changed

    changed = _patch_node_result(
        node_execution,
        next_status=next_status,
        return_code=return_code,
        error_message=error_message,
        progress_percent=progress_percent,
        allow_progress_reset=attempt_advanced,
    ) or changed
    if next_status in {ExecutionStatus.SUCCESS, ExecutionStatus.SKIPPED}:
        changed = _assign(node_execution, "progress_percent", 100) or changed
    if next_status == ExecutionStatus.SUCCESS:
        if error_message is _UNSET:
            changed = _assign(node_execution, "error_message", None) or changed
    return _finish_change(node_execution, changed=changed, now=changed_at)


def _patch_node_result(
    node_execution: NodeExecution,
    *,
    next_status: ExecutionStatus,
    return_code: Any,
    error_message: Any,
    progress_percent: Any,
    allow_progress_reset: bool,
) -> bool:
    changed = False
    if return_code is not _UNSET:
        changed = _assign(node_execution, "return_code", return_code) or changed
    if error_message is not _UNSET:
        changed = _assign(node_execution, "error_message", error_message) or changed
    if progress_percent is not _UNSET:
        upper_bound = 100 if next_status in NODE_TERMINAL_STATUSES else 99
        normalized_progress = max(0, min(upper_bound, int(progress_percent)))
        if not allow_progress_reset:
            normalized_progress = max(
                int(node_execution.progress_percent or 0),
                normalized_progress,
            )
        changed = _assign(node_execution, "progress_percent", normalized_progress) or changed
    return changed


def update_node_execution_progress(
    node_execution: NodeExecution,
    progress_percent: int,
    *,
    now: Optional[datetime] = None,
) -> bool:
    """Persist monotonic progress without allowing stale events to revive a node."""
    current_status = node_execution.status or ExecutionStatus.PENDING
    if current_status in NODE_TERMINAL_STATUSES:
        return False
    normalized = max(0, min(99, int(progress_percent)))
    normalized = max(int(node_execution.progress_percent or 0), normalized)
    if not _assign(node_execution, "progress_percent", normalized):
        return False
    _advance_version(node_execution, now=now or datetime.utcnow())
    return True


def reset_node_execution_attempt(
    node_execution: NodeExecution,
    *,
    now: Optional[datetime] = None,
) -> None:
    """Open a new attempt on an existing row (used only by loop iterations).

    A terminal row never silently regresses.  The attempt and state version
    advance together, so consumers can intentionally replace the previous
    terminal snapshot with this new pending attempt. Dispatch/queue placement is
    transport metadata and is not a lifecycle state for a node attempt.
    """
    current = node_execution.status or ExecutionStatus.PENDING
    if current not in NODE_TERMINAL_STATUSES:
        raise InvalidNodeExecutionTransition(
            f"Cannot reset active node '{node_execution.node_key}' from {current.value}."
        )
    changed_at = now or datetime.utcnow()
    node_execution.attempt = int(node_execution.attempt or 1) + 1
    node_execution.status = ExecutionStatus.PENDING
    _advance_version(node_execution, now=changed_at)
    node_execution.queued_at = changed_at
    node_execution.started_at = None
    node_execution.finished_at = None
    node_execution.return_code = None
    node_execution.error_message = None
    node_execution.progress_percent = 0
    node_execution.sla_missed = False
    node_execution.deadline_missed = False
