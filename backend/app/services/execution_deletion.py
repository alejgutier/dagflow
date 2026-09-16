"""Safe, transactional deletion of terminal execution history."""
from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.orm import Session

from ..engine.execution_state import NODE_TERMINAL_STATUSES
from ..models.execution import Execution, ExecutionLog, NodeExecution, NodeXCom
from ..models.execution_platform import ExecutionCapsule, ExecutionLease
from ..models.execution_recovery import ExecutionRecovery
from ..models.python_operation_execution import PythonOperationExecution
from ..models.runtime_lock import RuntimeLock
from ..models.approval_request import ApprovalRequest

_ACTIVE_RECOVERY_STATUSES = {"scheduled", "dispatching", "running"}


class ExecutionDeletionConflict(RuntimeError):
    """Raised when deleting an execution would damage active or newer history."""


@dataclass(frozen=True)
class ExecutionDeletionResult:
    execution_id: int
    workflow_id: int
    node_executions_deleted: int
    logs_deleted: int
    xcoms_deleted: int


@dataclass(frozen=True)
class ExecutionBulkDeletionResult:
    deleted_ids: tuple[int, ...]
    workflow_ids: tuple[int, ...]
    node_executions_deleted: int
    logs_deleted: int
    xcoms_deleted: int


def _row_count(db: Session, model, condition) -> int:
    return int(db.scalar(select(func.count()).select_from(model).where(condition)) or 0)


def delete_terminal_execution(
    db: Session,
    execution_id: int,
) -> ExecutionDeletionResult | None:
    """Delete one terminal execution and its private records.

    Newer recovery descendants must be removed first. This preserves their
    lineage and operation checkpoints instead of silently detaching them when
    an older attempt is deleted.
    """
    execution = db.scalar(
        select(Execution)
        .where(Execution.id == execution_id)
        .with_for_update()
    )
    if execution is None:
        return None
    if execution.status not in NODE_TERMINAL_STATUSES:
        raise ExecutionDeletionConflict(
            "Solo se pueden eliminar ejecuciones finalizadas. Cancela o espera a que termine la ejecución."
        )

    descendant_id = db.scalar(
        select(Execution.id)
        .where(Execution.id != execution_id)
        .where(
            or_(
                Execution.parent_execution_id == execution_id,
                Execution.root_execution_id == execution_id,
            )
        )
        .order_by(Execution.id.desc())
        .limit(1)
    )
    if descendant_id is not None:
        raise ExecutionDeletionConflict(
            f"La ejecución #{execution_id} tiene intentos de recuperación posteriores. "
            f"Elimina primero la ejecución más reciente (por ejemplo, #{descendant_id})."
        )

    active_recovery_id = db.scalar(
        select(ExecutionRecovery.id)
        .where(
            or_(
                ExecutionRecovery.root_execution_id == execution_id,
                ExecutionRecovery.source_execution_id == execution_id,
                ExecutionRecovery.child_execution_id == execution_id,
            )
        )
        .where(ExecutionRecovery.status.in_(_ACTIVE_RECOVERY_STATUSES))
        .limit(1)
    )
    if active_recovery_id is not None:
        raise ExecutionDeletionConflict(
            "Esta ejecución tiene una recuperación activa o programada. Cancélala antes de eliminarla."
        )

    workflow_id = int(execution.workflow_id)
    node_executions_deleted = _row_count(
        db,
        NodeExecution,
        NodeExecution.execution_id == execution_id,
    )
    logs_deleted = _row_count(
        db,
        ExecutionLog,
        ExecutionLog.execution_id == execution_id,
    )
    xcoms_deleted = _row_count(
        db,
        NodeXCom,
        NodeXCom.execution_id == execution_id,
    )

    target_node_execution_ids = select(NodeExecution.id).where(
        NodeExecution.execution_id == execution_id
    )
    db.execute(
        update(NodeExecution)
        .where(NodeExecution.reused_from_node_execution_id.in_(target_node_execution_ids))
        .values(reused_from_node_execution_id=None)
    )
    db.execute(
        update(RuntimeLock)
        .where(RuntimeLock.execution_id == execution_id)
        .values(execution_id=None)
    )
    db.execute(
        update(ExecutionRecovery)
        .where(ExecutionRecovery.child_execution_id == execution_id)
        .values(child_execution_id=None)
    )

    db.execute(
        delete(ExecutionRecovery).where(
            or_(
                ExecutionRecovery.root_execution_id == execution_id,
                ExecutionRecovery.source_execution_id == execution_id,
            )
        )
    )
    db.execute(
        delete(PythonOperationExecution).where(
            or_(
                PythonOperationExecution.execution_id == execution_id,
                PythonOperationExecution.root_execution_id == execution_id,
            )
        )
    )
    db.execute(delete(ExecutionLease).where(ExecutionLease.execution_id == execution_id))
    db.execute(delete(ExecutionCapsule).where(ExecutionCapsule.execution_id == execution_id))
    db.execute(delete(ApprovalRequest).where(ApprovalRequest.execution_id == execution_id))
    db.execute(delete(NodeXCom).where(NodeXCom.execution_id == execution_id))
    db.execute(delete(ExecutionLog).where(ExecutionLog.execution_id == execution_id))
    db.execute(delete(NodeExecution).where(NodeExecution.execution_id == execution_id))
    db.execute(delete(Execution).where(Execution.id == execution_id))

    return ExecutionDeletionResult(
        execution_id=execution_id,
        workflow_id=workflow_id,
        node_executions_deleted=node_executions_deleted,
        logs_deleted=logs_deleted,
        xcoms_deleted=xcoms_deleted,
    )


