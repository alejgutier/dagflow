from __future__ import annotations

import html
import importlib
import logging
from datetime import datetime
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from ..crud import workflow_versions as crud_versions
from ..auth import get_current_user, hash_password
from ..database import get_db
from ..engine.scheduler import dagflow_scheduler
from ..engine.runner import ExecutionConcurrencyError, trigger_workflow_run
from ..engine.user_activity import user_activity
from ..models.audit_log import AuditLog
from ..models.admin_request import AdminRequest, AdminRequestStatus
from ..models.execution_pool import ExecutionPool
from ..models.execution_queue import ExecutionQueue
from ..models.edge import Edge
from ..models.global_variable import GlobalVariable
from ..models.integration_connection import IntegrationConnection
from ..models.node import Node, NodeType
from ..models.project import Project
from ..models.schedule import Schedule
from ..models.secret import Secret
from ..models.user import User
from ..models.workflow import Workflow
from ..models.workflow_permission import WorkflowPermission
from ..models.workflow_permission import WorkflowPermissionLevel
from ..models.workflow_version import WorkflowVersion
from ..schemas.admin import (
    AdminAuditLogRead,
    AdminBulkUserCreate,
    AdminBulkUserCreateResult,
    AdminBulkUserItemResult,
    AdminUserCreate,
    AdminUserCredentialsEmail,
    AdminUserRead,
    AdminUserUpdate,
)
from ..schemas.admin_request import AdminRequestRead, AdminRequestReview
from ..schemas.workflow import GraphPayload
from ..services.corporate_identity import (
    CorporateIdentityError,
    corporate_email_for_username,
    normalize_corporate_email,
    normalize_corporate_username,
)
from ..services.outlook_com import send_html_email

router = APIRouter(prefix="/api/admin", tags=["admin"])
logger = logging.getLogger(__name__)

USER_ROLE = "user"
ADMIN_ROLE = "admin"
SUPER_ADMIN_ROLE = "super_admin"
ROLE_VALUES = {USER_ROLE, ADMIN_ROLE, SUPER_ADMIN_ROLE}
ADMIN_ROLES = {ADMIN_ROLE, SUPER_ADMIN_ROLE}


def _effective_role(user: User) -> str:
    role = str(getattr(user, "role", "") or "").strip().lower()
    if role in ROLE_VALUES:
        return role
    return ADMIN_ROLE if user.is_superuser else USER_ROLE


def _normalize_role(value: Optional[str], *, is_superuser: bool = False) -> str:
    role = str(value or "").strip().lower()
    if role and role not in ROLE_VALUES:
        raise HTTPException(
            status_code=400,
            detail=f"Rol inválido. Usa uno de: {', '.join(sorted(ROLE_VALUES))}.",
        )
    if role in ROLE_VALUES:
        return role
    return ADMIN_ROLE if is_superuser else USER_ROLE


def _is_admin_user(user: User) -> bool:
    return bool(user.is_superuser) or _effective_role(user) in ADMIN_ROLES


def _is_super_admin(user: User) -> bool:
    return _effective_role(user) == SUPER_ADMIN_ROLE


def require_admin(user: User = Depends(get_current_user)) -> User:
    if not _is_admin_user(user):
        raise HTTPException(status_code=403, detail="Admin privileges required")
    return user


def _admin_user_read(user: User, online_ids: set[int]) -> AdminUserRead:
    return AdminUserRead(
        id=user.id,
        email=user.email,
        username=user.username,
        full_name=user.full_name,
        role=_effective_role(user),
        is_active=user.is_active,
        is_superuser=user.is_superuser,
        created_at=user.created_at,
        last_login_at=user.last_login_at,
        last_session_revoked_at=user.last_session_revoked_at,
        is_online=user.id in online_ids,
    )


def _normalize_username(username: str) -> str:
    return normalize_corporate_username(username)


def _synthetic_email(username: str) -> str:
    return corporate_email_for_username(username)


def _username_from_actor_email(actor_email: Optional[str]) -> Optional[str]:
    if not actor_email:
        return None
    return actor_email.split("\\", 1)[-1].split("@", 1)[0].strip().lower() or None


def _load_tulki_outlook_manager():
    candidates = (
        ("tulki.mail_manager", "OutlookManager"),
        ("tulki.mailmanager", "OutlookManager"),
        ("tulki.mail_manager", "MailManager"),
        ("tulki.mailmanager", "MailManager"),
    )
    errors: list[str] = []
    for module_name, class_name in candidates:
        try:
            module = importlib.import_module(module_name)
            return getattr(module, class_name)
        except Exception as exc:
            errors.append(f"{module_name}.{class_name}: {exc}")
    raise ImportError("No se pudo importar Tulki. Detalle: " + " | ".join(errors))


def _send_credentials_email(payload: AdminUserCredentialsEmail) -> None:
    username = _normalize_username(payload.username)
    recipient = normalize_corporate_email(payload.recipient_email)

    safe_username = html.escape(username)
    safe_password = html.escape(payload.password)
    subject = f"DAGFLOW Credentials for {username}"
    html_body = f"""
    <div style="font-family:Arial,sans-serif;color:#172033;line-height:1.45">
      <h2 style="margin:0 0 12px">Credenciales Dagflow</h2>
      <p>Hola, estas son tus credenciales iniciales para acceder a Dagflow.</p>
      <table style="border-collapse:collapse;margin:16px 0">
        <tr>
          <td style="padding:8px 12px;border:1px solid #d7dde8;font-weight:700">Usuario</td>
          <td style="padding:8px 12px;border:1px solid #d7dde8;font-family:Consolas,monospace">{safe_username}</td>
        </tr>
        <tr>
          <td style="padding:8px 12px;border:1px solid #d7dde8;font-weight:700">Contraseña temporal</td>
          <td style="padding:8px 12px;border:1px solid #d7dde8;font-family:Consolas,monospace">{safe_password}</td>
        </tr>
      </table>
      <p style="color:#596579">Recomendación: cambia esta contraseña después del primer ingreso.</p>
    </div>
    """

    try:
        Manager = _load_tulki_outlook_manager()
    except ImportError:
        send_html_email(recipients=[recipient], subject=subject, html_body=html_body)
        return
    manager = Manager()
    kwargs = {
        "recipients": [recipient],
        "subject": subject,
        "html_body": html_body,
    }
    try:
        manager.send_mail(**kwargs)
    except TypeError:
        kwargs["body"] = html_body
        kwargs.pop("html_body", None)
        manager.send_mail(**kwargs)


