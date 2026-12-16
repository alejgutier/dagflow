"""Explain recorded failures using the graph that actually ran, without replaying work."""
from __future__ import annotations

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from ..models.execution import Execution, ExecutionStatus, NodeExecution
from ..models.workflow_version import WorkflowVersion
from ..models.edge import Edge
from .runtime_security import sanitize_log_line


def failure_advice(message: str) -> tuple[str, str]:
    text = message.lower()
    rules = [
        (("inputcontract", "contrato de entrada", "columnnotfound", "schemaerror", "columnas requeridas"), "Datos de entrada", "Compara las columnas y tipos del dataset seleccionado con los que requiere este nodo."),
        (("modulenotfound", "no module named", "dependency", "dependencias", "distributionnotfound"), "Dependencias", "Revisa el intérprete y las dependencias del entorno del proyecto antes de reintentar."),
        (("unauthorized", "forbidden", "authentication", "autenticación", "401 client error", "403 client error"), "Acceso", "Verifica la conexión y sus permisos con la misma cuenta que ejecuta el flujo."),
        (("timeout", "timed out", "tiempo de espera"), "Tiempo de espera", "Comprueba la disponibilidad del servicio y el tiempo de espera configurado en el nodo."),
        (("filenotfound", "no such file", "no existe", "not found"), "Recurso no disponible", "Comprueba la ruta o referencia del recurso en el equipo que ejecuta el flujo."),
        (("connection", "conexión", "unreachable"), "Conexión", "Comprueba la conectividad al origen o destino antes de reintentar."),
    ]
    for terms, category, action in rules:
        if any(term in text for term in terms):
            return category, action
    return "Error de ejecución", "Abre los logs del nodo, revisa la primera excepción y corrige su configuración o código antes de reintentar."


def recorded_execution_graph(db: Session, execution) -> tuple[dict | None, str]:
    config = execution.run_config or {}
    snapshot = config.get("_dagflow_execution_graph_snapshot")
    if isinstance(snapshot, dict):
        return snapshot, "execution"
    version_id = config.get("workflow_version_id")
    version = db.get(WorkflowVersion, version_id) if isinstance(version_id, (int, str)) and version_id else None
    if version and version.workflow_id == execution.workflow_id and isinstance(version.graph_snapshot, dict):
        return version.graph_snapshot, "version"
    return None, "unavailable"


def _previous_success(db: Session, execution, failed_keys: set[str]) -> dict | None:
    completed_at = func.coalesce(Execution.finished_at, Execution.started_at, Execution.created_at)
    order = [completed_at.desc(), Execution.id.desc()]
    if execution.schedule_id is not None:
        order.insert(0, case((Execution.schedule_id == execution.schedule_id, 0), else_=1))
    reference = db.execute(
        select(Execution.id, Execution.schedule_id, Execution.created_at, Execution.started_at, Execution.finished_at)
        .where(
            Execution.workflow_id == execution.workflow_id,
            Execution.status == ExecutionStatus.SUCCESS,
            Execution.id < execution.id,
            completed_at <= (execution.started_at or execution.created_at),
        )
        .order_by(*order)
        .limit(1)
    ).first()
    if reference is None:
        return None

    nodes = {}
    if failed_keys:
        rows = db.execute(
            select(NodeExecution.node_key, NodeExecution.status, NodeExecution.started_at, NodeExecution.finished_at)
            .where(NodeExecution.execution_id == reference.id, NodeExecution.node_key.in_(failed_keys))
            .order_by(NodeExecution.id)
        )
        for node in rows:
            nodes[node.node_key] = {
                "status": node.status.value,
                "started_at": node.started_at,
                "finished_at": node.finished_at,
            }
    return {
        "execution_id": reference.id,
        "same_schedule": execution.schedule_id is not None and reference.schedule_id == execution.schedule_id,
        "created_at": reference.created_at,
        "started_at": reference.started_at,
        "finished_at": reference.finished_at,
        "nodes": nodes,
    }


def execution_diagnostics(db: Session, execution) -> dict:
    snapshot, graph_source = recorded_execution_graph(db, execution)
    if isinstance(snapshot, dict):
        edges = snapshot.get("edges") or []
    else:
        graph_source = "current_draft"
        edges = [{"source_node_key": row.source_node_key, "target_node_key": row.target_node_key,
                  "condition": getattr(row.condition, "value", row.condition)}
                 for row in db.scalars(select(Edge).where(Edge.workflow_id == execution.workflow_id))]
    # Every recorded failure remains visible, including failures on an error-handling branch.
    # Graph reachability alone is not proof that one exception caused another.
    nodes = list(db.scalars(select(NodeExecution).where(NodeExecution.execution_id == execution.id).order_by(NodeExecution.id)))
    failed = [node for node in nodes if str(getattr(node.status, "value", node.status)) == "failed"]
    children: dict[str, set[str]] = {}
    for edge in edges:
        if not isinstance(edge, dict):
            continue
        children.setdefault(str(edge.get("source_node_key", "")), set()).add(str(edge.get("target_node_key", "")))
    failures = []
    descendants: dict[str, set[str]] = {}
    for node in failed:
        reached, todo = set(), list(children.get(node.node_key, []))
        while todo:
            key = todo.pop()
            if key in reached or key == node.node_key:
                continue
            reached.add(key)
            todo.extend(children.get(key, []))
        descendants[node.node_key] = reached
        message = sanitize_log_line(str(node.error_message or "Sin detalle registrado"))[:4000]
        category, action = failure_advice(message)
        failures.append({"node_key": node.node_key, "node_name": node.node_name, "category": category,
                         "message": message, "action": action})
    affected = []
    # Historical runs without a captured graph cannot support reliable impact attribution.
    if graph_source != "current_draft":
        for node in nodes:
            status = str(getattr(node.status, "value", node.status))
            causes = [key for key, reached in descendants.items() if node.node_key in reached]
            if causes and status in {"pending", "queued", "cancelled", "upstream_failed"}:
                affected.append({"node_key": node.node_key, "node_name": node.node_name, "status": status,
                                 "upstream_failures": causes})
    return {"failures": failures, "unexecuted_downstream": affected, "graph_source": graph_source,
            "execution_message": sanitize_log_line(str(execution.error_message or ""))[:4000],
            "previous_success": _previous_success(db, execution, {node.node_key for node in failed})}
