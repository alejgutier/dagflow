from __future__ import annotations

import ipaddress
from typing import Any

from fastapi import HTTPException, Request, status
from sqlalchemy.orm import Session

from ..config import settings
from ..engine.email_messages import enabled_email_configs
from ..models.integration_connection import IntegrationConnection, IntegrationProvider
from ..models.node import NodeType
from ..models.project import Project, ProjectSource
from ..models.user import User
from ..models.workflow import Workflow


SERVER_LOCAL_RESOURCE_MESSAGE = (
    "Esta accion necesita recursos de tu computador, como archivos, Git, ODBC o "
    "ejecucion local. Abre Dagflow desde localhost para que el runtime embebido use las "
    "rutas de este equipo. Alternativa: exporta el flujo para malla."
)


def request_client_host(request: Request) -> str:
    return (request.client.host if request.client else "") or ""


def is_loopback_host(host: str) -> bool:
    normalized = (host or "").strip().lower()
    if normalized in {"localhost", "localhost.localdomain"}:
        return True
    if normalized.startswith("[") and normalized.endswith("]"):
        normalized = normalized[1:-1]
    try:
        return ipaddress.ip_address(normalized).is_loopback
    except ValueError:
        return False


def is_local_request(request: Request) -> bool:
    return is_loopback_host(request_client_host(request))


def can_use_server_local_resources(user: User, request: Request) -> bool:
    if settings.local_library_mode:
        return True
    return bool(getattr(user, "is_superuser", False) or is_local_request(request))


def assert_server_local_resource_allowed(
    user: User,
    request: Request,
    *,
    action: str,
) -> None:
    if can_use_server_local_resources(user, request):
        return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=f"{SERVER_LOCAL_RESOURCE_MESSAGE} Accion bloqueada: {action}.",
    )


def remote_project_source_status(project: Project) -> dict[str, Any]:
    source = project.source.value if hasattr(project.source, "value") else str(project.source)
    return {
        "source": source,
        "prepared": False,
        "path": None,
        "repo_url": project.repo_url if project.source == ProjectSource.AZURE_DEVOPS else None,
        "branch": project.repo_branch,
        "has_credentials": bool(project.azure_pat),
        "error": (
            "Referencia remota: Dagflow local no clonara ni leera este proyecto en nombre "
            "de otra persona. Prepara el proyecto en este equipo o exporta el flujo para "
            "malla con las rutas y credenciales que deba ajustar el importador."
        ),
    }


def _node_label(node) -> str:
    return f"{node.name} ({node.type.value if hasattr(node.type, 'value') else node.type})"


def _project_resource_reason(db: Session, node) -> str | None:
    project_id = (node.config or {}).get("project_id")
    if not project_id:
        return None
    try:
        project = db.get(Project, int(project_id))
    except (TypeError, ValueError):
        project = None
    if not project:
        return None
    if project.source == ProjectSource.LOCAL:
        return f"{_node_label(node)} usa una ruta local de proyecto."
    if project.source == ProjectSource.AZURE_DEVOPS:
        return f"{_node_label(node)} requiere clonar o actualizar un repositorio en disco."
    return None


def _connection_requires_server_local_resource(db: Session, connection_id: object) -> bool:
    try:
        conn = db.get(IntegrationConnection, int(connection_id))
    except (TypeError, ValueError):
        return False
    return bool(conn and conn.provider == IntegrationProvider.IMPALA_ODBC)


def _connection_ids_for_node(node) -> list[object]:
    config = node.config or {}
    if node.type in {NodeType.PYTHON_PROJECT, NodeType.RUN_CDP_JOB}:
        outputs = config.get("output_tables")
        if isinstance(outputs, list):
            return [item["connection_id"] for item in outputs if isinstance(item, dict) and item.get("connection_id")]
    if node.type == NodeType.QUERY_LZ and config.get("connection_id"):
        return [config.get("connection_id")]
    if node.type in {NodeType.TABLE_INGESTION_STATS, NodeType.DATA_QUALITY_LZ} and config.get("connection_id"):
        return [config.get("connection_id")]
    if node.type == NodeType.HARBOR:
        ids: list[object] = []
        if config.get("source_connection_id"):
            ids.append(config.get("source_connection_id"))
        if config.get("target_connection_id"):
            ids.append(config.get("target_connection_id"))
        return ids
    if node.type == NodeType.SPARKY and config.get("connection_id"):
        return [config.get("connection_id")]
    if node.type == NodeType.SENSOR and config.get("connection_id"):
        sensor_type = str(config.get("sensor_type") or "query_lz_ingestion")
        if sensor_type == "query_lz_ingestion":
            return [config.get("connection_id")]
    return []