def _grant_workflow_permission(
    db: Session,
    *,
    workflow_id: int,
    user_id: Optional[int],
    permission: WorkflowPermissionLevel,
) -> None:
    if user_id is None:
        return
    existing = db.scalar(
        select(WorkflowPermission)
        .where(WorkflowPermission.workflow_id == workflow_id)
        .where(WorkflowPermission.user_id == user_id)
    )
    if existing:
        existing.permission = permission
        db.add(existing)
        return
    db.add(
        WorkflowPermission(
            workflow_id=workflow_id,
            user_id=user_id,
            permission=permission,
        )
    )


def _grant_workflow_edit(db: Session, *, workflow_id: int, user_id: Optional[int]) -> None:
    _grant_workflow_permission(
        db,
        workflow_id=workflow_id,
        user_id=user_id,
        permission=WorkflowPermissionLevel.EDIT,
    )


def _as_int_mapping(raw: dict[str, int] | None) -> dict[int, int]:
    mapping: dict[int, int] = {}
    for source, target in dict(raw or {}).items():
        try:
            source_id = int(source)
            target_id = int(target)
        except (TypeError, ValueError):
            continue
        if source_id > 0 and target_id > 0:
            mapping[source_id] = target_id
    return mapping


def _is_local_project_node_type(node_type: Any) -> bool:
    value = getattr(node_type, "value", node_type)
    return value == NodeType.PYTHON_PROJECT.value


def _iter_config_refs(config: Any, path: str = "config", *, include_project_refs: bool = False):
    if isinstance(config, dict):
        for key, value in config.items():
            child_path = f"{path}.{key}"
            if include_project_refs and key == "project_id" and value not in (None, ""):
                try:
                    yield "project", int(value), child_path
                except (TypeError, ValueError):
                    pass
            if key.endswith("connection_id") and value not in (None, ""):
                try:
                    yield "connection", int(value), child_path
                except (TypeError, ValueError):
                    pass
            if key.endswith("secret_id") and value not in (None, ""):
                try:
                    yield "secret", int(value), child_path
                except (TypeError, ValueError):
                    pass
            yield from _iter_config_refs(value, child_path, include_project_refs=include_project_refs)
    elif isinstance(config, list):
        for index, value in enumerate(config):
            yield from _iter_config_refs(value, f"{path}[{index}]", include_project_refs=include_project_refs)


def _remap_config_refs(
    config: Any,
    *,
    projects: dict[int, int],
    connections: dict[int, int],
    secrets: dict[int, int],
    include_project_refs: bool = False,
) -> Any:
    if isinstance(config, dict):
        updated: dict[str, Any] = {}
        for key, value in config.items():
            if include_project_refs and key == "project_id":
                try:
                    source_id = int(value)
                except (TypeError, ValueError):
                    source_id = None
                updated[key] = projects.get(source_id, value) if source_id is not None else value
                continue
            if key.endswith("connection_id"):
                try:
                    source_id = int(value)
                except (TypeError, ValueError):
                    source_id = None
                updated[key] = connections.get(source_id, value) if source_id is not None else value
                continue
            if key.endswith("secret_id"):
                try:
                    source_id = int(value)
                except (TypeError, ValueError):
                    source_id = None
                updated[key] = secrets.get(source_id, value) if source_id is not None else value
                continue
            updated[key] = _remap_config_refs(
                value,
                projects=projects,
                connections=connections,
                secrets=secrets,
                include_project_refs=include_project_refs,
            )
        return updated
    if isinstance(config, list):
        return [
            _remap_config_refs(
                value,
                projects=projects,
                connections=connections,
                secrets=secrets,
                include_project_refs=include_project_refs,
            )
            for value in config
        ]
    return config


def _validate_target_project(db: Session, project_id: int, admin: User) -> None:
    project = db.get(Project, project_id)
    if not project or project.owner_id not in {None, admin.id}:
        raise HTTPException(status_code=400, detail=f"Proyecto destino #{project_id} no existe en el entorno del admin.")


def _validate_target_connection(db: Session, connection_id: int, admin: User) -> None:
    connection = db.get(IntegrationConnection, connection_id)
    if not connection or connection.owner_id not in {None, admin.id} or not connection.is_active:
        raise HTTPException(status_code=400, detail=f"Conexión destino #{connection_id} no existe o no está activa para el admin.")


def _validate_target_secret(db: Session, secret_id: int, admin: User) -> None:
    secret = db.get(Secret, secret_id)
    if not secret or secret.owner_id != admin.id or not secret.is_active:
        raise HTTPException(status_code=400, detail=f"Secret destino #{secret_id} no existe o no está activo para el admin.")


def _resource_belongs_to_admin_or_shared(resource: Any, admin: User) -> bool:
    owner_id = getattr(resource, "owner_id", None)
    return owner_id in {None, admin.id}


