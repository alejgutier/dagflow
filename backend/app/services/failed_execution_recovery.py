"""Exact, source-pinned recovery for failed workflow executions.

This service is deliberately isolated from the legacy retry/replay endpoints.
It never mutates a terminal execution and never searches global execution
history for a reusable result.
"""
from __future__ import annotations

import hashlib
import json
import logging
import random
import threading
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Mapping, Sequence

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..database import SessionLocal
from ..engine.etl import ETL_NODE_TYPES
from ..engine.execution_policy import (
    query_lz_statement_is_operational,
    split_sql_statements,
)
from ..models.execution import Execution, ExecutionLog, ExecutionStatus, NodeExecution, NodeXCom
from ..models.execution_recovery import ExecutionRecovery
from ..models.node import NodeType, coerce_node_type
from ..models.project import Project
from ..models.workflow import Workflow
from ..schemas.recovery import ExactRecoveryPlan, WorkflowRecoveryPolicy
from .project_source_snapshot import (
    PROJECT_SOURCE_SNAPSHOT_XCOM,
    ProjectSourceSnapshotError,
    capture_project_source_snapshot,
)
from .python_operation_recovery import (
    PYTHON_OPERATION_MANIFESTS_KEY,
    assess_python_project_recovery,
)


logger = logging.getLogger(__name__)

RECOVERY_META_KEY = "_dagflow_recovery"
RECOVERY_SOURCE_KEY = "dagflow_recovery_source_execution_id"
RECOVERY_REUSE_KEYS = "dagflow_recovery_reuse_node_keys"
RECOVERY_RERUN_KEYS = "dagflow_recovery_rerun_node_keys"
RECOVERY_CONTRACT = "dagflow.execution_recovery.v2"
_ACTIVE_RECOVERY_STATUSES = {"scheduled", "dispatching", "running"}
_TRANSIENT_FAILURE_CATEGORIES = {
    "infrastructure",
    "timeout",
    "dependency_unavailable",
    "resource_exhausted",
}
_ETL_WRITE_TYPES = {
    NodeType.ETL_WRITE_CSV,
    NodeType.ETL_WRITE_EXCEL,
    NodeType.ETL_WRITE_PARQUET,
}
_KNOWN_SIDE_EFFECT_TYPES = {
    NodeType.SHELL_COMMAND,
    NodeType.HTTP_REQUEST,
    NodeType.SEND_EMAIL,
    NodeType.SUB_WORKFLOW,
    NodeType.SENSOR_CONTROL,
    NodeType.ATLAS_GENERATOR_YAML,
    NodeType.SPARKY,
    NodeType.HARBOR,
    NodeType.RUN_CDP_JOB,
    *_ETL_WRITE_TYPES,
}
_UNKNOWN_CODE_TYPES = {
    NodeType.PYTHON_PROJECT,
    NodeType.PYTHON_SCRIPT,
}


def normalized_recovery_policy(value: Mapping[str, Any] | None) -> WorkflowRecoveryPolicy:
    return WorkflowRecoveryPolicy.model_validate(dict(value or {}))


def workflow_recovery_policy(workflow: Workflow) -> WorkflowRecoveryPolicy:
    return normalized_recovery_policy(workflow.recovery_policy or {})


def set_workflow_recovery_policy(
    db: Session,
    workflow: Workflow,
    policy: WorkflowRecoveryPolicy,
) -> WorkflowRecoveryPolicy:
    workflow.recovery_policy = policy.model_dump(mode="json")
    db.add(workflow)
    db.commit()
    db.refresh(workflow)
    return policy


def _stable_hash(value: Any) -> str:
    raw = json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _execution_root_id(execution: Execution) -> int:
    return int(execution.root_execution_id or execution.id)


def _execution_policy_snapshot(db: Session, execution: Execution) -> WorkflowRecoveryPolicy:
    metadata = dict((execution.run_config or {}).get(RECOVERY_META_KEY) or {})
    raw_policy = metadata.get("policy")
    if isinstance(raw_policy, Mapping):
        return normalized_recovery_policy(raw_policy)
    workflow = db.get(Workflow, execution.workflow_id)
    return workflow_recovery_policy(workflow) if workflow else WorkflowRecoveryPolicy()


def _failure_category(execution: Execution, node_execution: NodeExecution) -> str:
    text = " ".join(
        part
        for part in (node_execution.error_message, execution.error_message)
        if isinstance(part, str)
    ).lower()
    if any(token in text for token in ("heartbeat", "worker", "abandoned", "connection reset")):
        return "infrastructure"
    if any(token in text for token in ("timeout", "timed out", "deadline")):
        return "timeout"
    if any(
        token in text
        for token in (
            "temporarily unavailable",
            "connection refused",
            "connection aborted",
            "database is locked",
            "service unavailable",
            "network is unreachable",
        )
    ):
        return "dependency_unavailable"
    if any(token in text for token in ("out of memory", "memoryerror", "no space left", "resource exhausted")):
        return "resource_exhausted"
    if any(token in text for token in ("unauthorized", "forbidden", "authentication", "credential")):
        return "authentication"
    if any(token in text for token in ("syntaxerror", "nameerror", "typeerror", "valueerror")):
        return "code_or_configuration"
    return "unknown"


