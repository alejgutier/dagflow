"""Durable human approval gates and timeout coordination."""
from __future__ import annotations

import logging
import threading
from datetime import datetime, timedelta
from typing import Any, Mapping

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import SessionLocal
from ..engine.execution_state import transition_node_execution
from ..models.approval_request import ApprovalRequest
from ..models.execution import Execution, ExecutionLog, ExecutionStatus, NodeExecution
from ..models.node import Node
from ..models.user import User
from .xcom import upsert_node_xcom

logger = logging.getLogger(__name__)

APPROVAL_PENDING = "pending"
APPROVAL_APPROVED = "approved"
APPROVAL_REJECTED = "rejected"
APPROVAL_TIMED_OUT = "timed_out"


def _bounded_int(value: Any, default: int, *, minimum: int, maximum: int) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        parsed = default
    return max(minimum, min(maximum, parsed))


def _allowed_roles(config: Mapping[str, Any]) -> list[str]:
    raw = config.get("allowed_roles") or []
    if isinstance(raw, str):
        raw = raw.replace(";", ",").split(",")
    if not isinstance(raw, (list, tuple, set)):
        return []
    return list(
        dict.fromkeys(
            str(role).strip().lower()
            for role in raw
            if str(role).strip()
        )
    )[:25]


def create_approval_request(
    db: Session,
    *,
    execution_id: int,
    node: Node,
) -> ApprovalRequest:
    """Create the single durable request owned by an execution/node pair."""
    existing = db.scalar(
        select(ApprovalRequest)
        .where(ApprovalRequest.execution_id == execution_id)
        .where(ApprovalRequest.node_key == node.node_key)
    )
    if existing is not None:
        return existing

    config = dict(node.config or {})
    timeout_minutes = _bounded_int(
        config.get("timeout_minutes"),
        0,
        minimum=0,
        maximum=525_600,
    )
    requested_at = datetime.utcnow()
    title = str(config.get("title") or node.name or "Aprobación requerida").strip()
    message = str(config.get("message") or "").strip() or None
    request = ApprovalRequest(
        execution_id=execution_id,
        node_key=node.node_key,
        node_name=node.name,
        title=title[:255],
        message=message,
        status=APPROVAL_PENDING,
        required_comment=config.get("required_comment") is True,
        timeout_action="approve"
        if str(config.get("timeout_action") or "reject").strip().lower() == "approve"
        else "reject",
        allowed_roles=_allowed_roles(config),
        requested_at=requested_at,
        expires_at=(requested_at + timedelta(minutes=timeout_minutes)) if timeout_minutes else None,
        created_at=requested_at,
        updated_at=requested_at,
    )
    db.add(request)
    db.flush()
    return request


def user_can_decide(request: ApprovalRequest, user: User) -> bool:
    if user.is_superuser:
        return True
    allowed_roles = {str(role).strip().lower() for role in (request.allowed_roles or []) if str(role).strip()}
    return not allowed_roles or str(user.role or "user").strip().lower() in allowed_roles


def _decision_actor_name(user: User | None) -> str:
    if user is None:
        return "Dagflow (timeout)"
    return str(user.full_name or user.username or user.email or f"Usuario {user.id}").strip()


def _finalize_request(
    db: Session,
    request: ApprovalRequest,
    *,
    status: str,
    approved: bool,
    user: User | None,
    comment: str | None,
    now: datetime,
) -> None:
    node_execution = db.scalar(
        select(NodeExecution)
        .where(NodeExecution.execution_id == request.execution_id)
        .where(NodeExecution.node_key == request.node_key)
    )
    if node_execution is None:
        raise ValueError("La ejecución del nodo de aprobación ya no existe.")
    if node_execution.status != ExecutionStatus.PAUSED:
        raise ValueError("El nodo de aprobación ya no está esperando una decisión.")

    request.status = status
    request.decided_at = now
    request.decided_by_user_id = int(user.id) if user is not None else None
    request.decided_by_name = _decision_actor_name(user)
    request.decision_comment = comment
    request.updated_at = now

    transition_node_execution(
        node_execution,
        ExecutionStatus.RUNNING,
        allow_same=True,
        now=now,
    )
    transition_node_execution(
        node_execution,
        ExecutionStatus.SUCCESS if approved else ExecutionStatus.FAILED,
        return_code=0 if approved else 1,
        error_message=None,
        progress_percent=100,
        finished_at=now,
        now=now,
    )
    outputs = {
        "approval_status": status,
        "approved": approved,
        "approver": request.decided_by_name,
        "comment": comment or "",
        "decided_at": now.isoformat(),
    }
    for key, value in outputs.items():
        upsert_node_xcom(
            db,
            execution_id=request.execution_id,
            node_key=request.node_key,
            key=key,
            value=value,
        )
    action = "aprobada" if approved else "rechazada"
    if status == APPROVAL_TIMED_OUT:
        action = f"vencida; política aplicada: {'aprobar' if approved else 'rechazar'}"
    db.add(
        ExecutionLog(
            execution_id=request.execution_id,
            node_key=request.node_key,
            stream="system",
            line=f"[dagflow] Solicitud de aprobación {action} por {request.decided_by_name}.",
        )
    )