def _apply_mesh_resource_mapping(
    db: Session,
    request: AdminRequest,
    admin: User,
    payload: AdminRequestReview,
) -> None:
    if not request.workflow_id:
        return
    workflow = db.get(Workflow, request.workflow_id)
    if not workflow:
        return
    nodes = list(db.scalars(select(Node).where(Node.workflow_id == workflow.id)).all())

    mapping_payload = payload.resource_mapping
    project_mapping = _as_int_mapping(mapping_payload.projects if mapping_payload else None)
    connection_mapping = _as_int_mapping(mapping_payload.connections if mapping_payload else None)
    secret_mapping = _as_int_mapping(mapping_payload.secrets if mapping_payload else None)

    for target_id in project_mapping.values():
        _validate_target_project(db, target_id, admin)
    for target_id in connection_mapping.values():
        _validate_target_connection(db, target_id, admin)
    for target_id in secret_mapping.values():
        _validate_target_secret(db, target_id, admin)

    missing: list[str] = []
    for node in nodes:
        include_project_refs = _is_local_project_node_type(node.type)
        for kind, source_id, path in _iter_config_refs(
            node.config or {},
            include_project_refs=include_project_refs,
        ):
            if kind == "project":
                project = db.get(Project, source_id)
                if project and not _resource_belongs_to_admin_or_shared(project, admin) and source_id not in project_mapping:
                    missing.append(f"{node.name}: proyecto #{source_id} ({path})")
            elif kind == "connection":
                connection = db.get(IntegrationConnection, source_id)
                if connection and not _resource_belongs_to_admin_or_shared(connection, admin) and source_id not in connection_mapping:
                    missing.append(f"{node.name}: conexión #{source_id} ({path})")
            elif kind == "secret":
                secret = db.get(Secret, source_id)
                if secret and secret.owner_id != admin.id and source_id not in secret_mapping:
                    missing.append(f"{node.name}: secret #{source_id} ({path})")

    if missing:
        raise HTTPException(
            status_code=400,
            detail=(
                "Antes de aprobar malla, mapea estos recursos al entorno del admin: "
                + "; ".join(missing[:8])
            ),
        )

    changed = False
    for node in nodes:
        include_project_refs = _is_local_project_node_type(node.type)
        updated_config = _remap_config_refs(
            node.config or {},
            projects=project_mapping,
            connections=connection_mapping,
            secrets=secret_mapping,
            include_project_refs=include_project_refs,
        )
        if updated_config != (node.config or {}):
            node.config = updated_config
            db.add(node)
            changed = True

    request_payload = dict(request.payload or {})
    request_payload["resource_mapping"] = {
        "projects": {str(k): v for k, v in sorted(project_mapping.items())},
        "connections": {str(k): v for k, v in sorted(connection_mapping.items())},
        "secrets": {str(k): v for k, v in sorted(secret_mapping.items())},
    }
    request_payload["resource_mapping_applied_at"] = datetime.utcnow().isoformat()
    request.payload = request_payload
    db.add(request)
    if changed:
        workflow.updated_at = datetime.utcnow()
        db.add(workflow)


def _take_mesh_operational_ownership(db: Session, request: AdminRequest, admin: User) -> None:
    if not request.workflow_id:
        return
    workflow = db.get(Workflow, request.workflow_id)
    if not workflow:
        return

    previous_owner_id = workflow.owner_id
    retained_editor_ids = {
        user_id
        for user_id in (previous_owner_id, request.requester_id)
        if user_id is not None and user_id != admin.id
    }
    for user_id in sorted(retained_editor_ids):
        _grant_workflow_edit(db, workflow_id=workflow.id, user_id=user_id)

    workflow.owner_id = admin.id
    db.add(workflow)

    if request.schedule_id:
        schedule = db.get(Schedule, request.schedule_id)
        if schedule:
            if schedule.workflow_id != workflow.id:
                raise ValueError(
                    "La calendarización de la solicitud no coincide con el flujo que se está aprobando."
                )
            schedule.owner_id = admin.id
            db.add(schedule)

    payload = dict(request.payload or {})
    requester = db.get(User, request.requester_id) if request.requester_id else None
    previous_owner = db.get(User, previous_owner_id) if previous_owner_id else None
    payload["requester_id"] = request.requester_id
    payload["requester_username"] = requester.username if requester else payload.get("requester_username")
    payload["operational_owner_id"] = admin.id
    payload["operational_owner_username"] = admin.username
    payload["previous_owner_id"] = previous_owner_id
    payload["previous_owner_username"] = (
        previous_owner.username if previous_owner else payload.get("previous_owner_username")
    )
    payload["ownership_mode"] = "admin_mesh"
    payload["mesh_configured_at"] = datetime.utcnow().isoformat()
    request.payload = payload
    db.add(request)


def _freeze_mesh_workflow_release(
    db: Session,
    request: AdminRequest,
    admin: User,
) -> WorkflowVersion | None:
    if not request.workflow_id:
        return None
    workflow = db.get(Workflow, request.workflow_id)
    if not workflow:
        return None

    graph_payload = crud_versions.graph_payload_from_workflow(workflow)
    snapshot = crud_versions.snapshot_from_payload(graph_payload)
    release = crud_versions.create_workflow_version(
        db,
        workflow_id=workflow.id,
        graph_snapshot=snapshot,
        saved_by=admin.id,
        comment=f"Malla release from admin request #{request.id}",
        source="mesh_release",
    )

    payload = dict(request.payload or {})
    payload["mesh_release"] = {
        "workflow_version_id": release.id,
        "version_number": release.version_number,
        "checksum": release.checksum,
        "source": release.source,
        "frozen_at": release.saved_at.isoformat(),
        "frozen_by": admin.id,
        "frozen_by_username": admin.username,
    }
    request.payload = payload
    db.add(request)

    if request.schedule_id:
        schedule = db.get(Schedule, request.schedule_id)
        if schedule:
            if schedule.workflow_id != workflow.id:
                raise ValueError(
                    "La calendarización de la solicitud no coincide con el flujo que se está congelando."
                )
            schedule.workflow_version_id = release.id
            db.add(schedule)
    return release