def _node_recovery_safety(node: Any) -> str:
    config = dict(getattr(node, "config", None) or {})
    declared = str(config.get("recovery_safety") or "").strip().lower()
    if declared in {"pure", "idempotent", "idempotent_with_key", "side_effect", "unknown"}:
        return declared

    node_type = coerce_node_type(getattr(node, "type", None))
    if node_type in _KNOWN_SIDE_EFFECT_TYPES:
        return "side_effect"
    if node_type in _UNKNOWN_CODE_TYPES:
        return "unknown"
    if node_type in {NodeType.TABLE_INGESTION_STATS, NodeType.DATA_QUALITY_LZ}:
        return "pure"
    if node_type == NodeType.QUERY_LZ:
        sql = str(config.get("sql") or "")
        statements = split_sql_statements(sql)
        return "side_effect" if any(query_lz_statement_is_operational(item) for item in statements) else "pure"
    if node_type in ETL_NODE_TYPES:
        return "pure"
    if node_type in {NodeType.WAIT, NodeType.BRANCH, NodeType.SENSOR, NodeType.FLOW_CONTROL, NodeType.SUPER_NODE}:
        return "idempotent"
    return "unknown"


def _node_status_map(db: Session, execution_id: int) -> dict[str, NodeExecution]:
    rows = db.scalars(
        select(NodeExecution)
        .where(NodeExecution.execution_id == execution_id)
        .order_by(NodeExecution.id.asc())
    ).all()
    result: dict[str, NodeExecution] = {}
    for row in rows:
        result[row.node_key] = row
    return result


def _source_snapshot_map(db: Session, execution: Execution) -> dict[str, dict[str, Any]]:
    configured = (execution.run_config or {}).get("dagflow_source_snapshots") or {}
    result = {
        str(key): dict(value)
        for key, value in configured.items()
        if isinstance(configured, Mapping) and isinstance(value, Mapping)
    } if isinstance(configured, Mapping) else {}
    rows = db.scalars(
        select(NodeXCom)
        .where(NodeXCom.execution_id == execution.id)
        .where(NodeXCom.key == PROJECT_SOURCE_SNAPSHOT_XCOM)
        .order_by(NodeXCom.id.asc())
    ).all()
    for row in rows:
        if isinstance(row.value, Mapping):
            result[row.node_key] = dict(row.value)
    return result


def _current_project_snapshot(db: Session, node: Any) -> tuple[dict[str, Any] | None, str | None]:
    config = dict(getattr(node, "config", None) or {})
    try:
        project_id = int(config.get("project_id"))
    except (TypeError, ValueError):
        return None, "El nodo no tiene un proyecto Python válido."
    project = db.get(Project, project_id)
    if project is None:
        return None, f"El proyecto Python #{project_id} ya no existe."
    from ..engine.source_manager import get_project_source_status

    status = get_project_source_status(project)
    path = status.get("path") if status.get("prepared") else None
    if not path:
        return None, str(status.get("error") or "El código del proyecto no está disponible.")
    try:
        return capture_project_source_snapshot(project, Path(str(path))), None
    except ProjectSourceSnapshotError as exc:
        return None, str(exc)


def _node_definition_signature(node: Any) -> str:
    return _stable_hash(
        {
            "type": str(getattr(getattr(node, "type", None), "value", getattr(node, "type", ""))),
            "config": dict(getattr(node, "config", None) or {}),
            "max_retries": int(getattr(node, "max_retries", 0) or 0),
            "timeout_seconds": int(getattr(node, "timeout_seconds", 0) or 0),
        }
    )


def _compatible_success_nodes(
    *,
    source_nodes: Sequence[Any],
    source_edges: Sequence[Any],
    current_nodes: Sequence[Any],
    current_edges: Sequence[Any],
    statuses: Mapping[str, NodeExecution],
    required_keys: set[str],
) -> set[str]:
    source_by_key = {str(node.node_key): node for node in source_nodes}
    current_by_key = {str(node.node_key): node for node in current_nodes}
    _source_children, source_parents = _graph_maps(source_edges)
    _current_children, current_parents = _graph_maps(current_edges)
    memo: dict[str, bool] = {}
    visiting: set[str] = set()

    def compatible(key: str) -> bool:
        if key in memo:
            return memo[key]
        if key in visiting:
            memo[key] = False
            return False
        visiting.add(key)
        row = statuses.get(key)
        source_node = source_by_key.get(key)
        current_node = current_by_key.get(key)
        result = bool(
            row
            and row.status == ExecutionStatus.SUCCESS
            and source_node
            and current_node
            and _node_definition_signature(source_node) == _node_definition_signature(current_node)
            and source_parents.get(key, set()) == current_parents.get(key, set())
            and all(compatible(parent) for parent in current_parents.get(key, set()))
        )
        visiting.discard(key)
        memo[key] = result
        return result

    return {key for key in required_keys if compatible(key)}


def _required_success_is_reusable(db: Session, execution_id: int, node_key: str) -> tuple[bool, str | None]:
    rows = db.scalars(
        select(NodeXCom)
        .where(NodeXCom.execution_id == execution_id)
        .where(NodeXCom.node_key == node_key)
    ).all()
    values = {str(row.key): row.value for row in rows}
    for key in ("output_path", "report_path"):
        raw = values.get(key)
        if raw in (None, ""):
            continue
        try:
            path = Path(str(raw)).expanduser()
            if not path.exists() or not path.is_file():
                return False, f"El artefacto {key} de '{node_key}' ya no existe."
            with path.open("rb") as stream:
                stream.read(1)
        except (OSError, TypeError, ValueError):
            return False, f"El artefacto {key} de '{node_key}' no es legible."
    handle = values.get("dataset_handle")
    if isinstance(handle, Mapping) and handle.get("exists") is False:
        return False, f"El Dataset Handle de '{node_key}' indica que el artefacto no existe."
    return True, None


