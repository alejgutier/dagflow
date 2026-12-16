from __future__ import annotations

import hashlib
import json
import logging
from datetime import datetime
from typing import Callable, TypeVar

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..config import settings
from ..crud import executions as crud_executions
from ..crud import integration_connections as crud_connections
from ..crud import projects as crud_projects
from ..crud import schedules as crud_schedules
from ..crud import workflows as crud_workflows
from ..database import get_db
from ..models.admin_request import AdminRequest, AdminRequestStatus
from ..models.global_variable import GlobalVariable
from ..models.secret import Secret
from ..models.user import User
from ..models.execution import Execution, ExecutionStatus
from ..engine.node_contracts import node_contract
from ..models.node import node_type_value
from ..engine.super_nodes import iter_workflow_nodes
from ..routers.dashboard import dashboard_summary
from ..schemas.admin_request import AdminRequestRead
from ..schemas.execution import ExecutionRead
from ..schemas.global_variable import GlobalVariableRead
from ..schemas.integration_connection import IntegrationConnectionRead
from ..schemas.project import ProjectRead
from ..schemas.secret import SecretRead
from ..schemas.workflow import WorkflowRead
from ..schemas.ui_bootstrap import (
    WorkflowEditorBootstrapRead,
    WorkflowIndexBootstrapRead,
    WorkflowIndexEntryRead,
)
from ..schemas.execution import ExecutionDetailRead
from ..schemas.schedule import ScheduleRead
from ..schemas.workflow import (
    WorkflowDetailRead,
    WorkflowActiveExecutionRead,
    WorkflowSensorOutputRead,
    WorkflowSensorSummaryRead,
)
from ..services.local_resource_policy import can_use_server_local_resources
from ..services.workflow_preflight import build_workflow_preflight, workflow_execution_contexts
from ..services.xcom import latest_sensor_output_snapshots
from ..services.workflow_node_runtime import latest_workflow_node_runtime
from ..schemas.execution import NodeExecutionRead
from ..services.secret_crypto import CURRENT_ENCRYPTION_VERSION, is_vault_configured, vault_key_count

router = APIRouter(prefix="/api/ui", tags=["ui"])
logger = logging.getLogger(__name__)
T = TypeVar("T")


def _safe(section: str, loader: Callable[[], T], fallback: T) -> T:
    try:
        return loader()
    except Exception:
        logger.exception("UI bootstrap section failed: %s", section)
        return fallback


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


def _secret_read(secret: Secret) -> SecretRead:
    return SecretRead(
        id=secret.id,
        owner_id=secret.owner_id,
        name=secret.name,
        description=secret.description,
        encryption_version=secret.encryption_version,
        is_active=secret.is_active,
        created_at=secret.created_at,
        updated_at=secret.updated_at,
        last_rotated_at=secret.last_rotated_at,
        last_used_at=secret.last_used_at,
    )


def _vault_status() -> dict[str, object]:
    return {
        "configured": is_vault_configured(),
        "cipher": CURRENT_ENCRYPTION_VERSION,
        "key_count": vault_key_count(),
    }


def _editor_revision(payload: dict[str, object]) -> str:
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:24]


def _active_execution_summaries(
    db: Session,
    workflow_ids: list[int],
) -> dict[int, WorkflowActiveExecutionRead]:
    if not workflow_ids:
        return {}
    active_statuses = (
        ExecutionStatus.PENDING,
        ExecutionStatus.QUEUED,
        ExecutionStatus.RUNNING,
        ExecutionStatus.PAUSED,
    )
    rows = db.scalars(
        select(Execution)
        .where(Execution.workflow_id.in_(workflow_ids))
        .where(Execution.status.in_(active_statuses))
        .order_by(Execution.id.desc())
    ).all()
    summaries: dict[int, dict[str, object]] = {}
    for execution in rows:
        workflow_id = int(execution.workflow_id)
        summary = summaries.setdefault(
            workflow_id,
            {
                "workflow_id": workflow_id,
                "execution_count": 0,
                "running_count": 0,
                "queued_count": 0,
                "latest_execution_id": int(execution.id),
                "started_at": execution.started_at,
            },
        )
        summary["execution_count"] = int(summary["execution_count"]) + 1
        key = "running_count" if execution.status == ExecutionStatus.RUNNING else "queued_count"
        summary[key] = int(summary[key]) + 1
    return {
        workflow_id: WorkflowActiveExecutionRead(**summary)
        for workflow_id, summary in summaries.items()
    }