def _activate_mesh_schedule_for_admin(
    db: Session,
    request: AdminRequest,
    admin: User,
) -> Schedule | None:
    if not request.schedule_id:
        return None
    schedule = db.get(Schedule, request.schedule_id)
    if not schedule:
        return None
    if request.workflow_id and schedule.workflow_id != request.workflow_id:
        raise ValueError(
            "La calendarización de la solicitud no pertenece al flujo solicitado. "
            "Cancela esta solicitud y crea una nueva desde la calendarización correcta."
        )
    requested_active = bool((request.payload or {}).get("requested_is_active", True))
    if schedule.workflow_version_id is None:
        raise ValueError(
            "La calendarización de malla no tiene una versión congelada del flujo. "
            "Reintenta la aprobación para que Dagflow cree la release operativa antes de activar el schedule."
        )
    schedule.owner_id = admin.id
    schedule.execution_mode = "mesh"
    schedule.is_active = requested_active
    db.add(schedule)
    return schedule


def _request_source_workflow_id(request: AdminRequest) -> Optional[int]:
    raw = (request.payload or {}).get("source_workflow_id") or request.workflow_id
    try:
        return int(raw) if raw is not None else None
    except (TypeError, ValueError):
        return None


def _request_source_schedule_id(request: AdminRequest) -> Optional[int]:
    raw = (request.payload or {}).get("source_schedule_id") or request.schedule_id
    try:
        return int(raw) if raw is not None else None
    except (TypeError, ValueError):
        return None


def _graph_payload_for_mesh_request(
    db: Session,
    request: AdminRequest,
    source_workflow: Workflow,
) -> GraphPayload:
    snapshot = (request.payload or {}).get("workflow_snapshot")
    if isinstance(snapshot, dict) and isinstance(snapshot.get("nodes"), list):
        try:
            return crud_versions.payload_from_snapshot(snapshot)
        except Exception as exc:
            raise ValueError(
                "El snapshot del flujo enviado a malla no es válido. "
                "Cancela esta solicitud y vuelve a enviarla desde el flujo actualizado."
            ) from exc
    logger.warning(
        "Mesh request without workflow snapshot; falling back to current workflow graph",
        extra={"admin_request_id": request.id, "workflow_id": source_workflow.id},
    )
    return crud_versions.graph_payload_from_workflow(source_workflow)


def _validate_mesh_resource_mapping_for_payload(
    db: Session,
    graph_payload: GraphPayload,
    admin: User,
    review: AdminRequestReview,
) -> tuple[dict[int, int], dict[int, int], dict[int, int]]:
    mapping_payload = review.resource_mapping
    project_mapping = _as_int_mapping(mapping_payload.projects if mapping_payload else None)
    connection_mapping = _as_int_mapping(mapping_payload.connections if mapping_payload else None)
    secret_mapping = _as_int_mapping(mapping_payload.secrets if mapping_payload else None)

    for target_id in project_mapping.values():
        _validate_target_project(db, target_id, admin)
    for target_id in connection_mapping.values():
        _validate_target_connection(db, target_id, admin)
    for target_id in secret_mapping.values():
        _validate_target_secret(db, target_id, admin)

    missing: list[str] = []
    for node in graph_payload.nodes:
        include_project_refs = _is_local_project_node_type(node.type)
        for kind, source_id, path in _iter_config_refs(
            node.config or {},
            include_project_refs=include_project_refs,
        ):
            if kind == "project":
                project = db.get(Project, source_id)
                if project and not _resource_belongs_to_admin_or_shared(project, admin) and source_id not in project_mapping:
                    missing.append(f"{node.name}: proyecto #{source_id} ({path})")
            elif kind == "connection":
                connection = db.get(IntegrationConnection, source_id)
                if connection and not _resource_belongs_to_admin_or_shared(connection, admin) and source_id not in connection_mapping:
                    missing.append(f"{node.name}: conexión #{source_id} ({path})")
            elif kind == "secret":
                secret = db.get(Secret, source_id)
                if secret and secret.owner_id != admin.id and source_id not in secret_mapping:
                    missing.append(f"{node.name}: secret #{source_id} ({path})")

    if missing:
        raise HTTPException(
            status_code=400,
            detail=(
                "Antes de aprobar malla, mapea estos recursos al entorno del admin: "
                + "; ".join(missing[:8])
            ),
        )
    return project_mapping, connection_mapping, secret_mapping


def _remap_graph_payload(
    graph_payload: GraphPayload,
    *,
    projects: dict[int, int],
    connections: dict[int, int],
    secrets: dict[int, int],
) -> GraphPayload:
    nodes = []
    for node in graph_payload.nodes:
        updated_config = _remap_config_refs(
            node.config or {},
            projects=projects,
            connections=connections,
            secrets=secrets,
            include_project_refs=_is_local_project_node_type(node.type),
        )
        nodes.append(node.model_copy(update={"config": updated_config}))
    return graph_payload.model_copy(update={"nodes": nodes})


def _unique_mesh_workflow_name(db: Session, admin: User, source_workflow: Workflow, request: AdminRequest) -> str:
    suffix = (request.request_uid or f"REQ-{request.id}")[-8:]
    base = f"{source_workflow.name} - malla - {suffix}".strip()
    base = base[:240] or f"malla-{suffix}"
    candidate = base
    index = 2
    while db.scalar(
        select(func.count(Workflow.id)).where(
            Workflow.owner_id == admin.id,
            Workflow.name == candidate,
        )
    ):
        candidate = f"{base[:235]}-{index}"
        index += 1
    return candidate