def _graph_maps(edges: Sequence[Any]) -> tuple[dict[str, set[str]], dict[str, set[str]]]:
    children: dict[str, set[str]] = {}
    parents: dict[str, set[str]] = {}
    for edge in edges:
        source = str(getattr(edge, "source_node_key", ""))
        target = str(getattr(edge, "target_node_key", ""))
        if not source or not target:
            continue
        children.setdefault(source, set()).add(target)
        parents.setdefault(target, set()).add(source)
    return children, parents


def _closure(start: set[str], graph: Mapping[str, set[str]]) -> set[str]:
    seen: set[str] = set()
    stack = list(start)
    while stack:
        key = stack.pop()
        if key in seen:
            continue
        seen.add(key)
        stack.extend(graph.get(key, set()))
    return seen


def build_exact_recovery_plan(
    db: Session,
    source_execution_id: int,
    *,
    policy: WorkflowRecoveryPolicy | None = None,
    mode: str = "exact_retry",
) -> ExactRecoveryPlan:
    source = db.get(Execution, source_execution_id)
    if source is None:
        raise ValueError(f"Execution id={source_execution_id} not found")
    if source.status != ExecutionStatus.FAILED:
        raise ValueError("Solo una ejecución fallida puede recuperarse.")
    if mode not in {"exact_retry", "current_retry"}:
        raise ValueError("Modo de recuperación no soportado.")

    effective_policy = policy or _execution_policy_snapshot(db, source)
    workflow = db.get(Workflow, source.workflow_id)
    if workflow is None:
        raise ValueError(f"Workflow id={source.workflow_id} not found")

    # Local import avoids coupling runner module initialization to this service.
    from ..engine.runner import (
        _edges_without_loop_back_edges,
        _find_loop_regions,
        _graph_edges_with_xcom_dependencies,
        _load_execution_graph,
        _workflow_graph_signature,
    )

    source_nodes, source_graph_edges, _version = _load_execution_graph(
        db,
        workflow,
        source.run_config or {},
    )
    if mode == "current_retry":
        nodes, graph_edges, _current_version = _load_execution_graph(db, workflow, {})
    else:
        nodes, graph_edges = source_nodes, source_graph_edges
    # The trigger stores the signature of the persisted graph before Dagflow
    # derives implicit XCom dependency edges. Compare the same representation.
    selected_signature = _workflow_graph_signature(nodes, graph_edges)
    edges = _graph_edges_with_xcom_dependencies(nodes, graph_edges)
    forward_edges = _edges_without_loop_back_edges(nodes, edges)
    node_by_key = {str(node.node_key): node for node in nodes}
    statuses = _node_status_map(db, source.id)
    failed_keys = {
        key for key, row in statuses.items() if row.status == ExecutionStatus.FAILED and key in node_by_key
    }
    children, parents = _graph_maps(forward_edges)
    descendants = _closure(failed_keys, children)
    initial_rerun_keys = {
        key
        for key in descendants
        if key in node_by_key
        and (key not in statuses or statuses[key].status != ExecutionStatus.SUCCESS)
    }
    required_keys = _closure(initial_rerun_keys, parents)
    incompatible_reuse_keys: set[str] = set()
    if mode == "current_retry":
        source_edges = _edges_without_loop_back_edges(
            source_nodes,
            _graph_edges_with_xcom_dependencies(source_nodes, source_graph_edges),
        )
        successful_ancestors = {
            key
            for key in required_keys
            if key in statuses and statuses[key].status == ExecutionStatus.SUCCESS
        }
        compatible_successes = _compatible_success_nodes(
            source_nodes=source_nodes,
            source_edges=source_edges,
            current_nodes=nodes,
            current_edges=forward_edges,
            statuses=statuses,
            required_keys=required_keys,
        )
        reuse_keys = successful_ancestors
        incompatible_reuse_keys = successful_ancestors - compatible_successes
        rerun_keys = {key for key in required_keys if key in node_by_key and key not in reuse_keys}
    else:
        rerun_keys = initial_rerun_keys
        reuse_keys = {
            key
            for key in required_keys
            if key in statuses and statuses[key].status == ExecutionStatus.SUCCESS
        }
    excluded_keys = set(node_by_key) - rerun_keys - reuse_keys

    warnings: list[str] = []
    blocked_reasons: list[str] = []
    blocked_nodes: set[str] = set()
    failure_categories = {
        key: _failure_category(source, statuses[key])
        for key in sorted(failed_keys)
    }

    if not failed_keys:
        blocked_reasons.append("La ejecución no registra nodos fallidos recuperables.")

    if incompatible_reuse_keys:
        blocked_nodes.update(incompatible_reuse_keys)
        blocked_reasons.append(
            "Uno o más nodos que ya habían terminado bien cambiaron. Dagflow no los repetirá; "
            "restaura esos cambios o inicia una ejecución nueva: "
            + ", ".join(sorted(incompatible_reuse_keys))
        )

    source_signature = str((source.run_config or {}).get("_dagflow_graph_signature") or "")
    if mode == "exact_retry" and source_signature and source_signature != selected_signature:
        blocked_reasons.append(
            "El grafo actual no coincide con la ejecución original y esta ejecución no tiene una versión exacta utilizable."
        )
    if mode == "current_retry":
        warnings.append(
            "Se usarán el grafo, la configuración y el código disponibles actualmente."
        )

    loop_keys: set[str] = set()
    for region in _find_loop_regions(nodes, edges):
        loop_keys.update({region.start_key, region.end_key, *region.body_keys})
    affected_loop_keys = rerun_keys & loop_keys
    if affected_loop_keys:
        blocked_nodes.update(affected_loop_keys)
        blocked_reasons.append(
            "La recuperación automática dentro de loops requiere checkpoints por iteración."
        )

    unknown_nodes: set[str] = set()
    python_project_recovery: dict[str, dict[str, Any]] = {}
    for key in sorted(failed_keys):
        if coerce_node_type(getattr(node_by_key[key], "type", None)) == NodeType.PYTHON_PROJECT:
            assessment = assess_python_project_recovery(
                db,
                source_execution=source,
                node_key=key,
            )
            python_project_recovery[key] = assessment.public_payload()
            if not assessment.protected:
                blocked_nodes.add(key)
                blocked_reasons.append(f"Proyecto Python '{key}': {assessment.message}")
            else:
                warnings.append(f"Proyecto Python '{key}': {assessment.message}")
            continue
        safety = _node_recovery_safety(node_by_key[key])
        if safety == "side_effect":
            blocked_nodes.add(key)
            blocked_reasons.append(
                f"El nodo fallido '{key}' puede haber producido efectos externos y no es seguro repetirlo automáticamente."
            )
        elif safety == "unknown":
            unknown_nodes.add(key)
            warnings.append(
                f"El nodo '{key}' ejecuta código personalizado sin una garantía de idempotencia declarada."
            )

    for key in sorted(reuse_keys):
        reusable, reason = _required_success_is_reusable(db, source.id, key)
        if not reusable:
            blocked_nodes.add(key)
            blocked_reasons.append(reason or f"No se puede verificar el resultado exitoso de '{key}'.")

    source_snapshots = _source_snapshot_map(db, source)
    source_snapshot_by_project: dict[int, dict[str, Any]] = {}
    for snapshot in source_snapshots.values():
        try:
            source_snapshot_by_project[int(snapshot.get("project_id"))] = snapshot
        except (TypeError, ValueError):
            continue
    source_fingerprints: dict[str, str] = {}
    current_fingerprints: dict[str, str] = {}
    source_drift_nodes: set[str] = set()
    current_by_project: dict[int, tuple[dict[str, Any] | None, str | None]] = {}
    for key in sorted(rerun_keys):
        node = node_by_key[key]
        if coerce_node_type(getattr(node, "type", None)) != NodeType.PYTHON_PROJECT:
            continue
        config = dict(getattr(node, "config", None) or {})
        try:
            project_id = int(config.get("project_id"))
        except (TypeError, ValueError):
            project_id = 0
        source_snapshot = source_snapshots.get(key) or source_snapshot_by_project.get(project_id)
        source_fingerprint = (
            str(source_snapshot.get("fingerprint") or "")
            if isinstance(source_snapshot, Mapping)
            else ""
        )
        if source_fingerprint:
            source_fingerprints[key] = source_fingerprint
        if project_id not in current_by_project:
            current_by_project[project_id] = _current_project_snapshot(db, node)
        current_snapshot, current_error = current_by_project[project_id]
        current_fingerprint = (
            str(current_snapshot.get("fingerprint") or "")
            if isinstance(current_snapshot, Mapping)
            else ""
        )
        if current_fingerprint:
            current_fingerprints[key] = current_fingerprint

        if not source_fingerprint:
            source_drift_nodes.add(key)
            if mode == "exact_retry":
                blocked_nodes.add(key)
                blocked_reasons.append(
                    f"La ejecución original no conserva una huella del código para '{key}'."
                )
        elif not current_fingerprint:
            source_drift_nodes.add(key)
            if mode == "exact_retry":
                blocked_nodes.add(key)
                blocked_reasons.append(
                    f"No se pudo verificar el código actual de '{key}': {current_error or 'no disponible'}."
                )
        elif source_fingerprint != current_fingerprint:
            source_drift_nodes.add(key)
            if mode == "exact_retry":
                blocked_nodes.add(key)
                blocked_reasons.append(
                    f"El código de '{key}' cambió; usa recuperación con correcciones actuales."
                )

    if mode == "current_retry" and source_drift_nodes:
        warnings.append(
            "Dagflow detectó cambios de código y los aplicará únicamente a los nodos que deben ejecutarse."
        )

    unknown_failure_keys = {
        key for key, category in failure_categories.items() if category == "unknown"
    }
    permanent_failure_keys = {
        key
        for key, category in failure_categories.items()
        if category not in _TRANSIENT_FAILURE_CATEGORIES and category != "unknown"
    }
    if unknown_failure_keys:
        warnings.append(
            "Dagflow no pudo clasificar como transitorio uno o más fallos; el reintento automático requiere autorización."
        )
    if permanent_failure_keys:
        warnings.append(
            "Uno o más fallos parecen permanentes (código, configuración o autenticación)."
        )

    can_recover = bool(failed_keys and rerun_keys and not blocked_reasons)
    can_recover_automatically = bool(
        can_recover
        and mode == "exact_retry"
        and not permanent_failure_keys
        and (not unknown_nodes or effective_policy.allow_unknown_nodes)
        and (not unknown_failure_keys or effective_policy.retry_unknown_failures)
    )

    token_payload = {
        "contract": RECOVERY_CONTRACT,
        "mode": mode,
        "source_execution_id": source.id,
        "root_execution_id": _execution_root_id(source),
        "source_finished_at": source.finished_at.isoformat() if source.finished_at else None,
        "source_graph_signature": source_signature,
        "node_states": {
            key: {
                "id": row.id,
                "status": row.status.value,
                "attempt": row.attempt,
                "finished_at": row.finished_at.isoformat() if row.finished_at else None,
            }
            for key, row in sorted(statuses.items())
        },
        "failure_roots": sorted(failed_keys),
        "reuse_nodes": sorted(reuse_keys),
        "rerun_nodes": sorted(rerun_keys),
        "blocked_reasons": blocked_reasons,
        "selected_graph_signature": selected_signature,
        "source_fingerprints": source_fingerprints,
        "current_fingerprints": current_fingerprints,
        "python_project_recovery": python_project_recovery,
    }
    plan_token = _stable_hash(token_payload)
    return ExactRecoveryPlan(
        mode=mode,
        source_execution_id=source.id,
        root_execution_id=_execution_root_id(source),
        next_attempt=max(1, int(source.recovery_attempt or 0) + 1),
        failure_roots=sorted(failed_keys),
        reuse_nodes=sorted(reuse_keys),
        rerun_nodes=sorted(rerun_keys),
        excluded_nodes=sorted(excluded_keys),
        blocked_nodes=sorted(blocked_nodes),
        unknown_safety_nodes=sorted(unknown_nodes),
        unknown_failure_nodes=sorted(unknown_failure_keys),
        permanent_failure_nodes=sorted(permanent_failure_keys),
        source_fingerprints=source_fingerprints,
        current_fingerprints=current_fingerprints,
        source_drift_nodes=sorted(source_drift_nodes),
        uses_current_changes=mode == "current_retry",
        failure_categories=failure_categories,
        python_project_recovery=python_project_recovery,
        warnings=warnings,
        blocked_reasons=blocked_reasons,
        can_recover=can_recover,
        can_recover_automatically=can_recover_automatically,
        requires_manual_confirmation=bool(unknown_nodes or mode == "current_retry"),
        plan_token=plan_token,
    )


