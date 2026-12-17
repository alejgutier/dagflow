from __future__ import annotations

import re
from datetime import datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import settings
from ..engine.graph_validation import is_configuration_issue, validate_graph_payload
from ..engine.email_messages import email_dependency_config
from ..engine.sensor_contract import normalize_sensor_output_mode
from ..engine.source_manager import get_project_source_status, get_project_workdir
from ..engine.super_nodes import iter_workflow_nodes
from ..models.integration_connection import IntegrationConnection, IntegrationProvider
from ..models.execution import Execution, ExecutionStatus
from ..models.node import NodeType
from ..models.project import Project, ProjectSource
from ..models.secret import Secret
from ..models.workflow import Workflow
from ..schemas.operations import WorkflowPreflightItem, WorkflowPreflightRead
from ..schemas.workflow import EdgeIn, GraphPayload, NodeIn
from .workflow_parameters import effective_workflow_parameters
from .shell_execution import prepare_shell_interpreter
from .runtime_security import RuntimeSecurityError
from .python_project_diagnostics import inspect_project_environment


_PARAM_PATTERN = re.compile(r"\$([^\W\d][\w.-]*)", re.UNICODE)


def _scoped_workflow_items(
    workflow: Workflow,
    *,
    start_node_key: str | None = None,
    requested_node_keys: list[str] | tuple[str, ...] | set[str] | None = None,
) -> tuple[list[Any], list[Any]]:
    nodes = list(workflow.nodes)
    edges = list(workflow.edges)
    if not start_node_key and not requested_node_keys:
        return nodes, edges

    node_keys = {node.node_key for node in nodes}
    if start_node_key and start_node_key not in node_keys:
        return [], []

    if requested_node_keys:
        allowed = {str(key) for key in requested_node_keys if str(key) in node_keys}
    else:
        children: dict[str, list[str]] = {}
        for edge in edges:
            children.setdefault(edge.source_node_key, []).append(edge.target_node_key)
        allowed: set[str] = set()
        stack = [start_node_key] if start_node_key else []
        while stack:
            node_key = stack.pop()
            if node_key in allowed:
                continue
            allowed.add(node_key)
            stack.extend(children.get(node_key, []))

    scoped_nodes = [node for node in nodes if node.node_key in allowed]
    scoped_edges = [
        edge for edge in edges
        if edge.source_node_key in allowed and edge.target_node_key in allowed
    ]
    return scoped_nodes, scoped_edges


def _status_counts(items: list[WorkflowPreflightItem]) -> tuple[int, int]:
    errors = sum(1 for item in items if item.status == "error")
    warnings = sum(1 for item in items if item.status == "warning")
    return errors, warnings


def _summary(items: list[WorkflowPreflightItem]) -> dict[str, Any]:
    totals = {"ok": 0, "warning": 0, "error": 0}
    categories: dict[str, dict[str, int]] = {}
    for item in items:
        totals[item.status] += 1
        bucket = categories.setdefault(item.category, {"ok": 0, "warning": 0, "error": 0})
        bucket[item.status] += 1
    return {"totals": totals, "categories": categories}


def _last_execution_context(
    db: Session, workflow_id: int
) -> tuple[Execution | None, Execution | None, float | None]:
    latest = db.scalar(
        select(Execution)
        .where(Execution.workflow_id == workflow_id)
        .order_by(Execution.id.desc())
    )
    last_success = db.scalar(
        select(Execution)
        .where(Execution.workflow_id == workflow_id)
        .where(Execution.status == ExecutionStatus.SUCCESS)
        .order_by(Execution.id.desc())
    )
    duration = None
    if last_success and last_success.started_at and last_success.finished_at:
        duration = max(
            0.0,
            (last_success.finished_at - last_success.started_at).total_seconds(),
        )
    return latest, last_success, duration