def _copy_graph_to_workflow(db: Session, workflow: Workflow, graph_payload: GraphPayload) -> None:
    workflow.canvas_notes = [note.model_dump(mode="json") for note in graph_payload.canvas_notes]
    for node in graph_payload.nodes:
        db.add(
            Node(
                workflow_id=workflow.id,
                node_key=node.node_key,
                name=node.name,
                type=node.type,
                config=node.config or {},
                position_x=node.position_x,
                position_y=node.position_y,
                max_retries=node.max_retries,
                retry_delay_seconds=node.retry_delay_seconds,
                retry_backoff_multiplier=node.retry_backoff_multiplier,
                retry_max_delay_seconds=node.retry_max_delay_seconds,
                retry_jitter_seconds=node.retry_jitter_seconds,
                pool_id=node.pool_id,
                pool_slots=node.pool_slots,
                queue_id=node.queue_id,
                timeout_seconds=node.timeout_seconds,
                sla_seconds=node.sla_seconds,
                deadline_seconds=node.deadline_seconds,
                description=node.description,
            )
        )
    for edge in graph_payload.edges:
        db.add(
            Edge(
                workflow_id=workflow.id,
                source_node_key=edge.source_node_key,
                target_node_key=edge.target_node_key,
                condition=edge.condition,
                label=edge.label,
            )
        )
    db.flush()


def _create_operational_mesh_copy(
    db: Session,
    request: AdminRequest,
    admin: User,
    review: AdminRequestReview,
) -> Schedule | None:
    source_workflow_id = _request_source_workflow_id(request)
    source_schedule_id = _request_source_schedule_id(request)
    if source_workflow_id is None or source_schedule_id is None:
        raise ValueError("La solicitud de malla no referencia un flujo y una calendarización válidos.")

    source_workflow = db.get(Workflow, source_workflow_id)
    source_schedule = db.get(Schedule, source_schedule_id)
    if not source_workflow or not source_schedule:
        raise ValueError("No se encontró el flujo o la calendarización original de la solicitud.")
    if source_schedule.workflow_id != source_workflow.id:
        raise ValueError("La calendarización original no pertenece al flujo solicitado.")

    graph_payload = _graph_payload_for_mesh_request(db, request, source_workflow)
    project_mapping, connection_mapping, secret_mapping = _validate_mesh_resource_mapping_for_payload(
        db,
        graph_payload,
        admin,
        review,
    )
    remapped_graph = _remap_graph_payload(
        graph_payload,
        projects=project_mapping,
        connections=connection_mapping,
        secrets=secret_mapping,
    )

    requester = db.get(User, request.requester_id) if request.requester_id else None
    operational_workflow = Workflow(
        owner_id=admin.id,
        name=_unique_mesh_workflow_name(db, admin, source_workflow, request),
        description=(
            f"Copia operativa de malla de '{source_workflow.name}'. "
            f"Solicitud {request.request_uid}. "
            f"Solicitante: {requester.username if requester else 'desconocido'}."
        ),
        parameters=source_workflow.parameters or {},
        is_active=source_workflow.is_active,
        is_pinned=False,
    )
    db.add(operational_workflow)
    db.flush()

    _copy_graph_to_workflow(db, operational_workflow, remapped_graph)
    snapshot = crud_versions.snapshot_from_payload(remapped_graph)
    release = crud_versions.create_workflow_version(
        db,
        workflow_id=operational_workflow.id,
        graph_snapshot=snapshot,
        saved_by=admin.id,
        comment=f"Malla release from admin request {request.request_uid}",
        source="mesh_release",
    )

    admin_schedule = Schedule(
        owner_id=admin.id,
        workflow_id=operational_workflow.id,
        workflow_version_id=release.id,
        name=source_schedule.name,
        frequency=source_schedule.frequency,
        run_at_time=source_schedule.run_at_time,
        day_of_week=source_schedule.day_of_week,
        day_of_month=source_schedule.day_of_month,
        cron_expression=source_schedule.cron_expression,
        run_once_at=source_schedule.run_once_at,
        is_active=bool((request.payload or {}).get("requested_is_active", True)),
        catchup_enabled=source_schedule.catchup_enabled,
        catchup_window_days=source_schedule.catchup_window_days,
        catchup_max_runs=source_schedule.catchup_max_runs,
        execution_mode="mesh",
        condition_type=source_schedule.condition_type,
        condition_config=source_schedule.condition_config or {},
    )
    db.add(admin_schedule)
    db.flush()

    source_schedule.is_active = False
    source_schedule.next_run_at = None
    db.add(source_schedule)

    _grant_workflow_permission(
        db,
        workflow_id=operational_workflow.id,
        user_id=request.requester_id,
        permission=WorkflowPermissionLevel.VIEW,
    )

    request_payload = dict(request.payload or {})
    request_payload.update(
        {
            "source_workflow_id": source_workflow.id,
            "source_workflow_name": source_workflow.name,
            "source_schedule_id": source_schedule.id,
            "operational_workflow_id": operational_workflow.id,
            "operational_schedule_id": admin_schedule.id,
            "operational_owner_id": admin.id,
            "operational_owner_username": admin.username,
            "requester_id": request.requester_id,
            "requester_username": requester.username if requester else request_payload.get("requester_username"),
            "ownership_mode": "admin_mesh_copy",
            "resource_mapping": {
                "projects": {str(k): v for k, v in sorted(project_mapping.items())},
                "connections": {str(k): v for k, v in sorted(connection_mapping.items())},
                "secrets": {str(k): v for k, v in sorted(secret_mapping.items())},
            },
            "resource_mapping_applied_at": datetime.utcnow().isoformat(),
            "mesh_configured_at": datetime.utcnow().isoformat(),
            "mesh_release": {
                "workflow_version_id": release.id,
                "version_number": release.version_number,
                "checksum": release.checksum,
                "source": release.source,
                "frozen_at": release.saved_at.isoformat(),
                "frozen_by": admin.id,
                "frozen_by_username": admin.username,
            },
        }
    )
    request.payload = request_payload
    request.workflow_id = operational_workflow.id
    request.schedule_id = admin_schedule.id
    request.entity_id = admin_schedule.id
    db.add(request)
    return admin_schedule