def _delay_seconds(policy: WorkflowRecoveryPolicy, attempt: int) -> float:
    delay = float(policy.initial_delay_seconds) * (
        float(policy.backoff_multiplier) ** max(0, int(attempt) - 1)
    )
    if policy.max_delay_seconds > 0:
        delay = min(delay, float(policy.max_delay_seconds))
    if policy.jitter_seconds > 0 and delay > 0:
        delay += random.uniform(0, float(policy.jitter_seconds))
    return max(0.0, delay)


def _existing_recovery_for_source(db: Session, source_execution_id: int) -> ExecutionRecovery | None:
    return db.scalar(
        select(ExecutionRecovery).where(
            ExecutionRecovery.source_execution_id == source_execution_id
        )
    )


def create_recovery_job(
    db: Session,
    source_execution_id: int,
    *,
    policy: WorkflowRecoveryPolicy,
    automatic: bool,
    mode: str = "exact_retry",
    plan_token: str | None = None,
    confirm_unknown_nodes: bool = False,
    confirm_current_changes: bool = False,
    immediate: bool = False,
) -> ExecutionRecovery:
    source = db.get(Execution, source_execution_id)
    if source is None:
        raise ValueError(f"Execution id={source_execution_id} not found")
    if automatic and mode != "exact_retry":
        raise ValueError("La recuperación automática solo usa la versión verificada del código.")
    plan = build_exact_recovery_plan(db, source_execution_id, policy=policy, mode=mode)
    if plan_token is not None and plan.plan_token != plan_token:
        raise ValueError("El plan de recuperación cambió; vuelve a revisarlo antes de confirmar.")

    existing = _existing_recovery_for_source(db, source_execution_id)
    if existing is not None:
        # A safety-blocked manual request can be explicitly confirmed later
        # without creating a second attempt for the same source execution.
        if existing.status == "blocked" and not automatic and plan.can_recover:
            confirmations_ready = (
                (not plan.unknown_safety_nodes or confirm_unknown_nodes)
                and (mode != "current_retry" or confirm_current_changes)
            )
            if confirmations_ready:
                existing.status = "scheduled"
                existing.scheduled_at = datetime.utcnow()
                existing.claimed_at = None
                existing.finished_at = None
                existing.policy_snapshot = policy.model_dump(mode="json")
                existing.plan = plan.model_dump(mode="json")
                existing.plan_token = plan.plan_token
                existing.mode = mode
                existing.error_message = None
                db.commit()
                db.refresh(existing)
        return existing

    status = "scheduled"
    error_message: str | None = None
    if not plan.can_recover:
        status = "blocked"
        error_message = " ".join(plan.blocked_reasons)
    elif automatic and not plan.can_recover_automatically:
        status = "blocked"
        error_message = "La política automática no autoriza nodos o fallos de seguridad desconocida."
    elif not automatic:
        if plan.unknown_safety_nodes and not confirm_unknown_nodes:
            status = "blocked"
            error_message = "Confirma explícitamente el reintento de nodos de código personalizado."
        elif mode == "current_retry" and not confirm_current_changes:
            status = "blocked"
            error_message = "Confirma que deseas aplicar las correcciones actuales."

    now = datetime.utcnow()
    scheduled_at = now if immediate else now + timedelta(seconds=_delay_seconds(policy, plan.next_attempt))
    job = ExecutionRecovery(
        workflow_id=source.workflow_id,
        root_execution_id=plan.root_execution_id,
        source_execution_id=source.id,
        mode=mode,
        status=status,
        attempt=plan.next_attempt,
        scheduled_at=scheduled_at,
        policy_snapshot=policy.model_dump(mode="json"),
        plan=plan.model_dump(mode="json"),
        plan_token=plan.plan_token,
        error_message=error_message,
        finished_at=now if status == "blocked" else None,
    )
    db.add(job)
    try:
        db.commit()
        db.refresh(job)
        return job
    except IntegrityError:
        db.rollback()
        existing = _existing_recovery_for_source(db, source_execution_id)
        if existing is None:
            raise
        return existing


