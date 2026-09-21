from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..crud import workflow_versions as crud_versions
from ..models.admin_request import AdminRequest, AdminRequestStatus, AdminRequestType
from ..models.integration_connection import IntegrationConnection
from ..models.node import NodeType
from ..models.project import Project
from ..models.schedule import Schedule
from ..models.secret import Secret
from ..models.workflow import Workflow


ACTIVE_MESH_CONFIGURATION_STATUSES = (
    AdminRequestStatus.PENDING,
    AdminRequestStatus.IN_PROGRESS,
    AdminRequestStatus.APPROVED,
    AdminRequestStatus.CONFIGURED,
)
MUTABLE_MESH_CONFIGURATION_STATUSES = (
    AdminRequestStatus.PENDING,
    AdminRequestStatus.IN_PROGRESS,
)

LOCAL_PATH_CONFIG_KEYS = {
    "path",
    "input_path",
    "output_path",
    "model_path",
    "script_path",
    "cwd",
    "working_dir",
    "project_path",
    "requirements_path",
    "yaml_path",
}


def _node_configs(workflow: Workflow) -> list[dict[str, Any]]:
    return [node.config or {} for node in workflow.nodes]


def _looks_like_portable_reference(value: str) -> bool:
    stripped = value.strip()
    if not stripped:
        return True
    lowered = stripped.lower()
    return (
        stripped.startswith("{{")
        or stripped.startswith("***")
        or "xcom." in lowered
        or lowered.startswith(("http://", "https://", "s3://", "abfs://", "gs://"))
    )


def _local_path_references(workflow: Workflow) -> list[dict[str, Any]]:
    references: list[dict[str, Any]] = []
    for node in workflow.nodes:
        config = node.config or {}
        for key, value in config.items():
            if key not in LOCAL_PATH_CONFIG_KEYS or value is None:
                continue
            values = value if isinstance(value, list) else [value]
            for raw in values:
                if not isinstance(raw, str) or _looks_like_portable_reference(raw):
                    continue
                references.append(
                    {
                        "node_key": node.node_key,
                        "node_name": node.name or node.node_key,
                        "node_type": node.type.value if hasattr(node.type, "value") else str(node.type),
                        "field": key,
                        "value": raw,
                        "handoff_strategy": "remap_local_path_on_import",
                    }
                )
    return references


def _project_handoff_payload(project: Project) -> dict[str, Any]:
    source = project.source.value if hasattr(project.source, "value") else str(project.source)
    payload: dict[str, Any] = {
        "id": project.id,
        "name": project.name,
        "source": source,
        "owner_id": project.owner_id,
        "entry_point": project.entry_point,
        "run_as_module": project.run_as_module,
        "default_args": project.default_args,
        "python_executable_configured": bool(project.python_executable),
        "venv_path_configured": bool(getattr(project, "venv_path", None)),
        "install_requirements_policy": getattr(project, "install_requirements_policy", "missing_only"),
        "upgrade_requirements": bool(getattr(project, "upgrade_requirements", False)),
    }
    if source == "azure_devops":
        payload.update(
            {
                "repo_url": project.repo_url,
                "repo_branch": project.repo_branch,
                "has_project_pat": bool(project.azure_pat),
                "handoff_strategy": "admin_clone_from_repo_url",
            }
        )
    else:
        payload.update(
            {
                "local_path_reference": project.local_path,
                "requires_project_transfer": True,
                "handoff_strategy": "embedded_runtime_or_admin_mapping",
                "warning": (
                    "Este proyecto vive en el equipo del solicitante. El admin debe mapearlo "
                    "a una copia propia o transferirlo al runtime administrado."
                ),
            }
        )
    return payload


def _workflow_snapshot_payload(workflow: Workflow) -> dict[str, Any]:
    graph_payload = crud_versions.graph_payload_from_workflow(workflow)
    snapshot = crud_versions.snapshot_from_payload(graph_payload)
    return {
        "snapshot": snapshot,
        "checksum": crud_versions.graph_checksum(snapshot),
    }


