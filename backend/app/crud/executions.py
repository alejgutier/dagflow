from __future__ import annotations

import re
from datetime import datetime
from typing import Dict, List, Literal, Optional

from sqlalchemy import case, false, func, or_, select
from sqlalchemy.orm import Session, raiseload, selectinload

from ..models.execution import Execution, ExecutionLog, ExecutionStatus, NodeExecution, NodeXCom
from ..models.workflow import Workflow
from ..models.workflow_permission import WorkflowPermission
from ..services.development_nodes import development_request_allows


ExecutionKind = Literal["manual", "manual_partial", "single_node", "schedule", "system"]


def _scope_by_owner(db: Session, stmt, owner_id: Optional[int], *, workflow_joined: bool = False):
    if not workflow_joined:
        stmt = stmt.join(Workflow, Workflow.id == Execution.workflow_id)
    if owner_id is None:
        return stmt.where(Workflow.development_mode.is_(False))
    visibility = Workflow.development_mode.is_(False)
    owned = Workflow.owner_id == owner_id
    if not development_request_allows(db, owner_id):
        owned = owned & visibility
    return (
        stmt.outerjoin(WorkflowPermission, WorkflowPermission.workflow_id == Workflow.id)
        .where(
            owned | ((WorkflowPermission.user_id == owner_id) & visibility)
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
    stmt = _scope_by_owner(db, stmt, owner_id)
    return list(db.scalars(stmt).all())


def execution_history(
    db: Session, *, owner_id: int, workflow_id: int | None, query: str,
    kind: ExecutionKind | None, status: ExecutionStatus | None, page: int, page_size: int,
    start_utc: datetime | None, end_utc: datetime | None, compact: bool = False,
):
    trigger = func.lower(Execution.trigger)
    scope = func.lower(Execution.run_config["dagflow_scope"].as_string())
    execution_kind = case(
        (scope == "run_single_node", "single_node"),
        (or_(Execution.schedule_id.is_not(None), trigger.startswith("schedule")), "schedule"),
        (or_(trigger.contains("partial"), scope.in_(("run_until_node", "run_from_node"))), "manual_partial"),
        (trigger == "manual", "manual"),
        else_="system",
    )
    candidates = select(Execution.id, Execution.status, execution_kind.label("kind")).join(Workflow)
    if workflow_id is not None:
        candidates = candidates.where(Execution.workflow_id == workflow_id)
    started_or_created = func.coalesce(Execution.started_at, Execution.created_at)
    if start_utc is not None:
        candidates = candidates.where(started_or_created >= start_utc)
    if end_utc is not None:
        candidates = candidates.where(started_or_created < end_utc)

    term = query.strip()
    exact_id = re.fullmatch(r"(?:(?:ejecuci[oó]n|execution)\s+)?#?\s*([0-9]+)", term, re.IGNORECASE)
    if exact_id:
        number = int(exact_id[1])
        id_match = Execution.id == number if number < 2**63 else false()
        candidates = candidates.where(or_(id_match, Execution.run_id == term) if term == exact_id[1] else id_match)
    elif term:
        kind_label = case(
            (execution_kind == "single_node", "solo nodo"),
            (execution_kind == "manual_partial", "manual parcial"),
            (execution_kind == "manual", "manual completo"),
            (execution_kind == "schedule", "schedule calendarización"),
            else_="sistema/api",
        )
        candidates = candidates.where(or_(
            Workflow.name.icontains(term, autoescape=True),
            Execution.run_id.icontains(term, autoescape=True),
            Execution.trigger.icontains(term, autoescape=True),
            kind_label.icontains(term, autoescape=True),
        ))

    matching = _scope_by_owner(db, candidates, owner_id, workflow_joined=True).subquery()
    grouped = db.execute(
        select(matching.c.kind, matching.c.status, func.count()).group_by(matching.c.kind, matching.c.status)
    )
    kind_counts: dict[str, int] = {}
    status_counts: dict[str, int] = {}
    total = 0
    for row_kind, row_status, count in grouped:
        kind_counts[row_kind] = kind_counts.get(row_kind, 0) + count
        status_counts[row_status.value] = status_counts.get(row_status.value, 0) + count
        if (kind is None or row_kind == kind) and (status is None or row_status == status):
            total += count

    page = min(page, max(1, (total + page_size - 1) // page_size))
    rows = []
    if total:
        ids = select(matching.c.id)
        if kind is not None:
            ids = ids.where(matching.c.kind == kind)
        if status is not None:
            ids = ids.where(matching.c.status == status)
        ids = ids.order_by(matching.c.id.desc()).offset((page - 1) * page_size).limit(page_size)
        if compact:
            stmt = select(
                Execution.id, Execution.workflow_id, Execution.schedule_id, Execution.status,
                Execution.state_version, Execution.state_changed_at, Execution.trigger, Execution.run_id,
                Execution.logical_date, Execution.parent_execution_id, Execution.root_execution_id,
                Execution.recovery_attempt, Execution.started_at, Execution.finished_at,
                Execution.error_message, Execution.created_at, scope.label("scope"),
            ).where(Execution.id.in_(ids)).order_by(Execution.id.desc())
            for row in db.execute(stmt).mappings():
                item = dict(row)
                value = item.pop("scope")
                item["run_config"] = {"dagflow_scope": value} if value else {}
                rows.append(item)
        else:
            rows = list(db.scalars(
                select(Execution).options(raiseload("*")).where(Execution.id.in_(ids)).order_by(Execution.id.desc())
            ))
    return {
        "items": rows, "total": total, "page": page, "page_size": page_size,
        "kind_counts": kind_counts, "status_counts": status_counts,
    }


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
    return list(db.execute(_scope_by_owner(db, stmt, owner_id)).mappings())


def get_execution(
    db: Session, execution_id: int, owner_id: Optional[int] = None
) -> Optional[Execution]:
    execution = db.get(Execution, execution_id)
    if execution is None:
        return None
    workflow_row = db.execute(
        select(Workflow.owner_id, Workflow.development_mode).where(Workflow.id == execution.workflow_id)
    ).first()
    if not workflow_row:
        return None
    if workflow_row.development_mode and (owner_id is None or workflow_row.owner_id != owner_id
                                          or not development_request_allows(db, owner_id)):
        return None
    if owner_id is not None and workflow_row.owner_id != owner_id:
        allowed = db.scalar(
            select(WorkflowPermission.id)
            .where(WorkflowPermission.workflow_id == execution.workflow_id)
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
    stmt = _scope_by_owner(db, stmt, owner_id)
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
    limit: Optional[int] = None,
) -> List[NodeXCom]:
    stmt = (
        select(NodeXCom)
        .where(NodeXCom.execution_id == execution_id)
        .order_by(NodeXCom.node_key.asc(), NodeXCom.key.asc())
    )
    if node_key:
        stmt = stmt.where(NodeXCom.node_key == node_key)
    if limit is not None:
        stmt = stmt.limit(limit)
    return list(db.scalars(stmt).all())


def execution_count_per_workflow(
    db: Session, owner_id: Optional[int] = None
) -> Dict[int, int]:
    stmt = select(Execution.workflow_id, func.count(Execution.id)).group_by(
        Execution.workflow_id
    )
    if owner_id is not None:
        stmt = _scope_by_owner(db, stmt, owner_id)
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
        stmt = _scope_by_owner(db, stmt, owner_id)
    return {ex.workflow_id: ex for ex in db.scalars(stmt).all()}


def status_counts(db: Session, owner_id: Optional[int] = None) -> Dict[str, int]:
    stmt = select(Execution.status, func.count(Execution.id)).group_by(Execution.status)
    if owner_id is not None:
        stmt = _scope_by_owner(db, stmt, owner_id)
    rows = db.execute(stmt).all()
    return {
        status.value if hasattr(status, "value") else str(status): count
        for status, count in rows
    }