def _recovery_run_config(db: Session, source: Execution, job: ExecutionRecovery) -> dict[str, Any]:
    source_config = dict(source.run_config or {})
    for key in (
        "_dagflow_worker",
        "_dagflow_dispatch",
        "_dagflow_reserved_node_keys",
        "_dagflow_cancel_requested",
        "dagflow_fresh_full_run",
        "dagflow_force_rerun_successful",
        "dagflow_freeze_successful_upstream",
        "dagflow_disable_etl_cache_reuse",
    ):
        source_config.pop(key, None)
    if job.mode == "current_retry":
        for key in (
            "workflow_version_id",
            "workflow_version_number",
            "workflow_version_checksum",
            "workflow_version_source",
            "dagflow_source_snapshots",
            "_dagflow_execution_graph_snapshot",
        ):
            source_config.pop(key, None)
    plan = dict(job.plan or {})
    source_snapshots = _source_snapshot_map(db, source)
    scope = "recovery_current" if job.mode == "current_retry" else "recovery_exact"
    source_config.update(
        {
            RECOVERY_SOURCE_KEY: source.id,
            RECOVERY_REUSE_KEYS: list(plan.get("reuse_nodes") or []),
            RECOVERY_RERUN_KEYS: list(plan.get("rerun_nodes") or []),
            "dagflow_scope": scope,
            "dagflow_freeze_successful_upstream": True,
            "dagflow_force_rerun_successful": False,
            "dagflow_disable_etl_cache_reuse": True,
            RECOVERY_META_KEY: {
                "contract": RECOVERY_CONTRACT,
                "job_id": job.id,
                "mode": job.mode,
                "root_execution_id": job.root_execution_id,
                "source_execution_id": source.id,
                "attempt": job.attempt,
                "plan_token": job.plan_token,
                "policy": dict(job.policy_snapshot or {}),
            },
        }
    )
    if job.mode == "exact_retry":
        expected_snapshots: dict[str, dict[str, Any]] = {}
        for node_key, fingerprint in dict(plan.get("source_fingerprints") or {}).items():
            snapshot = source_snapshots.get(str(node_key))
            expected_snapshots[str(node_key)] = (
                dict(snapshot)
                if isinstance(snapshot, Mapping)
                else {"fingerprint": str(fingerprint)}
            )
        source_config["dagflow_recovery_source_snapshots"] = expected_snapshots
    operation_manifests: dict[str, dict[str, Any]] = {}
    for node_key, value in dict(plan.get("python_project_recovery") or {}).items():
        if not isinstance(value, Mapping) or value.get("status") != "protected":
            continue
        assessment = assess_python_project_recovery(
            db,
            source_execution=source,
            node_key=str(node_key),
        )
        if assessment.protected:
            operation_manifests[str(node_key)] = assessment.manifest
    if operation_manifests:
        source_config[PYTHON_OPERATION_MANIFESTS_KEY] = operation_manifests
    return source_config