def detect_mesh_changes(db: Session, workflow: Workflow) -> dict[str, Any]:
    configs = _node_configs(workflow)
    project_ids = sorted(
        {
            int(config["project_id"])
            for config in configs
            if str(config.get("project_id") or "").isdigit()
        }
    )
    connection_ids = sorted(
        {
            int(value)
            for config in configs
            for key, value in config.items()
            if key.endswith("connection_id") and str(value or "").isdigit()
        }
    )
    secret_ids = sorted(
        {
            int(value)
            for config in configs
            for key, value in config.items()
            if key.endswith("secret_id") and str(value or "").isdigit()
        }
    )
    local_runtime_nodes = sorted(
        {
            str(node.name or node.node_key)
            for node in workflow.nodes
            if node.type
            in {
                NodeType.PYTHON_PROJECT,
                NodeType.PYTHON_SCRIPT,
                NodeType.HARBOR,
                NodeType.ATLAS_GENERATOR_YAML,
                NodeType.QUERY_LZ,
                NodeType.TABLE_INGESTION_STATS,
                NodeType.DATA_QUALITY_LZ,
                NodeType.SEND_EMAIL,
            }
        }
    )
    local_paths = _local_path_references(workflow)
    projects = [
        _project_handoff_payload(project)
        for project in db.scalars(select(Project).where(Project.id.in_(project_ids))).all()
    ] if project_ids else []
    connections = [
        {
            "id": conn.id,
            "name": conn.name,
            "provider": conn.provider.value if hasattr(conn.provider, "value") else str(conn.provider),
            "owner_id": conn.owner_id,
        }
        for conn in db.scalars(select(IntegrationConnection).where(IntegrationConnection.id.in_(connection_ids))).all()
    ] if connection_ids else []
    secrets = [
        {"id": secret.id, "name": secret.name, "owner_id": secret.owner_id}
        for secret in db.scalars(select(Secret).where(Secret.id.in_(secret_ids))).all()
    ] if secret_ids else []
    return {
        "projects": projects,
        "connections": connections,
        "secrets": secrets,
        "local_paths": local_paths,
        "configuration": {
            "workflow_parameters": sorted((workflow.parameters or {}).keys()),
            "local_runtime_nodes": local_runtime_nodes,
            "requires_admin_review": bool(connection_ids or secret_ids or project_ids or local_runtime_nodes or local_paths),
        },
    }


def mesh_configuration_payload(schedule: Schedule) -> dict[str, Any]:
    return {
        "schedule_name": schedule.name,
        "workflow_id": schedule.workflow_id,
        "frequency": schedule.frequency.value if hasattr(schedule.frequency, "value") else str(schedule.frequency),
        "run_at_time": schedule.run_at_time,
        "day_of_week": schedule.day_of_week,
        "day_of_month": schedule.day_of_month,
        "cron_expression": schedule.cron_expression,
        "run_once_at": schedule.run_once_at.isoformat() if schedule.run_once_at else None,
        "requested_is_active": bool(schedule.is_active),
        "condition_type": schedule.condition_type,
        "condition_config": schedule.condition_config or {},
        "trigger": "mesh_configuration",
    }


def find_active_mesh_configuration_request(
    db: Session,
    *,
    workflow_id: int,
    requester_id: int | None,
    schedule_id: int | None = None,
    reviewer_id: int | None = None,
) -> AdminRequest | None:
    """Find the single active handoff request for a workflow/requester pair.

    Mesh calendarization is a configuration handoff, not a recurring event. While
    a pending/active request exists we reuse it instead of creating another one.
    """
    base_filters = [
        AdminRequest.request_type == AdminRequestType.MESH_CONFIGURATION,
        AdminRequest.status.in_(ACTIVE_MESH_CONFIGURATION_STATUSES),
    ]
    if reviewer_id is not None:
        base_filters.append(AdminRequest.reviewer_id == reviewer_id)

    if schedule_id is not None:
        existing = db.scalar(
            select(AdminRequest)
            .where(*base_filters)
            .where(AdminRequest.schedule_id == schedule_id)
            .order_by(AdminRequest.updated_at.desc(), AdminRequest.id.desc())
        )
        if existing:
            return existing

    stmt = (
        select(AdminRequest)
        .where(*base_filters)
        .where(AdminRequest.workflow_id == workflow_id)
        .order_by(AdminRequest.updated_at.desc(), AdminRequest.id.desc())
    )
    if requester_id is None:
        stmt = stmt.where(AdminRequest.requester_id.is_(None))
    else:
        stmt = stmt.where(AdminRequest.requester_id == requester_id)
    return db.scalar(stmt)


