from __future__ import annotations

from typing import Dict, List, Optional

from sqlalchemy import select, func
from sqlalchemy.orm import Session, selectinload

from ..models.execution import Execution, ExecutionLog, ExecutionStatus, NodeExecution, NodeXCom
from ..models.workflow import Workflow
from ..models.workflow_permission import WorkflowPermission


def _scope_by_owner(stmt, owner_id: Optional[int]):
    if owner_id is None:
        return stmt
    return (
        stmt.join(Workflow, Workflow.id == Execution.workflow_id)
        .outerjoin(WorkflowPermission, WorkflowPermission.workflow_id == Workflow.id)
        .where(
            (Workflow.owner_id == owner_id)
            | (WorkflowPermission.user_id == owner_id)
        )
        .distinct()
    )


def list_executions(
    db: Session,
    workflow_id: Optional[int] = None,
    limit: int = 100,
    owner_id: Optional[int] = None,
) -> List[Execution]:
    stmt = select(Execution).order_by(Execution.id.desc()).limit(limit)
    if workflow_id is not None:
        stmt = stmt.where(Execution.workflow_id == workflow_id)
    stmt = _scope_by_owner(stmt, owner_id)
    return list(db.scalars(stmt).all())


def list_canvas_execution_history(
    db: Session, *, workflow_id: int, limit: int, before_id: Optional[int], owner_id: int,
):
    stmt = (
        select(Execution.id, Execution.created_at, Execution.started_at)
        .where(Execution.workflow_id == workflow_id)
        .order_by(Execution.id.desc())
        .limit(limit)
    )
    if before_id is not None:
        stmt = stmt.where(Execution.id < before_id)
    return list(db.execute(_scope_by_owner(stmt, owner_id)).mappings())


def get_execution(
    db: Session, execution_id: int, owner_id: Optional[int] = None
) -> Optional[Execution]:
    execution = db.get(Execution, execution_id)
    if execution is None:
        return None
    if owner_id is not None:
        workflow_row = db.execute(
            select(Workflow.id, Workflow.owner_id).where(Workflow.id == execution.workflow_id)
        ).first()
        if not workflow_row:
            return None
        workflow_id, workflow_owner_id = workflow_row
        if workflow_owner_id != owner_id:
            allowed = db.scalar(
                select(WorkflowPermission.id)
                .where(WorkflowPermission.workflow_id == workflow_id)
                .where(WorkflowPermission.user_id == owner_id)
            )
            if not allowed:
                return None
    return execution


def latest_execution_for_node(
    db: Session,
    *,
    workflow_id: int,
    node_key: str,
    owner_id: Optional[int] = None,
) -> Optional[Execution]:
    """Return the newest execution containing ``node_key`` in one query."""
    stmt = (
        select(Execution)
        .join(NodeExecution, NodeExecution.execution_id == Execution.id)
        .where(Execution.workflow_id == workflow_id)
        .where(NodeExecution.node_key == node_key)
        .options(selectinload(Execution.node_executions))
        .order_by(Execution.id.desc())
        .limit(1)
    )
    stmt = _scope_by_owner(stmt, owner_id)
    return db.scalars(stmt).first()


def list_logs(
    db: Session,
    execution_id: int,
    after_id: int = 0,
    limit: int = 1000,
    node_key: Optional[str] = None,
) -> List[ExecutionLog]:
    stmt = (
        select(ExecutionLog)
        .where(ExecutionLog.execution_id == execution_id)
        .where(ExecutionLog.id > after_id)
        .order_by(ExecutionLog.id.asc())
        .limit(limit)
    )
    if node_key:
        stmt = stmt.where(ExecutionLog.node_key == node_key)
    return list(db.scalars(stmt).all())


def list_xcoms(
    db: Session,
    execution_id: int,
    node_key: Optional[str] = None,
) -> List[NodeXCom]:
    stmt = (
        select(NodeXCom)
        .where(NodeXCom.execution_id == execution_id)
        .order_by(NodeXCom.node_key.asc(), NodeXCom.key.asc())
    )
    if node_key:
        stmt = stmt.where(NodeXCom.node_key == node_key)
    return list(db.scalars(stmt).all())


def execution_count_per_workflow(
    db: Session, owner_id: Optional[int] = None
) -> Dict[int, int]:
    stmt = select(Execution.workflow_id, func.count(Execution.id)).group_by(
        Execution.workflow_id
    )
    if owner_id is not None:
        stmt = _scope_by_owner(stmt, owner_id)
    rows = db.execute(stmt).all()
    return {wf_id: count for wf_id, count in rows}


def last_execution_per_workflow(
    db: Session, owner_id: Optional[int] = None
) -> Dict[int, Execution]:
    """Returns the most recent execution for each workflow."""
    subq = (
        select(
            Execution.workflow_id,
            func.max(Execution.id).label("max_id"),
        )
        .group_by(Execution.workflow_id)
        .subquery()
    )
    stmt = select(Execution).join(subq, Execution.id == subq.c.max_id)
    if owner_id is not None:
        stmt = _scope_by_owner(stmt, owner_id)
    return {ex.workflow_id: ex for ex in db.scalars(stmt).all()}


def status_counts(db: Session, owner_id: Optional[int] = None) -> Dict[str, int]:
    stmt = select(Execution.status, func.count(Execution.id)).group_by(Execution.status)
    if owner_id is not None:
        stmt = _scope_by_owner(stmt, owner_id)
    rows = db.execute(stmt).all()
    return {
        status.value if hasattr(status, "value") else str(status): count
        for status, count in rows
    }
