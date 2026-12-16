from __future__ import annotations

import json
from copy import deepcopy
from datetime import datetime
from typing import Any, Mapping, Sequence
from uuid import uuid4

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Query, Request, UploadFile, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, or_, select, update
from sqlalchemy.orm import Session
from fastapi.responses import Response
from starlette.concurrency import run_in_threadpool

from ..auth import get_current_user
from ..crud.integration_connections import get_connection
from ..crud import workflows as crud_workflows
from ..crud import workflow_versions as crud_versions
from ..database import get_db
from ..engine.sensor_watcher import sensor_watcher_manager
from ..engine.sensor_table_condition import check_table_condition
from ..engine.graph import topological_order
from ..engine.super_nodes import iter_workflow_nodes, super_node_children, super_node_edges
from ..engine.graph_validation import is_configuration_issue, validate_graph_payload
from ..engine import dispatch_embedded_execution, model_scoring_runtime, trigger_workflow_run
from ..engine.live_handoff import prepare_execution_stream_handoff
from ..engine.node_contracts import node_owns_model_scoring_runtime
from ..engine.runner import ExecutionConcurrencyError
from ..models.edge import Edge
from ..models.execution import Execution, ExecutionLog, ExecutionStatus, NodeExecution, NodeXCom
from ..models.execution_pool import ExecutionPool
from ..models.execution_queue import ExecutionQueue
from ..models.integration_connection import IntegrationProvider
from ..models.node import Node, node_type_value
from ..models.schedule import Schedule
from ..models.user import User
from ..models.workflow import Workflow
from ..schemas.execution import ExecutionIterationRequest, ExecutionRead, ExecutionTriggerRequest
from ..schemas.workflow import (
    CanvasNotesPayload,
    CanvasNoteIn,
    EdgeIn,
    GraphPayload,
    NodeIn,
    SensorConditionTestRead,
    SensorConditionTestRequest,
    WorkflowCreate,
    WorkflowCreateWithGraph,
    WorkflowBulkDeleteRead,
    WorkflowBulkDeleteRequest,
    WorkflowDetailRead,
    WorkflowImportRead,
    WorkflowRead,
    WorkflowActiveExecutionRead,
    WorkflowSensorRead,
    WorkflowSensorOutputRead,
    WorkflowSensorSummaryRead,
    WorkflowSensorToggleRequest,
    WorkflowUpdate,
)
from ..schemas.workflow_io import (
    EXPORT_VERSION,
    WorkflowExport,
    WorkflowExportOptions,
    WorkflowImport,
    WorkflowMeta,
    WorkflowVersionExport,
)
from ..schemas.workflow_version import (
    WorkflowVersionRead,
    WorkflowVersionRestoreRequest,
    WorkflowVersionSnapshotRead,
)
from ..schemas.operations import WorkflowPreflightRead
from ..schemas.recovery import WorkflowRecoveryPolicy
from ..services.local_resource_policy import (
    assert_server_local_resource_allowed,
    assert_workflow_server_execution_allowed,
    can_use_server_local_resources,
)
from ..services.admin_requests import detect_mesh_changes, mesh_configuration_payload
from ..services.etl_response_cache import clear_etl_response_caches
from ..services.development_nodes import (
    can_manage_development_nodes, development_graph_error, development_request_allows, require_production_workflow,
)
from ..services.etl_cache import purge_managed_cache_for_nodes, purge_managed_cache_for_workflow
from ..services.workflow_preflight import build_workflow_preflight
from ..services.workflow_edit_revision import reserve_graph_revision
from ..services.shell_project_files import restore_batch_files
from ..services import dagflow_project, workflow_projects
from ..services.failed_execution_recovery import (
    set_workflow_recovery_policy,
    workflow_recovery_policy,
)
from ..services.variable_resolver import VariableResolutionError, resolve_variables, resolve_workflow_parameters
from ..services.xcom import contains_xcom_reference, latest_sensor_output_snapshots

router = APIRouter(prefix="/api/workflows", tags=["workflows"])

ACTIVE_EXECUTION_STATUSES = (
    ExecutionStatus.PENDING,
    ExecutionStatus.QUEUED,
    ExecutionStatus.RUNNING,
    ExecutionStatus.PAUSED,
)
UNTITLED_WORKFLOW_PREFIX = "Sin titulo"


class NodesRuntimeResetRequest(BaseModel):
    node_keys: list[str] = Field(default_factory=list, min_length=1, max_length=500)
    include_downstream: bool = True
    super_node_key: str | None = None
    delete_cache: bool = True


class DagflowProjectAzurePublishRequest(BaseModel):
    repo_url: str = Field(min_length=1, max_length=2048)
    branch: str = Field(default="master", min_length=1, max_length=255)
    project_path: str = Field(default="", max_length=512)
    commit_message: str = Field(default="", max_length=500)
    create_branch: bool = True
    azure_pat: str = Field(default="", max_length=4096, repr=False)


class DagflowProjectResourceMappings(BaseModel):
    projects: dict[str, int | None] = Field(default_factory=dict)
    connections: dict[str, int | None] = Field(default_factory=dict)
    secrets: dict[str, int | None] = Field(default_factory=dict)


class DagflowProjectAzureImportRequest(BaseModel):
    repo_url: str = Field(min_length=1, max_length=2048)
    branch: str = Field(default="master", min_length=1, max_length=255)
    project_path: str = Field(default="", max_length=512)
    resource_mappings: DagflowProjectResourceMappings | None = None
    azure_pat: str = Field(default="", max_length=4096, repr=False)


class DagflowProjectAzureInspectRequest(BaseModel):
    repo_url: str = Field(min_length=1, max_length=2048)
    branch: str = Field(default="master", min_length=1, max_length=255)
    project_path: str = Field(default="", max_length=512)
    resource_mappings: DagflowProjectResourceMappings | None = None
    azure_pat: str = Field(default="", max_length=4096, repr=False)


class DagflowProjectAzureSyncRequest(BaseModel):
    repo_url: str = Field(min_length=1, max_length=2048)
    branch: str = Field(default="master", min_length=1, max_length=255)
    project_path: str = Field(default="", max_length=512)
    commit_message: str = Field(default="", max_length=500)
    dry_run: bool = True
    push: bool = True
    azure_pat: str = Field(default="", max_length=4096, repr=False)


def _workflow_owner_scope(user: User) -> int | None:
    return None if user.is_superuser else user.id


def _workflow_for_user(db: Session, workflow_id: int, user: User, *, min_permission: str = "view"):
    return crud_workflows.get_workflow(
        db, workflow_id, owner_id=_workflow_owner_scope(user), min_permission=min_permission,
        development_owner_id=user.id if user.is_superuser else None,
    )


def _workflows_for_user(db: Session, user: User):
    return crud_workflows.list_workflows(
        db, owner_id=_workflow_owner_scope(user), development_owner_id=user.id if user.is_superuser else None,
    )


def _assert_development_graph(db: Session, workflow, nodes) -> None:
    error = development_graph_error(db, workflow, nodes)
    if error:
        raise HTTPException(status_code=403, detail=error)


def _resource_mappings_payload(value: DagflowProjectResourceMappings | Mapping[str, Any] | None) -> dict[str, Any]:
    if value is None:
        return {}
    if isinstance(value, DagflowProjectResourceMappings):
        return value.model_dump()
    return dict(value)


def _parse_project_resource_mappings(raw: str | None) -> dict[str, Any]:
    if not raw:
        return {}
    try:
        loaded = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail="resource_mappings debe ser JSON válido.") from exc
    if not isinstance(loaded, dict):
        raise HTTPException(status_code=400, detail="resource_mappings debe ser un objeto JSON.")
    return loaded


async def _read_project_folder_uploads(files: list[UploadFile]) -> dict[str, bytes]:
    if not files:
        raise HTTPException(status_code=400, detail="Selecciona una carpeta de Proyecto Dagflow.")
    project_files: dict[str, bytes] = {}
    for upload in files:
        filename = upload.filename or ""
        if not filename:
            continue
        normalized_name = filename.replace("\\", "/")
        if dagflow_project.should_skip_project_file(normalized_name):
            continue
        project_files[normalized_name] = await upload.read()
    return project_files