def create_mesh_schedule_request(
    db: Session,
    schedule: Schedule,
    *,
    logical_date: datetime,
    message: str | None = None,
) -> AdminRequest:
    workflow = schedule.workflow or db.get(Workflow, schedule.workflow_id)
    detected = detect_mesh_changes(db, workflow) if workflow else {}
    request = AdminRequest(
        requester_id=schedule.owner_id or getattr(workflow, "owner_id", None),
        request_type=AdminRequestType.MESH_SCHEDULE_RUN,
        status=AdminRequestStatus.PENDING,
        title=f"Malla: aprobar ejecución de {getattr(workflow, 'name', schedule.name)}",
        message=message or "Solicitud generada automáticamente por calendarización malla.",
        entity_type="schedule",
        entity_id=schedule.id,
        workflow_id=schedule.workflow_id,
        schedule_id=schedule.id,
        payload={
            "logical_date": logical_date.isoformat(),
            "schedule_name": schedule.name,
            "trigger": "mesh_schedule",
        },
        detected_changes=detected,
    )
    db.add(request)
    db.commit()
    db.refresh(request)
    return request


def create_or_update_mesh_configuration_request(
    db: Session,
    schedule: Schedule,
    *,
    message: str | None = None,
    requested_is_active: bool | None = None,
) -> AdminRequest:
    workflow = schedule.workflow or db.get(Workflow, schedule.workflow_id)
    detected = detect_mesh_changes(db, workflow) if workflow else {}
    requester_id = schedule.owner_id or getattr(workflow, "owner_id", None)
    existing = find_active_mesh_configuration_request(
        db,
        workflow_id=schedule.workflow_id,
        requester_id=requester_id,
        schedule_id=schedule.id,
    )
    if existing:
        if existing.status in MUTABLE_MESH_CONFIGURATION_STATUSES:
            payload = mesh_configuration_payload(schedule)
            if workflow:
                frozen = _workflow_snapshot_payload(workflow)
                payload.update(
                    {
                        "source_workflow_id": workflow.id,
                        "source_workflow_name": workflow.name,
                        "source_workflow_description": workflow.description,
                        "source_workflow_owner_id": workflow.owner_id,
                        "source_schedule_id": schedule.id,
                        "workflow_snapshot": frozen["snapshot"],
                        "workflow_snapshot_checksum": frozen["checksum"],
                        "workflow_snapshot_created_at": datetime.utcnow().isoformat(),
                    }
                )
            if requested_is_active is not None:
                payload["requested_is_active"] = bool(requested_is_active)
            existing.title = f"Malla: aprobar calendarización de {getattr(workflow, 'name', schedule.name)}"
            existing.message = message or existing.message
            existing.entity_id = schedule.id
            existing.workflow_id = schedule.workflow_id
            existing.schedule_id = schedule.id
            existing.payload = payload
            existing.detected_changes = detected
            db.add(existing)
            db.commit()
            db.refresh(existing)
        return existing

    title = f"Malla: aprobar calendarización de {getattr(workflow, 'name', schedule.name)}"
    payload = mesh_configuration_payload(schedule)
    if workflow:
        frozen = _workflow_snapshot_payload(workflow)
        payload.update(
            {
                "source_workflow_id": workflow.id,
                "source_workflow_name": workflow.name,
                "source_workflow_description": workflow.description,
                "source_workflow_owner_id": workflow.owner_id,
                "source_schedule_id": schedule.id,
                "workflow_snapshot": frozen["snapshot"],
                "workflow_snapshot_checksum": frozen["checksum"],
                "workflow_snapshot_created_at": datetime.utcnow().isoformat(),
            }
        )
    if requested_is_active is not None:
        payload["requested_is_active"] = bool(requested_is_active)
    request = AdminRequest(
        requester_id=requester_id,
        request_type=AdminRequestType.MESH_CONFIGURATION,
        status=AdminRequestStatus.PENDING,
        title=title,
        message=message or "Solicitud generada al guardar una calendarización malla.",
        entity_type="schedule",
        entity_id=schedule.id,
        workflow_id=schedule.workflow_id,
        schedule_id=schedule.id,
        payload=payload,
        detected_changes=detected,
    )
    db.add(request)
    db.commit()
    db.refresh(request)
    return request