@router.post("/activity/heartbeat")
def activity_heartbeat(user: User = Depends(get_current_user)):
    user_activity.heartbeat(user.id)
    return {"ok": True}


@router.get("/users", response_model=list[AdminUserRead])
def list_users(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    users = db.scalars(select(User).order_by(User.created_at.desc(), User.id.desc())).all()
    online_ids = user_activity.online_user_ids()
    return [_admin_user_read(user, online_ids) for user in users]


@router.post("/users", response_model=AdminUserRead, status_code=status.HTTP_201_CREATED)
def create_user(
    payload: AdminUserCreate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    try:
        username = _normalize_username(payload.username)
    except CorporateIdentityError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    exists = db.scalar(
        select(func.count(User.id)).where(func.lower(User.username) == username)
    )
    if exists:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Ya existe una cuenta con ese usuario.",
        )
    role = _normalize_role(payload.role, is_superuser=payload.is_superuser)
    if role == SUPER_ADMIN_ROLE and not _is_super_admin(admin):
        raise HTTPException(status_code=403, detail="Solo un super admin puede crear otro super admin.")
    user = User(
        email=_synthetic_email(username),
        username=username,
        hashed_password=hash_password(payload.password),
        full_name=payload.full_name,
        is_active=payload.is_active,
        is_superuser=role in ADMIN_ROLES,
        role=role,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return _admin_user_read(user, user_activity.online_user_ids())


@router.post("/users/bulk", response_model=AdminBulkUserCreateResult, status_code=status.HTTP_201_CREATED)
def bulk_create_users(
    payload: AdminBulkUserCreate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    created: list[AdminBulkUserItemResult] = []
    skipped: list[AdminBulkUserItemResult] = []
    errors: list[AdminBulkUserItemResult] = []
    seen: set[str] = set()

    for item in payload.users:
        raw_username = item.username.strip()
        try:
            username = _normalize_username(raw_username)
            email = _synthetic_email(username)
        except CorporateIdentityError as exc:
            errors.append(
                AdminBulkUserItemResult(
                    username=raw_username,
                    status="error",
                    reason=str(exc),
                )
            )
            continue

        if username in seen:
            skipped.append(
                AdminBulkUserItemResult(
                    username=username,
                    email=email,
                    status="skipped",
                    reason="Usuario duplicado en la solicitud.",
                )
            )
            continue
        seen.add(username)

        exists = db.scalar(
            select(func.count(User.id)).where(func.lower(User.username) == username)
        )
        if exists:
            skipped.append(
                AdminBulkUserItemResult(
                    username=username,
                    email=email,
                    status="skipped",
                    reason="Ya existe una cuenta con ese usuario.",
                )
            )
            continue

        role = _normalize_role(item.role, is_superuser=item.is_superuser)
        if role == SUPER_ADMIN_ROLE and not _is_super_admin(admin):
            errors.append(
                AdminBulkUserItemResult(
                    username=username,
                    email=email,
                    status="error",
                    reason="Solo un super admin puede crear otro super admin.",
                )
            )
            continue

        user = User(
            email=email,
            username=username,
            hashed_password=hash_password(item.password),
            full_name=item.full_name,
            is_active=item.is_active,
            is_superuser=role in ADMIN_ROLES,
            role=role,
        )
        db.add(user)
        db.flush()
        created.append(
            AdminBulkUserItemResult(
                username=username,
                email=email,
                id=user.id,
                status="created",
            )
        )

    db.commit()
    return AdminBulkUserCreateResult(created=created, skipped=skipped, errors=errors)


@router.post("/users/send-credentials")
def send_user_credentials(
    payload: AdminUserCredentialsEmail,
    _admin: User = Depends(require_admin),
):
    try:
        _send_credentials_email(payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"No se pudieron enviar las credenciales por Tulki: {exc}",
        ) from exc
    return {"ok": True}


@router.post("/users/{user_id}/revoke-sessions", response_model=AdminUserRead)
def revoke_user_sessions(
    user_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="Usuario no encontrado.")
    user.session_version += 1
    user.last_session_revoked_at = datetime.utcnow()
    db.add(user)
    db.commit()
    db.refresh(user)
    return _admin_user_read(user, user_activity.online_user_ids())


@router.patch("/users/{user_id}", response_model=AdminUserRead)
def update_user(
    user_id: int,
    payload: AdminUserUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="Usuario no encontrado.")

    target_role = _effective_role(user)
    role_is_changing = False
    if payload.role is not None:
        target_role = _normalize_role(payload.role, is_superuser=payload.is_superuser or False)
        role_is_changing = target_role != _effective_role(user)
    elif payload.is_superuser is not None and payload.is_superuser != user.is_superuser:
        target_role = ADMIN_ROLE if payload.is_superuser else USER_ROLE
        role_is_changing = True

    if role_is_changing:
        current_role = _effective_role(user)
        if (current_role == SUPER_ADMIN_ROLE or target_role == SUPER_ADMIN_ROLE) and not _is_super_admin(admin):
            raise HTTPException(
                status_code=403,
                detail="Solo un super admin puede asignar o retirar el rol super admin.",
            )
        if user.id == admin.id and target_role not in ADMIN_ROLES:
            raise HTTPException(
                status_code=400,
                detail="No puedes quitarte permisos de administrador a ti mismo.",
            )
        if current_role in ADMIN_ROLES and target_role not in ADMIN_ROLES:
            admin_count = int(
                db.scalar(
                    select(func.count(User.id)).where(
                        User.is_superuser.is_(True),
                        User.is_active.is_(True),
                    )
                )
                or 0
            )
            if admin_count <= 1:
                raise HTTPException(
                    status_code=400,
                    detail="Debe existir al menos un administrador activo.",
                )
        user.role = target_role
        user.is_superuser = target_role in ADMIN_ROLES

    if payload.is_active is not None:
        if user.id == admin.id and not payload.is_active:
            raise HTTPException(
                status_code=400,
                detail="No puedes desactivar tu propio usuario.",
            )
        if not payload.is_active and _effective_role(user) in ADMIN_ROLES and user.is_active:
            admin_count = int(
                db.scalar(
                    select(func.count(User.id)).where(
                        User.is_superuser.is_(True),
                        User.is_active.is_(True),
                    )
                )
                or 0
            )
            if admin_count <= 1:
                raise HTTPException(
                    status_code=400,
                    detail="Debe existir al menos un administrador activo.",
                )
        user.is_active = payload.is_active

    db.add(user)
    db.commit()
    db.refresh(user)
    return _admin_user_read(user, user_activity.online_user_ids())


@router.delete("/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_user(
    user_id: int,
    confirmation: str = Query(...),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    if confirmation != "eliminar":
        raise HTTPException(status_code=400, detail='Debes escribir exactamente "eliminar".')
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="Usuario no encontrado.")
    if user.id == admin.id:
        raise HTTPException(status_code=400, detail="No puedes eliminar tu propio usuario.")
    if _effective_role(user) == SUPER_ADMIN_ROLE and not _is_super_admin(admin):
        raise HTTPException(status_code=403, detail="Solo un super admin puede eliminar otro super admin.")
    if user.is_superuser and user.is_active:
        admin_count = int(
            db.scalar(
                select(func.count(User.id)).where(
                    User.is_superuser.is_(True),
                    User.is_active.is_(True),
                )
            )
            or 0
        )
        if admin_count <= 1:
            raise HTTPException(status_code=400, detail="Debe existir al menos un administrador activo.")
    db.execute(update(AdminRequest).where(AdminRequest.requester_id == user.id).values(requester_id=None))
    db.execute(update(AdminRequest).where(AdminRequest.reviewer_id == user.id).values(reviewer_id=None))
    db.execute(update(AuditLog).where(AuditLog.actor_user_id == user.id).values(actor_user_id=None))
    for model in (Secret, GlobalVariable, IntegrationConnection, Project, ExecutionPool, ExecutionQueue):
        for row in db.scalars(select(model).where(model.owner_id == user.id)).all():
            db.delete(row)
    for permission in db.scalars(select(WorkflowPermission).where(WorkflowPermission.user_id == user.id)).all():
        db.delete(permission)
    for schedule in db.scalars(select(Schedule).where(Schedule.owner_id == user.id)).all():
        db.delete(schedule)
    for workflow in db.scalars(select(Workflow).where(Workflow.owner_id == user.id)).all():
        db.delete(workflow)
    db.delete(user)
    db.commit()
    return None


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


@router.get("/requests", response_model=list[AdminRequestRead])
def list_admin_requests(
    status: Optional[AdminRequestStatus] = Query(default=None),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    stmt = select(AdminRequest).order_by(AdminRequest.created_at.desc(), AdminRequest.id.desc())
    if status is not None:
        stmt = stmt.where(AdminRequest.status == status)
    return [_request_read(db, item) for item in db.scalars(stmt).all()]


@router.get("/requests/pending-count")
def admin_requests_pending_count(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    count = db.scalar(
        select(func.count(AdminRequest.id)).where(AdminRequest.status == AdminRequestStatus.PENDING)
    ) or 0
    return {"pending": count}


@router.get("/requests/{request_id}", response_model=AdminRequestRead)
def get_admin_request(
    request_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    request = db.get(AdminRequest, request_id)
    if not request:
        raise HTTPException(status_code=404, detail="Solicitud no encontrada.")
    return _request_read(db, request)


@router.post("/requests/{request_id}/approve", response_model=AdminRequestRead)
def approve_admin_request(
    request_id: int,
    payload: AdminRequestReview,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    request = db.get(AdminRequest, request_id)
    if not request:
        raise HTTPException(status_code=404, detail="Solicitud no encontrada.")
    if request.status != AdminRequestStatus.PENDING:
        raise HTTPException(status_code=400, detail="La solicitud ya fue revisada.")

    request.status = AdminRequestStatus.IN_PROGRESS
    request.reviewer_id = admin.id
    request.review_comment = payload.comment
    db.add(request)

    request_type = request.request_type.value if hasattr(request.request_type, "value") else str(request.request_type)
    configured_schedule: Schedule | None = None
    source_schedule_to_remove: int | None = None
    final_status = AdminRequestStatus.APPROVED
    try:
        if request_type == "mesh_configuration":
            _apply_mesh_resource_mapping(db, request, admin, payload)
            _take_mesh_operational_ownership(db, request, admin)
            _freeze_mesh_workflow_release(db, request, admin)
            configured_schedule = _activate_mesh_schedule_for_admin(db, request, admin)
            final_status = AdminRequestStatus.CONFIGURED
        elif request_type == "mesh_schedule_run" and request.workflow_id:
            logical_raw = (request.payload or {}).get("logical_date")
            logical_date = None
            if logical_raw:
                try:
                    logical_date = datetime.fromisoformat(str(logical_raw))
                except ValueError:
                    logical_date = None
            try:
                trigger_workflow_run(
                    db,
                    int(request.workflow_id),
                    trigger="mesh_approved",
                    schedule_id=request.schedule_id,
                    logical_date=logical_date,
                    run_config={
                        "admin_request_id": request.id,
                        "approved_by": admin.id,
                        "mesh": True,
                        "request_payload": request.payload or {},
                    },
                )
            except ExecutionConcurrencyError as exc:
                raise HTTPException(status_code=409, detail=str(exc)) from exc
        request.status = final_status
        request.reviewed_at = datetime.utcnow()
        db.add(request)

        if configured_schedule is not None:
            if configured_schedule.is_active:
                try:
                    dagflow_scheduler.sync_schedule(configured_schedule)
                except ValueError as exc:
                    raise HTTPException(
                        status_code=400,
                        detail=(
                            "No se pudo activar la calendarización de malla. "
                            f"Revisa la frecuencia, hora o expresión cron: {exc}"
                        ),
                    ) from exc
                except Exception as exc:
                    logger.exception(
                        "Could not sync approved mesh schedule",
                        extra={
                            "admin_request_id": request.id,
                            "schedule_id": configured_schedule.id,
                            "workflow_id": configured_schedule.workflow_id,
                        },
                    )
                    raise HTTPException(
                        status_code=500,
                        detail=(
                            "La solicitud fue validada, pero Dagflow no pudo registrar el job "
                            f"en el scheduler: {exc}"
                        ),
                    ) from exc
            else:
                dagflow_scheduler.remove_schedule(configured_schedule.id)
            db.add(configured_schedule)

        if (
            source_schedule_to_remove is not None
            and (configured_schedule is None or source_schedule_to_remove != configured_schedule.id)
        ):
            dagflow_scheduler.remove_schedule(source_schedule_to_remove)

        db.commit()
    except ValueError as exc:
        db.rollback()
        request = db.get(AdminRequest, request_id)
        if request:
            request.status = AdminRequestStatus.PENDING
            request.reviewer_id = None
            request.review_comment = None
            db.add(request)
            db.commit()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except HTTPException:
        db.rollback()
        if configured_schedule is not None:
            dagflow_scheduler.remove_schedule(configured_schedule.id)
        raise
    except Exception as exc:
        db.rollback()
        if configured_schedule is not None:
            dagflow_scheduler.remove_schedule(configured_schedule.id)
        logger.exception(
            "Could not approve admin request",
            extra={"admin_request_id": request_id, "request_type": request_type},
        )
        raise HTTPException(
            status_code=500,
            detail=f"No se pudo aprobar la solicitud. Detalle técnico: {exc}",
        ) from exc

    db.refresh(request)
    return _request_read(db, request)


@router.post("/requests/{request_id}/reject", response_model=AdminRequestRead)
def reject_admin_request(
    request_id: int,
    payload: AdminRequestReview,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    request = db.get(AdminRequest, request_id)
    if not request:
        raise HTTPException(status_code=404, detail="Solicitud no encontrada.")
    if request.status != AdminRequestStatus.PENDING:
        raise HTTPException(status_code=400, detail="La solicitud ya fue revisada.")
    request.status = AdminRequestStatus.REJECTED
    request.reviewer_id = admin.id
    request.review_comment = payload.comment
    request.reviewed_at = datetime.utcnow()
    db.add(request)
    db.commit()
    rejected_type = request.request_type.value if hasattr(request.request_type, "value") else str(request.request_type)
    if rejected_type == "mesh_configuration" and request.schedule_id:
        dagflow_scheduler.remove_schedule(request.schedule_id)
    db.refresh(request)
    return _request_read(db, request)


@router.post("/requests/{request_id}/cancel", response_model=AdminRequestRead)
def cancel_admin_request(
    request_id: int,
    payload: AdminRequestReview,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    request = db.get(AdminRequest, request_id)
    if not request:
        raise HTTPException(status_code=404, detail="Solicitud no encontrada.")
    if request.status not in {AdminRequestStatus.PENDING, AdminRequestStatus.IN_PROGRESS}:
        raise HTTPException(status_code=400, detail="Solo se pueden cancelar solicitudes pendientes o en proceso.")
    request.status = AdminRequestStatus.CANCELLED
    request.reviewer_id = admin.id
    request.review_comment = payload.comment
    request.reviewed_at = datetime.utcnow()
    db.add(request)
    request_type = request.request_type.value if hasattr(request.request_type, "value") else str(request.request_type)
    if request_type == "mesh_configuration" and request.schedule_id:
        schedule = db.get(Schedule, request.schedule_id)
        if schedule:
            schedule.is_active = False
            db.add(schedule)
    db.commit()
    if request_type == "mesh_configuration" and request.schedule_id:
        dagflow_scheduler.remove_schedule(request.schedule_id)
    db.refresh(request)
    return _request_read(db, request)


@router.get("/audit", response_model=list[AdminAuditLogRead])
def list_audit_logs(
    limit: int = Query(default=200, ge=1, le=500),
    actor_user_id: Optional[int] = None,
    entity_type: Optional[str] = None,
    status_code: Optional[int] = None,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    stmt = select(AuditLog).order_by(AuditLog.created_at.desc(), AuditLog.id.desc()).limit(limit)
    if actor_user_id is not None:
        stmt = stmt.where(AuditLog.actor_user_id == actor_user_id)
    if entity_type:
        stmt = stmt.where(AuditLog.entity_type == entity_type)
    if status_code is not None:
        stmt = stmt.where(AuditLog.status_code == status_code)

    logs = db.scalars(stmt).all()
    return [
        AdminAuditLogRead(
            id=log.id,
            actor_user_id=log.actor_user_id,
            actor_username=_username_from_actor_email(log.actor_email),
            actor_email=log.actor_email,
            action=log.action,
            entity_type=log.entity_type,
            entity_id=log.entity_id,
            ip_address=log.ip_address,
            status_code=log.status_code,
            metadata_json=log.metadata_json or {},
            created_at=log.created_at,
        )
        for log in logs
    ]