def _find_existing_recovery_child(db: Session, job: ExecutionRecovery) -> Execution | None:
    """Reconcile a child committed before its job link was persisted.

    ``trigger_workflow_run`` commits the Execution before returning. If the
    process dies in that narrow window, the durable job must adopt that child
    on restart instead of dispatching a duplicate.
    """
    candidates = db.scalars(
        select(Execution)
        .where(Execution.workflow_id == job.workflow_id)
        .where(
            Execution.trigger == (
                "recovery_current" if job.mode == "current_retry" else "recovery_exact"
            )
        )
        .where(Execution.created_at >= job.created_at - timedelta(seconds=5))
        .order_by(Execution.id.desc())
        .limit(100)
    ).all()
    for candidate in candidates:
        metadata = dict((candidate.run_config or {}).get(RECOVERY_META_KEY) or {})
        if str(metadata.get("job_id") or "") == str(job.id):
            return candidate
    return None


def dispatch_recovery_job(
    db: Session,
    job: ExecutionRecovery,
    *,
    server_local_resources_allowed: bool = True,
) -> Execution | None:
    if job.status not in {"scheduled", "dispatching"}:
        return db.get(Execution, job.child_execution_id) if job.child_execution_id else None
    if job.child_execution_id is not None:
        return db.get(Execution, job.child_execution_id)
    orphan_child = _find_existing_recovery_child(db, job)
    if orphan_child is not None:
        job.child_execution_id = orphan_child.id
        job.status = (
            "running"
            if orphan_child.status not in {
                ExecutionStatus.SUCCESS,
                ExecutionStatus.FAILED,
                ExecutionStatus.CANCELLED,
            }
            else job.status
        )
        job.started_at = job.started_at or orphan_child.started_at or orphan_child.created_at
        db.commit()
        if orphan_child.status in {
            ExecutionStatus.SUCCESS,
            ExecutionStatus.FAILED,
            ExecutionStatus.CANCELLED,
        }:
            handle_terminal_execution(db, orphan_child.id)
        return orphan_child
    source = db.get(Execution, job.source_execution_id)
    if source is None or source.status != ExecutionStatus.FAILED:
        job.status = "blocked"
        job.error_message = "La ejecución origen ya no está disponible como fallo terminal."
        job.finished_at = datetime.utcnow()
        db.commit()
        return None

    policy = normalized_recovery_policy(job.policy_snapshot)
    current_plan = build_exact_recovery_plan(db, source.id, policy=policy, mode=job.mode)
    if current_plan.plan_token != job.plan_token or not current_plan.can_recover:
        job.status = "blocked"
        job.plan = current_plan.model_dump(mode="json")
        job.error_message = "El plan dejó de ser reutilizable y fue bloqueado antes de ejecutar."
        job.finished_at = datetime.utcnow()
        db.commit()
        return None

    from ..engine.runner import trigger_workflow_run

    if job.status == "scheduled":
        claimed_at = datetime.utcnow()
        claimed = db.execute(
            update(ExecutionRecovery)
            .where(ExecutionRecovery.id == job.id)
            .where(ExecutionRecovery.status == "scheduled")
            .values(status="dispatching", claimed_at=claimed_at)
        )
        db.commit()
        if claimed.rowcount != 1:
            db.expire_all()
            current = db.get(ExecutionRecovery, job.id)
            if current is None:
                return None
            if current.child_execution_id is not None:
                return db.get(Execution, current.child_execution_id)
            return _find_existing_recovery_child(db, current)
        db.expire_all()
        job = db.get(ExecutionRecovery, job.id)
        if job is None:
            return None

    run_config = _recovery_run_config(db, source, job)
    plan = dict(job.plan or {})
    workflow_version_id = (
        run_config.get("workflow_version_id")
        if job.mode == "exact_retry"
        else None
    )
    child = trigger_workflow_run(
        db,
        source.workflow_id,
        trigger="recovery_current" if job.mode == "current_retry" else "recovery_exact",
        schedule_id=source.schedule_id,
        node_keys=list(plan.get("rerun_nodes") or []),
        logical_date=source.logical_date,
        run_config=run_config,
        workflow_version_id=int(workflow_version_id) if str(workflow_version_id or "").isdigit() else None,
        parent_execution_id=source.id,
        root_execution_id=job.root_execution_id,
        recovery_attempt=job.attempt,
        server_local_resources_allowed=server_local_resources_allowed,
    )
    db.refresh(job)
    job.child_execution_id = child.id
    job.status = "running"
    job.started_at = job.started_at or datetime.utcnow()
    job.error_message = None
    db.commit()
    db.refresh(job)
    return child