@router.get(
    "/workflows/index-bootstrap",
    response_model=WorkflowIndexBootstrapRead,
)
def workflow_index_bootstrap(
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Hydrate workflow cards in one coherent request.

    Full preflight data is included so badges do not change meaning. A failure
    in one optional card section degrades only that card and never hides the
    remaining workflows.
    """
    owner_scope = None if user.is_superuser else user.id
    workflows = crud_workflows.list_workflows(db, owner_id=owner_scope)
    active_by_workflow = _active_execution_summaries(
        db,
        [int(workflow.id) for workflow in workflows],
    )
    execution_context_by_workflow = workflow_execution_contexts(
        db,
        [int(workflow.id) for workflow in workflows],
    )
    local_resources_allowed = can_use_server_local_resources(user, request)

    from .workflows import _sensor_summary

    entries: list[WorkflowIndexEntryRead] = []
    for workflow in workflows:
        sections = {
            "workflow": "ok",
            "preflight": "ok",
            "execution": "ok",
            "sensors": "omitted",
        }
        preflight = None
        try:
            preflight = build_workflow_preflight(
                db,
                workflow,
                server_local_resources_allowed=local_resources_allowed,
                execution_context=execution_context_by_workflow[int(workflow.id)],
            )
        except Exception:
            sections["preflight"] = "degraded"
            logger.exception(
                "Workflow index preflight projection failed: workflow_id=%s",
                workflow.id,
            )
        sensor_summary = None
        if any(node_type_value(node.type) == "sensor" for node in workflow.nodes):
            sections["sensors"] = "ok"
            try:
                sensor_summary = _sensor_summary(workflow)
            except Exception:
                sections["sensors"] = "degraded"
                logger.exception(
                    "Workflow index sensor projection failed: workflow_id=%s",
                    workflow.id,
                )
        entries.append(
            WorkflowIndexEntryRead(
                workflow=WorkflowDetailRead.model_validate(workflow),
                preflight=preflight,
                active_execution=active_by_workflow.get(int(workflow.id)),
                sensor_summary=sensor_summary,
                sections=sections,
            )
        )

    revision_source = {
        "workflows": [
            {
                "id": entry.workflow.id,
                "updated_at": entry.workflow.updated_at,
                "nodes": len(entry.workflow.nodes),
                "edges": len(entry.workflow.edges),
                "preflight": (
                    [entry.preflight.errors, entry.preflight.warnings]
                    if entry.preflight
                    else None
                ),
                "execution": (
                    entry.active_execution.latest_execution_id
                    if entry.active_execution
                    else None
                ),
            }
            for entry in entries
        ]
    }
    return WorkflowIndexBootstrapRead(
        revision=_editor_revision(revision_source),
        generated_at=datetime.utcnow(),
        workflows=entries,
    )


@router.get(
    "/workflows/{workflow_id}/bootstrap",
    response_model=WorkflowEditorBootstrapRead,
)
def workflow_editor_bootstrap(
    workflow_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Return one coherent, revisioned snapshot for the visual editor.

    This endpoint does not own runtime state.  It projects the workflow plus
    the state-versioned execution rows so React can paint a correct first frame
    and then continue with the existing SSE contract.
    """
    owner_scope = None if user.is_superuser else user.id
    workflow = crud_workflows.get_workflow(
        db,
        workflow_id,
        owner_id=owner_scope,
        development_owner_id=user.id if user.is_superuser else None,
        min_permission="view",
    )
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")

    from .executions import project_execution_detail
    from .workflows import _sensor_summary

    executions = crud_executions.list_executions(
        db,
        workflow_id=workflow_id,
        limit=20,
        owner_id=user.id,
    )
    latest_execution: ExecutionDetailRead | None = (
        project_execution_detail(db, executions[0]) if executions else None
    )
    node_executions = latest_workflow_node_runtime(db, workflow)
    schedules = crud_schedules.list_schedules(
        db,
        workflow_id=workflow_id,
        owner_id=user.id,
    )
    sensor_summary: WorkflowSensorSummaryRead | None = None
    sensor_outputs: list[WorkflowSensorOutputRead] = []
    if any(node_type_value(node.type) == "sensor" for node in workflow.nodes):
        sensor_summary = _sensor_summary(workflow)
    if any(node_type_value(node.type) == "sensor" for node in iter_workflow_nodes(workflow.nodes)):
        sensor_outputs = [
            WorkflowSensorOutputRead.model_validate(item)
            for item in latest_sensor_output_snapshots(db, workflow_id)
        ]

    sections = {
        "workflow": "ok",
        "executions": "ok",
        "schedules": "ok",
        "sensors": "ok",
        "etl_state": "omitted",
    }
    etl_state: dict[str, object] | None = None
    if any(
        bool((contract := node_contract(node.type)) and contract.output_dataset)
        for node in workflow.nodes
    ):
        try:
            from .etl import _etl_state_payload

            etl_state = _etl_state_payload(workflow_id, db, user)
            sections["etl_state"] = "ok"
        except Exception:
            logger.exception(
                "Workflow editor bootstrap ETL projection failed: workflow_id=%s",
                workflow_id,
            )
            sections["etl_state"] = "degraded"

    workflow_read = WorkflowDetailRead.model_validate(workflow)
    execution_reads = [ExecutionRead.model_validate(item) for item in executions]
    schedule_reads = [ScheduleRead.model_validate(item) for item in schedules]
    revision_source = {
        "workflow": workflow_read.model_dump(mode="json"),
        "executions": [item.model_dump(mode="json") for item in execution_reads],
        "latest_execution": latest_execution.model_dump(mode="json") if latest_execution else None,
        "node_executions": [node.model_dump(mode="json") for node in node_executions],
        "schedules": [item.model_dump(mode="json") for item in schedule_reads],
        "sensor_summary": sensor_summary.model_dump(mode="json") if sensor_summary else None,
        "sensor_outputs": [item.model_dump(mode="json") for item in sensor_outputs],
        "etl_state": etl_state,
    }
    return WorkflowEditorBootstrapRead(
        revision=_editor_revision(revision_source),
        generated_at=datetime.utcnow(),
        workflow=workflow_read,
        executions=execution_reads,
        latest_execution=latest_execution,
        node_executions=node_executions,
        schedules=schedule_reads,
        sensor_summary=sensor_summary,
        sensor_outputs=sensor_outputs,
        etl_state=etl_state,
        sections=sections,
    )


@router.get("/workflows/{workflow_id}/node-runtime", response_model=list[NodeExecutionRead])
def workflow_node_runtime(
    workflow_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = crud_workflows.get_workflow(
        db, workflow_id,
        owner_id=None if user.is_superuser else user.id, min_permission="view",
        development_owner_id=user.id if user.is_superuser else None,
    )
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    return latest_workflow_node_runtime(db, workflow)


@router.get("/bootstrap")
def ui_bootstrap(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    owner_scope = None if user.is_superuser else user.id

    workflows = _safe(
        "workflows",
        lambda: [
            WorkflowRead.model_validate(workflow).model_dump(mode="json")
            for workflow in crud_workflows.list_workflows(db, owner_id=owner_scope)
        ],
        [],
    )
    projects = _safe(
        "projects",
        lambda: [
            ProjectRead.model_validate(project).model_dump(mode="json")
            for project in crud_projects.list_projects(db, owner_id=user.id)
        ],
        [],
    )
    executions = _safe(
        "executions",
        lambda: [
            ExecutionRead.model_validate(execution).model_dump(mode="json")
            for execution in crud_executions.list_executions(db, limit=200, owner_id=user.id)
        ],
        [],
    )

    return {
        "dashboard_bootstrap": _safe(
            "dashboard",
            lambda: {
                "summary": dashboard_summary(db=db, user=user),
                "workflows": workflows,
                "projects": projects,
                "recent_executions": executions[:8],
            },
            None,
        ),
        "workflows": workflows,
        "projects": projects,
        "schedules": _safe(
            "schedules",
            lambda: [
                ScheduleRead.model_validate(schedule).model_dump(mode="json")
                for schedule in crud_schedules.list_schedules(db, owner_id=user.id)
            ],
            [],
        ),
        "executions": executions,
        "connections": _safe(
            "connections",
            lambda: [
                IntegrationConnectionRead.model_validate(connection).model_dump(mode="json")
                for connection in crud_connections.list_connections(db, owner_id=user.id)
            ],
            [],
        ),
        "secrets": _safe(
            "secrets",
            lambda: [
                _secret_read(secret).model_dump(mode="json")
                for secret in db.scalars(
                    select(Secret)
                    .where(Secret.owner_id == user.id)
                    .order_by(Secret.updated_at.desc(), Secret.id.desc())
                ).all()
            ],
            [],
        ),
        "variables": _safe(
            "variables",
            lambda: [
                GlobalVariableRead.model_validate(variable).model_dump(mode="json")
                for variable in db.scalars(
                    select(GlobalVariable)
                    .where(GlobalVariable.owner_id == user.id)
                    .order_by(GlobalVariable.key.asc())
                ).all()
            ],
            [],
        ),
        "vault_status": _safe("vault_status", _vault_status, {"configured": False, "cipher": "none", "key_count": 0}),
        "my_requests": _safe(
            "my_requests",
            lambda: [
                _request_read(db, request).model_dump(mode="json")
                for request in db.scalars(
                    select(AdminRequest)
                    .where(AdminRequest.requester_id == user.id)
                    .order_by(AdminRequest.created_at.desc(), AdminRequest.id.desc())
                ).all()
            ],
            [],
        ) if settings.admin_module_enabled else [],
        "admin_requests_pending": _safe(
            "admin_requests_pending",
            lambda: [
                _request_read(db, request).model_dump(mode="json")
                for request in db.scalars(
                    select(AdminRequest)
                    .where(AdminRequest.status == AdminRequestStatus.PENDING)
                    .order_by(AdminRequest.created_at.desc(), AdminRequest.id.desc())
                ).all()
            ]
            if user.is_superuser
            else [],
            [],
        ) if settings.admin_module_enabled else [],
        "admin_pending_requests": _safe(
            "admin_pending_requests",
            lambda: {
                "pending": db.scalar(
                    select(func.count(AdminRequest.id)).where(
                        AdminRequest.status == AdminRequestStatus.PENDING
                    )
                )
                or 0
            }
            if user.is_superuser
            else {"pending": 0},
            {"pending": 0},
        ) if settings.admin_module_enabled else {"pending": 0},
    }