def _node_scope(
    nodes: Sequence[Node],
    edges: Sequence[Edge],
    *,
    start_node_key: str | None,
    requested_node_keys: Sequence[str] | None,
) -> tuple[list[Node], list[Edge]]:
    if not start_node_key and not requested_node_keys:
        return list(nodes), list(edges)

    node_keys = {node.node_key for node in nodes}
    if start_node_key and start_node_key not in node_keys:
        raise HTTPException(status_code=400, detail=f"Node '{start_node_key}' not found.")

    if requested_node_keys:
        allowed = {key for key in requested_node_keys if key in node_keys}
    else:
        children: dict[str, list[str]] = {}
        for edge in edges:
            children.setdefault(edge.source_node_key, []).append(edge.target_node_key)
        allowed: set[str] = set()
        stack = [start_node_key] if start_node_key else []
        while stack:
            key = stack.pop()
            if key in allowed:
                continue
            allowed.add(key)
            stack.extend(children.get(key, []))

    if not allowed:
        raise HTTPException(status_code=400, detail="Partial run scope is empty.")
    scoped_nodes = [node for node in nodes if node.node_key in allowed]
    scoped_edges = [
        edge for edge in edges
        if edge.source_node_key in allowed and edge.target_node_key in allowed
    ]
    return scoped_nodes, scoped_edges


def _downstream_node_keys(start_node_key: str, edges: Sequence[Edge]) -> set[str]:
    children: dict[str, list[str]] = {}
    for edge in edges:
        children.setdefault(edge.source_node_key, []).append(edge.target_node_key)
    selected: set[str] = set()
    stack = [start_node_key]
    while stack:
        node_key = stack.pop()
        if node_key in selected:
            continue
        selected.add(node_key)
        stack.extend(children.get(node_key, []))
    return selected


def _is_sensor_node(node: Node) -> bool:
    return node_type_value(node.type) == "sensor"


def _sensor_status(enabled: bool) -> str:
    return "active" if enabled else "paused"


def _sensor_read(workflow: Workflow, node: Node, *, updated_by: int | None = None) -> WorkflowSensorRead:
    config = dict(node.config or {})
    enabled = config.get("enabled") is not False
    runtime = sensor_watcher_manager.sensor_snapshot(workflow.id, node.node_key) if enabled else None
    runtime_status = str((runtime or {}).get("status") or "").strip().lower()
    status = _sensor_status(enabled)
    if enabled and runtime_status in {"waiting", "checking", "error"}:
        status = runtime_status
    return WorkflowSensorRead(
        workflow_id=workflow.id,
        graph_revision=workflow.graph_revision,
        node_key=node.node_key,
        name=node.name,
        status=status,
        enabled=enabled,
        sensor_type=str(config.get("sensor_type") or "query_lz_ingestion"),
        updated_at=workflow.updated_at,
        updated_by=updated_by,
        last_check_at=(runtime or {}).get("last_check_at"),
        next_check_at=(runtime or {}).get("next_check_at"),
    )


def _sensor_summary(workflow: Workflow, *, updated_by: int | None = None) -> WorkflowSensorSummaryRead:
    sensors = [
        _sensor_read(workflow, node, updated_by=updated_by)
        for node in workflow.nodes
        if _is_sensor_node(node)
    ]
    active = sum(1 for sensor in sensors if sensor.enabled)
    paused = sum(1 for sensor in sensors if not sensor.enabled)
    error = sum(1 for sensor in sensors if sensor.status == "error")
    summary_status = "none"
    if sensors:
        summary_status = "active" if active == len(sensors) else "paused" if paused == len(sensors) else "mixed"
    return WorkflowSensorSummaryRead(
        workflow_id=workflow.id,
        graph_revision=workflow.graph_revision,
        total=len(sensors),
        active=active,
        paused=paused,
        error=error,
        status=summary_status,
        sensors=sensors,
    )


def _runtime_node_keys_for_reset(nodes: Sequence[Node], selected_keys: set[str]) -> set[str]:
    return {node.node_key for node in iter_workflow_nodes(node for node in nodes if node.node_key in selected_keys)}


def _node_keys_from_unknown(value: Any) -> set[str]:
    if isinstance(value, str):
        node_key = value.strip()
        return {node_key} if node_key else set()
    if isinstance(value, Sequence) and not isinstance(value, (str, bytes, bytearray)):
        return {str(item).strip() for item in value if str(item).strip()}
    return set()


def _active_runtime_node_keys_for_reset(
    db: Session,
    *,
    workflow: Workflow,
    workflow_id: int,
    runtime_keys: set[str],
) -> set[str]:
    if not runtime_keys:
        return set()
    workflow_node_keys = {node.node_key for node in workflow.nodes}
    active_keys = set(
        db.scalars(
            select(NodeExecution.node_key)
            .join(Execution, Execution.id == NodeExecution.execution_id)
            .where(Execution.workflow_id == workflow_id)
            .where(Execution.status.in_(ACTIVE_EXECUTION_STATUSES))
            .where(NodeExecution.node_key.in_(runtime_keys))
        ).all()
    )
    active_executions = db.scalars(
        select(Execution)
        .where(Execution.workflow_id == workflow_id)
        .where(Execution.status.in_(ACTIVE_EXECUTION_STATUSES))
    ).all()
    for execution in active_executions:
        config = execution.run_config if isinstance(execution.run_config, Mapping) else {}
        reserved = _node_keys_from_unknown(config.get("_dagflow_reserved_node_keys"))
        inferred = reserved or workflow_node_keys
        if not config.get("_dagflow_super_node_key"):
            inferred = inferred | _runtime_node_keys_for_reset(workflow.nodes, inferred)
        active_keys.update(inferred & runtime_keys)
    return active_keys


def _reset_runtime_for_node_keys(
    db: Session,
    *,
    workflow: Workflow,
    workflow_id: int,
    node_keys: set[str],
    include_downstream: bool,
    delete_cache: bool,
    owner_id: int,
    super_node_key: str | None = None,
) -> dict[str, Any]:
    """Clear runtime for selected node instances.

    Contract: a normal reset starts at the selected node(s), includes every
    visible downstream node, and never walks upstream. Callers may opt out of
    downstream cleanup only for narrow internal/legacy maintenance paths.
    """
    scoped_nodes, scoped_edges = workflow.nodes, workflow.edges
    if super_node_key is not None:
        parent = next((node for node in workflow.nodes if node.node_key == super_node_key), None)
        if parent is None or node_type_value(parent.type) != "super_node":
            raise HTTPException(status_code=404, detail="Super node not found")
        scoped_nodes, scoped_edges = super_node_children(parent), super_node_edges(parent)
    scoped_node_keys = {node.node_key for node in scoped_nodes}
    missing = sorted(node_keys - scoped_node_keys)
    if missing:
        detail = "Node not found" if len(missing) == 1 else "Nodes not found"
        raise HTTPException(status_code=404, detail=f"{detail}: {', '.join(missing)}")

    selected_keys: set[str] = set()
    for node_key in node_keys:
        selected_keys.update(
            _downstream_node_keys(node_key, scoped_edges)
            if include_downstream
            else {node_key}
        )
    runtime_keys = _runtime_node_keys_for_reset(scoped_nodes, selected_keys & scoped_node_keys)
    if super_node_key is not None and include_downstream:
        # The group's aggregate and its external consumers depended on this
        # child. Invalidate them without clearing independent children.
        outer_keys = _downstream_node_keys(super_node_key, workflow.edges)
        runtime_keys.add(super_node_key)
        runtime_keys.update(_runtime_node_keys_for_reset(workflow.nodes, outer_keys - {super_node_key}))

    active_runtime_keys = _active_runtime_node_keys_for_reset(
        db,
        workflow=workflow,
        workflow_id=workflow_id,
        runtime_keys=runtime_keys,
    )
    resettable_runtime_keys = runtime_keys - active_runtime_keys
    reset_execution_floor = db.scalar(
        select(Execution.id)
        .where(Execution.workflow_id == workflow_id)
        .order_by(Execution.id.desc())
        .limit(1)
    ) or 0

    xcom_rows: list[NodeXCom] = []
    if resettable_runtime_keys:
        xcom_rows = db.execute(
            select(NodeXCom)
            .join(Execution, Execution.id == NodeXCom.execution_id)
            .where(Execution.workflow_id == workflow_id)
            .where(Execution.status.notin_(ACTIVE_EXECUTION_STATUSES))
            .where(NodeXCom.node_key.in_(resettable_runtime_keys))
        ).scalars().all()

    deleted_cache_files = 0
    deleted_cache_bytes = 0
    if delete_cache and resettable_runtime_keys:
        cleanup = purge_managed_cache_for_nodes(
            db,
            workflow_id=workflow_id,
            node_keys=resettable_runtime_keys,
            owner_id=owner_id,
            delete_xcom_rows=False,
        )
        deleted_cache_files = cleanup.files_deleted
        deleted_cache_bytes = cleanup.bytes_deleted

    xcom_ids = [xcom.id for xcom in xcom_rows]
    if xcom_ids:
        db.execute(delete(NodeXCom).where(NodeXCom.id.in_(xcom_ids)))

    node_execution_ids: list[int] = []
    if resettable_runtime_keys:
        node_execution_ids = db.scalars(
            select(NodeExecution.id)
            .join(Execution, Execution.id == NodeExecution.execution_id)
            .where(Execution.workflow_id == workflow_id)
            .where(Execution.status.notin_(ACTIVE_EXECUTION_STATUSES))
            .where(NodeExecution.node_key.in_(resettable_runtime_keys))
        ).all()
    if node_execution_ids:
        db.execute(delete(NodeExecution).where(NodeExecution.id.in_(node_execution_ids)))

    db.commit()
    clear_etl_response_caches(workflow_id)
    return {
        "workflow_id": workflow_id,
        "node_keys": sorted(node_keys),
        "include_downstream": include_downstream,
        "nodes_reset": sorted(resettable_runtime_keys),
        "nodes_deferred_active": sorted(active_runtime_keys),
        "reset_execution_floor": int(reset_execution_floor),
        "xcoms_deleted": len(xcom_ids),
        "node_executions_deleted": len(node_execution_ids),
        "cache_files_deleted": deleted_cache_files,
        "cache_bytes_deleted": deleted_cache_bytes,
    }