def _log_recovery_event(db: Session, execution_id: int, line: str) -> None:
    db.add(
        ExecutionLog(
            execution_id=execution_id,
            stream="system",
            line=f"[dagflow] {line}",
        )
    )
    db.commit()


def handle_terminal_execution(db: Session, execution_id: int) -> str | None:
    """Close/schedule a recovery chain. Returns a chain outcome when applicable."""
    execution = db.get(Execution, execution_id)
    if execution is None or execution.status not in {
        ExecutionStatus.SUCCESS,
        ExecutionStatus.FAILED,
        ExecutionStatus.CANCELLED,
    }:
        return None

    metadata = dict((execution.run_config or {}).get(RECOVERY_META_KEY) or {})
    job_id = metadata.get("job_id")
    job = db.get(ExecutionRecovery, int(job_id)) if str(job_id or "").isdigit() else None

    if execution.status == ExecutionStatus.SUCCESS:
        if job is None:
            return None
        if job.status == "succeeded":
            return "recovered"
        job.child_execution_id = execution.id
        job.status = "succeeded"
        job.finished_at = execution.finished_at or datetime.utcnow()
        job.error_message = None
        db.commit()
        _log_recovery_event(
            db,
            execution.id,
            f"Recovery chain completed successfully from execution #{job.source_execution_id}.",
        )
        return "recovered"

    if execution.status == ExecutionStatus.CANCELLED:
        if job is not None:
            if job.status == "cancelled":
                return "cancelled"
            job.child_execution_id = execution.id
            job.status = "cancelled"
            job.finished_at = execution.finished_at or datetime.utcnow()
            job.error_message = "La recuperación fue cancelada."
            db.commit()
        return "cancelled"

    policy = _execution_policy_snapshot(db, execution)
    if job is not None:
        job.child_execution_id = execution.id
        job.status = "failed"
        job.finished_at = execution.finished_at or datetime.utcnow()
        job.error_message = execution.error_message
        db.commit()

    if not policy.enabled and job is None:
        return None

    existing_next = _existing_recovery_for_source(db, execution.id)
    if existing_next is not None:
        return existing_next.status

    root_id = _execution_root_id(execution)
    root = db.get(Execution, root_id) or execution
    next_attempt = max(1, int(execution.recovery_attempt or 0) + 1)
    elapsed = max(0.0, (datetime.utcnow() - root.created_at).total_seconds())
    if next_attempt > policy.max_recovery_attempts or elapsed > policy.max_recovery_window_seconds:
        if job is not None:
            job.status = "exhausted"
            job.error_message = "Se agotó el presupuesto de recuperación automática."
            db.commit()
        _log_recovery_event(db, execution.id, "Automatic recovery budget exhausted.")
        return "exhausted"

    recovery = create_recovery_job(
        db,
        execution.id,
        policy=policy,
        automatic=True,
        immediate=False,
    )
    if recovery.status == "scheduled":
        _log_recovery_event(
            db,
            execution.id,
            f"Automatic exact recovery {recovery.attempt}/{policy.max_recovery_attempts} scheduled for {recovery.scheduled_at.isoformat()}Z.",
        )
        return "scheduled"
    _log_recovery_event(
        db,
        execution.id,
        f"Automatic recovery blocked: {recovery.error_message or 'unsafe recovery plan'}",
    )
    return "blocked"


