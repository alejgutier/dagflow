from __future__ import annotations

from datetime import datetime, timedelta

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from sqlalchemy import distinct, func, nullslast, or_, select

from ..auth import get_current_user
from ..config import settings
from ..crud import executions as crud_executions
from ..crud import projects as crud_projects
from ..crud import workflows as crud_workflows
from ..database import get_db
from ..models.execution import Execution, ExecutionStatus
from ..models.integration_connection import IntegrationConnection
from ..models.workflow import Workflow
from ..models.workflow_permission import WorkflowPermission
from ..models.schedule import Schedule
from ..models.project import Project
from ..models.user import User
from ..schemas.execution import ExecutionRead
from ..schemas.project import ProjectRead
from ..schemas.workflow import WorkflowRead

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])


@router.get("/summary")
def dashboard_summary(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Aggregate metrics for the home page (scoped to the current user)."""
    owner_scope = None if user.is_superuser else user.id
    workflows_count = len(crud_workflows.list_workflows(db, owner_id=owner_scope))
    active_schedules_stmt = select(func.count(Schedule.id)).where(Schedule.is_active.is_(True))
    mesh_schedules_stmt = select(func.count(Schedule.id)).where(
        Schedule.is_active.is_(True),
        Schedule.execution_mode == "mesh",
    )
    projects_stmt = select(func.count(Project.id))
    unhealthy_connections_stmt = (
        select(func.count(IntegrationConnection.id))
        .where(IntegrationConnection.is_active.is_(True))
        .where(IntegrationConnection.last_health_status == "failed")
    )
    if owner_scope is not None:
        active_schedules_stmt = active_schedules_stmt.where(Schedule.owner_id == owner_scope)
        mesh_schedules_stmt = mesh_schedules_stmt.where(Schedule.owner_id == owner_scope)
        projects_stmt = projects_stmt.where(Project.owner_id == owner_scope)
        unhealthy_connections_stmt = unhealthy_connections_stmt.where(IntegrationConnection.owner_id == owner_scope)

    active_schedules = db.scalar(active_schedules_stmt) or 0
    mesh_schedules = db.scalar(mesh_schedules_stmt) or 0
    projects_count = db.scalar(projects_stmt) or 0
    unhealthy_connections = db.scalar(unhealthy_connections_stmt) or 0

    status_counts = crud_executions.status_counts(db, owner_id=owner_scope)
    counts_per_workflow = crud_executions.execution_count_per_workflow(
        db, owner_id=owner_scope
    )
    last_per_workflow = crud_executions.last_execution_per_workflow(
        db, owner_id=owner_scope
    )
    since = datetime.utcnow() - timedelta(hours=24)
    failed_stmt = (
        select(func.count(Execution.id))
        .join(Workflow, Workflow.id == Execution.workflow_id)
        .where(Workflow.development_mode.is_(False))
        .where(Execution.status == ExecutionStatus.FAILED)
        .where(Execution.created_at >= since)
    )
    if owner_scope is not None:
        failed_stmt = (
            failed_stmt.outerjoin(
                WorkflowPermission,
                (WorkflowPermission.workflow_id == Workflow.id)
                & (WorkflowPermission.user_id == owner_scope),
            )
            .where((Workflow.owner_id == owner_scope) | (WorkflowPermission.user_id == owner_scope))
        )
    failed_last_24h = db.scalar(failed_stmt) or 0
    running_executions = int(status_counts.get("running", 0) or 0) + int(status_counts.get("pending", 0) or 0)
    pending_admin_requests = 0
    if settings.admin_module_enabled and user.is_superuser:
        from ..models.admin_request import AdminRequest, AdminRequestStatus

        pending_admin_requests = db.scalar(
            select(func.count(AdminRequest.id)).where(AdminRequest.status == AdminRequestStatus.PENDING)
        ) or 0

    pending_my_requests = 0
    closed_my_requests = 0
    if settings.admin_module_enabled:
        from ..models.admin_request import AdminRequest, AdminRequestStatus

        active_request_statuses = [AdminRequestStatus.PENDING, AdminRequestStatus.IN_PROGRESS]
        pending_my_requests = db.scalar(
            select(func.count(AdminRequest.id))
            .where(AdminRequest.requester_id == user.id)
            .where(AdminRequest.status.in_(active_request_statuses))
        ) or 0
        closed_my_requests = db.scalar(
            select(func.count(AdminRequest.id))
            .where(AdminRequest.requester_id == user.id)
            .where(AdminRequest.status.in_([AdminRequestStatus.CONFIGURED, AdminRequestStatus.APPROVED]))
        ) or 0

    schedule_scope = None
    if owner_scope is not None:
        schedule_scope = or_(
            Schedule.owner_id == owner_scope,
            Workflow.owner_id == owner_scope,
            WorkflowPermission.user_id == owner_scope,
        )
    upcoming_stmt = (
        select(Schedule, Workflow.name)
        .join(Workflow, Workflow.id == Schedule.workflow_id)
        .where(Schedule.is_active.is_(True))
        .order_by(nullslast(Schedule.next_run_at.asc()), Schedule.id.asc())
        .limit(5)
    )
    if schedule_scope is not None:
        upcoming_stmt = upcoming_stmt.outerjoin(
            WorkflowPermission,
            (WorkflowPermission.workflow_id == Workflow.id)
            & (WorkflowPermission.user_id == owner_scope),
        ).where(schedule_scope)
    upcoming_schedules = [
        {
            "id": schedule.id,
            "workflow_id": schedule.workflow_id,
            "workflow_name": workflow_name,
            "name": schedule.name,
            "frequency": schedule.frequency.value if hasattr(schedule.frequency, "value") else str(schedule.frequency),
            "execution_mode": schedule.execution_mode,
            "next_run_at": schedule.next_run_at,
            "last_run_at": schedule.last_run_at,
            "run_at_time": schedule.run_at_time,
            "day_of_week": schedule.day_of_week,
            "day_of_month": schedule.day_of_month,
            "run_once_at": schedule.run_once_at,
            "cron_expression": schedule.cron_expression,
        }
        for schedule, workflow_name in db.execute(upcoming_stmt).all()
    ]

    failure_scope = None
    if owner_scope is not None:
        failure_scope = or_(
            Workflow.owner_id == owner_scope,
            WorkflowPermission.user_id == owner_scope,
        )
    recent_failures_stmt = (
        select(Execution, Workflow.name)
        .join(Workflow, Workflow.id == Execution.workflow_id)
        .where(Workflow.development_mode.is_(False))
        .where(Execution.status == ExecutionStatus.FAILED)
        .where(Execution.created_at >= since)
        .order_by(Execution.created_at.desc())
        .limit(5)
    )
    if failure_scope is not None:
        recent_failures_stmt = recent_failures_stmt.outerjoin(
            WorkflowPermission,
            (WorkflowPermission.workflow_id == Workflow.id)
            & (WorkflowPermission.user_id == owner_scope),
        ).where(failure_scope)
    recent_failures = [
        {
            "id": execution.id,
            "workflow_id": execution.workflow_id,
            "workflow_name": workflow_name,
            "started_at": execution.started_at,
            "finished_at": execution.finished_at,
            "created_at": execution.created_at,
            "error_message": execution.error_message,
        }
        for execution, workflow_name in db.execute(recent_failures_stmt).all()
    ]

    accessible_workflows_stmt = select(func.count(distinct(Workflow.id))).where(Workflow.development_mode.is_(False))
    if owner_scope is not None:
        accessible_workflows_stmt = (
            accessible_workflows_stmt.outerjoin(
                WorkflowPermission,
                (WorkflowPermission.workflow_id == Workflow.id)
                & (WorkflowPermission.user_id == owner_scope),
            )
            .where(or_(Workflow.owner_id == owner_scope, WorkflowPermission.user_id == owner_scope))
        )
    accessible_workflows = db.scalar(accessible_workflows_stmt) or workflows_count
    readiness_score = 100
    readiness_score -= min(35, int(failed_last_24h) * 7)
    readiness_score -= min(25, int(unhealthy_connections) * 10)
    readiness_score -= min(20, int(pending_admin_requests) * 5)
    readiness_score = max(0, readiness_score)
    if readiness_score >= 90:
        readiness_status = "excellent"
    elif readiness_score >= 75:
        readiness_status = "stable"
    elif readiness_score >= 50:
        readiness_status = "attention"
    else:
        readiness_status = "critical"

    operational_actions = []
    if pending_admin_requests:
        operational_actions.append({
            "key": "pending_requests",
            "label": "Revisar handoffs de malla",
            "count": pending_admin_requests,
            "target": "/schedules",
            "severity": "warning",
        })
    if unhealthy_connections:
        operational_actions.append({
            "key": "unhealthy_connections",
            "label": "Validar conexiones con error",
            "count": unhealthy_connections,
            "target": "/connections",
            "severity": "error",
        })
    if failed_last_24h:
        operational_actions.append({
            "key": "failed_last_24h",
            "label": "Investigar fallas recientes",
            "count": failed_last_24h,
            "target": "/executions",
            "severity": "error",
        })
    if not operational_actions:
        operational_actions.append({
            "key": "healthy",
            "label": "Sin acciones críticas pendientes",
            "count": 0,
            "target": "/executions",
            "severity": "success",
        })

    return {
        "workflows": workflows_count,
        "active_schedules": active_schedules,
        "mesh_schedules": mesh_schedules,
        "projects": projects_count,
        "unhealthy_connections": unhealthy_connections,
        "pending_admin_requests": pending_admin_requests,
        "pending_my_requests": pending_my_requests,
        "approved_my_requests": closed_my_requests,
        "failed_last_24h": failed_last_24h,
        "running_executions": running_executions,
        "accessible_workflows": accessible_workflows,
        "upcoming_schedules": upcoming_schedules,
        "recent_failures": recent_failures,
        "readiness_score": readiness_score,
        "readiness_status": readiness_status,
        "operational_actions": operational_actions,
        "executions_by_status": status_counts,
        "executions_per_workflow": counts_per_workflow,
        "last_execution_per_workflow": {
            wf_id: {
                "id": ex.id,
                "status": ex.status.value if hasattr(ex.status, "value") else str(ex.status),
                "started_at": ex.started_at,
                "finished_at": ex.finished_at,
            }
            for wf_id, ex in last_per_workflow.items()
        },
    }


@router.get("/bootstrap")
def dashboard_bootstrap(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    owner_scope = None if user.is_superuser else user.id
    summary = dashboard_summary(db=db, user=user)
    workflows = [
        WorkflowRead.model_validate(workflow).model_dump(mode="json")
        for workflow in crud_workflows.list_workflows(db, owner_id=owner_scope)
    ]
    projects = [
        ProjectRead.model_validate(project).model_dump(mode="json")
        for project in crud_projects.list_projects(db, owner_id=user.id)
    ]
    recent_executions = [
        ExecutionRead.model_validate(execution).model_dump(mode="json")
        for execution in crud_executions.list_executions(db, limit=8, owner_id=user.id)
    ]
    return {
        "summary": summary,
        "workflows": workflows,
        "projects": projects,
        "recent_executions": recent_executions,
    }