def workflow_execution_contexts(
    db: Session,
    workflow_ids: list[int] | tuple[int, ...] | set[int],
) -> dict[int, tuple[Execution | None, Execution | None, float | None]]:
    """Load list-card execution context in a bounded number of queries.

    ``build_workflow_preflight`` historically queried latest and latest-success
    once per workflow. The catalogue endpoint uses this batch projection to
    keep one browser request from becoming an N+1 database workload.
    """
    ids = sorted({int(value) for value in workflow_ids})
    if not ids:
        return {}
    latest_ids = {
        int(value)
        for value in db.scalars(
            select(func.max(Execution.id))
            .where(Execution.workflow_id.in_(ids))
            .group_by(Execution.workflow_id)
        ).all()
        if value is not None
    }
    last_success_ids = {
        int(value)
        for value in db.scalars(
            select(func.max(Execution.id))
            .where(Execution.workflow_id.in_(ids))
            .where(Execution.status == ExecutionStatus.SUCCESS)
            .group_by(Execution.workflow_id)
        ).all()
        if value is not None
    }
    execution_ids = latest_ids | last_success_ids
    executions_by_id = (
        {
            int(execution.id): execution
            for execution in db.scalars(
                select(Execution).where(Execution.id.in_(execution_ids))
            ).all()
        }
        if execution_ids
        else {}
    )
    latest_by_workflow = {
        int(execution.workflow_id): execution
        for execution_id in latest_ids
        if (execution := executions_by_id.get(execution_id)) is not None
    }
    success_by_workflow = {
        int(execution.workflow_id): execution
        for execution_id in last_success_ids
        if (execution := executions_by_id.get(execution_id)) is not None
    }
    contexts: dict[int, tuple[Execution | None, Execution | None, float | None]] = {}
    for workflow_id in ids:
        latest = latest_by_workflow.get(workflow_id)
        last_success = success_by_workflow.get(workflow_id)
        duration = None
        if last_success and last_success.started_at and last_success.finished_at:
            duration = max(
                0.0,
                (last_success.finished_at - last_success.started_at).total_seconds(),
            )
        contexts[workflow_id] = (latest, last_success, duration)
    return contexts