def delete_terminal_executions(
    db: Session,
    execution_ids: list[int],
) -> ExecutionBulkDeletionResult:
    """Delete a group of terminal executions atomically.

    Recovery descendants are deleted before their ancestors. The caller owns
    the transaction, so any conflict rolls the complete selection back.
    """
    requested_ids = tuple(dict.fromkeys(int(value) for value in execution_ids if int(value) > 0))
    if not requested_ids:
        raise ExecutionDeletionConflict("Selecciona al menos una ejecución válida.")

    executions = list(
        db.scalars(
            select(Execution)
            .where(Execution.id.in_(requested_ids))
            .with_for_update()
        ).all()
    )
    execution_by_id = {int(execution.id): execution for execution in executions}
    missing_ids = [execution_id for execution_id in requested_ids if execution_id not in execution_by_id]
    if missing_ids:
        missing_label = ", ".join(f"#{execution_id}" for execution_id in missing_ids[:5])
        raise ExecutionDeletionConflict(
            f"No se encontraron todas las ejecuciones seleccionadas ({missing_label}). Actualiza el historial."
        )

    remaining = set(requested_ids)
    ordered_ids: list[int] = []
    while remaining:
        leaves = [
            execution_id
            for execution_id in remaining
            if not any(
                other_id != execution_id
                and (
                    execution_by_id[other_id].parent_execution_id == execution_id
                    or execution_by_id[other_id].root_execution_id == execution_id
                )
                for other_id in remaining
            )
        ]
        if not leaves:
            raise ExecutionDeletionConflict(
                "La selección contiene un linaje de recuperación inválido y no puede eliminarse de forma segura."
            )
        next_id = max(leaves)
        ordered_ids.append(next_id)
        remaining.remove(next_id)

    results: list[ExecutionDeletionResult] = []
    for execution_id in ordered_ids:
        result = delete_terminal_execution(db, execution_id)
        if result is None:
            raise ExecutionDeletionConflict(
                f"La ejecución #{execution_id} cambió mientras se procesaba la eliminación."
            )
        results.append(result)

    return ExecutionBulkDeletionResult(
        deleted_ids=tuple(requested_ids),
        workflow_ids=tuple(sorted({result.workflow_id for result in results})),
        node_executions_deleted=sum(result.node_executions_deleted for result in results),
        logs_deleted=sum(result.logs_deleted for result in results),
        xcoms_deleted=sum(result.xcoms_deleted for result in results),
    )