def decide_approval_request(
    db: Session,
    request: ApprovalRequest,
    *,
    decision: str,
    comment: str | None,
    user: User,
) -> ApprovalRequest:
    """Apply an explicit user decision. The caller commits and resumes."""
    if request.status != APPROVAL_PENDING:
        raise ValueError("Esta solicitud de aprobación ya fue resuelta.")
    if not user_can_decide(request, user):
        raise PermissionError("Tu rol no está autorizado para resolver esta aprobación.")

    now = datetime.utcnow()
    if request.expires_at is not None and request.expires_at <= now:
        raise TimeoutError("La solicitud venció antes de recibir la decisión.")
    clean_comment = str(comment or "").strip() or None
    if request.required_comment and not clean_comment:
        raise ValueError("Debes escribir un comentario para resolver esta aprobación.")
    normalized = str(decision or "").strip().lower()
    if normalized not in {"approve", "reject"}:
        raise ValueError("La decisión debe ser approve o reject.")
    approved = normalized == "approve"
    _finalize_request(
        db,
        request,
        status=APPROVAL_APPROVED if approved else APPROVAL_REJECTED,
        approved=approved,
        user=user,
        comment=clean_comment,
        now=now,
    )
    return request


def expire_due_approval_requests() -> set[int]:
    """Resolve expired gates and return executions that can be resumed."""
    now = datetime.utcnow()
    resumed_execution_ids: set[int] = set()
    db = SessionLocal()
    try:
        requests = db.scalars(
            select(ApprovalRequest)
            .where(ApprovalRequest.status == APPROVAL_PENDING)
            .where(ApprovalRequest.expires_at.is_not(None))
            .where(ApprovalRequest.expires_at <= now)
            .order_by(ApprovalRequest.expires_at, ApprovalRequest.id)
        ).all()
        for request in requests:
            approved = request.timeout_action == "approve"
            try:
                _finalize_request(
                    db,
                    request,
                    status=APPROVAL_TIMED_OUT,
                    approved=approved,
                    user=None,
                    comment="Tiempo de aprobación agotado.",
                    now=now,
                )
                db.commit()
                resumed_execution_ids.add(int(request.execution_id))
            except ValueError:
                db.rollback()
                continue
    except Exception:
        db.rollback()
        logger.exception("Could not expire human approval requests")
        return set()
    finally:
        db.close()
    return resumed_execution_ids


def resumable_approval_execution_ids() -> set[int]:
    """Find paused approval runs whose last pending decision is already resolved."""
    db = SessionLocal()
    try:
        execution_ids = set(
            int(value)
            for value in db.scalars(
                select(ApprovalRequest.execution_id)
                .join(Execution, Execution.id == ApprovalRequest.execution_id)
                .where(Execution.status == ExecutionStatus.PAUSED)
                .distinct()
            ).all()
        )
        if not execution_ids:
            return set()
        still_pending = set(
            int(value)
            for value in db.scalars(
                select(ApprovalRequest.execution_id)
                .where(ApprovalRequest.execution_id.in_(execution_ids))
                .where(ApprovalRequest.status == APPROVAL_PENDING)
                .distinct()
            ).all()
        )
        return execution_ids - still_pending
    finally:
        db.close()


class HumanApprovalCoordinator:
    def __init__(self, poll_seconds: float = 5.0) -> None:
        self.poll_seconds = max(1.0, float(poll_seconds))
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(
            target=self._loop,
            name="dagflow-human-approval-coordinator",
            daemon=True,
        )
        self._thread.start()

    def shutdown(self) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=5)
        self._thread = None

    def _loop(self) -> None:
        while not self._stop.is_set():
            execution_ids = expire_due_approval_requests() | resumable_approval_execution_ids()
            if execution_ids:
                from ..engine.runner import resume_paused_approval_execution

                for execution_id in sorted(execution_ids):
                    try:
                        resume_paused_approval_execution(execution_id)
                    except Exception:
                        logger.exception(
                            "Could not resume execution #%s after approval timeout",
                            execution_id,
                        )
            self._stop.wait(self.poll_seconds)


human_approval_coordinator = HumanApprovalCoordinator()