def _node_payload(node) -> NodeIn:
    return NodeIn(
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


def _edge_payload(edge) -> EdgeIn:
    return EdgeIn(
        source_node_key=edge.source_node_key,
        target_node_key=edge.target_node_key,
        condition=edge.condition,
        label=edge.label,
    )


def _graph_payload(workflow: Workflow, *, nodes: list[Any] | None = None, edges: list[Any] | None = None) -> GraphPayload:
    scoped_nodes = nodes if nodes is not None else list(workflow.nodes)
    scoped_edges = edges if edges is not None else list(workflow.edges)
    return GraphPayload(
        nodes=[_node_payload(node) for node in scoped_nodes],
        edges=[_edge_payload(edge) for edge in scoped_edges],
        canvas_notes=[],
    )


def _add(
    items: list[WorkflowPreflightItem],
    *,
    key: str,
    category: str,
    status: str,
    label: str,
    message: str,
    node_key: str | None = None,
    action: str | None = None,
) -> None:
    items.append(
        WorkflowPreflightItem(
            key=key,
            category=category,
            status=status,  # type: ignore[arg-type]
            label=label,
            message=message,
            node_key=node_key,
            action=action,
        )
    )


def _walk_strings(value: Any):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for child in value.values():
            yield from _walk_strings(child)
    elif isinstance(value, list):
        for child in value:
            yield from _walk_strings(child)


def _iter_secret_refs(value: Any):
    if isinstance(value, dict):
        for key, child in value.items():
            if key.endswith("_secret_id") and child not in (None, ""):
                yield key, child
            yield from _iter_secret_refs(child)
    elif isinstance(value, list):
        for child in value:
            yield from _iter_secret_refs(child)


def _connection_ids_for_node(node) -> list[object]:
    config = node.config or {}
    if node.type in {NodeType.QUERY_LZ, NodeType.TABLE_INGESTION_STATS, NodeType.DATA_QUALITY_LZ}:
        return [config.get("connection_id")] if config.get("connection_id") else []
    if node.type == NodeType.HARBOR:
        ids = []
        if config.get("source_connection_id"):
            ids.append(config.get("source_connection_id"))
        if config.get("target_connection_id"):
            ids.append(config.get("target_connection_id"))
        return ids
    if node.type == NodeType.SPARKY:
        return [config.get("connection_id")] if config.get("connection_id") else []
    if node.type == NodeType.SENSOR:
        sensor_type = str(config.get("sensor_type") or "query_lz_ingestion")
        if sensor_type == "query_lz_ingestion" and config.get("connection_id"):
            return [config.get("connection_id")]
    return []


def _check_project(
    db: Session,
    items: list[WorkflowPreflightItem],
    *,
    node,
    owner_id: int | None,
    server_local_resources_allowed: bool,
    check_python_environment: bool = False,
    environment_cache: dict | None = None,
) -> None:
    config = node.config or {}
    project_id = config.get("project_id")
    if not project_id:
        return
    try:
        project = db.get(Project, int(project_id), populate_existing=True)
    except (TypeError, ValueError):
        project = None
    if not project or (owner_id is not None and project.owner_id not in {None, owner_id}):
        _add(
            items,
            key=f"project_missing:{node.node_key}",
            category="projects",
            status="error",
            label="Proyecto no disponible",
            message=f"El nodo '{node.name}' apunta a un proyecto que no existe o no pertenece al dueño del flujo.",
            node_key=node.node_key,
            action="Revisa el proyecto en la sección Proyectos.",
        )
        return

    if config.get("execution_mode") != "file" and not str(project.entry_point or "").strip():
        _add(
            items,
            key=f"project_entry_point_missing:{node.node_key}",
            category="projects",
            status="error",
            label="Punto de entrada obligatorio",
            message=f"El nodo '{node.name}' ejecuta el proyecto '{project.name}' en modo orquestado y necesita un punto de entrada.",
            node_key=node.node_key,
            action="Configura Punto de entrada en Proyectos o cambia el nodo a Elegir archivo principal .py.",
        )
        return

    if project.source == ProjectSource.LOCAL:
        if not project.local_path:
            _add(
                items,
                key=f"project_path_missing:{node.node_key}",
                category="projects",
                status="error",
                label="Ruta local faltante",
                message=f"El proyecto '{project.name}' no tiene ruta local configurada.",
                node_key=node.node_key,
                action="Revisa el proyecto en la sección Proyectos.",
            )
            return
        if not server_local_resources_allowed:
            _add(
                items,
                key=f"project_remote_local_blocked:{node.node_key}",
                category="projects",
                status="error",
                label="Proyecto local fuera de alcance",
                message=(
                    f"El proyecto '{project.name}' es una ruta local del usuario. "
                    "Este servidor no puede leerla ni ejecutarla por una sesion remota."
                ),
                node_key=node.node_key,
                action="Ejecuta desde el motor local o solicita malla/admin.",
            )
            return
        try:
            get_project_workdir(project)
        except Exception as exc:
            _add(
                items,
                key=f"project_path_inaccessible:{node.node_key}",
                category="projects",
                status="error",
                label="Ruta de proyecto inaccesible",
                message=f"No se pudo leer '{project.name}'. Revisa la ruta o el mapeo Docker/Windows. Detalle: {exc}",
                node_key=node.node_key,
                action="Revisa el proyecto en la sección Proyectos.",
            )
            return
    elif project.source == ProjectSource.AZURE_DEVOPS:
        if not server_local_resources_allowed:
            _add(
                items,
                key=f"project_remote_clone_blocked:{node.node_key}",
                category="projects",
                status="error",
                label="Clonacion remota bloqueada",
                message=(
                    f"El proyecto Azure DevOps '{project.name}' requiere preparar archivos en disco. "
                    "Dagflow no lo clonara en el PC servidor para un usuario remoto."
                ),
                node_key=node.node_key,
                action="Ejecuta desde el motor local o solicita malla/admin.",
            )
            return
        if not project.repo_url:
            _add(
                items,
                key=f"project_repo_missing:{node.node_key}",
                category="projects",
                status="error",
                label="Repositorio faltante",
                message=f"El proyecto Azure DevOps '{project.name}' no tiene URL de repositorio.",
                node_key=node.node_key,
                action="Revisa el proyecto en la sección Proyectos.",
            )
        protected_copy = project.preserve_local_source and bool(get_project_source_status(project)["prepared"])
        if not protected_copy and not (project.azure_pat or settings.azure_devops_pat):
            _add(
                items,
                key=f"project_pat_missing:{node.node_key}",
                category="projects",
                status="error",
                label="PAT faltante",
                message=f"El proyecto Azure DevOps '{project.name}' necesita PAT en el proyecto o AZURE_DEVOPS_PAT.",
                node_key=node.node_key,
                action="Revisa el proyecto en la sección Proyectos.",
            )

    if check_python_environment and server_local_resources_allowed:
        include_package = config.get("execution_mode") != "file" or bool(config.get("install_project_package"))
        for check in inspect_project_environment(project, probe_cache=environment_cache, include_package=include_package):
            _add(
                items,
                key=f"project_environment:{node.node_key}:{check.key}",
                category="projects",
                status=check.status,
                label=f"{node.name} · {check.label}",
                message=check.message,
                node_key=node.node_key,
                action=check.action,
            )


def _check_connection(
    db: Session,
    items: list[WorkflowPreflightItem],
    *,
    node,
    connection_id: object,
    owner_id: int | None,
    server_local_resources_allowed: bool,
) -> None:
    try:
        conn = db.get(IntegrationConnection, int(connection_id), populate_existing=True)
    except (TypeError, ValueError):
        conn = None
    if not conn or (owner_id is not None and conn.owner_id not in {None, owner_id}):
        _add(
            items,
            key=f"connection_missing:{node.node_key}:{connection_id}",
            category="connections",
            status="error",
            label="Conexión no disponible",
            message=f"El nodo '{node.name}' usa una conexión que no existe o no pertenece al dueño del flujo.",
            node_key=node.node_key,
            action="Valida la conexión en Conexiones.",
        )
        return
    if not conn.is_active:
        _add(
            items,
            key=f"connection_inactive:{node.node_key}:{conn.id}",
            category="connections",
            status="error",
            label="Conexión inactiva",
            message=f"La conexión '{conn.name}' está inactiva.",
            node_key=node.node_key,
            action="Valida la conexión en Conexiones.",
        )
        return
    if conn.provider == IntegrationProvider.IMPALA_ODBC and not server_local_resources_allowed:
        _add(
            items,
            key=f"connection_remote_odbc_blocked:{node.node_key}:{conn.id}",
            category="connections",
            status="error",
            label="ODBC local fuera de alcance",
            message=(
                f"La conexion '{conn.name}' usa un DSN ODBC local. "
                "Una sesion remota no debe validar ni ejecutar contra el ODBC del servidor."
            ),
            node_key=node.node_key,
            action="Valida desde el motor local o solicita malla/admin.",
        )
        return
    if conn.last_health_status == "failed":
        _add(
            items,
            key=f"connection_failed:{node.node_key}:{conn.id}",
            category="connections",
            status="error",
            label="Health check fallido",
            message=f"La conexión '{conn.name}' falló en el último health check: {conn.last_health_message or 'sin detalle'}.",
            node_key=node.node_key,
            action="Valida la conexión en Conexiones.",
        )
    elif not conn.last_health_status:
        _add(
            items,
            key=f"connection_unchecked:{node.node_key}:{conn.id}",
            category="connections",
            status="warning",
            label="Conexión sin validar",
            message=f"La conexión '{conn.name}' aún no tiene health check. Puedes ejecutarlo en Conexiones.",
            node_key=node.node_key,
            action="Valida la conexión en Conexiones.",
        )


def _active_outlook_connection(db: Session, owner_id: int | None) -> IntegrationConnection | None:
    if owner_id is not None:
        conn = db.scalar(
            select(IntegrationConnection)
            .where(IntegrationConnection.provider == IntegrationProvider.MICROSOFT_OUTLOOK)
            .where(IntegrationConnection.is_active.is_(True))
            .where(IntegrationConnection.owner_id == owner_id)
            .order_by(IntegrationConnection.id.desc())
        )
        if conn:
            return conn
    return db.scalar(
        select(IntegrationConnection)
        .where(IntegrationConnection.provider == IntegrationProvider.MICROSOFT_OUTLOOK)
        .where(IntegrationConnection.is_active.is_(True))
        .where(IntegrationConnection.owner_id.is_(None))
        .order_by(IntegrationConnection.id.desc())
    )


def _check_send_email_engine(
    db: Session,
    items: list[WorkflowPreflightItem],
    *,
    node,
    owner_id: int | None,
) -> None:
    config = node.config or {}
    engine = str(config.get("mail_engine") or "auto").strip().lower()
    if engine not in {"graph", "microsoft_graph"}:
        return
    connection_id = config.get("connection_id")
    if connection_id in (None, ""):
        conn = _active_outlook_connection(db, owner_id)
    else:
        try:
            conn = db.get(IntegrationConnection, int(connection_id))
        except (TypeError, ValueError):
            conn = None
    if not conn or conn.provider != IntegrationProvider.MICROSOFT_OUTLOOK or conn.owner_id not in {None, owner_id}:
        _add(
            items,
            key=f"send_email_graph_missing:{node.node_key}",
            category="connections",
            status="error",
            label="Conexión Microsoft Graph no disponible",
            message=f"'{node.name}' necesita una conexión Microsoft Graph del dueño del flujo para enviar.",
            node_key=node.node_key,
            action="Crea o prueba la conexión en Conexiones y selecciónala en Send Email.",
        )
        return
    _check_connection(db, items, node=node, connection_id=conn.id, owner_id=owner_id, server_local_resources_allowed=True)


def _check_secret(
    db: Session,
    items: list[WorkflowPreflightItem],
    *,
    node,
    config_key: str,
    secret_id: object,
    owner_id: int | None,
) -> None:
    try:
        secret = db.get(Secret, int(secret_id), populate_existing=True)
    except (TypeError, ValueError):
        secret = None
    if not secret or (owner_id is not None and secret.owner_id != owner_id):
        _add(
            items,
            key=f"secret_missing:{node.node_key}:{config_key}",
            category="secrets",
            status="error",
            label="Secret faltante",
            message=f"El nodo '{node.name}' usa un secret que no existe o no pertenece al dueño del flujo.",
            node_key=node.node_key,
            action="Revisa Secrets Vault.",
        )
        return
    if not secret.is_active:
        _add(
            items,
            key=f"secret_inactive:{node.node_key}:{config_key}",
            category="secrets",
            status="error",
            label="Secret inactivo",
            message=f"El secret '{secret.name}' usado por '{node.name}' está inactivo.",
            node_key=node.node_key,
            action="Revisa Secrets Vault.",
        )


def _check_parameters(
    items: list[WorkflowPreflightItem],
    *,
    workflow: Workflow,
    node,
) -> None:
    known = set(effective_workflow_parameters(workflow.parameters or {}).keys())
    known.update(_sensor_output_parameters_for_target(workflow, node.node_key))
    unknown: set[str] = set()
    config = node.config or {}
    if node.type == NodeType.SEND_EMAIL:
        config = email_dependency_config(config)
    for value in _walk_strings(config):
        for match in _PARAM_PATTERN.finditer(value):
            token = match.group(1)
            if token not in known:
                unknown.add(token)
    if unknown:
        _add(
            items,
            key=f"params_unresolved:{node.node_key}",
            category="parameters",
            status="warning",
            label="Parámetro no resuelto",
            message=f"El nodo '{node.name}' referencia parámetro(s) no definidos: {', '.join(sorted(unknown))}.",
            node_key=node.node_key,
            action="Crea el parámetro del flujo o corrige el token.",
        )


def _node_is_reachable(
    source_node_key: str,
    target_node_key: str,
    children: dict[str, list[str]],
) -> bool:
    if source_node_key == target_node_key:
        return True
    pending = [source_node_key]
    seen: set[str] = set()
    while pending:
        current = pending.pop()
        if current in seen:
            continue
        seen.add(current)
        for child in children.get(current, []):
            if child == target_node_key:
                return True
            pending.append(child)
    return False


def _sensor_output_parameters_for_target(workflow: Workflow, target_node_key: str) -> set[str]:
    """Expose only Sensor route aliases that can reach the target node."""
    edges = list(workflow.edges)
    children: dict[str, list[str]] = {}
    for edge in edges:
        children.setdefault(edge.source_node_key, []).append(edge.target_node_key)

    parameters: set[str] = set()
    for sensor in workflow.nodes:
        if sensor.type != NodeType.SENSOR or sensor.node_key == target_node_key:
            continue
        output_mode = normalize_sensor_output_mode(sensor.config or {})
        for route, condition in (("true", "on_success"), ("false", "on_failure")):
            if output_mode not in {route, "both"}:
                continue
            reaches_target = any(
                edge.source_node_key == sensor.node_key
                and str(edge.condition or "on_success") == condition
                and _node_is_reachable(edge.target_node_key, target_node_key, children)
                for edge in edges
            )
            if reaches_target:
                parameters.add(f"{sensor.node_key}.{route}")
    return parameters


def build_workflow_preflight(
    db: Session,
    workflow: Workflow,
    *,
    server_local_resources_allowed: bool = True,
    start_node_key: str | None = None,
    requested_node_keys: list[str] | tuple[str, ...] | set[str] | None = None,
    execution_context: tuple[Execution | None, Execution | None, float | None] | None = None,
    check_python_environment: bool = False,
) -> WorkflowPreflightRead:
    items: list[WorkflowPreflightItem] = []
    owner_id = workflow.owner_id
    environment_cache: dict = {}
    scoped_nodes, scoped_edges = _scoped_workflow_items(
        workflow,
        start_node_key=start_node_key,
        requested_node_keys=requested_node_keys,
    )

    if not workflow.is_active:
        _add(
            items,
            key="workflow_paused",
            category="workflow",
            status="error",
            label="Flujo pausado",
            message=f"El flujo '{workflow.name}' está pausado.",
            action="Activa el flujo antes de ejecutarlo.",
        )
    if not workflow.nodes:
        _add(
            items,
            key="workflow_empty",
            category="graph",
            status="error",
            label="Sin nodos",
            message="El flujo no tiene nodos para ejecutar.",
            action="Agrega al menos un nodo al lienzo.",
        )
    elif (start_node_key or requested_node_keys) and not scoped_nodes:
        _add(
            items,
            key="partial_scope_empty",
            category="graph",
            status="error",
            label="Alcance vacío",
            message="La ejecución parcial no encontró nodos válidos para ejecutar.",
            action="Selecciona un nodo existente o vuelve a guardar el flujo.",
        )

    payload = _graph_payload(workflow, nodes=scoped_nodes, edges=scoped_edges)
    for issue in validate_graph_payload(workflow_id=workflow.id, nodes=payload.nodes, edges=payload.edges):
        is_configuration = is_configuration_issue(issue)
        _add(
            items,
            key=f"graph:{issue.code}:{issue.node_key or issue.edge_key or 'workflow'}",
            category="configuration" if is_configuration else "graph",
            status="error" if issue.severity == "error" else "warning",
            label="Nodo sin configurar" if is_configuration else "Validación del grafo",
            message=issue.message,
            node_key=issue.node_key,
            action=(
                "Abre el nodo y completa los campos obligatorios."
                if is_configuration
                else "Revisa estructura y conexiones del DAG."
            ),
        )

    for node in iter_workflow_nodes(scoped_nodes):
        if node.type == NodeType.NEXO:
            from .nexo import resolve_node as resolve_nexo

            try:
                resolve_nexo(db, workflow, node, preflight=True)
            except (ValueError, OSError) as exc:
                _add(items, key=f"nexo:{node.node_key}", category="configuration", status="error",
                     label="Nexo requiere atención", message=str(exc), node_key=node.node_key)
        if node.type == NodeType.PARADOX:
            from .paradox import resolve_node as resolve_paradox
            try:
                resolve_paradox(db, workflow, node, preflight=True)
            except (ValueError, OSError) as exc:
                _add(items, key=f"paradox:{node.node_key}", category="configuration", status="error",
                     label="Paradox requiere atención", message=str(exc), node_key=node.node_key)
        if node.type == NodeType.MIMIC:
            from .mimic import resolve_node

            try:
                resolve_node(db, workflow, node, preflight=True)
            except (ValueError, OSError) as exc:
                _add(items, key=f"mimic:{node.node_key}", category="configuration", status="error",
                     label="Mimic requiere atención", message=str(exc), node_key=node.node_key)
        if node.type == NodeType.SEMANTIC:
            from .development_nodes import SEMANTIC_CONTEXT_REVISION, SEMANTIC_ENTERPRISE_REVISION, SEMANTIC_KNOWLEDGE_REVISION, SEMANTIC_DATASET_REVISION, SEMANTIC_TRAINING_REVISION, development_graph_error
            from .semantic_development import resolve_concept, resolved_sources

            try:
                error = development_graph_error(db, workflow, [node])
                if error:
                    raise ValueError(error)
                config = node.config or {}
                if config.get("development_revision") == SEMANTIC_CONTEXT_REVISION:
                    from .semantic_context import resolve_context

                    resolve_context(db, workflow.owner_id, config.get("context_plan_id"), destination=(workflow.id, node.node_key))
                elif config.get("development_revision") == SEMANTIC_ENTERPRISE_REVISION:
                    from .semantic_enterprise import resolve_enterprise

                    resolve_enterprise(db, workflow.owner_id, config.get("enterprise_plan_id"), destination=(workflow.id, node.node_key))
                elif config.get("development_revision") == SEMANTIC_KNOWLEDGE_REVISION:
                    from .semantic_knowledge import resolve_knowledge_plan

                    resolve_knowledge_plan(db, workflow.owner_id, config.get("knowledge_plan_id"), destination=(workflow.id, node.node_key))
                elif config.get("development_revision") == SEMANTIC_DATASET_REVISION:
                    from .semantic_plans import resolve_dataset_plan

                    resolve_dataset_plan(db, workflow.owner_id, config.get("dataset_plan_id"), destination=(workflow.id, node.node_key))
                elif config.get("development_revision") == SEMANTIC_TRAINING_REVISION:
                    from .semantic_training import resolve_training_plan

                    resolve_training_plan(db, workflow.owner_id, config.get("training_plan_id"), destination=(workflow.id, node.node_key))
                else:
                    version = config.get("definition_version")
                    if type(version) is not int or version < 1:
                        raise ValueError("Resuelve el concepto y fija una versión en Semantic.")
                    resolved_sources(db, resolve_concept(db, workflow.owner_id, config.get("concept") or "", version))
            except (ValueError, OSError) as exc:
                _add(items, key=f"semantic:{node.node_key}", category="configuration", status="error",
                     label="Semantic requiere atención", message=str(exc), node_key=node.node_key)
        if node.type != NodeType.SHELL_COMMAND:
            continue
        if not server_local_resources_allowed:
            _add(items, key=f"node_remote_shell_blocked:{node.node_key}", category="execution", status="error",
                 label="Comando local fuera de alcance", message=f"El nodo '{node.name}' ejecuta comandos del sistema operativo.",
                 node_key=node.node_key, action="Ejecuta desde el motor local o solicita malla/admin.")
        elif (node.config or {}).get("shell_mode", "protected") != "protected":
            try:
                prepare_shell_interpreter(node.config, owner_id=workflow.owner_id)
            except (ValueError, RuntimeSecurityError, OSError) as exc:
                _add(items, key=f"shell_runtime:{node.node_key}", category="configuration", status="error",
                     label="Shell requiere atención", message=str(exc), node_key=node.node_key)

    for node in scoped_nodes:
        from .input_contracts import contract_requirements, InputContractError
        try:
            contract_requirements((node.config or {}).get("input_contract"))
        except InputContractError as exc:
            _add(items, key=f"input_contract:{node.node_key}", category="configuration", status="error",
                 label="Contrato de entrada no válido", message=str(exc), node_key=node.node_key,
                 action="Abre el contrato de entrada y revisa nombres y tipos de columnas.")
        if not server_local_resources_allowed:
            if node.type == NodeType.PYTHON_SCRIPT:
                _add(
                    items,
                    key=f"node_remote_python_script_blocked:{node.node_key}",
                    category="execution",
                    status="error",
                    label="Script local fuera de alcance",
                    message=f"El nodo '{node.name}' ejecuta un script local y no puede correr en el servidor por una sesion remota.",
                    node_key=node.node_key,
                    action="Ejecuta desde el motor local o solicita malla/admin.",
                )
            elif node.type == NodeType.ATLAS_GENERATOR_YAML:
                _add(
                    items,
                    key=f"node_remote_atlas_blocked:{node.node_key}",
                    category="execution",
                    status="error",
                    label="Atlas local fuera de alcance",
                    message=f"El nodo '{node.name}' materializa y ejecuta YAML en el filesystem local.",
                    node_key=node.node_key,
                    action="Ejecuta desde el motor local o solicita malla/admin.",
                )
            elif node.type == NodeType.RUN_CDP_JOB and (node.config or {}).get("script_path"):
                _add(
                    items,
                    key=f"node_remote_cdp_script_blocked:{node.node_key}",
                    category="execution",
                    status="error",
                    label="Archivo local fuera de alcance",
                    message=f"El nodo '{node.name}' referencia un archivo local para el job CDP.",
                    node_key=node.node_key,
                    action="Ejecuta desde el motor local o solicita malla/admin.",
                )
        if node.type == NodeType.PYTHON_PROJECT:
            _check_project(
                db,
                items,
                node=node,
                owner_id=owner_id,
                server_local_resources_allowed=server_local_resources_allowed,
                check_python_environment=check_python_environment,
                environment_cache=environment_cache,
            )
        if node.type == NodeType.SEND_EMAIL:
            _check_send_email_engine(db, items, node=node, owner_id=owner_id)
        for connection_id in _connection_ids_for_node(node):
            _check_connection(
                db,
                items,
                node=node,
                connection_id=connection_id,
                owner_id=owner_id,
                server_local_resources_allowed=server_local_resources_allowed,
            )
        for config_key, secret_id in _iter_secret_refs(node.config or {}):
            _check_secret(
                db,
                items,
                node=node,
                config_key=config_key,
                secret_id=secret_id,
                owner_id=owner_id,
            )
        _check_parameters(items, workflow=workflow, node=node)

    errors, warnings = _status_counts(items)
    if errors == 0:
        _add(
            items,
            key="ready",
            category="workflow",
            status="ok",
            label="Listo para ejecutar",
            message="El preflight no encontró errores críticos.",
            action="Puedes ejecutar el flujo o abrir el monitor en vivo.",
        )

    ok = sum(1 for item in items if item.status == "ok")
    latest, last_success, success_duration = (
        execution_context
        if execution_context is not None
        else _last_execution_context(db, workflow.id)
    )
    latest_status = None
    if latest:
        latest_status = latest.status.value if hasattr(latest.status, "value") else str(latest.status)

    return WorkflowPreflightRead(
        workflow_id=workflow.id,
        can_run=errors == 0,
        checked_at=datetime.utcnow(),
        errors=errors,
        warnings=warnings,
        ok=ok,
        risk_level="high" if errors else "medium" if warnings else "low",
        summary=_summary(items),
        last_success_at=last_success.finished_at if last_success else None,
        last_success_duration_seconds=success_duration,
        last_execution_status=latest_status,
        items=items,
    )


def assert_workflow_can_run(
    db: Session,
    workflow: Workflow,
    *,
    server_local_resources_allowed: bool = True,
    start_node_key: str | None = None,
    requested_node_keys: list[str] | tuple[str, ...] | set[str] | None = None,
) -> None:
    preflight = build_workflow_preflight(
        db,
        workflow,
        server_local_resources_allowed=server_local_resources_allowed,
        start_node_key=start_node_key,
        requested_node_keys=requested_node_keys,
        check_python_environment=True,
    )
    if preflight.can_run:
        return
    first_error = next((item for item in preflight.items if item.status == "error"), None)
    detail = first_error.message if first_error else "El preflight encontró errores críticos."
    if first_error and first_error.action:
        detail += f" Acción: {first_error.action}"
    raise ValueError(f"Preflight bloqueó la ejecución: {detail}")