def recovery_rows_for_execution(db: Session, execution: Execution) -> list[ExecutionRecovery]:
    root_id = _execution_root_id(execution)
    return list(
        db.scalars(
            select(ExecutionRecovery)
            .where(ExecutionRecovery.root_execution_id == root_id)
            .order_by(ExecutionRecovery.attempt.asc(), ExecutionRecovery.id.asc())
        ).all()
    )


def cancel_scheduled_recovery(db: Session, recovery: ExecutionRecovery) -> ExecutionRecovery:
    if recovery.status not in {"scheduled", "dispatching"}:
        raise ValueError("Solo una recuperación pendiente puede cancelarse.")
    recovery.status = "cancelled"
    recovery.finished_at = datetime.utcnow()
    recovery.error_message = "Cancelada por el usuario antes de iniciar."
    db.commit()
    db.refresh(recovery)
    return recovery


def process_due_recoveries(*, limit: int = 10) -> int:
    processed = 0
    for _index in range(max(1, int(limit))):
        db = SessionLocal()
        try:
            now = datetime.utcnow()
            stale_before = now - timedelta(minutes=5)
            db.execute(
                update(ExecutionRecovery)
                .where(ExecutionRecovery.status == "dispatching")
                .where(ExecutionRecovery.claimed_at.is_not(None))
                .where(ExecutionRecovery.claimed_at < stale_before)
                .values(status="scheduled", claimed_at=None, scheduled_at=now)
            )
            db.commit()
            recovery_id = db.scalar(
                select(ExecutionRecovery.id)
                .where(ExecutionRecovery.status == "scheduled")
                .where(ExecutionRecovery.scheduled_at <= now)
                .order_by(ExecutionRecovery.scheduled_at.asc(), ExecutionRecovery.id.asc())
                .limit(1)
            )
            if recovery_id is None:
                break
            claimed = db.execute(
                update(ExecutionRecovery)
                .where(ExecutionRecovery.id == recovery_id)
                .where(ExecutionRecovery.status == "scheduled")
                .values(status="dispatching", claimed_at=now)
            )
            db.commit()
            if claimed.rowcount != 1:
                continue
            recovery = db.get(ExecutionRecovery, recovery_id)
            if recovery is None:
                continue
            try:
                dispatch_recovery_job(db, recovery)
            except Exception as exc:
                db.rollback()
                recovery = db.get(ExecutionRecovery, recovery_id)
                if recovery is not None and recovery.status == "dispatching":
                    recovery.error_message = f"{type(exc).__name__}: {exc}"
                    if isinstance(exc, ValueError):
                        # Invalid graph/version/source is deterministic; an
                        # infinite dispatcher retry would only hide the fault.
                        recovery.status = "blocked"
                        recovery.finished_at = datetime.utcnow()
                    else:
                        # Lock/concurrency and transport failures are retried;
                        # they do not consume a recovery attempt.
                        recovery.status = "scheduled"
                        recovery.claimed_at = None
                        recovery.scheduled_at = datetime.utcnow() + timedelta(seconds=10)
                    db.commit()
                logger.warning("Recovery job #%s dispatch deferred: %s", recovery_id, exc)
            processed += 1
        finally:
            db.close()
    return processed


class RecoveryCoordinator:
    def __init__(self) -> None:
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(
            target=self._run,
            name="dagflow-recovery-coordinator",
            daemon=True,
        )
        self._thread.start()

    def shutdown(self) -> None:
        if not self._thread:
            return
        self._stop.set()
        self._thread.join(timeout=5)
        self._thread = None

    def _run(self) -> None:
        while not self._stop.wait(1.0):
            try:
                process_due_recoveries()
            except Exception:
                logger.exception("Automatic recovery coordinator iteration failed")


recovery_coordinator = RecoveryCoordinator()