def _email_uses_local_attachments(node_type, config: dict) -> bool:
    if node_type == NodeType.SEND_EMAIL:
        return any(message.get("attachments") for message in enabled_email_configs(config))
    if node_type == NodeType.SUPER_NODE:
        children = config.get("internal_nodes")
        return isinstance(children, list) and any(
            isinstance(child, dict)
            and _email_uses_local_attachments(child.get("type"), child.get("config") or {})
            for child in children
        )
    return False


def workflow_server_local_resource_reasons(db: Session, workflow: Workflow) -> list[str]:
    reasons: list[str] = []
    for node in workflow.nodes:
        if node.type == NodeType.PYTHON_PROJECT:
            reason = _project_resource_reason(db, node)
            if reason:
                reasons.append(reason)
        elif node.type == NodeType.PYTHON_SCRIPT:
            reasons.append(f"{_node_label(node)} ejecuta un script desde el filesystem.")
        elif node.type == NodeType.SHELL_COMMAND:
            reasons.append(f"{_node_label(node)} ejecuta comandos en el sistema operativo.")
        elif node.type == NodeType.ATLAS_GENERATOR_YAML:
            reasons.append(f"{_node_label(node)} materializa y ejecuta YAML localmente.")
        elif node.type == NodeType.RUN_CDP_JOB and (node.config or {}).get("script_path"):
            reasons.append(f"{_node_label(node)} referencia un archivo local para el job.")
        elif node.type == NodeType.SPARKY and (node.config or {}).get("upload_mode") in {"csv", "excel"}:
            reasons.append(f"{_node_label(node)} sube un archivo local con Sparky.")
        elif _email_uses_local_attachments(node.type, node.config or {}):
            reasons.append(f"{_node_label(node)} adjunta uno o más archivos locales.")

        for connection_id in _connection_ids_for_node(node):
            if _connection_requires_server_local_resource(db, connection_id):
                reasons.append(f"{_node_label(node)} usa una conexion Impala ODBC local.")
    return reasons


def condition_config_server_local_resource_reasons(
    db: Session,
    condition_config: dict | None,
) -> list[str]:
    config = condition_config or {}
    connection_id = config.get("connection_id")
    if connection_id and _connection_requires_server_local_resource(db, connection_id):
        return ["La condicion de calendarizacion usa una conexion Impala ODBC local."]
    return []


def assert_workflow_server_execution_allowed(
    db: Session,
    workflow: Workflow,
    user: User,
    request: Request,
    *,
    action: str,
) -> None:
    if can_use_server_local_resources(user, request):
        return
    reasons = workflow_server_local_resource_reasons(db, workflow)
    if not reasons:
        return
    visible_reasons = "; ".join(reasons[:4])
    if len(reasons) > 4:
        visible_reasons += f"; +{len(reasons) - 4} mas"
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=(
            f"{SERVER_LOCAL_RESOURCE_MESSAGE} Accion bloqueada: {action}. "
            f"Recursos detectados: {visible_reasons}."
        ),
    )


def assert_schedule_server_execution_allowed(
    db: Session,
    workflow: Workflow,
    condition_config: dict | None,
    user: User,
    request: Request,
    *,
    action: str,
) -> None:
    if can_use_server_local_resources(user, request):
        return
    reasons = workflow_server_local_resource_reasons(db, workflow)
    reasons.extend(condition_config_server_local_resource_reasons(db, condition_config))
    if not reasons:
        return
    visible_reasons = "; ".join(reasons[:4])
    if len(reasons) > 4:
        visible_reasons += f"; +{len(reasons) - 4} mas"
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=(
            f"{SERVER_LOCAL_RESOURCE_MESSAGE} Accion bloqueada: {action}. "
            f"Recursos detectados: {visible_reasons}."
        ),
    )