@router.get("", response_model=list[WorkflowRead])
def list_workflows(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    return _workflows_for_user(db, user)


@router.get("/executions/active", response_model=list[WorkflowActiveExecutionRead])
def list_active_workflow_executions(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    accessible_ids = {
        int(workflow.id)
        for workflow in _workflows_for_user(db, user)
    }
    if not accessible_ids:
        return []
    rows = db.scalars(
        select(Execution)
        .where(Execution.workflow_id.in_(accessible_ids))
        .where(Execution.status.in_(ACTIVE_EXECUTION_STATUSES))
        .order_by(Execution.id.desc())
    ).all()
    summaries: dict[int, dict[str, Any]] = {}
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
        summary["execution_count"] += 1
        if execution.status == ExecutionStatus.RUNNING:
            summary["running_count"] += 1
        else:
            summary["queued_count"] += 1
    return [WorkflowActiveExecutionRead(**summary) for summary in summaries.values()]


@router.get("/{workflow_id}/recovery-policy", response_model=WorkflowRecoveryPolicy)
def get_recovery_policy(
    workflow_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = _workflow_for_user(db, workflow_id, user, min_permission="view")
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    return workflow_recovery_policy(workflow)


@router.put("/{workflow_id}/recovery-policy", response_model=WorkflowRecoveryPolicy)
def update_recovery_policy(
    workflow_id: int,
    payload: WorkflowRecoveryPolicy,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = _workflow_for_user(db, workflow_id, user, min_permission="edit")
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found or not editable")
    return set_workflow_recovery_policy(db, workflow, payload)


@router.post("", response_model=WorkflowRead, status_code=status.HTTP_201_CREATED)
def create_workflow(
    payload: WorkflowCreate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    name = str(payload.name or "").strip()
    if not name:
        name = _next_untitled_workflow_name(db, owner_id=user.id)
        payload = payload.model_copy(update={"name": name, "description": payload.description or None})
    elif crud_workflows.get_workflow_by_name(db, name, owner_id=user.id):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"A workflow named '{name}' already exists.",
        )
    else:
        payload = payload.model_copy(update={"name": name})
    return crud_workflows.create_workflow(db, payload, owner_id=user.id)


def _next_untitled_workflow_name(db: Session, owner_id: int) -> str:
    names = set(
        db.scalars(
            select(Workflow.name)
            .where(Workflow.owner_id == owner_id)
            .where(Workflow.name.like(f"{UNTITLED_WORKFLOW_PREFIX}%"))
        ).all()
    )
    index = 1
    while True:
        candidate = f"{UNTITLED_WORKFLOW_PREFIX} {index}"
        if candidate not in names:
            return candidate
        index += 1


def _unique_workflow_name(db: Session, base: str, owner_id: int) -> str:
    """Return base, or base with " (importado)" / suffix if it collides for this owner."""
    if not crud_workflows.get_workflow_by_name(db, base, owner_id=owner_id):
        return base
    candidate = f"{base} (importado)"
    if not crud_workflows.get_workflow_by_name(db, candidate, owner_id=owner_id):
        return candidate
    suffix = datetime.utcnow().strftime("%Y%m%d-%H%M%S")
    return f"{base} (importado {suffix})"


def _blocking_graph_errors(workflow_id: int, payload: GraphPayload) -> list[dict]:
    issues = validate_graph_payload(
        workflow_id=workflow_id,
        nodes=payload.nodes,
        edges=payload.edges,
    )
    return [
        issue.model_dump()
        for issue in issues
        if issue.severity == "error" and not is_configuration_issue(issue)
    ]


@router.post("/with-graph", response_model=WorkflowDetailRead, status_code=status.HTTP_201_CREATED)
def create_workflow_with_graph(
    payload: WorkflowCreateWithGraph,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    graph = payload.graph
    _assert_development_graph(db, None, graph.nodes)
    if not graph.nodes:
        raise HTTPException(status_code=400, detail="Agrega al menos un nodo para guardar el flujo.")
    errors = _blocking_graph_errors(-1, graph)
    if errors:
        raise HTTPException(status_code=400, detail={"graph_errors": errors})
    # Serialize automatic names for this owner, including on SQLite where a
    # SELECT FOR UPDATE would not acquire a lock.
    db.execute(update(User).where(User.id == user.id).values(id=User.id))
    name = (payload.name or "").strip() or _next_untitled_workflow_name(db, user.id)
    if crud_workflows.get_workflow_by_name(db, name, owner_id=user.id):
        raise HTTPException(status_code=409, detail=f"Ya existe un flujo llamado '{name}'.")
    workflow = Workflow(**payload.model_dump(exclude={"graph", "name"}), name=name, owner_id=user.id, graph_revision=1)
    db.add(workflow)
    db.flush()
    crud_workflows.replace_graph(db, workflow, graph, commit=False)
    crud_versions.create_workflow_version(
        db, workflow_id=workflow.id, graph_snapshot=crud_versions.snapshot_from_payload(graph),
        saved_by=user.id, comment=graph.comment, source="save",
    )
    response = WorkflowDetailRead.model_validate(workflow)
    db.commit()
    sensor_watcher_manager.sync_workflow(response.id)
    return response


def _graph_payload_from_import(payload: WorkflowImport) -> GraphPayload:
    return GraphPayload(nodes=payload.nodes, edges=payload.edges, canvas_notes=payload.canvas_notes)


def _safe_import_node(node: NodeIn, db: Session, owner_id: int) -> NodeIn:
    """Drop local FK references that do not exist for this owner."""
    data = node.model_dump()
    pool_id = data.get("pool_id")
    if pool_id:
        pool = db.get(ExecutionPool, int(pool_id))
        if not pool or pool.owner_id != owner_id:
            data["pool_id"] = None
    queue_id = data.get("queue_id")
    if queue_id:
        queue = db.get(ExecutionQueue, int(queue_id))
        if not queue or queue.owner_id != owner_id:
            data["queue_id"] = None
    return NodeIn(**data)


def _mesh_review_checklist(detected_changes: dict[str, Any]) -> list[str]:
    checklist = [
        "Importa el flujo y abre el canvas.",
        "Revisa la nota de handoff de malla creada por Dagflow.",
        "Mapea proyectos locales, conexiones y secrets al entorno donde se ejecutará.",
        "Guarda una nueva versión del flujo después de ajustar los recursos.",
        "Crea o activa la calendarización definitiva en el entorno de malla.",
    ]
    projects = detected_changes.get("projects") or []
    connections = detected_changes.get("connections") or []
    secrets = detected_changes.get("secrets") or []
    local_paths = detected_changes.get("local_paths") or []
    if projects:
        checklist.append("Valida cada proyecto local o repositorio antes de ejecutar.")
    if connections:
        checklist.append("Recrea las conexiones ODBC/Outlook necesarias en el equipo destino.")
    if secrets:
        checklist.append("Carga los secrets equivalentes; los valores no viajan en la exportación.")
    if local_paths:
        checklist.append("Remapea rutas locales de archivos/modelos/salidas antes de ejecutar.")
    return checklist


def _mesh_handoff_payload(
    db: Session,
    workflow: Workflow,
    *,
    schedule: Schedule | None,
) -> dict[str, Any]:
    detected = detect_mesh_changes(db, workflow)
    schedule_payload = mesh_configuration_payload(schedule) if schedule else {
        "workflow_id": workflow.id,
        "schedule_name": None,
        "trigger": "mesh_export",
    }
    return {
        "created_at": datetime.utcnow(),
        "schedule": schedule_payload,
        "detected_changes": detected,
        "review_checklist": _mesh_review_checklist(detected),
        "notes": (
            "Exportación especial para compartir un flujo que debe ser preparado "
            "en un entorno de malla. El importador debe remapear recursos locales "
            "antes de activar la calendarización."
        ),
    }


def _mesh_handoff_note_text(mesh_handoff: Any) -> str:
    if hasattr(mesh_handoff, "model_dump"):
        payload = mesh_handoff.model_dump(mode="json")
    elif isinstance(mesh_handoff, dict):
        payload = mesh_handoff
    else:
        payload = {}

    schedule = payload.get("schedule") or {}
    detected = payload.get("detected_changes") or {}
    lines = [
        "Handoff de malla importado",
        "",
        f"Calendarización: {schedule.get('schedule_name') or 'sin nombre'}",
        f"Frecuencia: {schedule.get('frequency') or 'pendiente'}",
    ]
    if schedule.get("cron_expression"):
        lines.append(f"Cron: {schedule.get('cron_expression')}")
    if schedule.get("run_at_time"):
        lines.append(f"Hora: {schedule.get('run_at_time')}")
    lines.extend(["", "Recursos a revisar:"])

    projects = detected.get("projects") or []
    connections = detected.get("connections") or []
    secrets = detected.get("secrets") or []
    local_paths = detected.get("local_paths") or []
    local_nodes = ((detected.get("configuration") or {}).get("local_runtime_nodes") or [])

    if not any([projects, connections, secrets, local_paths, local_nodes]):
        lines.append("- No se detectaron recursos externos, pero valida parámetros y rutas antes de activar.")
    for project in projects[:8]:
        suffix = "ruta local" if project.get("source") == "local" else "repositorio"
        lines.append(f"- Proyecto #{project.get('id')}: {project.get('name')} ({suffix})")
    for conn in connections[:8]:
        lines.append(f"- Conexión #{conn.get('id')}: {conn.get('name')} ({conn.get('provider')})")
    for secret in secrets[:8]:
        lines.append(f"- Secret #{secret.get('id')}: {secret.get('name')}")
    for item in local_paths[:10]:
        lines.append(
            f"- Ruta local: {item.get('node_name')} · {item.get('field')} → {item.get('value')}"
        )
    for node_name in local_nodes[:10]:
        lines.append(f"- Nodo local: {node_name}")

    checklist = payload.get("review_checklist") or []
    if checklist:
        lines.extend(["", "Checklist:"])
        lines.extend(f"- {item}" for item in checklist[:8])
    return "\n".join(lines)[:3900]


def _mesh_handoff_canvas_note(mesh_handoff: Any) -> CanvasNoteIn:
    return CanvasNoteIn(
        id=f"mesh_handoff_{uuid4().hex[:12]}",
        text=_mesh_handoff_note_text(mesh_handoff),
        position_x=-360,
        position_y=-260,
        width=420,
        height=300,
        background="#fff1c2",
        text_color="#111827",
        font_size=13,
        bold=False,
        italic=False,
        z_index=50,
        target_type=None,
        target_id=None,
        status="open",
    )


def _mesh_handoff_description(description: str | None, mesh_handoff: Any) -> str | None:
    schedule = {}
    if hasattr(mesh_handoff, "schedule"):
        schedule = mesh_handoff.schedule or {}
    elif isinstance(mesh_handoff, dict):
        schedule = mesh_handoff.get("schedule") or {}
    marker = (
        "Importado desde una exportación de malla. "
        f"Calendarización sugerida: {schedule.get('schedule_name') or 'revisar en canvas'}."
    )
    if description and marker in description:
        return description
    return f"{description or ''}\n\n{marker}".strip()


def _create_imported_workflow(
    payload: WorkflowImport,
    db: Session,
    user: User,
    request: Request | None = None,
    *,
    project_references_prepared: bool = False,
) -> WorkflowImportRead:
    _assert_development_graph(db, None, payload.nodes)
    for version in payload.versions:
        _assert_development_graph(db, None, version.graph_snapshot.get("nodes"))
    import_pat = request.headers.get("X-Dagflow-Import-Azure-Pat", "").strip() if request is not None else ""
    if len(import_pat) > 4096:
        raise HTTPException(status_code=400, detail="El PAT de Azure DevOps supera la longitud permitida.")
    try:
        with restore_batch_files(payload, user.id) as with_files, workflow_projects.restore_projects(
            db, user, with_files, project_references_prepared=project_references_prepared,
        ) as restored:
            workflow = _persist_imported_workflow(restored, db, user)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    response = WorkflowImportRead.model_validate(workflow)
    if request is not None and can_use_server_local_resources(user, request):
        response.azure_source_warnings = workflow_projects.prepare_imported_azure_sources(db, workflow, import_pat)
    return response


def _persist_imported_workflow(
    payload: WorkflowImport,
    db: Session,
    user: User,
) -> Workflow:
    graph_payload = _graph_payload_from_import(payload)
    _assert_development_graph(db, None, graph_payload.nodes)
    for version in payload.versions:
        _assert_development_graph(db, None, version.graph_snapshot.get("nodes"))
    errors = _blocking_graph_errors(-1, graph_payload)
    if errors:
        raise HTTPException(status_code=400, detail={"graph_errors": errors})

    name = _unique_workflow_name(db, payload.workflow.name, owner_id=user.id)
    workflow_description = payload.workflow.description
    if payload.mesh_handoff:
        workflow_description = _mesh_handoff_description(workflow_description, payload.mesh_handoff)
    workflow = Workflow(
        name=name,
        description=workflow_description,
        parameters=payload.workflow.parameters or {},
        is_active=payload.workflow.is_active,
        owner_id=user.id,
    )
    db.add(workflow)
    db.flush()
    canvas_notes = list(payload.canvas_notes)
    if payload.mesh_handoff:
        canvas_notes.append(_mesh_handoff_canvas_note(payload.mesh_handoff))
    workflow.canvas_notes = [note.model_dump(mode="json") for note in canvas_notes]
    safe_nodes = [_safe_import_node(n, db, user.id) for n in payload.nodes]
    for n in safe_nodes:
        db.add(Node(workflow_id=workflow.id, **n.model_dump()))
    for e in payload.edges:
        db.add(Edge(workflow_id=workflow.id, **e.model_dump()))
    current_snapshot = crud_versions.snapshot_with_workflow_parameters(
        crud_versions.snapshot_from_payload(
            GraphPayload(nodes=safe_nodes, edges=payload.edges, canvas_notes=canvas_notes)
        ),
        payload.workflow.parameters,
    )
    imported_numbers: set[int] = set()
    for exported_version in sorted(payload.versions, key=lambda item: item.version_number):
        if exported_version.version_number in imported_numbers:
            continue
        imported_numbers.add(exported_version.version_number)
        crud_versions.create_workflow_version(
            db,
            workflow_id=workflow.id,
            graph_snapshot=exported_version.graph_snapshot,
            saved_by=user.id,
            comment=exported_version.comment,
            source="imported_history",
            version_number=exported_version.version_number,
            saved_at=exported_version.saved_at,
        )
    if not payload.versions:
        crud_versions.create_workflow_version(
            db,
            workflow_id=workflow.id,
            graph_snapshot=current_snapshot,
            saved_by=user.id,
            comment="Imported workflow",
            source="import",
        )
    elif all(version.checksum != crud_versions.graph_checksum(current_snapshot) for version in payload.versions):
        crud_versions.create_workflow_version(
            db,
            workflow_id=workflow.id,
            graph_snapshot=current_snapshot,
            saved_by=user.id,
            comment="Imported current graph",
            source="import",
        )
    db.commit()
    db.refresh(workflow)
    return workflow


@router.post("/import/inspect")
def inspect_workflow_import(
    payload: WorkflowImport,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    resources = dagflow_project.prepare_json_python_passwords(db, user, payload, inspect=True)
    return {
        "format": "workflow_json",
        "format_version": payload.dagflow_version or EXPORT_VERSION,
        "latest_format_version": EXPORT_VERSION,
        "workflow": {"name": payload.workflow.name, "description": payload.workflow.description},
        "summary": {
            "nodes": len(payload.nodes),
            "edges": len(payload.edges),
            "resources": len(resources),
            "pending": sum(item["status"] == "pending" for item in resources),
        },
        "resources": resources,
    }


@router.post(
    "/import",
    response_model=WorkflowImportRead,
    status_code=status.HTTP_201_CREATED,
)
def import_workflow(
    payload: WorkflowImport,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    request: Request = None,
):
    """Create a new workflow + graph from an exported JSON."""
    try:
        dagflow_project.prepare_json_python_passwords(db, user, payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return _create_imported_workflow(payload, db, user, request)


@router.get("/sensors/summary", response_model=list[WorkflowSensorSummaryRead])
def workflow_sensors_summary(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflows = _workflows_for_user(db, user)
    return [_sensor_summary(workflow) for workflow in workflows]


@router.get("/{workflow_id}/sensors", response_model=WorkflowSensorSummaryRead)
def get_workflow_sensors(
    workflow_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = _workflow_for_user(db, workflow_id, user, min_permission="view")
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    return _sensor_summary(workflow)


@router.post("/sensors/test-condition", response_model=SensorConditionTestRead)
def preview_sensor_condition(
    payload: SensorConditionTestRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    assert_server_local_resource_allowed(user, request, action="probar condición del Sensor")
    parameters = {}
    if payload.workflow_id is not None:
        workflow = _workflow_for_user(db, payload.workflow_id, user, min_permission="edit")
        if not workflow:
            raise HTTPException(status_code=404, detail="Workflow not found")
        parameters = workflow.parameters or {}
    connection = get_connection(db, payload.connection_id, owner_id=user.id)
    if not connection or not connection.is_active:
        raise HTTPException(status_code=404, detail="La conexión seleccionada no está disponible.")
    if connection.provider != IntegrationProvider.IMPALA_ODBC:
        raise HTTPException(status_code=400, detail="Selecciona una conexión Impala ODBC.")
    dsn = str((connection.config or {}).get("dsn") or "").strip()
    if not dsn:
        raise HTTPException(status_code=400, detail="La conexión Impala ODBC no tiene DSN configurado.")

    try:
        config = resolve_workflow_parameters(
            payload.model_dump(exclude={"workflow_id", "query_timeout_seconds"}), parameters,
        )
        config = resolve_variables(config, db=db, owner_id=user.id, parameters=parameters)
        if contains_xcom_reference(config):
            raise ValueError("La condición usa una salida de otro nodo. Ingresa un valor de ejemplo para probarla.")
        matched, evaluated_date = check_table_condition(
            dsn, config, timeout_seconds=payload.query_timeout_seconds,
        )
    except (ValueError, VariableResolutionError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return SensorConditionTestRead(matched=matched, evaluated_date=evaluated_date)


@router.get(
    "/{workflow_id}/sensor-outputs",
    response_model=list[WorkflowSensorOutputRead],
)
def get_workflow_sensor_outputs(
    workflow_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = _workflow_for_user(db, workflow_id, user, min_permission="view")
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    return latest_sensor_output_snapshots(db, workflow_id)


@router.patch("/{workflow_id}/sensors", response_model=WorkflowSensorSummaryRead)
def update_workflow_sensors(
    workflow_id: int,
    payload: WorkflowSensorToggleRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = _workflow_for_user(db, workflow_id, user, min_permission="edit")
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    sensors = [node for node in workflow.nodes if _is_sensor_node(node)]
    if not sensors:
        raise HTTPException(status_code=404, detail="Workflow has no sensors")
    reserve_graph_revision(db, workflow, payload.base_revision)
    sensors = [node for node in workflow.nodes if _is_sensor_node(node)]

    for node in sensors:
        config = dict(node.config or {})
        config["enabled"] = bool(payload.enabled)
        node.config = config
        db.add(node)
    workflow.updated_at = datetime.utcnow()
    db.add(workflow)
    db.flush()
    response = _sensor_summary(workflow, updated_by=user.id)
    db.commit()
    sensor_watcher_manager.sync_workflow(workflow_id)
    return response


@router.patch("/{workflow_id}/sensors/{node_key}", response_model=WorkflowSensorRead)
def update_workflow_sensor(
    workflow_id: int,
    node_key: str,
    payload: WorkflowSensorToggleRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = _workflow_for_user(db, workflow_id, user, min_permission="edit")
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    node = next((item for item in workflow.nodes if item.node_key == node_key), None)
    if not node or not _is_sensor_node(node):
        raise HTTPException(status_code=404, detail="Sensor not found")

    reserve_graph_revision(db, workflow, payload.base_revision)
    config = dict(node.config or {})
    config["enabled"] = bool(payload.enabled)
    node.config = config
    workflow.updated_at = datetime.utcnow()
    db.add(node)
    db.add(workflow)
    db.flush()
    response = _sensor_read(workflow, node, updated_by=user.id)
    db.commit()
    sensor_watcher_manager.sync_workflow(workflow_id)
    return response


@router.get("/{workflow_id}", response_model=WorkflowDetailRead)
def get_workflow(
    workflow_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = _workflow_for_user(db, workflow_id, user)
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    return workflow


@router.get("/{workflow_id}/preflight", response_model=WorkflowPreflightRead)
def workflow_preflight(
    workflow_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = _workflow_for_user(db, workflow_id, user)
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    return build_workflow_preflight(
        db,
        workflow,
        server_local_resources_allowed=can_use_server_local_resources(user, request),
        check_python_environment=True,
    )


@router.patch("/{workflow_id}", response_model=WorkflowRead)
def update_workflow(
    workflow_id: int,
    payload: WorkflowUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = _workflow_for_user(db, workflow_id, user, min_permission="edit")
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    previous_parameters = dict(workflow.parameters or {})
    updated = crud_workflows.update_workflow(db, workflow, payload)
    if "parameters" in payload.model_fields_set and dict(updated.parameters or {}) != previous_parameters:
        snapshot = crud_versions.snapshot_from_payload(
            crud_versions.graph_payload_from_workflow(updated)
        )
        crud_versions.create_workflow_version(
            db,
            workflow_id=updated.id,
            graph_snapshot=snapshot,
            saved_by=user.id,
            comment="Workflow parameters updated",
            source="parameters",
        )
        db.commit()
        db.refresh(updated)
    sensor_watcher_manager.sync_workflow(updated.id)
    return updated


@router.delete("/bulk", response_model=WorkflowBulkDeleteRead)
def bulk_delete_workflows(
    payload: WorkflowBulkDeleteRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    requested_ids = list(dict.fromkeys(workflow_id for workflow_id in payload.ids if workflow_id > 0))
    if not requested_ids:
        raise HTTPException(status_code=400, detail="At least one valid workflow id is required")

    stmt = select(Workflow).where(Workflow.id.in_(requested_ids))
    owner_scope = _workflow_owner_scope(user)
    if owner_scope is not None:
        stmt = stmt.where(Workflow.owner_id == owner_scope, Workflow.development_mode.is_(False))
    elif development_request_allows(db, user.id):
        stmt = stmt.where(or_(Workflow.development_mode.is_(False), Workflow.owner_id == user.id))
    else:
        stmt = stmt.where(Workflow.development_mode.is_(False))
    workflows = list(db.scalars(stmt).all())
    workflow_by_id = {workflow.id: workflow for workflow in workflows}
    deleted_ids = [workflow_id for workflow_id in requested_ids if workflow_id in workflow_by_id]
    skipped_ids = [workflow_id for workflow_id in requested_ids if workflow_id not in workflow_by_id]

    if not deleted_ids:
        raise HTTPException(status_code=404, detail="No manageable workflows found")

    for workflow_id in deleted_ids:
        sensor_watcher_manager.remove_workflow(workflow_id)

    for workflow_id in deleted_ids:
        workflow = workflow_by_id[workflow_id]
        purge_managed_cache_for_workflow(
            db,
            workflow_id=workflow_id,
            owner_id=workflow.owner_id,
            delete_xcom_rows=True,
        )
        model_scoring_runtime.delete_model_scoring_runtime_for_workflow(workflow_id)
        db.delete(workflow)
    db.commit()
    for workflow_id in deleted_ids:
        clear_etl_response_caches(workflow_id)

    return WorkflowBulkDeleteRead(
        deleted_ids=deleted_ids,
        skipped_ids=skipped_ids,
        deleted_count=len(deleted_ids),
    )


@router.delete("/{workflow_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_workflow(
    workflow_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = _workflow_for_user(db, workflow_id, user, min_permission="manage")
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    sensor_watcher_manager.remove_workflow(workflow_id)
    purge_managed_cache_for_workflow(
        db,
        workflow_id=workflow_id,
        owner_id=workflow.owner_id,
        delete_xcom_rows=True,
    )
    model_scoring_runtime.delete_model_scoring_runtime_for_workflow(workflow_id)
    crud_workflows.delete_workflow(db, workflow)
    clear_etl_response_caches(workflow_id)
    return None


@router.put("/{workflow_id}/graph", response_model=WorkflowDetailRead)
def save_graph(
    workflow_id: int,
    payload: GraphPayload,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = _workflow_for_user(db, workflow_id, user, min_permission="edit")
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    _assert_development_graph(db, workflow, payload.nodes)
    errors = _blocking_graph_errors(workflow_id, payload)
    if errors:
        raise HTTPException(status_code=400, detail={"graph_errors": errors})
    reserve_graph_revision(db, workflow, payload.base_revision)
    existing_node_types_by_key = {node.node_key: node.type for node in workflow.nodes}
    existing_node_keys = set(existing_node_types_by_key)
    incoming_node_keys = {node.node_key for node in payload.nodes}
    removed_node_keys = existing_node_keys - incoming_node_keys
    if removed_node_keys:
        purge_managed_cache_for_nodes(
            db,
            workflow_id=workflow_id,
            node_keys=removed_node_keys,
            owner_id=workflow.owner_id,
            delete_xcom_rows=True,
        )
    updated = crud_workflows.replace_graph(db, workflow, payload, commit=False)
    snapshot = crud_versions.snapshot_from_payload(payload)
    crud_versions.create_workflow_version(
        db,
        workflow_id=workflow_id,
        graph_snapshot=snapshot,
        saved_by=user.id,
        comment=payload.comment,
        source="save",
    )
    # Freeze the acknowledgement under the write lock. Refreshing after commit
    # could acknowledge another tab's newer revision as if this request saved it.
    response = WorkflowDetailRead.model_validate(updated)
    db.commit()
    if removed_node_keys:
        for node_key in removed_node_keys:
            removed_node_type = existing_node_types_by_key.get(node_key)
            if removed_node_type is not None and node_owns_model_scoring_runtime(removed_node_type):
                model_scoring_runtime.delete_model_scoring_runtime_for_node(workflow_id, node_key)
        clear_etl_response_caches(workflow_id)
    sensor_watcher_manager.sync_workflow(workflow_id)
    return response


@router.put("/{workflow_id}/canvas-notes", response_model=WorkflowDetailRead)
def save_canvas_notes(
    workflow_id: int,
    payload: CanvasNotesPayload,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = _workflow_for_user(db, workflow_id, user, min_permission="edit")
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    reserve_graph_revision(db, workflow, payload.base_revision)
    workflow.canvas_notes = [note.model_dump(mode="json") for note in payload.canvas_notes]
    snapshot = crud_versions.snapshot_from_payload(crud_versions.graph_payload_from_workflow(workflow))
    crud_versions.create_workflow_version(
        db,
        workflow_id=workflow_id,
        graph_snapshot=snapshot,
        saved_by=user.id,
        comment=payload.comment,
        source="save",
    )
    response = WorkflowDetailRead.model_validate(workflow)
    db.commit()
    return response


@router.delete("/{workflow_id}/nodes/{node_key}/runtime")
def reset_node_runtime(
    workflow_id: int,
    node_key: str,
    include_downstream: bool = Query(default=True),
    delete_cache: bool = Query(default=True),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    super_node_key: str | None = None,
):
    """Clear execution state for a node without touching its configuration."""
    workflow = _workflow_for_user(db, workflow_id, user, min_permission="edit")
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    result = _reset_runtime_for_node_keys(
        db,
        workflow=workflow,
        workflow_id=workflow_id,
        node_keys={node_key},
        include_downstream=include_downstream,
        delete_cache=delete_cache,
        owner_id=user.id,
        super_node_key=super_node_key,
    )
    return {**result, "node_key": node_key}


@router.post("/{workflow_id}/nodes/runtime/reset")
def reset_nodes_runtime(
    workflow_id: int,
    payload: NodesRuntimeResetRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Clear execution state for multiple selected nodes without touching configuration."""
    workflow = _workflow_for_user(db, workflow_id, user, min_permission="edit")
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    node_keys = {str(node_key).strip() for node_key in payload.node_keys if str(node_key).strip()}
    if not node_keys:
        raise HTTPException(status_code=400, detail="No nodes selected")
    return _reset_runtime_for_node_keys(
        db,
        workflow=workflow,
        workflow_id=workflow_id,
        node_keys=node_keys,
        include_downstream=payload.include_downstream,
        delete_cache=payload.delete_cache,
        owner_id=user.id,
        super_node_key=payload.super_node_key,
    )


@router.get("/{workflow_id}/export", response_model=WorkflowExport)
def export_workflow(
    workflow_id: int,
    version_number: int | None = Query(default=None, ge=1),
    include_versions: bool = Query(default=True),
    mesh_handoff: bool = Query(default=False),
    schedule_id: int | None = Query(default=None, ge=1),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    return _build_workflow_export(
        workflow_id, version_number, include_versions, mesh_handoff, schedule_id, db, user,
    )


@router.post("/{workflow_id}/export", response_model=WorkflowExport)
def export_workflow_with_options(
    workflow_id: int,
    options: WorkflowExportOptions,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    return _build_workflow_export(
        workflow_id, None, True, False, None, db, user, options.project_exclusions,
    )


@router.get("/{workflow_id}/export/files")
def list_workflow_export_files(
    workflow_id: int,
    project_id: int | None = Query(default=None, ge=1),
    directory: str = Query(default="", max_length=4096),
    include_versions: bool = Query(default=True),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    include_entries: bool = True,
):
    workflow = _workflow_for_user(db, workflow_id, user)
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    require_production_workflow(workflow)
    nodes = list(crud_versions.graph_payload_from_workflow(workflow).nodes)
    if include_versions:
        for version in crud_versions.list_versions(db, workflow.id):
            nodes.extend(version.graph_snapshot.get("nodes") or [])
    try:
        projects = workflow_projects.referenced_projects(db, nodes, owner_id=workflow.owner_id)
        if project_id is not None:
            projects = [project for project in projects if project.id == project_id]
            if not projects:
                raise HTTPException(status_code=404, detail="El proyecto no pertenece a este flujo.")
        return {"projects": [
            {
                "id": project.id, "name": project.name, "source": project.source.value,
                "entries": workflow_projects.source_entries(project, directory)
                if include_entries and project.source == "local" else [],
            }
            for project in projects
        ]}
    except (ValueError, OSError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def _build_workflow_export(
    workflow_id: int,
    version_number: int | None,
    include_versions: bool,
    mesh_handoff: bool,
    schedule_id: int | None,
    db: Session,
    user: User,
    project_exclusions: dict[int, list[str]] | None = None,
):
    """Return a portable JSON representation of a workflow + its graph."""
    workflow = _workflow_for_user(db, workflow_id, user)
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    require_production_workflow(workflow)
    versions = crud_versions.list_versions(db, workflow_id)
    selected_version = None
    if version_number is not None:
        selected_version = crud_versions.get_version(db, workflow_id, version_number)
        if not selected_version:
            raise HTTPException(status_code=404, detail="Workflow version not found")
        graph_payload = crud_versions.payload_from_snapshot(selected_version.graph_snapshot)
        graph_checksum = selected_version.checksum
        export_parameters = crud_versions.workflow_parameters_from_snapshot(
            selected_version.graph_snapshot,
            fallback=workflow.parameters,
        )
        source_version_number = selected_version.version_number
        source_version_checksum = selected_version.checksum
    else:
        graph_payload = crud_versions.graph_payload_from_workflow(workflow)
        export_parameters = dict(workflow.parameters or {})
        graph_snapshot = crud_versions.snapshot_with_workflow_parameters(
            crud_versions.snapshot_from_payload(graph_payload),
            export_parameters,
        )
        graph_checksum = crud_versions.graph_checksum(graph_snapshot)
        latest = versions[0] if versions else None
        source_version_number = latest.version_number if latest else None
        source_version_checksum = latest.checksum if latest else None

    schedule = None
    mesh_payload = None
    if mesh_handoff:
        if schedule_id is not None:
            schedule = db.get(Schedule, schedule_id)
            if not schedule or schedule.workflow_id != workflow.id:
                raise HTTPException(status_code=404, detail="Schedule not found for workflow")
        mesh_payload = _mesh_handoff_payload(db, workflow, schedule=schedule)

    export_nodes = [node.model_copy(deep=True) for node in graph_payload.nodes]
    version_snapshots = [deepcopy(version.graph_snapshot) for version in versions] if include_versions else []
    project_nodes = [*export_nodes, *(node for snapshot in version_snapshots for node in snapshot.get("nodes") or [])]
    try:
        projects = workflow_projects.export_projects(
            db, project_nodes, owner_id=workflow.owner_id, project_exclusions=project_exclusions,
            allow_local=False,
        )
    except (ValueError, OSError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    password_secrets = dagflow_project.export_python_passwords(db, workflow.owner_id, project_nodes)
    return WorkflowExport(
        dagflow_version=EXPORT_VERSION,
        export_kind="mesh_handoff" if mesh_handoff else "workflow",
        exported_at=datetime.utcnow(),
        exported_by=user.id,
        source_workflow_id=workflow.id,
        source_version_number=source_version_number,
        source_version_checksum=source_version_checksum,
        graph_checksum=graph_checksum,
        workflow=WorkflowMeta(
            name=workflow.name,
            description=workflow.description,
            parameters=export_parameters,
            is_active=workflow.is_active,
        ),
        nodes=export_nodes,
        edges=graph_payload.edges,
        canvas_notes=graph_payload.canvas_notes,
        projects=projects,
        python_password_secrets=password_secrets,
        mesh_handoff=mesh_payload,
        versions=[
            WorkflowVersionExport(
                version_number=version.version_number,
                saved_by=version.saved_by,
                saved_at=version.saved_at,
                comment=version.comment,
                source=version.source,
                checksum=version.checksum,
                graph_snapshot=snapshot,
            )
            for version, snapshot in zip(versions, version_snapshots)
        ],
    )


@router.get("/{workflow_id}/project/export")
def export_workflow_project(
    workflow_id: int,
    include_versions: bool = Query(default=False),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    return _build_workflow_project_export(workflow_id, include_versions, db, user)


@router.post("/{workflow_id}/project/export")
def export_workflow_project_with_options(
    workflow_id: int,
    options: WorkflowExportOptions,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    include_versions: bool = False,
):
    return _build_workflow_project_export(workflow_id, include_versions, db, user, options.project_exclusions)


def _build_workflow_project_export(
    workflow_id: int,
    include_versions: bool,
    db: Session,
    user: User,
    project_exclusions: dict[int, list[str]] | None = None,
):
    """Return the workflow as a Dagflow Project zip, ready for Git/Azure."""
    workflow = _workflow_for_user(db, workflow_id, user)
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    require_production_workflow(workflow)
    try:
        bundle = dagflow_project.workflow_to_project_bundle(
            db, workflow, include_versions=include_versions, project_exclusions=project_exclusions,
        )
    except (ValueError, OSError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"No se pudo crear el Proyecto Dagflow: {exc}") from exc
    headers = {
        "Content-Disposition": f'attachment; filename="{bundle.filename}"',
        "X-Dagflow-Project-Checksum": bundle.checksum,
    }
    return Response(content=bundle.content, media_type="application/zip", headers=headers)


@router.post(
    "/project/inspect",
)
async def inspect_workflow_project(
    file: UploadFile = File(...),
    resource_mappings: str = Form(default="{}"),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Inspect a Dagflow Project zip before importing it."""
    filename = (file.filename or "").lower()
    if not filename.endswith(".zip"):
        raise HTTPException(status_code=415, detail="Debes subir un archivo .zip de Proyecto Dagflow.")
    try:
        content = await file.read()
        return dagflow_project.inspect_project_zip(
            db,
            user,
            content,
            resource_mappings=_parse_project_resource_mappings(resource_mappings),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"No se pudo inspeccionar el Proyecto Dagflow: {exc}") from exc


@router.post(
    "/project/import",
    response_model=WorkflowImportRead,
    status_code=status.HTTP_201_CREATED,
)
async def import_workflow_project(
    file: UploadFile = File(...),
    resource_mappings: str = Form(default="{}"),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    request: Request = None,
):
    """Create a workflow from a Dagflow Project zip."""
    filename = (file.filename or "").lower()
    if not filename.endswith(".zip"):
        raise HTTPException(status_code=415, detail="Debes subir un archivo .zip de Proyecto Dagflow.")
    try:
        content = await file.read()
        payload = dagflow_project.workflow_import_from_project_zip(
            db,
            user,
            content,
            resource_mappings=_parse_project_resource_mappings(resource_mappings),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"No se pudo leer el Proyecto Dagflow: {exc}") from exc
    return await run_in_threadpool(_create_imported_workflow, payload, db, user, request, project_references_prepared=True)


@router.post(
    "/project/inspect-folder",
)
async def inspect_workflow_project_folder(
    files: list[UploadFile] = File(...),
    resource_mappings: str = Form(default="{}"),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Inspect a selected Dagflow Project folder before importing it."""
    try:
        project_files = await _read_project_folder_uploads(files)
        return dagflow_project.inspect_project_files(
            db,
            user,
            project_files,
            resource_mappings=_parse_project_resource_mappings(resource_mappings),
        )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"No se pudo inspeccionar la carpeta del Proyecto Dagflow: {exc}") from exc


@router.post(
    "/project/import-folder",
    response_model=WorkflowImportRead,
    status_code=status.HTTP_201_CREATED,
)
async def import_workflow_project_folder(
    files: list[UploadFile] = File(...),
    resource_mappings: str = Form(default="{}"),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    request: Request = None,
):
    """Create a workflow from a selected Dagflow Project folder."""
    try:
        project_files = await _read_project_folder_uploads(files)
        payload = dagflow_project.workflow_import_from_project_files(
            db,
            user,
            project_files,
            resource_mappings=_parse_project_resource_mappings(resource_mappings),
        )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"No se pudo leer la carpeta del Proyecto Dagflow: {exc}") from exc
    return await run_in_threadpool(_create_imported_workflow, payload, db, user, request, project_references_prepared=True)


@router.post(
    "/project/azure/inspect",
)
def inspect_workflow_project_from_azure(
    payload: DagflowProjectAzureInspectRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Clone an Azure DevOps repo and inspect a Dagflow Project folder."""
    try:
        return dagflow_project.inspect_project_from_azure(
            db,
            user,
            repo_url=payload.repo_url,
            branch=payload.branch or "master",
            project_path=payload.project_path,
            resource_mappings=_resource_mappings_payload(payload.resource_mappings),
            azure_pat=payload.azure_pat,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"No se pudo inspeccionar desde Azure: {exc}") from exc


@router.post(
    "/project/azure/import",
    response_model=WorkflowImportRead,
    status_code=status.HTTP_201_CREATED,
)
def import_workflow_project_from_azure(
    payload: DagflowProjectAzureImportRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    request: Request = None,
):
    """Clone an Azure DevOps repo and import a Dagflow Project folder."""
    try:
        workflow_import = dagflow_project.import_project_from_azure(
            db,
            user,
            repo_url=payload.repo_url,
            branch=payload.branch or "master",
            project_path=payload.project_path,
            resource_mappings=_resource_mappings_payload(payload.resource_mappings),
            azure_pat=payload.azure_pat,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"No se pudo importar desde Azure: {exc}") from exc
    return _create_imported_workflow(workflow_import, db, user, request, project_references_prepared=True)


@router.post("/{workflow_id}/project/azure/sync")
def sync_workflow_project_to_azure(
    workflow_id: int,
    payload: DagflowProjectAzureSyncRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Diff or push the Dagflow Project representation to Azure DevOps."""
    workflow = _workflow_for_user(db, workflow_id, user, min_permission="edit")
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    require_production_workflow(workflow)
    try:
        result = dagflow_project.sync_workflow_project_with_azure(
            db,
            workflow,
            repo_url=payload.repo_url,
            branch=payload.branch or "master",
            project_path=payload.project_path or workflow.name,
            commit_message=payload.commit_message or f"Sync Dagflow project {workflow.name}",
            dry_run=payload.dry_run,
            push=payload.push,
            azure_pat=payload.azure_pat,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"No se pudo sincronizar con Azure: {exc}") from exc
    return {
        "ok": result.ok,
        "repo_url": result.repo_url,
        "branch": result.branch,
        "project_path": result.project_path,
        "commit": result.commit,
        "files_written": result.files_written,
        "changed_files": result.changed_files,
        "pushed": result.pushed,
        "message": result.message,
    }


@router.post("/{workflow_id}/project/azure/publish")
def publish_workflow_project_to_azure(
    workflow_id: int,
    payload: DagflowProjectAzurePublishRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Publish a Dagflow Project representation to Azure DevOps."""
    workflow = _workflow_for_user(db, workflow_id, user, min_permission="edit")
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    require_production_workflow(workflow)
    try:
        result = dagflow_project.publish_workflow_project_to_azure(
            db,
            workflow,
            repo_url=payload.repo_url,
            branch=payload.branch,
            project_path=payload.project_path or workflow.name,
            commit_message=payload.commit_message or f"Update Dagflow project {workflow.name}",
            create_branch=payload.create_branch,
            azure_pat=payload.azure_pat,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"No se pudo publicar en Azure: {exc}") from exc
    return {
        "ok": result.ok,
        "repo_url": result.repo_url,
        "branch": result.branch,
        "project_path": result.project_path,
        "commit": result.commit,
        "files_written": result.files_written,
        "message": result.message,
    }


@router.get("/{workflow_id}/versions", response_model=list[WorkflowVersionRead])
def list_workflow_versions(
    workflow_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = _workflow_for_user(db, workflow_id, user)
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    return crud_versions.list_versions(db, workflow_id)


@router.get("/{workflow_id}/versions/{version_number}", response_model=WorkflowVersionSnapshotRead)
def get_workflow_version(
    workflow_id: int,
    version_number: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = _workflow_for_user(db, workflow_id, user)
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    version = crud_versions.get_version(db, workflow_id, version_number)
    if not version:
        raise HTTPException(status_code=404, detail="Workflow version not found")
    return version


@router.post("/{workflow_id}/versions/{version_number}/restore", response_model=WorkflowDetailRead)
def restore_workflow_version(
    workflow_id: int,
    version_number: int,
    payload: WorkflowVersionRestoreRequest = WorkflowVersionRestoreRequest(),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = _workflow_for_user(db, workflow_id, user, min_permission="edit")
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    version = crud_versions.get_version(db, workflow_id, version_number)
    if not version:
        raise HTTPException(status_code=404, detail="Workflow version not found")
    graph_payload = crud_versions.payload_from_snapshot(version.graph_snapshot)
    _assert_development_graph(db, workflow, graph_payload.nodes)
    errors = _blocking_graph_errors(workflow_id, graph_payload)
    if errors:
        raise HTTPException(status_code=400, detail={"graph_errors": errors})
    reserve_graph_revision(db, workflow)
    if crud_versions.WORKFLOW_PARAMETERS_SNAPSHOT_KEY in (version.graph_snapshot or {}):
        workflow.parameters = crud_versions.workflow_parameters_from_snapshot(
            version.graph_snapshot
        )
    updated = crud_workflows.replace_graph(db, workflow, graph_payload, commit=False)
    restored_snapshot = crud_versions.snapshot_from_payload(graph_payload)
    crud_versions.create_workflow_version(
        db,
        workflow_id=workflow_id,
        graph_snapshot=restored_snapshot,
        saved_by=user.id,
        comment=payload.comment or f"Restored version {version_number}",
        source="restore",
    )
    response = WorkflowDetailRead.model_validate(updated)
    db.commit()
    sensor_watcher_manager.sync_workflow(workflow_id)
    return response


@router.post(
    "/{workflow_id}/run",
    response_model=ExecutionRead,
    status_code=status.HTTP_202_ACCEPTED,
)
def run_workflow(
    workflow_id: int,
    request: Request,
    background_tasks: BackgroundTasks,
    payload: ExecutionTriggerRequest = ExecutionTriggerRequest(),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Trigger a manual run of a workflow. Returns the new Execution row."""
    workflow = _workflow_for_user(db, workflow_id, user, min_permission="edit")
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    assert_workflow_server_execution_allowed(
        db,
        workflow,
        user,
        request,
        action="ejecutar flujo en el servidor Dagflow",
    )
    try:
        execution = trigger_workflow_run(
            db,
            workflow_id,
            trigger="manual_partial" if payload.start_node_key or payload.node_keys or payload.super_node_key else "manual",
            override_args=payload.override_args,
            start_node_key=payload.start_node_key,
            node_keys=payload.node_keys,
            run_id=payload.run_id,
            logical_date=payload.logical_date,
            run_config=payload.run_config,
            super_node_key=payload.super_node_key,
            internal_target_node_key=payload.internal_target_node_key,
            server_local_resources_allowed=can_use_server_local_resources(user, request),
            development_actor_id=user.id if workflow.development_mode and can_manage_development_nodes(user, request) else None,
            defer_embedded_dispatch=True,
        )
        prepare_execution_stream_handoff(execution.id)
        background_tasks.add_task(
            dispatch_embedded_execution,
            execution.id,
            handoff_delay_seconds=0.025,
            observer_handoff_timeout_seconds=0.45,
        )
        return execution
    except ExecutionConcurrencyError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post(
    "/{workflow_id}/run-iterations",
    response_model=list[ExecutionRead],
    status_code=status.HTTP_202_ACCEPTED,
)
def run_workflow_iterations(
    workflow_id: int,
    request: Request,
    payload: ExecutionIterationRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Trigger one execution per parameter set without creating graph cycles."""
    workflow = _workflow_for_user(db, workflow_id, user, min_permission="edit")
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    assert_workflow_server_execution_allowed(
        db,
        workflow,
        user,
        request,
        action="ejecutar iteraciones del flujo en el servidor Dagflow",
    )

    executions: list[Execution] = []
    total = len(payload.items)
    trigger = "manual_iteration_partial" if payload.start_node_key or payload.node_keys else "manual_iteration"
    for index, item in enumerate(payload.items, start=1):
        run_config = {
            **dict(payload.run_config or {}),
            **dict(item.run_config or {}),
        }
        run_config["dagflow_parameters"] = dict(item.parameters or {})
        run_config["dagflow_iteration"] = {
            "index": index,
            "total": total,
        }
        try:
            executions.append(
                trigger_workflow_run(
                    db,
                    workflow_id,
                    trigger=trigger,
                    override_args=payload.override_args,
                    start_node_key=payload.start_node_key,
                    node_keys=payload.node_keys,
                    run_id=item.run_id,
                    logical_date=item.logical_date,
                    run_config=run_config,
                    server_local_resources_allowed=can_use_server_local_resources(user, request),
                    development_actor_id=user.id if workflow.development_mode and can_manage_development_nodes(user, request) else None,
                )
            )
        except ExecutionConcurrencyError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    return executions
