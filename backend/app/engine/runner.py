"""Top-level workflow runner.

`trigger_workflow_run` creates an Execution row and either starts it in-process
for development or leaves it queued for the external Dagflow worker. The actual
orchestrator schedules nodes as soon as their **direct parents** reach a
terminal state. Each worker owns its own DB session so SQLAlchemy is never
shared across threads.

Failure handling
----------------
If a node fails, unrelated branches keep running. Downstream nodes respect
on_success / on_failure / always edge conditions, so a failure path can run
without blocking independent work.

Cancellation
------------
A user-driven cancel sets the global cancel event in `execution_registry`.
Workers honour both the global event and their level-scoped event through a
small composite event helper.
"""
from __future__ import annotations

import json
import logging
import math
import re
import threading
import random
import time
import traceback
from concurrent.futures import FIRST_COMPLETED, Future, ThreadPoolExecutor, wait
from dataclasses import dataclass
from datetime import date, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Dict, List, Mapping, Optional, Sequence, Set, Tuple
from uuid import uuid4

from sqlalchemy import select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from ..config import settings
from ..database import SessionLocal
from ..models.execution import Execution, ExecutionLog, ExecutionStatus, NodeExecution, NodeXCom
from ..models.execution_platform import ExecutionLease
from ..models.approval_request import ApprovalRequest
from ..models.edge import Edge
from ..models.node import Node, NodeType, coerce_node_type, node_type_value
from ..models.workflow import Workflow
from ..models.workflow_trigger import WorkflowTrigger, WorkflowTriggerStatus
from ..models.workflow_version import WorkflowVersion
from ..services.workflow_preflight import assert_workflow_can_run
from ..services import odbc_runner
from ..services.node_reuse import ReusedNodeTiming
from ..services.runtime_locks import (
    RuntimeLockConflict,
    acquire_workflow_node_instance_lock,
    acquire_workflow_node_locks,
    bind_workflow_node_locks_to_execution,
    ensure_workflow_node_lock_for_execution,
    ensure_workflow_node_locks_for_execution,
    release_workflow_node_instance_lock,
    release_workflow_node_locks,
)
from ..services.runtime_security import sanitize_log_line
from ..services.resource_usage import NodeResourceSampler
from ..services.dataset_handles import persist_dataset_handle
from ..services.etl_cache import managed_node_cache_dir
from ..services.user_settings import etl_cache_root_for_owner
from ..services.execution_agents import (
    claim_execution_lease,
    embedded_agent_key,
    register_embedded_agent,
    release_execution_lease,
)
from ..services.execution_capsules import create_execution_capsule, finalize_execution_capsule
from ..services.project_source_snapshot import capture_workflow_project_snapshots
from ..services.human_approval import APPROVAL_PENDING, create_approval_request
from ..services.python_operation_recovery import PythonProjectRecoveryBlocked
from ..crud import workflow_versions as crud_versions
from ..services.variable_resolver import (
    contains_variable_reference,
    resolve_variables,
    resolve_workflow_parameters,
)
from ..services.xcom import (
    contains_xcom_reference,
    parse_xcom_stdout_line,
    referenced_xcom_node_keys,
    referenced_xcom_refs,
    resolve_xcom_references,
    upsert_node_xcom,
)
from .super_nodes import iter_workflow_nodes, super_node_children, super_node_edges
from .executors import (
    CANCELLED_RETURN_CODE,
    EmailSubmissionUncertain,
    ExecutionContext,
    SuperNodeApprovalPending,
    SENSOR_BOTH_RETURN_CODE,
    SENSOR_DISABLED_RETURN_CODE,
    SENSOR_NO_OUTPUT_RETURN_CODE,
    SENSOR_WAITING_RETURN_CODE,
    _query_lz_timeout_seconds,
    execute_node,
)


_GRAPH_SIGNATURE_VERSION = 1
_GRAPH_SIGNATURE_KEY = "_dagflow_graph_signature"
_GRAPH_SIGNATURE_VERSION_KEY = "_dagflow_graph_signature_version"
_LOOP_RUNTIME_ITERATION_KEY = "_dagflow_loop_iteration"
_LOOP_RUNTIME_TOTAL_KEY = "_dagflow_loop_total"
_LOOP_RUNTIME_LABEL_KEY = "_dagflow_loop_label"
_LOOP_RUNTIME_ACTIVE_KEY = "_dagflow_loop_active"
from .etl import ETL_NODE_TYPES, etl_config_hash, etl_report_html_is_usable
from .execution_events import encode_node_event
from .execution_state import (
    EXECUTION_TERMINAL_STATUSES,
    InvalidExecutionTransition,
    InvalidNodeExecutionTransition,
    NODE_TERMINAL_STATUSES,
    reset_node_execution_attempt,
    transition_execution,
    transition_node_execution,
    update_node_execution_progress,
)
from .graph import email_result_for_node, parents_of, should_node_run, topological_order
from .email_messages import email_dependency_config, uses_result_messages
from .live_handoff import (
    await_execution_stream_handoff,
    yield_first_transition_to_live_observer,
)
from .registry import execution_registry


_ETL_WRITE_NODE_TYPES = {
    NodeType.ETL_WRITE_CSV,
    NodeType.ETL_WRITE_EXCEL,
    NodeType.ETL_WRITE_PARQUET,
}


_DEFAULT_MAX_CONCURRENT_NODES = 8
_MAX_ALLOWED_CONCURRENT_NODES = 64
_WORKFLOW_NODE_LOCK_TTL_SECONDS = 24 * 60 * 60
_DISPATCH_CONFIG_KEY = "_dagflow_dispatch"
_EXECUTION_GRAPH_SNAPSHOT_KEY = "_dagflow_execution_graph_snapshot"
logger = logging.getLogger(__name__)
_RESUME_HUMAN_APPROVAL_KEY = "dagflow_resume_human_approval"
_CANCEL_REQUESTED_KEY = "_dagflow_cancel_requested"
_MAX_LOG_LINE_LENGTH = 20000
_VALID_LOG_STREAMS = {"stdout", "stderr", "system"}
_PROGRESS_HEARTBEAT_INTERVAL_SECONDS = 0.25
_PROGRESS_HEARTBEAT_MAX_PERCENT = 95


def _compact_resource_bytes(value: Any) -> str:
    try:
        size = float(value)
    except (TypeError, ValueError):
        return "n/a"
    if size < 0:
        return "n/a"
    if size < 1024:
        return f"{int(size)} B"
    units = ("KB", "MB", "GB", "TB")
    size /= 1024
    index = 0
    while size >= 1024 and index < len(units) - 1:
        size /= 1024
        index += 1
    return f"{size:.0f} {units[index]}" if size >= 10 else f"{size:.1f} {units[index]}"


class ExecutionConcurrencyError(ValueError):
    """Raised when a workflow run overlaps with active logical node locks."""


def _configured_max_concurrent_nodes() -> int:
    try:
        raw_value = getattr(settings, "execution_node_concurrency", _DEFAULT_MAX_CONCURRENT_NODES)
        configured = _DEFAULT_MAX_CONCURRENT_NODES if raw_value in (None, "") else int(raw_value)
    except (TypeError, ValueError):
        configured = _DEFAULT_MAX_CONCURRENT_NODES
    return max(1, min(configured, _MAX_ALLOWED_CONCURRENT_NODES))


def _session_uses_sqlite(db: Session) -> bool:
    try:
        return db.get_bind().dialect.name == "sqlite"
    except Exception:
        return False


def _session_factory_uses_sqlite() -> bool:
    db = SessionLocal()
    try:
        return _session_uses_sqlite(db)
    finally:
        db.close()


def _normalize_log_stream(stream: str) -> str:
    value = str(stream or "stdout").strip().lower()
    return value if value in _VALID_LOG_STREAMS else "system"


def _normalize_log_line(line: Any) -> str:
    if line is None:
        text = ""
    elif isinstance(line, str):
        text = line
    else:
        text = str(line)
    text = text.replace("\x00", "")
    return text


def _normalized_log_chunks(line: Any) -> List[str]:
    """Bound each database row without discarding any process output."""
    text = _normalize_log_line(line)
    if len(text) <= _MAX_LOG_LINE_LENGTH:
        return [text]
    return [
        text[offset:offset + _MAX_LOG_LINE_LENGTH]
        for offset in range(0, len(text), _MAX_LOG_LINE_LENGTH)
    ]


def _write_execution_log_safe(
    execution_id: int,
    *,
    node_key: Optional[str],
    stream: str,
    line: Any,
    attempts: int = 3,
) -> None:
    """Persist a log line without poisoning the caller's SQLAlchemy session."""
    _write_execution_logs_safe(execution_id, node_key=node_key, lines=[(stream, line)], attempts=attempts)


def _write_execution_logs_safe(
    execution_id: int,
    *,
    node_key: Optional[str],
    lines: Sequence[tuple[str, Any]],
    attempts: int = 3,
) -> None:
    normalized_lines = [
        (_normalize_log_stream(stream), chunk)
        for stream, line in lines
        for chunk in _normalized_log_chunks(sanitize_log_line(_normalize_log_line(line)))
    ]
    for attempt in range(max(1, attempts)):
        log_db = SessionLocal()
        try:
            log_db.add_all(
                [
                    ExecutionLog(
                        execution_id=execution_id,
                        node_key=node_key,
                        stream=stream,
                        line=normalized_line,
                    )
                    for stream, normalized_line in normalized_lines
                ]
            )
            log_db.commit()
            return
        except SQLAlchemyError:
            log_db.rollback()
            if attempt + 1 >= attempts:
                return
            time.sleep(0.08 * (attempt + 1))
        finally:
            log_db.close()


def _log_node_runtime_event(
    execution_id: int,
    *,
    node_key: str,
    status: ExecutionStatus | str,
    node_run_id: Optional[int] = None,
    progress_percent: Optional[int] = None,
    message: Optional[str] = None,
) -> None:
    status_value = status.value if hasattr(status, "value") else str(status)
    event_timestamp = datetime.utcnow().isoformat()
    payload: Dict[str, Any] = {
        "execution_id": execution_id,
        "node_key": node_key,
        "status": status_value,
        "event_timestamp": event_timestamp,
        "updated_at": event_timestamp,
    }
    if node_run_id is not None:
        payload["node_run_id"] = int(node_run_id)
    if progress_percent is not None:
        payload["progress_percent"] = max(0, min(100, int(progress_percent)))
    if message:
        payload["message"] = str(message)
    _write_execution_log_safe(
        execution_id,
        node_key=node_key,
        stream="system",
        line=encode_node_event(payload),
    )


def _safe_run_id_part(value: str) -> str:
    clean = "".join(
        ch if ch.isalnum() or ch in {"_", "-"} else "_"
        for ch in value.strip().lower()
    )
    return (clean or "manual")[:48]


def _new_run_id(trigger: str, logical_date: datetime) -> str:
    stamp = logical_date.strftime("%Y%m%dT%H%M%S")
    return f"{_safe_run_id_part(trigger)}__{stamp}__{uuid4().hex[:8]}"


def _trigger_kind(trigger: Any) -> str:
    value = str(trigger or "").strip().lower()
    if value.startswith("manual"):
        return "manual"
    if value == "sensor" or value.startswith("sensor_"):
        return "sensor"
    if (
        value == "schedule"
        or value.startswith("schedule")
        or value in {"backfill", "catchup", "mesh_approved"}
    ):
        return "schedule"
    if value.startswith("retry_of_"):
        return "retry"
    if value == "api":
        return "api"
    return "other"


def _requires_fresh_full_run(
    *,
    trigger: Any,
    schedule_id: Any = None,
    start_node_key: Any = None,
    node_keys: Optional[Sequence[str]] = None,
) -> bool:
    if str(start_node_key or "").strip() or any(str(key).strip() for key in (node_keys or [])):
        return False
    return _trigger_kind(trigger) in {"manual", "schedule"} or schedule_id not in (None, "")


def _node_type_from_payload(value: Any) -> Any:
    return coerce_node_type(value)


def _json_object_from_db(value: Any) -> Dict[str, Any]:
    if isinstance(value, dict):
        return dict(value)
    if value in (None, ""):
        return {}
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except json.JSONDecodeError:
            return {}
        return dict(parsed) if isinstance(parsed, dict) else {}
    return {}


def _workflow_parameters_for_execution(db: Session, workflow: Any, execution_id: int) -> Dict[str, Any]:
    execution = db.get(Execution, execution_id) if execution_id else None
    run_config = dict(getattr(execution, "run_config", None) or {})
    return _workflow_parameters_for_run_config(db, workflow, run_config)


def _workflow_parameters_for_run_config(
    db: Session, workflow: Any, run_config: Mapping[str, Any],
) -> Dict[str, Any]:
    """Use the same parameter precedence before dispatch and during execution."""
    parameters = dict(getattr(workflow, "parameters", None) or {})
    raw_version_id = run_config.get("workflow_version_id")
    if raw_version_id not in (None, ""):
        try:
            version = db.get(WorkflowVersion, int(raw_version_id))
        except (TypeError, ValueError):
            version = None
        if version and version.workflow_id == getattr(workflow, "id", None):
            parameters = crud_versions.workflow_parameters_from_snapshot(
                version.graph_snapshot,
                fallback=parameters,
            )
    overrides = run_config.get("dagflow_parameters")
    if isinstance(overrides, Mapping):
        parameters.update(dict(overrides))
    return parameters


def _config_bool(value: Any, default: bool = True) -> bool:
    if value is None:
        return default
    if isinstance(value, str):
        return value.strip().lower() not in {"0", "false", "no", "off"}
    return bool(value)


def _forced_node_keys_for_run_config(run_config: Mapping[str, Any]) -> Set[str]:
    scope = str(run_config.get("dagflow_scope") or "").strip()
    run_until = scope in {"run_until_node", "run_until_super_node_child"}
    keys: Set[str] = set()
    if run_until:
        key = str(run_config.get("target_node_key") or "").strip()
        if key:
            keys.add(key)
    elif scope == "run_selected_nodes":
        raw_keys = run_config.get("target_node_keys") or run_config.get("node_keys") or []
        if isinstance(raw_keys, str):
            raw_keys = [raw_keys]
        if isinstance(raw_keys, Sequence):
            keys.update(str(key).strip() for key in raw_keys if str(key).strip())
    elif scope == "run_single_node":
        key = str(run_config.get("node_key") or "").strip()
        if key:
            keys.add(key)

    force_all_targets = _config_bool(run_config.get("dagflow_force_rerun_successful"), False)
    force_selected_targets = (
        scope == "run_selected_nodes"
        and not _config_bool(
            run_config.get(
                "dagflow_skip_successful_selected",
                run_config.get("dagflow_skip_successful_target"),
            ),
            True,
        )
    )
    force_run_until_target = (
        run_until
        and not _config_bool(run_config.get("dagflow_skip_successful_target"), True)
    )
    if force_all_targets or force_selected_targets or force_run_until_target:
        return keys
    return set()


def _is_paused_sensor_node(node: Any) -> bool:
    if coerce_node_type(getattr(node, "type", None)) != NodeType.SENSOR:
        return False
    config = getattr(node, "config", None) or {}
    return isinstance(config, Mapping) and config.get("enabled") is False


def _resolved_etl_config_for_cache(
    db: Session,
    *,
    workflow: Any,
    execution_id: int,
    node: Any,
) -> Optional[Dict[str, Any]]:
    """Resolve the same inputs used by the ETL worker before comparing cache."""
    raw_config = dict(getattr(node, "config", None) or {})
    try:
        runtime_parameters = _workflow_parameters_for_execution(db, workflow, execution_id)
        parameterized_config = resolve_workflow_parameters(raw_config, runtime_parameters)
        owner_id = getattr(workflow, "owner_id", None)
        if owner_id is None and contains_variable_reference(parameterized_config):
            return None
        resolved_config = (
            resolve_variables(
                parameterized_config,
                db=db,
                owner_id=owner_id,
                parameters=runtime_parameters,
            )
            if owner_id is not None
            else parameterized_config
        )
        if contains_xcom_reference(resolved_config):
            resolved_config = resolve_xcom_references(
                resolved_config,
                db=db,
                execution_id=execution_id,
                workflow_id=getattr(workflow, "id", None),
            )
        resolved_config = _canonicalize_frozen_snapshot_paths_for_cache(
            db,
            execution_id=execution_id,
            value=resolved_config,
        )
    except Exception:
        return None
    return dict(resolved_config or {})


def _canonicalize_frozen_snapshot_paths_for_cache(
    db: Session,
    *,
    execution_id: int,
    value: Any,
) -> Any:
    mapping = _frozen_snapshot_logical_path_map(db, execution_id)
    if not mapping:
        return value

    def replace(current: Any) -> Any:
        if isinstance(current, str):
            if current in mapping:
                return mapping[current]
            try:
                resolved = str(Path(current).expanduser().resolve())
            except (OSError, TypeError, ValueError):
                resolved = current
            return mapping.get(resolved, current)
        if isinstance(current, list):
            return [replace(item) for item in current]
        if isinstance(current, tuple):
            return tuple(replace(item) for item in current)
        if isinstance(current, dict):
            return {key: replace(item) for key, item in current.items()}
        return current

    return replace(value)


def _frozen_snapshot_logical_path_map(db: Session, execution_id: int) -> Dict[str, str]:
    rows = db.scalars(
        select(NodeXCom)
        .where(NodeXCom.execution_id == execution_id)
        .where(
            NodeXCom.key.in_(
                (
                    "output_path",
                    "report_path",
                    "html_path",
                    "frozen_source_output_path",
                    "frozen_source_report_path",
                    "frozen_source_html_path",
                )
            )
        )
    ).all()
    by_node: Dict[str, Dict[str, Any]] = {}
    for row in rows:
        by_node.setdefault(str(row.node_key), {})[str(row.key)] = row.value
    mapping: Dict[str, str] = {}
    for values in by_node.values():
        for key in ("output_path", "report_path", "html_path"):
            snapshot = values.get(key)
            source = values.get(f"frozen_source_{key}")
            if not snapshot or not source:
                continue
            snapshot_text = str(snapshot)
            source_text = str(source)
            mapping[snapshot_text] = source_text
            try:
                mapping[str(Path(snapshot_text).expanduser().resolve())] = source_text
            except (OSError, TypeError, ValueError):
                pass
    return mapping


_ETL_REPORT_NODE_TYPES = {
    NodeType.ETL_DATA_QUALITY_PROFILE,
    NodeType.ETL_MISSING_VALUES,
    NodeType.ETL_DUPLICATE_ANALYSIS,
    NodeType.ETL_PSI,
    NodeType.ETL_DATASET_COMPARISON,
    NodeType.ETL_MODEL_BACKTESTING,
    NodeType.ETL_TABLE_PREVIEW,
}


def _etl_output_suffix(node_type: Any) -> str:
    effective_type = coerce_node_type(node_type)
    if effective_type == NodeType.ETL_WRITE_CSV:
        return ".csv"
    if effective_type == NodeType.ETL_WRITE_EXCEL:
        return ".xlsx"
    if effective_type == NodeType.ETL_MODEL_BACKTESTING:
        return ".parquet"
    if effective_type in _ETL_REPORT_NODE_TYPES:
        return ".json"
    return ".parquet"


def _explicit_etl_output_path(node: Any, config: Mapping[str, Any]) -> Optional[str]:
    raw = str(config.get("output_path") or "").strip()
    if not raw:
        return None
    path = Path(raw).expanduser()
    suffix = _etl_output_suffix(getattr(node, "type", None))
    if suffix and not path.suffix:
        path = path.with_suffix(suffix)
    return str(path)


def _paths_match(left: Any, right: Any) -> bool:
    try:
        return Path(str(left)).expanduser().resolve() == Path(str(right)).expanduser().resolve()
    except (OSError, TypeError, ValueError):
        return str(left) == str(right)


def _reusable_output_exists(
    xcoms_by_key: Mapping[str, Any],
    *,
    expected_output_path: Optional[str] = None,
) -> bool:
    path_value = xcoms_by_key.get("output_path") or xcoms_by_key.get("report_path")
    if not path_value:
        return False
    if expected_output_path and not _paths_match(path_value, expected_output_path):
        return False
    try:
        path = Path(str(path_value)).expanduser()
    except (TypeError, ValueError):
        return False
    return _reusable_output_file_is_readable(path)


def _reusable_output_file_is_readable(path: Path) -> bool:
    try:
        resolved = path.expanduser()
        if not resolved.exists() or not resolved.is_file():
            return False
        suffix = resolved.suffix.lower()
        if suffix in {".parquet", ".pq"}:
            try:
                import polars as pl

                pl.scan_parquet(str(resolved)).collect_schema()
            except Exception:
                return False
        else:
            with resolved.open("rb") as handle:
                handle.read(1)
        return True
    except (OSError, TypeError, ValueError):
        return False


def _frozen_upstream_reference_path(value: Any) -> Optional[str]:
    try:
        source_path = Path(str(value)).expanduser()
    except (TypeError, ValueError):
        return None
    if not _reusable_output_file_is_readable(source_path):
        return None
    try:
        return str(source_path.resolve())
    except OSError:
        return str(source_path)


def _latest_reusable_etl_xcoms(
    db: Session,
    *,
    workflow_id: int,
    execution_id: int,
    node_key: str,
    config_hash: str,
    expected_output_path: Optional[str] = None,
) -> Optional[Tuple[List[NodeXCom], int]]:
    candidate_rows = db.execute(
        select(NodeExecution.execution_id)
        .join(Execution, Execution.id == NodeExecution.execution_id)
        .where(Execution.workflow_id == workflow_id)
        .where(Execution.id != execution_id)
        .where(NodeExecution.node_key == node_key)
        .where(NodeExecution.status == ExecutionStatus.SUCCESS)
        .order_by(Execution.id.desc(), NodeExecution.id.desc())
        .limit(30)
    ).all()
    for (source_execution_id,) in candidate_rows:
        xcoms = db.scalars(
            select(NodeXCom)
            .where(NodeXCom.execution_id == source_execution_id)
            .where(NodeXCom.node_key == node_key)
        ).all()
        xcoms_by_key = {row.key: row.value for row in xcoms}
        if str(xcoms_by_key.get("config_hash") or "") != config_hash:
            continue
        if not _reusable_output_exists(xcoms_by_key, expected_output_path=expected_output_path):
            continue
        return list(xcoms), int(source_execution_id)
    return None


def _latest_successful_node_xcoms(
    db: Session,
    *,
    workflow_id: int,
    execution_id: int,
    node_key: str,
    require_existing_output: bool = True,
    required_keys: Optional[Set[str]] = None,
) -> Optional[Tuple[List[NodeXCom], NodeExecution]]:
    candidate_rows = db.scalars(
        select(NodeExecution)
        .join(Execution, Execution.id == NodeExecution.execution_id)
        .where(Execution.workflow_id == workflow_id)
        .where(Execution.id != execution_id)
        .where(NodeExecution.node_key == node_key)
        .where(NodeExecution.status == ExecutionStatus.SUCCESS)
        .order_by(Execution.id.desc(), NodeExecution.id.desc())
        .limit(30)
    ).all()
    for source_node_execution in candidate_rows:
        xcoms = db.scalars(
            select(NodeXCom)
            .where(NodeXCom.execution_id == source_node_execution.execution_id)
            .where(NodeXCom.node_key == node_key)
        ).all()
        xcoms_by_key = {row.key: row.value for row in xcoms}
        if required_keys and not required_keys.issubset(xcoms_by_key):
            continue
        has_path_output = bool(xcoms_by_key.get("output_path") or xcoms_by_key.get("report_path"))
        if require_existing_output and has_path_output and not _reusable_output_exists(xcoms_by_key):
            continue
        return list(xcoms), source_node_execution
    return None


def _record_reused_node_timing(db: Session, node_execution: NodeExecution, source: NodeExecution) -> None:
    source_execution = db.get(Execution, source.execution_id)
    if source_execution is None:
        return
    timing = ReusedNodeTiming(db, source_execution.workflow_id).resolve(source)
    node_execution.reused_from_node_execution_id = source.id
    for key, value in timing.items():
        upsert_node_xcom(db, execution_id=node_execution.execution_id,
                        node_key=node_execution.node_key, key=key, value=value)


def _freeze_successful_upstream_node(
    db: Session,
    *,
    workflow: Any,
    execution_id: int,
    node: Any,
    source_execution_id: Optional[int] = None,
    required_xcom_keys: Optional[Set[str]] = None,
) -> Optional[int]:
    workflow_id = int(getattr(workflow, "id"))
    node_key = str(getattr(node, "node_key"))
    effective_type = coerce_node_type(getattr(node, "type", None))

    # Exact recovery is intentionally source-pinned.  It must never fall back
    # to a newer successful execution because that would mix two run contexts
    # and could make the recovered workflow non-reproducible.
    if source_execution_id is not None:
        source_execution = db.get(Execution, int(source_execution_id))
        if source_execution is None or int(source_execution.workflow_id) != workflow_id:
            return None
        source_node_execution = db.scalar(
            select(NodeExecution)
            .where(NodeExecution.execution_id == int(source_execution_id))
            .where(NodeExecution.node_key == node_key)
            .where(NodeExecution.status == ExecutionStatus.SUCCESS)
            .order_by(NodeExecution.id.desc())
            .limit(1)
        )
        if source_node_execution is None:
            return None
        xcoms = list(
            db.scalars(
                select(NodeXCom)
                .where(NodeXCom.execution_id == int(source_execution_id))
                .where(NodeXCom.node_key == node_key)
            ).all()
        )
        if required_xcom_keys and not required_xcom_keys.issubset(
            {str(row.key) for row in xcoms}
        ):
            return None
        if effective_type in ETL_NODE_TYPES:
            resolved_config = _resolved_etl_config_for_cache(
                db,
                workflow=workflow,
                execution_id=execution_id,
                node=node,
            )
            if resolved_config is None:
                return None
            source_xcoms = {str(row.key): row.value for row in xcoms}
            source_config_hash = str(source_xcoms.get("config_hash") or "")
            if source_config_hash and source_config_hash != etl_config_hash(resolved_config, effective_type):
                return None
    elif effective_type in _ETL_WRITE_NODE_TYPES:
        return None
    elif effective_type in ETL_NODE_TYPES:
        resolved_config = _resolved_etl_config_for_cache(
            db,
            workflow=workflow,
            execution_id=execution_id,
            node=node,
        )
        if resolved_config is None:
            return None
        reusable_etl = _latest_reusable_etl_xcoms(
            db,
            workflow_id=workflow_id,
            execution_id=execution_id,
            node_key=node_key,
            config_hash=etl_config_hash(resolved_config, effective_type),
            expected_output_path=_explicit_etl_output_path(node, resolved_config),
        )
        if reusable_etl is None:
            return None
        xcoms, source_execution_id = reusable_etl
        source_node_execution = db.scalar(
            select(NodeExecution)
            .where(NodeExecution.execution_id == source_execution_id)
            .where(NodeExecution.node_key == node_key)
            .where(NodeExecution.status == ExecutionStatus.SUCCESS)
            .order_by(NodeExecution.id.desc())
            .limit(1)
        )
        if source_node_execution is None:
            return None
    else:
        reusable = _latest_successful_node_xcoms(
            db,
            workflow_id=workflow_id,
            execution_id=execution_id,
            node_key=node_key,
            require_existing_output=True,
            required_keys=required_xcom_keys,
        )
        if reusable is None:
            return None
        xcoms, source_node_execution = reusable
    source_xcoms_by_key = {str(xcom.key): xcom.value for xcom in xcoms}
    if required_xcom_keys and not required_xcom_keys.issubset(source_xcoms_by_key):
        return None
    prepared_xcoms: List[Tuple[str, Any]] = []
    for xcom in xcoms:
        if str(xcom.key).startswith("frozen_source_"):
            continue
        value = xcom.value
        if xcom.key in {"output_path", "report_path", "html_path"}:
            logical_source_value = source_xcoms_by_key.get(f"frozen_source_{xcom.key}", value)
            reference_path = _frozen_upstream_reference_path(logical_source_value)
            if reference_path is None:
                reference_path = _frozen_upstream_reference_path(value)
            if reference_path is None:
                if xcom.key == "html_path":
                    continue
                return None
            if xcom.key == "html_path" and not etl_report_html_is_usable(reference_path):
                continue
            prepared_xcoms.append((f"frozen_source_{xcom.key}", logical_source_value))
            value = reference_path
        prepared_xcoms.append((xcom.key, value))

    for key, value in prepared_xcoms:
        upsert_node_xcom(
            db,
            execution_id=execution_id,
            node_key=node_key,
            key=key,
            value=value,
        )
    db.flush()
    upsert_node_xcom(db, execution_id=execution_id, node_key=node_key, key="cache_reused", value=True)
    upsert_node_xcom(db, execution_id=execution_id, node_key=node_key, key="frozen_upstream", value=True)
    upsert_node_xcom(
        db,
        execution_id=execution_id,
        node_key=node_key,
        key="frozen_source_execution_id",
        value=int(source_node_execution.execution_id),
    )
    upsert_node_xcom(db, execution_id=execution_id, node_key=node_key, key="status", value=ExecutionStatus.SUCCESS.value)
    upsert_node_xcom(db, execution_id=execution_id, node_key=node_key, key="progress", value=100)
    node_execution = NodeExecution(
        execution_id=execution_id,
        node_key=node_key,
        node_name=source_node_execution.node_name or node_key,
        status=ExecutionStatus.SUCCESS,
        started_at=source_node_execution.started_at,
        finished_at=source_node_execution.finished_at,
        return_code=source_node_execution.return_code,
        error_message=None,
        attempt=max(1, int(source_node_execution.attempt or 1)),
        progress_percent=100,
        sla_seconds=int(source_node_execution.sla_seconds or 0),
        deadline_seconds=int(source_node_execution.deadline_seconds or 0),
        sla_missed=False,
        deadline_missed=False,
        reused_from_node_execution_id=int(source_node_execution.id),
    )
    _record_reused_node_timing(db, node_execution, source_node_execution)
    db.add(node_execution)
    return int(source_node_execution.execution_id)


def _reuse_successful_node_if_available(
    db: Session,
    *,
    workflow: Any,
    execution_id: int,
    node: Any,
    node_execution: NodeExecution,
) -> bool:
    effective_type = coerce_node_type(getattr(node, "type", None))
    if effective_type in ETL_NODE_TYPES:
        return _reuse_etl_cache_if_available(
            db,
            workflow=workflow,
            execution_id=execution_id,
            node=node,
            node_execution=node_execution,
        )

    reusable = _latest_successful_node_xcoms(
        db,
        workflow_id=int(getattr(workflow, "id")),
        execution_id=execution_id,
        node_key=str(getattr(node, "node_key")),
    )
    if reusable is None:
        return False

    xcoms, source_node_execution = reusable
    for xcom in xcoms:
        upsert_node_xcom(
            db,
            execution_id=execution_id,
            node_key=node.node_key,
            key=xcom.key,
            value=xcom.value,
        )
    db.flush()
    upsert_node_xcom(db, execution_id=execution_id, node_key=node.node_key, key="cache_reused", value=True)
    upsert_node_xcom(db, execution_id=execution_id, node_key=node.node_key, key="return_code", value=0)
    upsert_node_xcom(db, execution_id=execution_id, node_key=node.node_key, key="status", value=ExecutionStatus.SUCCESS.value)
    upsert_node_xcom(db, execution_id=execution_id, node_key=node.node_key, key="progress", value=100)

    now = datetime.utcnow()
    if node_execution.status != ExecutionStatus.RUNNING:
        transition_node_execution(
            node_execution,
            ExecutionStatus.RUNNING,
            allow_same=True,
            started_at=node_execution.started_at or now,
            now=now,
        )
    transition_node_execution(node_execution, ExecutionStatus.SUCCESS, allow_same=True)
    node_execution.started_at = node_execution.started_at or now
    node_execution.finished_at = now
    node_execution.return_code = 0
    node_execution.error_message = None
    node_execution.attempt = max(1, int(node_execution.attempt or 1))
    node_execution.progress_percent = 100
    node_execution.sla_missed = False
    node_execution.deadline_missed = False
    _record_reused_node_timing(db, node_execution, source_node_execution)
    db.add(
        ExecutionLog(
            execution_id=execution_id,
            node_key=node.node_key,
            stream="system",
            line=(
                f"[dagflow] node '{node.name}' reused previous successful result "
                f"from execution #{int(source_node_execution.execution_id)}"
            ),
        )
    )
    db.commit()
    return True


def _reuse_etl_cache_if_available(
    db: Session,
    *,
    workflow: Any,
    execution_id: int,
    node: Any,
    node_execution: NodeExecution,
) -> bool:
    effective_type = coerce_node_type(getattr(node, "type", None))
    if effective_type not in ETL_NODE_TYPES:
        return False
    if effective_type in _ETL_WRITE_NODE_TYPES:
        return False
    resolved_config = _resolved_etl_config_for_cache(
        db,
        workflow=workflow,
        execution_id=execution_id,
        node=node,
    )
    if resolved_config is None:
        return False
    config_hash = etl_config_hash(resolved_config, effective_type)
    reusable = _latest_reusable_etl_xcoms(
        db,
        workflow_id=int(getattr(workflow, "id")),
        execution_id=execution_id,
        node_key=str(getattr(node, "node_key")),
        config_hash=config_hash,
        expected_output_path=_explicit_etl_output_path(node, resolved_config),
    )
    if reusable is None:
        return False

    xcoms, source_execution_id = reusable
    source_node_execution = db.scalar(select(NodeExecution).where(
        NodeExecution.execution_id == source_execution_id,
        NodeExecution.node_key == node.node_key,
        NodeExecution.status == ExecutionStatus.SUCCESS,
    ).order_by(NodeExecution.id.desc()).limit(1))
    if source_node_execution is None:
        return False
    for xcom in xcoms:
        upsert_node_xcom(
            db,
            execution_id=execution_id,
            node_key=node.node_key,
            key=xcom.key,
            value=xcom.value,
        )
    db.flush()
    upsert_node_xcom(
        db,
        execution_id=execution_id,
        node_key=node.node_key,
        key="cache_reused",
        value=True,
    )
    upsert_node_xcom(
        db,
        execution_id=execution_id,
        node_key=node.node_key,
        key="return_code",
        value=0,
    )
    upsert_node_xcom(
        db,
        execution_id=execution_id,
        node_key=node.node_key,
        key="status",
        value=ExecutionStatus.SUCCESS.value,
    )
    upsert_node_xcom(
        db,
        execution_id=execution_id,
        node_key=node.node_key,
        key="progress",
        value=100,
    )
    now = datetime.utcnow()
    if node_execution.status != ExecutionStatus.RUNNING:
        transition_node_execution(
            node_execution,
            ExecutionStatus.RUNNING,
            allow_same=True,
            started_at=node_execution.started_at or now,
            now=now,
        )
    transition_node_execution(node_execution, ExecutionStatus.SUCCESS, allow_same=True)
    node_execution.started_at = node_execution.started_at or now
    node_execution.finished_at = now
    node_execution.return_code = 0
    node_execution.error_message = None
    node_execution.attempt = max(1, int(node_execution.attempt or 1))
    node_execution.progress_percent = 100
    node_execution.sla_missed = False
    node_execution.deadline_missed = False
    db.add(
        ExecutionLog(
            execution_id=execution_id,
            node_key=node.node_key,
            stream="system",
            line=(
                f"[dagflow] node '{node.name}' reused ETL cache "
                f"from execution #{source_execution_id} (config unchanged)"
            ),
        )
    )
    _record_reused_node_timing(db, node_execution, source_node_execution)
    db.commit()
    return True


def _safe_reuse_etl_cache_if_available(
    db: Session,
    *,
    workflow: Any,
    execution_id: int,
    node: Any,
    node_execution: NodeExecution,
    log: Any,
) -> bool:
    try:
        return _reuse_etl_cache_if_available(
            db,
            workflow=workflow,
            execution_id=execution_id,
            node=node,
            node_execution=node_execution,
        )
    except Exception as exc:
        try:
            db.rollback()
        except Exception:
            pass
        log(
            (
                "[dagflow] ETL cache reuse check failed for "
                f"'{getattr(node, 'name', getattr(node, 'node_key', 'node'))}'; "
                f"running node instead. {type(exc).__name__}: {exc}"
            ),
            getattr(node, "node_key", None),
        )
        return False


def _safe_reuse_successful_node_if_available(
    db: Session,
    *,
    workflow: Any,
    execution_id: int,
    node: Any,
    node_execution: NodeExecution,
    log: Any,
) -> bool:
    try:
        return _reuse_successful_node_if_available(
            db,
            workflow=workflow,
            execution_id=execution_id,
            node=node,
            node_execution=node_execution,
        )
    except Exception as exc:
        try:
            db.rollback()
        except Exception:
            pass
        log(
            (
                "[dagflow] historical result reuse check failed for "
                f"'{getattr(node, 'name', getattr(node, 'node_key', 'node'))}'; "
                f"running node instead. {type(exc).__name__}: {exc}"
            ),
            getattr(node, "node_key", None),
        )
        return False


def _runtime_node_payload(node: Any) -> Dict[str, Any]:
    return {
        "id": getattr(node, "id", None),
        "super_node_key": getattr(node, "super_node_key", None),
        "workflow_id": getattr(node, "workflow_id", None),
        "node_key": getattr(node, "node_key"),
        "name": getattr(node, "name"),
        "type": node_type_value(getattr(node, "type", None)),
        "config": dict(getattr(node, "config", None) or {}),
        "position_x": float(getattr(node, "position_x", 0.0) or 0.0),
        "position_y": float(getattr(node, "position_y", 0.0) or 0.0),
        "max_retries": int(getattr(node, "max_retries", 0) or 0),
        "retry_delay_seconds": int(getattr(node, "retry_delay_seconds", 0) or 0),
        "retry_backoff_multiplier": float(getattr(node, "retry_backoff_multiplier", 1.0) or 1.0),
        "retry_max_delay_seconds": int(getattr(node, "retry_max_delay_seconds", 0) or 0),
        "retry_jitter_seconds": int(getattr(node, "retry_jitter_seconds", 0) or 0),
        "pool_id": getattr(node, "pool_id", None),
        "pool_slots": int(getattr(node, "pool_slots", 1) or 1),
        "queue_id": getattr(node, "queue_id", None),
        "timeout_seconds": int(getattr(node, "timeout_seconds", 0) or 0),
        "sla_seconds": int(getattr(node, "sla_seconds", 0) or 0),
        "deadline_seconds": int(getattr(node, "deadline_seconds", 0) or 0),
        "description": getattr(node, "description", None),
    }


def _runtime_node_from_payload(payload: Mapping[str, Any], workflow_id: int, ordinal: int = 0) -> Any:
    return SimpleNamespace(
        id=int(payload.get("id") or -(ordinal + 1)),
        super_node_key=payload.get("super_node_key"),
        workflow_id=int(payload.get("workflow_id") or workflow_id),
        node_key=str(payload.get("node_key") or ""),
        name=str(payload.get("name") or payload.get("node_key") or "node"),
        type=_node_type_from_payload(payload.get("type")),
        config=dict(payload.get("config") or {}),
        position_x=float(payload.get("position_x") or 0.0),
        position_y=float(payload.get("position_y") or 0.0),
        max_retries=int(payload.get("max_retries") or 0),
        retry_delay_seconds=int(payload.get("retry_delay_seconds") or 0),
        retry_backoff_multiplier=float(payload.get("retry_backoff_multiplier") or 1.0),
        retry_max_delay_seconds=int(payload.get("retry_max_delay_seconds") or 0),
        retry_jitter_seconds=int(payload.get("retry_jitter_seconds") or 0),
        pool_id=payload.get("pool_id"),
        pool_slots=int(payload.get("pool_slots") or 1),
        queue_id=payload.get("queue_id"),
        timeout_seconds=int(payload.get("timeout_seconds") or 0),
        sla_seconds=int(payload.get("sla_seconds") or 0),
        deadline_seconds=int(payload.get("deadline_seconds") or 0),
        description=payload.get("description"),
    )


def _runtime_edge_payload(edge: Any) -> Dict[str, Any]:
    return {
        "id": getattr(edge, "id", None),
        "workflow_id": getattr(edge, "workflow_id", None),
        "source_node_key": getattr(edge, "source_node_key"),
        "target_node_key": getattr(edge, "target_node_key"),
        "condition": getattr(edge, "condition", "on_success") or "on_success",
        "label": getattr(edge, "label", None),
    }


def _runtime_edge_from_payload(payload: Mapping[str, Any], workflow_id: int, ordinal: int = 0) -> Any:
    return SimpleNamespace(
        id=int(payload.get("id") or -(ordinal + 1)),
        workflow_id=int(payload.get("workflow_id") or workflow_id),
        source_node_key=str(payload.get("source_node_key") or payload.get("source") or ""),
        target_node_key=str(payload.get("target_node_key") or payload.get("target") or ""),
        condition=str(payload.get("condition") or "on_success"),
        label=payload.get("label"),
    )


def _stable_signature_value(value: Any) -> Any:
    if isinstance(value, Mapping):
        return {
            str(key): _stable_signature_value(value[key])
            for key in sorted(value.keys(), key=lambda item: str(item))
        }
    if isinstance(value, (list, tuple)):
        return [_stable_signature_value(item) for item in value]
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value


def _signature_float(value: Any, default: float = 0.0) -> int | float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        number = default
    return int(number) if number.is_integer() else number


def _workflow_graph_signature(nodes: Sequence[Any], edges: Sequence[Any]) -> str:
    node_payloads = [
        {
            "node_key": str(getattr(node, "node_key", "")),
            "type": node_type_value(getattr(node, "type", None)),
            "config": _stable_signature_value(dict(getattr(node, "config", None) or {})),
            "max_retries": int(getattr(node, "max_retries", 0) or 0),
            "retry_delay_seconds": int(getattr(node, "retry_delay_seconds", 0) or 0),
            "retry_backoff_multiplier": _signature_float(
                getattr(node, "retry_backoff_multiplier", 1.0) or 1.0,
                1.0,
            ),
            "retry_max_delay_seconds": int(getattr(node, "retry_max_delay_seconds", 0) or 0),
            "retry_jitter_seconds": int(getattr(node, "retry_jitter_seconds", 0) or 0),
            "pool_id": getattr(node, "pool_id", None),
            "pool_slots": int(getattr(node, "pool_slots", 1) or 1),
            "queue_id": getattr(node, "queue_id", None),
            "timeout_seconds": int(getattr(node, "timeout_seconds", 0) or 0),
            "sla_seconds": int(getattr(node, "sla_seconds", 0) or 0),
            "deadline_seconds": int(getattr(node, "deadline_seconds", 0) or 0),
        }
        for node in nodes
    ]
    edge_payloads = [
        {
            "source_node_key": str(getattr(edge, "source_node_key", "")),
            "target_node_key": str(getattr(edge, "target_node_key", "")),
            "condition": str(getattr(edge, "condition", None) or "on_success"),
            "label": getattr(edge, "label", None),
        }
        for edge in edges
    ]
    payload = {
        "version": _GRAPH_SIGNATURE_VERSION,
        "nodes": sorted(node_payloads, key=lambda item: item["node_key"]),
        "edges": sorted(
            edge_payloads,
            key=lambda item: (
                item["source_node_key"],
                item["target_node_key"],
                item["condition"],
                str(item["label"] or ""),
            ),
        ),
    }
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)
    hash_value = 0xCBF29CE484222325
    for byte in raw.encode("utf-8"):
        hash_value ^= byte
        hash_value = (hash_value * 0x100000001B3) & 0xFFFFFFFFFFFFFFFF
    return f"fnv1a64:{hash_value:016x}"


def _load_live_node_payloads(db: Session, workflow_id: int) -> List[Dict[str, Any]]:
    """Load live nodes without SQLAlchemy enum coercion.

    Postgres native enums can lag behind the Python enum after a new node type
    is introduced. Casting the enum column to text makes the runtime graph
    loader resilient while the startup migration brings the DB type up to date.
    """
    rows = db.execute(
        text(
            """
            SELECT
              id,
              workflow_id,
              node_key,
              name,
              CAST(type AS TEXT) AS type,
              config,
              position_x,
              position_y,
              max_retries,
              retry_delay_seconds,
              retry_backoff_multiplier,
              retry_max_delay_seconds,
              retry_jitter_seconds,
              pool_id,
              pool_slots,
              queue_id,
              timeout_seconds,
              sla_seconds,
              deadline_seconds,
              description
            FROM nodes
            WHERE workflow_id = :workflow_id
            ORDER BY id
            """
        ),
        {"workflow_id": workflow_id},
    ).mappings()
    return [
        {
            **dict(row),
            "config": _json_object_from_db(row.get("config")),
        }
        for row in rows
    ]


def _load_live_edge_payloads(db: Session, workflow_id: int) -> List[Dict[str, Any]]:
    rows = db.execute(
        select(Edge).where(Edge.workflow_id == workflow_id).order_by(Edge.id)
    ).scalars()
    return [_runtime_edge_payload(edge) for edge in rows]


def _load_workflow_runtime_info(db: Session, workflow_id: int) -> Any | None:
    row = db.execute(
        text(
            """
            SELECT id, owner_id, name, is_active, parameters, development_mode
            FROM workflows
            WHERE id = :workflow_id
            """
        ),
        {"workflow_id": workflow_id},
    ).mappings().first()
    if not row:
        return None
    return SimpleNamespace(
        id=int(row["id"]),
        owner_id=row.get("owner_id"),
        name=str(row.get("name") or f"Workflow #{workflow_id}"),
        is_active=bool(row.get("is_active")),
        development_mode=bool(row.get("development_mode")),
        parameters=_json_object_from_db(row.get("parameters")),
    )


def _workflow_version_from_config(
    db: Session,
    workflow_id: int,
    run_config: Mapping[str, Any],
) -> WorkflowVersion | None:
    raw = run_config.get("workflow_version_id")
    if raw in (None, ""):
        return None
    try:
        version_id = int(raw)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Invalid workflow_version_id: {raw}") from exc
    version = db.get(WorkflowVersion, version_id)
    if not version or version.workflow_id != workflow_id:
        raise ValueError(
            f"Workflow version #{version_id} does not belong to workflow #{workflow_id}"
        )
    return version


def _load_execution_graph(
    db: Session,
    workflow: Workflow,
    run_config: Mapping[str, Any],
) -> Tuple[List[Any], List[Any], WorkflowVersion | None]:
    version = _workflow_version_from_config(db, workflow.id, run_config)
    if version:
        payload = crud_versions.payload_from_snapshot(version.graph_snapshot or {})
        nodes = [
            _runtime_node_from_payload(node.model_dump(mode="json"), workflow.id, index)
            for index, node in enumerate(payload.nodes)
        ]
        edges = [
            _runtime_edge_from_payload(edge.model_dump(mode="json"), workflow.id, index)
            for index, edge in enumerate(payload.edges)
        ]
        return nodes, edges, version

    snapshot = run_config.get(_EXECUTION_GRAPH_SNAPSHOT_KEY)
    if isinstance(snapshot, Mapping):
        raw_nodes = snapshot.get("nodes") or []
        raw_edges = snapshot.get("edges") or []
        if isinstance(raw_nodes, list) and isinstance(raw_edges, list):
            nodes = [
                _runtime_node_from_payload(item, workflow.id, index)
                for index, item in enumerate(raw_nodes)
                if isinstance(item, Mapping)
            ]
            edges = [
                _runtime_edge_from_payload(item, workflow.id, index)
                for index, item in enumerate(raw_edges)
                if isinstance(item, Mapping)
            ]
            if nodes:
                return nodes, edges, None

    return (
        [
            _runtime_node_from_payload(payload, workflow.id, index)
            for index, payload in enumerate(_load_live_node_payloads(db, workflow.id))
        ],
        [
            _runtime_edge_from_payload(payload, workflow.id, index)
            for index, payload in enumerate(_load_live_edge_payloads(db, workflow.id))
        ],
        None,
    )


def _execution_request_node_keys(
    nodes: Sequence[Any],
    edges: Sequence[Any],
    *,
    start_node_key: Optional[str],
    requested_node_keys: Sequence[str],
    run_config: Mapping[str, Any] | None = None,
) -> Set[str]:
    node_keys = {node.node_key for node in nodes}
    if not start_node_key and not requested_node_keys:
        return set(node_keys)

    if start_node_key and start_node_key not in node_keys:
        raise ValueError(f"Node '{start_node_key}' not found.")

    if requested_node_keys:
        allowed = {str(key).strip() for key in requested_node_keys if str(key).strip() in node_keys}
    else:
        children: Dict[str, List[str]] = {}
        for edge in _edges_without_loop_back_edges(nodes, edges):
            children.setdefault(edge.source_node_key, []).append(edge.target_node_key)
        allowed = set()
        stack = [start_node_key] if start_node_key else []
        while stack:
            key = stack.pop()
            if key in allowed:
                continue
            allowed.add(key)
            stack.extend(children.get(key, []))

    allowed = _expand_run_until_scope_with_branch_alternatives(
        nodes,
        edges,
        allowed,
        run_config=run_config,
    )
    allowed = _expand_scope_with_xcom_dependencies(nodes, allowed)
    if not allowed:
        raise ValueError("Partial run scope is empty.")
    return allowed


def _expand_run_until_scope_with_branch_alternatives(
    nodes: Sequence[Any],
    edges: Sequence[Any],
    selected_keys: Set[str],
    *,
    run_config: Mapping[str, Any] | None,
) -> Set[str]:
    """Keep both conditional exits reachable in a Branch run-until scope.

    A run requested from a node on the TRUE arm cannot know the Branch result
    ahead of time. Only for ``run_until_node`` scopes, include the direct
    alternative arm and its visible prerequisites. Generic fan-out nodes and
    explicit multi-node selections retain their exact scope.
    """
    if str((run_config or {}).get("dagflow_scope") or "").strip() != "run_until_node":
        return set(selected_keys)

    node_by_key = {str(node.node_key): node for node in nodes}
    graph_edges = list(_edges_without_loop_back_edges(nodes, edges))
    parents: Dict[str, List[str]] = {}
    for edge in graph_edges:
        parents.setdefault(str(edge.target_node_key), []).append(str(edge.source_node_key))

    expanded = {key for key in selected_keys if key in node_by_key}

    def include_with_upstream(node_key: str) -> bool:
        changed = False
        stack = [node_key]
        while stack:
            current = stack.pop()
            if current not in node_by_key or current in expanded:
                continue
            expanded.add(current)
            changed = True
            stack.extend(parents.get(current, []))
        return changed

    changed = True
    while changed:
        changed = False
        for branch_key in list(expanded):
            branch = node_by_key.get(branch_key)
            if not branch or coerce_node_type(getattr(branch, "type", None)) != NodeType.BRANCH:
                continue
            conditional_edges = [
                edge
                for edge in graph_edges
                if str(edge.source_node_key) == branch_key
                and str(getattr(edge, "condition", None) or "on_success")
                in {"on_success", "on_failure"}
            ]
            if not any(str(edge.target_node_key) in expanded for edge in conditional_edges):
                continue
            for edge in conditional_edges:
                changed = include_with_upstream(str(edge.target_node_key)) or changed
    return expanded


def _super_node_external_xcom_dependencies(node: Any, canvas_node_keys: Set[str]) -> Set[str]:
    """Return canvas-level nodes required by XComs inside a super node.

    Regular canvas nodes must express XCom dependencies with visible edges and
    graph validation enforces that. A super node is different: its children live
    inside the container, so a child can depend on a producer from the outer
    canvas without having a separate visible child-level edge. In that case the
    container itself must wait for the external producer.
    """
    if coerce_node_type(getattr(node, "type", None)) != NodeType.SUPER_NODE:
        return set()
    config = getattr(node, "config", None) or {}
    internal_nodes = config.get("internal_nodes") if isinstance(config, Mapping) else None
    if not isinstance(internal_nodes, list):
        return set()
    internal_keys = {
        str(child.get("node_key") or "").strip()
        for child in internal_nodes
        if isinstance(child, Mapping) and str(child.get("node_key") or "").strip()
    }
    dependencies: Set[str] = set()
    for child in internal_nodes:
        if not isinstance(child, Mapping):
            continue
        dependency_config = child.get("config") or {}
        if coerce_node_type(child.get("type")) == NodeType.SEND_EMAIL:
            dependency_config = email_dependency_config(dependency_config)
        for dependency_key in referenced_xcom_node_keys(dependency_config):
            if (
                dependency_key in canvas_node_keys
                and dependency_key not in internal_keys
                and dependency_key != getattr(node, "node_key", None)
            ):
                dependencies.add(dependency_key)
    return dependencies


def _canvas_xcom_dependencies(node: Any, canvas_node_keys: Set[str]) -> Set[str]:
    if coerce_node_type(getattr(node, "type", None)) == NodeType.SUPER_NODE:
        return _super_node_external_xcom_dependencies(node, canvas_node_keys)
    dependency_config = getattr(node, "config", None) or {}
    if coerce_node_type(getattr(node, "type", None)) == NodeType.SEND_EMAIL:
        dependency_config = email_dependency_config(dependency_config)
    return {
        dependency_key
        for dependency_key in referenced_xcom_node_keys(dependency_config)
        if dependency_key in canvas_node_keys and dependency_key != getattr(node, "node_key", None)
    }


def _graph_edges_with_xcom_dependencies(nodes: Sequence[Any], edges: Sequence[Any]) -> List[Any]:
    result = list(edges)
    canvas_node_keys = {str(node.node_key) for node in nodes}
    existing_pairs = {
        (str(edge.source_node_key), str(edge.target_node_key))
        for edge in result
    }
    for node in nodes:
        target_key = str(node.node_key)
        for dependency_key in sorted(_canvas_xcom_dependencies(node, canvas_node_keys)):
            pair = (dependency_key, target_key)
            if pair in existing_pairs:
                continue
            result.append(
                SimpleNamespace(
                    source_node_key=dependency_key,
                    target_node_key=target_key,
                    condition="on_success",
                )
            )
            existing_pairs.add(pair)
    return result


def _expand_scope_with_xcom_dependencies(nodes: Sequence[Any], selected_keys: Set[str]) -> Set[str]:
    node_by_key = {str(node.node_key): node for node in nodes}
    expanded = {key for key in selected_keys if key in node_by_key}
    changed = True
    while changed:
        changed = False
        for key in list(expanded):
            for dependency_key in _canvas_xcom_dependencies(node_by_key[key], set(node_by_key)):
                if dependency_key not in expanded:
                    expanded.add(dependency_key)
                    changed = True
    return expanded


def _visible_upstream_keys_for_scope(
    nodes: Sequence[Any],
    edges: Sequence[Any],
    selected_keys: Set[str],
) -> Set[str]:
    node_keys = {node.node_key for node in nodes}
    parents = _parent_map(_edges_without_loop_back_edges(nodes, edges))
    upstream: Set[str] = set()
    stack = [key for key in selected_keys if key in node_keys]
    while stack:
        key = stack.pop()
        for parent_key in parents.get(key, []):
            if parent_key not in node_keys or parent_key in upstream:
                continue
            upstream.add(parent_key)
            stack.append(parent_key)
    return upstream - selected_keys


def _internal_node_run_graph(
    nodes: Sequence[Any], edges: Sequence[Any], super_node_key: str, target_key: str,
) -> Tuple[List[Any], List[Any], List[str]]:
    parent = next((node for node in nodes if node.node_key == super_node_key), None)
    if parent is None or coerce_node_type(parent.type) != NodeType.SUPER_NODE:
        raise ValueError("El Super nodo ya no existe en el flujo.")

    children = super_node_children(parent)
    child_keys = {child.node_key for child in children}
    if target_key not in child_keys:
        raise ValueError("El nodo seleccionado ya no pertenece al Super nodo.")
    root_keys = {node.node_key for node in nodes}
    if len(child_keys) != len(children) or child_keys & root_keys:
        raise ValueError("El Super nodo contiene identificadores de nodo duplicados.")

    internal_edges = [edge for edge in super_node_edges(parent)
                      if edge.source_node_key in child_keys and edge.target_node_key in child_keys]
    # Explicit references from a child to an outer producer still need to be
    # satisfied. The container's own incoming edges gate a full group run only.
    candidate_nodes = [*children, *(node for node in nodes if node.node_key != super_node_key)]
    candidate_edges = [*internal_edges, *(edge for edge in edges
                       if super_node_key not in (edge.source_node_key, edge.target_node_key))]
    dependency_edges = _graph_edges_with_xcom_dependencies(candidate_nodes, candidate_edges)
    scope = {target_key} | _visible_upstream_keys_for_scope(candidate_nodes, dependency_edges, {target_key})
    graph_keys = child_keys | scope
    graph_nodes = [node for node in candidate_nodes if node.node_key in graph_keys]
    graph_edges = [edge for edge in dependency_edges
                   if edge.source_node_key in graph_keys and edge.target_node_key in graph_keys]
    return graph_nodes, graph_edges, sorted(scope)


@dataclass(frozen=True)
class LoopRegion:
    start_key: str
    end_key: str
    body_keys: frozenset[str]

    @property
    def managed_keys(self) -> frozenset[str]:
        return frozenset({self.end_key, *self.body_keys})


def _node_is_type(node: Any | None, node_type: NodeType) -> bool:
    if node is None:
        return False
    return coerce_node_type(getattr(node, "type", None)) == node_type


def _is_loop_back_edge(edge: Any, node_by_key: Mapping[str, Any]) -> bool:
    source = node_by_key.get(getattr(edge, "source_node_key", None))
    target = node_by_key.get(getattr(edge, "target_node_key", None))
    return _node_is_type(source, NodeType.LOOP_END) and _node_is_type(target, NodeType.LOOP_START)


def _edges_without_loop_back_edges(nodes: Sequence[Any], edges: Sequence[Any]) -> List[Any]:
    node_by_key = {node.node_key: node for node in nodes}
    return [edge for edge in edges if not _is_loop_back_edge(edge, node_by_key)]


def _configured_node_key(config: Mapping[str, Any], keys: Sequence[str]) -> str:
    for key in keys:
        value = str(config.get(key) or "").strip()
        if value:
            return value
    return ""


def _child_map(edges: Sequence[Any]) -> Dict[str, List[str]]:
    children: Dict[str, List[str]] = {}
    for edge in edges:
        children.setdefault(edge.source_node_key, []).append(edge.target_node_key)
    return children


def _parent_map(edges: Sequence[Any]) -> Dict[str, List[str]]:
    parents: Dict[str, List[str]] = {}
    for edge in edges:
        parents.setdefault(edge.target_node_key, []).append(edge.source_node_key)
    return parents


def _reachable_from(start_key: str, children: Mapping[str, Sequence[str]]) -> Set[str]:
    seen: Set[str] = set()
    stack = [start_key]
    while stack:
        key = stack.pop()
        if key in seen:
            continue
        seen.add(key)
        stack.extend(children.get(key, []))
    return seen


def _shortest_downstream_loop_end(
    start_key: str,
    node_by_key: Mapping[str, Any],
    children: Mapping[str, Sequence[str]],
    used_end_keys: Set[str],
) -> str:
    queue: List[Tuple[str, int]] = [(start_key, 0)]
    seen: Set[str] = set()
    candidates: List[Tuple[int, str]] = []
    while queue:
        key, distance = queue.pop(0)
        if key in seen:
            continue
        seen.add(key)
        if key != start_key and _node_is_type(node_by_key.get(key), NodeType.LOOP_END):
            if key not in used_end_keys:
                candidates.append((distance, key))
            continue
        for child in children.get(key, []):
            queue.append((child, distance + 1))
    if not candidates:
        return ""
    candidates.sort(key=lambda item: (item[0], item[1]))
    return candidates[0][1]


def _find_loop_regions(nodes: Sequence[Any], edges: Sequence[Any]) -> List[LoopRegion]:
    """Find controlled loop regions.

    A loop can be paired explicitly through config, visually through a closing
    edge Loop End -> Loop Start, or implicitly by the nearest downstream
    Loop End. The closing edge is not treated as a normal dependency.
    """
    node_by_key = {node.node_key: node for node in nodes}
    forward_edges = _edges_without_loop_back_edges(nodes, edges)
    children = _child_map(forward_edges)
    parents = _parent_map(forward_edges)

    pair_by_start: Dict[str, str] = {}
    for edge in edges:
        if _is_loop_back_edge(edge, node_by_key):
            pair_by_start[edge.target_node_key] = edge.source_node_key

    for node in nodes:
        node_type = coerce_node_type(getattr(node, "type", None))
        config = getattr(node, "config", None) or {}
        if node_type == NodeType.LOOP_START:
            end_key = _configured_node_key(
                config,
                ("loop_end_node_key", "end_node_key", "loop_end_key"),
            )
            if end_key:
                pair_by_start.setdefault(node.node_key, end_key)
        elif node_type == NodeType.LOOP_END:
            start_key = _configured_node_key(
                config,
                ("loop_start_node_key", "start_node_key", "loop_start_key"),
            )
            if start_key:
                pair_by_start.setdefault(start_key, node.node_key)

    used_end_keys: Set[str] = set()
    regions: List[LoopRegion] = []
    for node in nodes:
        if not _node_is_type(node, NodeType.LOOP_START):
            continue
        start_key = node.node_key
        end_key = pair_by_start.get(start_key) or _shortest_downstream_loop_end(
            start_key,
            node_by_key,
            children,
            used_end_keys,
        )
        if not end_key or end_key in used_end_keys:
            continue
        if not _node_is_type(node_by_key.get(end_key), NodeType.LOOP_END):
            continue
        downstream = _reachable_from(start_key, children)
        upstream = _reachable_from(end_key, parents)
        body_keys = frozenset((downstream & upstream) - {start_key, end_key})
        used_end_keys.add(end_key)
        regions.append(LoopRegion(start_key=start_key, end_key=end_key, body_keys=body_keys))
    return regions


def _loop_region_by_start(regions: Sequence[LoopRegion]) -> Dict[str, LoopRegion]:
    return {region.start_key: region for region in regions}


def _loop_managed_keys(regions: Sequence[LoopRegion]) -> Set[str]:
    managed: Set[str] = set()
    for region in regions:
        managed.update(region.managed_keys)
    return managed


def _scheduler_edges_for_loop_regions(
    nodes: Sequence[Any],
    edges: Sequence[Any],
    regions: Sequence[LoopRegion],
) -> List[Any]:
    """Collapse loop regions into their start node for top-level scheduling."""
    node_keys = {node.node_key for node in nodes}
    managed = _loop_managed_keys(regions)
    forward_edges = _edges_without_loop_back_edges(nodes, edges)
    next_edges: List[Any] = []
    existing: Set[Tuple[str, str, str]] = set()

    def add_edge(edge: Any) -> None:
        # A and R can deliberately connect the same two nodes. They are
        # separate routes even though their endpoints match.
        key = (edge.source_node_key, edge.target_node_key, getattr(edge, "condition", "on_success"))
        if key in existing:
            return
        existing.add(key)
        next_edges.append(edge)

    for edge in forward_edges:
        if edge.source_node_key in managed or edge.target_node_key in managed:
            continue
        add_edge(edge)

    for region in regions:
        for edge in forward_edges:
            if edge.source_node_key != region.end_key:
                continue
            if edge.target_node_key not in node_keys or edge.target_node_key in managed:
                continue
            add_edge(
                SimpleNamespace(
                    id=-(len(next_edges) + 1),
                    workflow_id=getattr(edge, "workflow_id", None),
                    source_node_key=region.start_key,
                    target_node_key=edge.target_node_key,
                    condition=getattr(edge, "condition", "on_success"),
                    label="Loop",
                )
            )
    return next_edges


def _split_loop_items(value: Any) -> List[Any]:
    if value is None:
        return []
    if isinstance(value, list):
        return [item for item in value if str(item).strip()]
    text_value = str(value).strip()
    if not text_value:
        return []
    try:
        parsed = json.loads(text_value)
        if isinstance(parsed, list):
            return [item for item in parsed if str(item).strip()]
    except json.JSONDecodeError:
        pass
    return [part.strip() for part in re_split_loop_values(text_value) if part.strip()]


def re_split_loop_values(text_value: str) -> List[str]:
    import re

    return re.split(r"[\n,;]+", text_value)


def _loop_positive_int(value: Any, default: int, *, minimum: int = 0, maximum: int = 500) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        parsed = default
    return max(minimum, min(maximum, parsed))


def _loop_json_safe_scalar(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, float) and math.isnan(value):
        return None
    if isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, bytes):
        return value.decode("utf-8", errors="replace")
    return str(value)


def _latest_node_xcom_value(
    db: Session,
    *,
    execution_id: int,
    workflow_id: Optional[int],
    node_key: str,
    key: str,
) -> Any:
    for pending in (*db.new, *db.dirty):
        if isinstance(pending, NodeXCom) and (pending.execution_id, pending.node_key, pending.key) == (execution_id, node_key, key):
            return pending.value
    current = db.execute(
        select(NodeXCom.value)
        .where(NodeXCom.execution_id == execution_id)
        .where(NodeXCom.node_key == node_key)
        .where(NodeXCom.key == key)
        .order_by(NodeXCom.created_at.desc())
    ).first()
    if current is not None:
        return current[0]
    if workflow_id is None or db.scalar(
        select(NodeExecution.id).where(NodeExecution.execution_id == execution_id)
        .where(NodeExecution.node_key == node_key).limit(1)
    ) is not None:
        return None
    historical = db.execute(
        select(NodeXCom.value)
        .join(Execution, Execution.id == NodeXCom.execution_id)
        .join(NodeExecution, (NodeExecution.execution_id == NodeXCom.execution_id)
              & (NodeExecution.node_key == NodeXCom.node_key))
        .where(Execution.workflow_id == workflow_id)
        .where(NodeXCom.execution_id != execution_id)
        .where(NodeXCom.node_key == node_key)
        .where(NodeXCom.key == key)
        .where(NodeExecution.status == ExecutionStatus.SUCCESS)
        .order_by(Execution.id.desc(), NodeXCom.created_at.desc())
    ).first()
    return historical[0] if historical is not None else None


def _loop_dataset_source_frame(
    config: Mapping[str, Any],
    *,
    db: Session,
    execution_id: int,
    workflow_id: Optional[int],
) -> Tuple[str, str, Any]:
    source_node_key = str(
        config.get("input_node_key")
        or config.get("dataset_node_key")
        or config.get("source_node_key")
        or ""
    ).strip()
    column = str(config.get("iteration_column") or config.get("column") or "").strip()
    if not source_node_key:
        raise RuntimeError(
            "Loop Start requiere seleccionar el dataset conectado que alimenta las vueltas."
        )
    if not column:
        raise RuntimeError(
            "Loop Start requiere seleccionar la columna del dataset que define las vueltas."
        )
    output_path_value = _latest_node_xcom_value(
        db,
        execution_id=execution_id,
        workflow_id=workflow_id,
        node_key=source_node_key,
        key="output_path",
    )
    if not output_path_value:
        raise RuntimeError(
            f"Loop Start no encontró cache disponible para el nodo '{source_node_key}'. "
            "Ejecuta primero el nodo conectado o revisa que genere un dataset."
        )
    path = Path(str(output_path_value)).expanduser()
    if not path.exists() or not path.is_file():
        raise RuntimeError(f"El cache del nodo '{source_node_key}' no existe: {path}")
    try:
        import polars as pl
    except ImportError as exc:
        raise RuntimeError(
            "Dagflow necesita el motor de datos local para leer el cache del loop. "
            "Reinstala las dependencias del backend."
        ) from exc

    suffix = path.suffix.lower()
    if suffix in {".parquet", ".pq"}:
        lf = pl.scan_parquet(str(path))
    elif suffix in {".csv", ".txt"}:
        lf = pl.scan_csv(str(path), infer_schema_length=10000, ignore_errors=True)
    else:
        raise RuntimeError(
            f"Loop Start no puede iterar sobre archivos {suffix or path.name}. "
            "Usa un cache Parquet o CSV."
        )

    schema = lf.collect_schema()
    columns = list(schema.keys())
    source_type = db.scalar(
        select(Node.type)
        .where(Node.workflow_id == workflow_id, Node.node_key == source_node_key)
    ) if workflow_id is not None else None
    column = _compatible_quality_loop_column(column, columns, source_type)
    if column not in columns:
        available = ", ".join(columns[:12])
        suffix_msg = "..." if len(columns) > 12 else ""
        raise RuntimeError(
            f"La columna '{column}' no existe en el cache de '{source_node_key}'. "
            f"Columnas disponibles: {available}{suffix_msg}"
        )

    return source_node_key, column, lf


def _compatible_quality_loop_column(column: str, columns: List[str], source_type: Any) -> str:
    if column in columns or coerce_node_type(source_type) != NodeType.DATA_QUALITY_LZ:
        return column
    from ..services.data_quality_lz import RESULT_LABELS

    aliases = {**RESULT_LABELS, **{label: key for key, label in RESULT_LABELS.items()}}
    candidate = aliases.get(column, column)
    return candidate if candidate in columns else column


def _loop_dataset_column_values(
    config: Mapping[str, Any],
    *,
    db: Session,
    execution_id: int,
    workflow_id: Optional[int],
    max_iterations: int,
) -> List[Any]:
    _source_node_key, column, lf = _loop_dataset_source_frame(
        config,
        db=db,
        execution_id=execution_id,
        workflow_id=workflow_id,
    )
    import polars as pl

    selected = lf.select(pl.col(column).alias(column))
    if config.get("dataset_drop_nulls") is not False:
        selected = selected.filter(pl.col(column).is_not_null())
    if config.get("dataset_unique_values") is not False:
        selected = selected.unique(maintain_order=True)
    values = selected.limit(max_iterations).collect().get_column(column).to_list()
    safe_values = [_loop_json_safe_scalar(value) for value in values]
    if config.get("dataset_drop_nulls") is not False:
        safe_values = [value for value in safe_values if value is not None]
    return safe_values


def _materialize_loop_dataset_slice(
    config: Mapping[str, Any],
    *,
    db: Session,
    workflow: Any,
    execution_id: int,
    loop_start_key: str,
    iteration_index: int,
    value: Any,
) -> Tuple[str, Path]:
    """Write one pass's rows without changing the upstream node's shared XCom."""
    source_node_key, column, lf = _loop_dataset_source_frame(
        config,
        db=db,
        execution_id=execution_id,
        workflow_id=int(workflow.id),
    )
    import polars as pl

    dtype = lf.collect_schema()[column]
    if value is None:
        predicate = pl.col(column).is_null()
        if dtype in {pl.Float32, pl.Float64}:
            predicate = predicate | pl.col(column).is_nan()
    else:
        predicate = pl.col(column) == pl.lit(value).cast(dtype, strict=False)
    cache_dir = managed_node_cache_dir(
        etl_cache_root_for_owner(db, getattr(workflow, "owner_id", None)),
        int(workflow.id),
        loop_start_key,
    ) / f"execution_{execution_id}"
    cache_dir.mkdir(parents=True, exist_ok=True)
    output_path = cache_dir / f"iteration_{iteration_index}.parquet"
    partial_path = cache_dir / f"iteration_{iteration_index}.partial.parquet"
    try:
        lf.filter(predicate).sink_parquet(partial_path)
        partial_path.replace(output_path)
    finally:
        partial_path.unlink(missing_ok=True)
    return source_node_key, output_path


def _loop_body_payload_with_filtered_source(
    node: Any,
    *,
    source_node_key: str,
    filtered_path: Path,
) -> Dict[str, Any]:
    """Route source-dataset references in this body worker to its own slice."""
    payload = _runtime_node_payload(node)
    config = dict(payload["config"])
    path = str(filtered_path)
    token = re.compile(
        r"\{\{\s*xcom\." + re.escape(source_node_key) + r"\.output_path\s*\}\}"
    )

    def replace_source_path(value: Any) -> Any:
        if isinstance(value, str):
            return token.sub(lambda _match: path, value)
        if isinstance(value, list):
            return [replace_source_path(item) for item in value]
        if isinstance(value, dict):
            return {key: replace_source_path(item) for key, item in value.items()}
        return value

    config = replace_source_path(config)
    if source_node_key in {
        str(config.get(key) or "").strip()
        for key in ("input_node_key", "dataset_node_key", "source_node_key")
    }:
        config["input_path"] = path
    payload["config"] = config
    return payload


def _loop_iteration_values(
    config: Mapping[str, Any],
    *,
    db: Optional[Session] = None,
    execution_id: Optional[int] = None,
    workflow_id: Optional[int] = None,
) -> List[Any]:
    from ..services.loop_periods import monthly_loop_values, uses_monthly_range

    if uses_monthly_range(config):
        return monthly_loop_values(config)
    mode = str(config.get("iteration_mode") or "range").strip().lower()
    max_iterations = _loop_positive_int(config.get("max_iterations"), 500, minimum=1, maximum=5000)
    if mode in {"dataset_column", "dataset", "dataframe_column", "column"}:
        if db is None or execution_id is None:
            raise RuntimeError("Loop Start no puede leer datasets sin contexto de ejecución.")
        return _loop_dataset_column_values(
            config,
            db=db,
            execution_id=execution_id,
            workflow_id=workflow_id,
            max_iterations=max_iterations,
        )
    if mode == "range":
        start = _loop_positive_int(config.get("range_start"), 1, minimum=-10_000_000, maximum=10_000_000)
        step = _loop_positive_int(config.get("range_step"), 1, minimum=-10_000_000, maximum=10_000_000)
        if step == 0:
            step = 1
        raw_end = config.get("range_end")
        if raw_end not in (None, ""):
            end = _loop_positive_int(raw_end, start, minimum=-10_000_000, maximum=10_000_000)
            values: List[int] = []
            current = start
            if step > 0:
                while current <= end and len(values) < max_iterations:
                    values.append(current)
                    current += step
            else:
                while current >= end and len(values) < max_iterations:
                    values.append(current)
                    current += step
            return values
        count = _loop_positive_int(config.get("range_count") or config.get("count"), 1, minimum=0, maximum=max_iterations)
        return [start + (index * step) for index in range(count)]
    if mode in {"dates", "date_list"}:
        return _split_loop_items(config.get("dates") or config.get("items"))[:max_iterations]
    return _split_loop_items(config.get("items") or config.get("list_items"))[:max_iterations]


def _format_loop_date_parts(year: int, month: int = 1, day: int = 1) -> Optional[Dict[str, str]]:
    try:
        parsed = date(year, month, day)
    except ValueError:
        return None
    return {
        "year": f"{parsed.year:04d}",
        "month": f"{parsed.month:02d}",
        "day": f"{parsed.day:02d}",
    }


def _loop_date_parts(value: Any) -> Optional[Dict[str, str]]:
    if isinstance(value, datetime):
        return _format_loop_date_parts(value.year, value.month, value.day)
    if isinstance(value, date):
        return _format_loop_date_parts(value.year, value.month, value.day)

    raw = str(value or "").strip()
    if not raw:
        return None
    first_token = raw.split()[0]

    separated = re.match(r"^(\d{4})[-/](\d{1,2})(?:[-/](\d{1,2}))?$", first_token)
    if separated:
        return _format_loop_date_parts(
            int(separated.group(1)),
            int(separated.group(2)),
            int(separated.group(3) or 1),
        )

    digits = re.sub(r"\D", "", first_token)
    if len(digits) >= 8:
        return _format_loop_date_parts(int(digits[:4]), int(digits[4:6]), int(digits[6:8]))
    if len(digits) == 6:
        return _format_loop_date_parts(int(digits[:4]), int(digits[4:6]), 1)
    if len(digits) == 4:
        return _format_loop_date_parts(int(digits[:4]), 1, 1)
    return None


def _loop_iteration_parameters(
    config: Mapping[str, Any],
    *,
    index: int,
    total: int,
    value: Any,
) -> Dict[str, Any]:
    item_key = str(config.get("item_parameter") or config.get("parameter_name") or "loop.item").strip() or "loop.item"
    index_key = str(config.get("index_parameter") or "loop.index").strip() or "loop.index"
    total_key = str(config.get("total_parameter") or "loop.total").strip() or "loop.total"
    label = str(value)
    parameters = {
        item_key: value,
        index_key: index,
        total_key: total,
        "loop.item": value,
        "loop.index": index,
        "loop.total": total,
        "loop.label": label,
        "loop.is_first": index == 1,
        "loop.is_last": index == total,
        "loop_item": value,
        "loop_index": index,
        "loop_total": total,
        "loop_label": label,
        "loop_is_first": index == 1,
        "loop_is_last": index == total,
    }
    if str(config.get("iteration_mode") or "").strip().lower() in {"dates", "date_list"}:
        parameters.setdefault("loop.date", value)
        parameters.setdefault("loop_date", value)
        if config.get("date_parts_enabled", True) is not False:
            parts = _loop_date_parts(value)
            if parts:
                year_key = str(config.get("year_parameter") or "loop.year").strip() or "loop.year"
                month_key = str(config.get("month_parameter") or "loop.month").strip() or "loop.month"
                day_key = str(config.get("day_parameter") or "loop.day").strip() or "loop.day"
                parameters.update(
                    {
                        "loop.year": parts["year"],
                        "loop.month": parts["month"],
                        "loop.day": parts["day"],
                        "loop_year": parts["year"],
                        "loop_month": parts["month"],
                        "loop_day": parts["day"],
                        year_key: parts["year"],
                        month_key: parts["month"],
                        day_key: parts["day"],
                    }
                )
    return parameters


def _set_execution_loop_parameters(
    db: Session,
    execution_id: int,
    base_run_config: Mapping[str, Any],
    parameters: Mapping[str, Any],
) -> None:
    execution = db.get(Execution, execution_id)
    if not execution:
        return
    next_config = dict(base_run_config or {})
    base_parameters = dict(next_config.get("dagflow_parameters") or {})
    next_config["dagflow_parameters"] = {**base_parameters, **dict(parameters)}
    next_config["dagflow_loop"] = {
        key: parameters.get(key)
        for key in (
            "loop.index",
            "loop.total",
            "loop.item",
            "loop.label",
            "loop.date",
            "loop.year",
            "loop.month",
            "loop.day",
            "loop_index",
            "loop_total",
            "loop_item",
            "loop_label",
            "loop_date",
            "loop_year",
            "loop_month",
            "loop_day",
        )
        if key in parameters
    }
    execution.run_config = next_config
    db.commit()


def _restore_execution_run_config(db: Session, execution_id: int, base_run_config: Mapping[str, Any]) -> None:
    execution = db.get(Execution, execution_id)
    if not execution:
        return
    execution.run_config = dict(base_run_config or {})
    db.commit()


def _node_execution_ref_id(row_ref: Any) -> Optional[int]:
    if row_ref is None:
        return None
    if isinstance(row_ref, int):
        return row_ref
    try:
        value = getattr(row_ref, "id", None)
    except Exception:
        return None
    try:
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def _get_node_execution(
    db: Session,
    node_exec_by_key: Mapping[str, Any],
    node_key: str,
) -> Optional[NodeExecution]:
    row_id = _node_execution_ref_id(node_exec_by_key.get(node_key))
    return db.get(NodeExecution, row_id) if row_id is not None else None


def _mark_node_execution(
    db: Session,
    node_exec_by_key: Mapping[str, Any],
    node_key: str,
    status: ExecutionStatus,
    *,
    return_code: Optional[int] = None,
    error_message: Optional[str] = None,
    progress_percent: Optional[int] = None,
) -> None:
    ne = _get_node_execution(db, node_exec_by_key, node_key)
    if not ne:
        return
    now = datetime.utcnow()
    if status in {ExecutionStatus.SUCCESS, ExecutionStatus.FAILED} and ne.status != ExecutionStatus.RUNNING:
        transition_node_execution(
            ne,
            ExecutionStatus.RUNNING,
            allow_same=True,
            started_at=ne.started_at or now,
            now=now,
        )
    transition_node_execution(
        ne,
        status,
        allow_same=True,
        return_code=return_code,
        error_message=error_message,
        progress_percent=progress_percent,
        now=now,
    )
    db.commit()


def _reset_node_execution_for_loop_iteration(node_execution: NodeExecution) -> None:
    """Prepare a loop body row for the next sequential iteration.

    Loop body nodes intentionally reuse their NodeExecution row as an aggregate
    view of the latest iteration. This is not an external restart and remains
    protected by the execution's workflow-node lock.
    """
    reset_node_execution_attempt(node_execution)


def _set_loop_region_runtime_telemetry(
    db: Session,
    *,
    execution_id: int,
    region: LoopRegion,
    iteration: int,
    total: int,
    value: Any,
    active: bool,
) -> None:
    """Publish one coherent iteration snapshot for every node in a loop.

    These private XCom keys are presentation telemetry, not user variables.
    Keeping them separate from ``loop.*`` prevents a body node from shadowing
    the public parameter contract while still letting the canvas render the
    same current iteration and value on Loop Start, its body, and Loop End.
    """
    label = str(value)
    node_keys = dict.fromkeys(
        [region.start_key, *region.body_keys, region.end_key]
    )
    values = {
        _LOOP_RUNTIME_ITERATION_KEY: int(iteration),
        _LOOP_RUNTIME_TOTAL_KEY: int(total),
        _LOOP_RUNTIME_LABEL_KEY: label,
        _LOOP_RUNTIME_ACTIVE_KEY: bool(active),
    }
    for node_key in node_keys:
        for key, item_value in values.items():
            upsert_node_xcom(
                db,
                execution_id=execution_id,
                node_key=node_key,
                key=key,
                value=item_value,
            )


def _loop_body_edges(region: LoopRegion, edges: Sequence[Any]) -> List[Any]:
    allowed = set(region.body_keys) | {region.start_key, region.end_key}
    return [
        edge
        for edge in edges
        if edge.source_node_key in allowed
        and edge.target_node_key in allowed
        and not (edge.source_node_key == region.end_key and edge.target_node_key == region.start_key)
    ]


def _loop_start_external_input_keys(region: LoopRegion, edges: Sequence[Any]) -> Set[str]:
    return {
        edge.source_node_key
        for edge in edges
        if edge.target_node_key == region.start_key and edge.source_node_key not in region.managed_keys
    }


def _node_can_feed_loop_body(node: Any) -> bool:
    node_type = coerce_node_type(getattr(node, "type", None))
    return node_type in ETL_NODE_TYPES or node_type in {NodeType.QUERY_LZ, NodeType.TABLE_INGESTION_STATS, NodeType.DATA_QUALITY_LZ}


def _loop_start_configured_input_keys(start_node: Any) -> Set[str]:
    config = getattr(start_node, "config", None) or {}
    keys: Set[str] = set()
    for field in ("input_node_key", "dataset_node_key", "source_node_key"):
        value = str(config.get(field) or "").strip()
        if value:
            keys.add(value)
    return keys


def _validate_loop_region_shape(
    region: LoopRegion,
    nodes_by_key: Mapping[str, Any],
    edges: Sequence[Any],
) -> str | None:
    body_keys = set(region.body_keys)
    start_node = nodes_by_key.get(region.start_key)
    allowed_external_inputs = (
        _loop_start_external_input_keys(region, edges)
        | _loop_start_configured_input_keys(start_node)
    )
    for key in body_keys:
        node = nodes_by_key.get(key)
        if _node_is_type(node, NodeType.LOOP_START) or _node_is_type(node, NodeType.LOOP_END):
            return "Los loops anidados todavía no están soportados en esta versión."
        if node is not None and any(
            _node_is_type(child, NodeType.HUMAN_APPROVAL) for child in iter_workflow_nodes([node])
        ):
            return "La aprobación humana debe estar fuera del cuerpo del Loop."
    for edge in _edges_without_loop_back_edges(list(nodes_by_key.values()), edges):
        source = edge.source_node_key
        target = edge.target_node_key
        if target in body_keys and source not in body_keys and source != region.start_key:
            source_node = nodes_by_key.get(source)
            if source in allowed_external_inputs and _node_can_feed_loop_body(source_node):
                continue
            return (
                "El cuerpo del loop recibe una conexión externa. "
                "Conecta esa dependencia al Loop Start para mantener la región cerrada."
            )
        if source in body_keys and target not in body_keys and target != region.end_key:
            return (
                "El cuerpo del loop tiene una salida externa. "
                "Conecta las salidas al Loop End para mantener la región cerrada."
            )
    return None


def _run_loop_region(
    *,
    db: Session,
    workflow: Any,
    execution_id: int,
    region: LoopRegion,
    nodes_by_key: Mapping[str, Any],
    edges: Sequence[Any],
    node_exec_by_key: Mapping[str, Any],
    override_args: Optional[str],
    cancel_event: threading.Event,
    forced_node_keys: Set[str],
    log,
    disable_etl_cache_reuse: bool = False,
    parent_invocation_scope: str = "",
    inherited_retry_attempt: int = 1,
) -> ExecutionStatus:
    start_node = nodes_by_key[region.start_key]
    end_node = nodes_by_key[region.end_key]
    start_config = getattr(start_node, "config", None) or {}
    shape_error = _validate_loop_region_shape(region, nodes_by_key, edges)
    if shape_error:
        for body_key in region.body_keys:
            _mark_node_execution(
                db,
                node_exec_by_key,
                body_key,
                ExecutionStatus.FAILED,
                return_code=1,
                error_message=shape_error,
                progress_percent=5,
            )
        _mark_node_execution(
            db,
            node_exec_by_key,
            region.start_key,
            ExecutionStatus.FAILED,
            return_code=1,
            error_message=shape_error,
            progress_percent=5,
        )
        _mark_node_execution(
            db,
            node_exec_by_key,
            region.end_key,
            ExecutionStatus.FAILED,
            return_code=1,
            error_message=shape_error,
            progress_percent=5,
        )
        log(f"[dagflow] loop '{start_node.name}' invalid: {shape_error}", region.start_key)
        return ExecutionStatus.FAILED

    body_nodes = [nodes_by_key[key] for key in region.body_keys if key in nodes_by_key]
    body_edges = _loop_body_edges(region, _edges_without_loop_back_edges(list(nodes_by_key.values()), edges))
    internal_body_edges = [
        edge for edge in body_edges if edge.source_node_key in region.body_keys and edge.target_node_key in region.body_keys
    ]
    try:
        body_order = topological_order(body_nodes, internal_body_edges) if body_nodes else []
    except ValueError as exc:
        message = f"El cuerpo del loop no puede ordenarse: {exc}"
        for body_key in region.body_keys:
            _mark_node_execution(
                db,
                node_exec_by_key,
                body_key,
                ExecutionStatus.FAILED,
                return_code=1,
                error_message=message,
                progress_percent=5,
            )
        _mark_node_execution(
            db,
            node_exec_by_key,
            region.start_key,
            ExecutionStatus.FAILED,
            return_code=1,
            error_message=message,
            progress_percent=5,
        )
        _mark_node_execution(
            db,
            node_exec_by_key,
            region.end_key,
            ExecutionStatus.FAILED,
            return_code=1,
            error_message=message,
            progress_percent=5,
        )
        log(f"[dagflow] loop '{start_node.name}' invalid: {message}", region.start_key)
        return ExecutionStatus.FAILED

    try:
        values = _loop_iteration_values(
            start_config,
            db=db,
            execution_id=execution_id,
            workflow_id=int(getattr(workflow, "id")) if getattr(workflow, "id", None) is not None else None,
        )
    except RuntimeError as exc:
        message = str(exc)
        _mark_node_execution(
            db,
            node_exec_by_key,
            region.start_key,
            ExecutionStatus.FAILED,
            return_code=1,
            error_message=message,
            progress_percent=5,
        )
        _mark_node_execution(
            db,
            node_exec_by_key,
            region.end_key,
            ExecutionStatus.FAILED,
            return_code=1,
            error_message=message,
            progress_percent=5,
        )
        log(f"[dagflow] loop '{start_node.name}' invalid: {message}", region.start_key)
        return ExecutionStatus.FAILED
    total = len(values)
    fail_fast = bool(start_config.get("fail_fast", True))
    execution_row = db.get(Execution, execution_id)
    base_run_config = dict((execution_row.run_config if execution_row else {}) or {})
    successful = 0
    failed = 0
    output_paths: List[Any] = []
    iteration_timings: List[Dict[str, Any]] = []
    last_iteration_index = 0
    last_iteration_value: Any = None

    loop_started_monotonic = time.monotonic()
    _mark_node_execution(db, node_exec_by_key, region.start_key, ExecutionStatus.RUNNING, progress_percent=0)
    # Loop End closes only after every body pass has finished. Marking it
    # RUNNING here makes the canvas infer that an active body node succeeded.
    log(
        f"[dagflow] loop '{start_node.name}' starting: {total} iteration(s), "
        f"body={len(body_order)} node(s)",
        region.start_key,
    )

    try:
        if total == 0:
            log(f"[dagflow] loop '{start_node.name}' has no items; closing without running the body", region.start_key)

        for iteration_index, value in enumerate(values, start=1):
            if cancel_event.is_set():
                failed += 1
                break
            iteration_started_monotonic = time.monotonic()
            last_iteration_index = iteration_index
            last_iteration_value = value
            # Encode the components rather than concatenating node keys: an
            # imported key may itself contain the scope delimiters.
            invocation_scope = json.dumps(
                [parent_invocation_scope, region.start_key, iteration_index],
                separators=(",", ":"),
            )
            parameters = _loop_iteration_parameters(
                start_config,
                index=iteration_index,
                total=total,
                value=value,
            )
            _set_execution_loop_parameters(db, execution_id, base_run_config, parameters)
            for key, item_value in parameters.items():
                if key.startswith("loop_"):
                    upsert_node_xcom(
                        db,
                        execution_id=execution_id,
                        node_key=region.start_key,
                        key=key,
                        value=item_value,
                    )

            filtered_source_key = ""
            filtered_source_path: Optional[Path] = None
            if (
                str(start_config.get("iteration_mode") or "").strip().lower()
                in {"dataset_column", "dataset", "dataframe_column", "column"}
                and start_config.get("dataset_filter_body") is not False
            ):
                filtered_source_key, filtered_source_path = _materialize_loop_dataset_slice(
                    start_config,
                    db=db,
                    workflow=workflow,
                    execution_id=execution_id,
                    loop_start_key=region.start_key,
                    iteration_index=iteration_index,
                    value=value,
                )
                upsert_node_xcom(
                    db,
                    execution_id=execution_id,
                    node_key=region.start_key,
                    key="output_path",
                    value=str(filtered_source_path),
                )
                log(
                    f"[dagflow] loop '{start_node.name}' iteration {iteration_index}/{total}: "
                    f"dataset filtrado por {start_config.get('iteration_column') or start_config.get('column')}={value!r}",
                    region.start_key,
                )

            # Open every body row at the iteration boundary, not immediately
            # before its worker starts. The whole region therefore exposes an
            # honest pending -> running -> terminal lifecycle for each pass,
            # including nodes that are waiting behind an earlier body node.
            for body_node in body_order:
                body_execution = _get_node_execution(
                    db,
                    node_exec_by_key,
                    body_node.node_key,
                )
                if body_execution:
                    db.refresh(body_execution)
                if body_execution and body_execution.status in NODE_TERMINAL_STATUSES:
                    _reset_node_execution_for_loop_iteration(body_execution)

            _set_loop_region_runtime_telemetry(
                db,
                execution_id=execution_id,
                region=region,
                iteration=iteration_index,
                total=total,
                value=value,
                active=True,
            )
            db.commit()
            progress = int(((iteration_index - 1) / max(total, 1)) * 100)
            _mark_node_execution(db, node_exec_by_key, region.start_key, ExecutionStatus.RUNNING, progress_percent=progress)
            log(
                f"[dagflow] loop '{start_node.name}' iteration {iteration_index}/{total}: {value}",
                region.start_key,
            )
            iteration_status: Dict[str, ExecutionStatus] = {region.start_key: ExecutionStatus.SUCCESS}
            iteration_return_codes: Dict[str, int | None] = {region.start_key: 0}
            iteration_node_types = {
                body_node.node_key: body_node.type
                for body_node in body_order
            }
            iteration_node_types[region.start_key] = start_node.type
            iteration_node_configs = {
                body_node.node_key: dict(body_node.config or {})
                for body_node in body_order
            }
            iteration_node_configs[region.start_key] = dict(start_node.config or {})
            iteration_failed = False
            body_by_key = {body_node.node_key: body_node for body_node in body_order}
            body_order_index = {body_node.node_key: index for index, body_node in enumerate(body_order)}
            body_parent_keys = {
                body_node.node_key: {
                    parent
                    for parent, _condition in parents_of(body_node.node_key, body_edges)
                    if parent == region.start_key or parent in body_by_key
                }
                for body_node in body_order
            }
            body_pending = set(body_by_key)
            has_result_email = any(
                coerce_node_type(item.type) == NodeType.SEND_EMAIL and uses_result_messages(item.config or {})
                for item in body_order
            )
            body_futures: Dict[Future, Node] = {}
            body_max_workers = max(
                1,
                min(len(body_order) or 1, _configured_max_concurrent_nodes()),
            )
            log(
                f"[dagflow] loop '{start_node.name}' iteration {iteration_index}/{total}: "
                f"parallel body max_workers={body_max_workers}",
                region.start_key,
            )

            with ThreadPoolExecutor(
                max_workers=body_max_workers,
                thread_name_prefix=f"dagflow-loop-{execution_id}-{region.start_key}",
            ) as body_pool:
                while body_pending or body_futures:
                    if cancel_event.is_set():
                        iteration_failed = True
                        for key in sorted(body_pending, key=lambda item: body_order_index[item]):
                            iteration_status[key] = ExecutionStatus.CANCELLED
                            iteration_return_codes[key] = 130
                            _mark_node_execution(
                                db,
                                node_exec_by_key,
                                key,
                                ExecutionStatus.CANCELLED,
                                return_code=130,
                            )
                        body_pending.clear()

                    made_progress = False
                    capacity = body_max_workers - len(body_futures)
                    if capacity > 0 and not cancel_event.is_set() and (not (fail_fast and iteration_failed) or has_result_email):
                        for key in sorted(list(body_pending), key=lambda item: body_order_index[item]):
                            if capacity <= 0:
                                break
                            body_node = body_by_key[key]
                            result_email = coerce_node_type(body_node.type) == NodeType.SEND_EMAIL and uses_result_messages(body_node.config or {})
                            # Even during fail-fast, do not finalize a skipped
                            # dependency while its parent is still running:
                            # a result email needs that parent's final outcome.
                            if not body_parent_keys[key].issubset(iteration_status):
                                continue
                            if fail_fast and iteration_failed and not result_email:
                                body_pending.remove(key)
                                iteration_status[key] = ExecutionStatus.SKIPPED
                                iteration_return_codes[key] = 0
                                _mark_node_execution(db, node_exec_by_key, key, ExecutionStatus.SKIPPED, return_code=0, progress_percent=100)
                                made_progress = True
                                continue
                            if not should_node_run(
                                key,
                                body_edges,
                                iteration_status,
                                parent_return_codes=iteration_return_codes,
                                parent_node_types=iteration_node_types,
                                parent_node_configs=iteration_node_configs,
                                node_type=body_node.type,
                                node_config=body_node.config or {},
                            ):
                                body_pending.remove(key)
                                _mark_node_execution(
                                    db,
                                    node_exec_by_key,
                                    key,
                                    ExecutionStatus.SKIPPED,
                                    return_code=0,
                                    progress_percent=100,
                                )
                                iteration_status[key] = ExecutionStatus.SKIPPED
                                iteration_return_codes[key] = 0
                                log(
                                    f"[dagflow] node '{body_node.name}' skipped inside loop iteration "
                                    f"{iteration_index}",
                                    key,
                                )
                                made_progress = True
                                continue

                            ne = _get_node_execution(db, node_exec_by_key, key)
                            if ne:
                                db.refresh(ne)
                            body_payload = (
                                _loop_body_payload_with_filtered_source(
                                    body_node,
                                    source_node_key=filtered_source_key,
                                    filtered_path=filtered_source_path,
                                )
                                if filtered_source_path is not None
                                else _runtime_node_payload(body_node)
                            )
                            runtime_body_node = _runtime_node_from_payload(body_payload, workflow.id)
                            if (
                                not disable_etl_cache_reuse
                                and key not in forced_node_keys
                                and ne
                                and _safe_reuse_etl_cache_if_available(
                                    db,
                                    workflow=workflow,
                                    execution_id=execution_id,
                                    node=runtime_body_node,
                                    node_execution=ne,
                                    log=log,
                                )
                            ):
                                body_pending.remove(key)
                                iteration_status[key] = ExecutionStatus.SUCCESS
                                iteration_return_codes[key] = 0
                                made_progress = True
                                continue

                            body_pending.remove(key)
                            email_kwargs = {}
                            if result_email:
                                email_kwargs["email_outcome"] = email_result_for_node(
                                    key, body_edges, iteration_status, iteration_return_codes,
                                    iteration_node_types, iteration_node_configs,
                                )
                            # Release the scheduler session's transaction before
                            # a body worker writes logs/state in its own session.
                            # SQLite otherwise keeps the write lock while this
                            # thread waits for the worker to finish.
                            db.commit()
                            body_futures[
                                body_pool.submit(
                                    _execute_node_in_worker,
                                    workflow.id,
                                    execution_id,
                                    body_payload,
                                    override_args,
                                    cancel_event,
                                    node_invocation_scope=invocation_scope,
                                    inherited_retry_attempt=inherited_retry_attempt,
                                    **email_kwargs,
                                )
                            ] = body_node
                            capacity -= 1
                            made_progress = True

                    if not body_futures:
                        if body_pending and fail_fast and iteration_failed:
                            break
                        if body_pending and not made_progress:
                            for key in sorted(body_pending, key=lambda item: body_order_index[item]):
                                body_node = body_by_key[key]
                                message = f"Dependencias internas no resueltas para '{body_node.name}'"
                                _mark_node_execution(
                                    db,
                                    node_exec_by_key,
                                    key,
                                    ExecutionStatus.FAILED,
                                    return_code=1,
                                    error_message=message,
                                    progress_percent=5,
                                )
                                iteration_status[key] = ExecutionStatus.FAILED
                                iteration_return_codes[key] = 1
                                log(f"[dagflow] {message}", key)
                            body_pending.clear()
                            iteration_failed = True
                        continue

                    done, _still_running = wait(
                        body_futures,
                        timeout=0.25,
                        return_when=FIRST_COMPLETED,
                    )
                    for future in done:
                        body_node = body_futures.pop(future)
                        try:
                            key, status, error_message = future.result()
                        except Exception as exc:
                            key = body_node.node_key
                            status = ExecutionStatus.FAILED
                            error_message = f"{type(exc).__name__}: {exc}"
                        db.expire_all()
                        completed_node_execution = _get_node_execution(
                            db,
                            node_exec_by_key,
                            key,
                        )
                        iteration_return_codes[key] = (
                            completed_node_execution.return_code
                            if completed_node_execution is not None
                            else None
                        )
                        iteration_status[key] = status
                        if status not in {ExecutionStatus.SUCCESS, ExecutionStatus.SKIPPED}:
                            iteration_failed = True
                            if error_message:
                                log(f"[dagflow] loop body node failed: {error_message}", key)
            if iteration_failed:
                failed += 1
                log(
                    f"[dagflow] loop '{start_node.name}' iteration {iteration_index}/{total} failed",
                    region.start_key,
                )
            else:
                successful += 1
                for body_node in body_order:
                    rows = db.scalars(
                        select(NodeXCom)
                        .where(NodeXCom.execution_id == execution_id)
                        .where(NodeXCom.node_key == body_node.node_key)
                        .where(NodeXCom.key.in_(["output_path", "report_path"]))
                        .execution_options(populate_existing=True)
                    ).all()
                    for row in rows:
                        output_paths.append(
                            {
                                "iteration": iteration_index,
                                "node_key": body_node.node_key,
                                "key": row.key,
                                "value": row.value,
                            }
                        )
                log(
                    f"[dagflow] loop '{start_node.name}' iteration {iteration_index}/{total} OK",
                    region.start_key,
                )
            iteration_timings.append(
                {
                    "iteration": iteration_index,
                    "value": _loop_json_safe_scalar(value),
                    "status": (
                        "cancelled" if cancel_event.is_set() else "failed" if iteration_failed else "success"
                    ),
                    "duration_ms": round((time.monotonic() - iteration_started_monotonic) * 1000),
                }
            )
            if iteration_failed and fail_fast:
                break
    finally:
        _restore_execution_run_config(db, execution_id, base_run_config)
        if last_iteration_index > 0:
            _set_loop_region_runtime_telemetry(
                db,
                execution_id=execution_id,
                region=region,
                iteration=last_iteration_index,
                total=total,
                value=last_iteration_value,
                active=False,
            )
            db.commit()

    db.expire_all()
    cancelled = cancel_event.is_set()
    final_status = (
        ExecutionStatus.CANCELLED
        if cancelled
        else ExecutionStatus.FAILED
        if failed and fail_fast
        else ExecutionStatus.SUCCESS
    )
    for body_key in region.body_keys:
        ne = _get_node_execution(db, node_exec_by_key, body_key)
        if ne and ne.status == ExecutionStatus.PENDING:
            if final_status == ExecutionStatus.SUCCESS:
                _mark_node_execution(
                    db,
                    node_exec_by_key,
                    body_key,
                    ExecutionStatus.SKIPPED,
                    return_code=0,
                    progress_percent=100,
                )
            else:
                _mark_node_execution(
                    db,
                    node_exec_by_key,
                    body_key,
                    final_status,
                    return_code=130 if final_status == ExecutionStatus.CANCELLED else 1,
                    progress_percent=5,
                )
    summary = {
        "iterations_total": total,
        "iterations_success": successful,
        "iterations_failed": failed,
        "loop_total_duration_ms": round((time.monotonic() - loop_started_monotonic) * 1000),
        "loop_iteration_timings": iteration_timings,
        "fail_fast": fail_fast,
        "output_paths": output_paths,
    }
    for key, value in summary.items():
        upsert_node_xcom(
            db,
            execution_id=execution_id,
            node_key=region.end_key,
            key=key,
            value=value,
        )
    db.commit()
    return_code = 0 if final_status == ExecutionStatus.SUCCESS else 130 if final_status == ExecutionStatus.CANCELLED else 1
    _mark_node_execution(
        db,
        node_exec_by_key,
        region.start_key,
        final_status,
        return_code=return_code,
        progress_percent=100 if final_status == ExecutionStatus.SUCCESS else 5,
    )
    _mark_node_execution(
        db,
        node_exec_by_key,
        region.end_key,
        final_status,
        return_code=return_code,
        progress_percent=100 if final_status == ExecutionStatus.SUCCESS else 5,
    )
    log(
        f"[dagflow] loop '{start_node.name}' closed: "
        f"{successful}/{total} successful, {failed} failed",
        region.end_key,
    )
    return final_status


def _run_loop_region_in_worker(
    workflow_id: int,
    execution_id: int,
    region: LoopRegion,
    node_payloads: Sequence[Mapping[str, Any]],
    edge_payloads: Sequence[Mapping[str, Any]],
    node_execution_ids: Mapping[str, int],
    override_args: Optional[str],
    cancel_event: threading.Event,
    forced_node_keys: Set[str],
    disable_etl_cache_reuse: bool,
) -> Tuple[str, ExecutionStatus, Optional[str]]:
    """Run a loop coordinator without blocking the top-level scheduler.

    The coordinator owns a DB session and may launch parallel body-node
    workers. Keeping it in the same executor as regular top-level nodes means
    an unrelated branch can continue to release children while the loop is
    iterating.
    """
    db = SessionLocal()
    nodes = [
        _runtime_node_from_payload(payload, workflow_id, index)
        for index, payload in enumerate(node_payloads)
    ]
    edges = [
        _runtime_edge_from_payload(payload, workflow_id, index)
        for index, payload in enumerate(edge_payloads)
    ]
    nodes_by_key = {node.node_key: node for node in nodes}
    workflow = _load_workflow_runtime_info(db, workflow_id)

    def loop_log(line: Any, node_key: Optional[str] = None) -> None:
        db.add_all(
            [
                ExecutionLog(
                    execution_id=execution_id,
                    node_key=node_key,
                    stream="system",
                    line=chunk,
                )
                for chunk in _normalized_log_chunks(
                    sanitize_log_line(_normalize_log_line(line))
                )
            ]
        )
        db.commit()

    try:
        if workflow is None:
            raise RuntimeError(f"Workflow #{workflow_id} no existe para ejecutar el loop")
        status = _run_loop_region(
            db=db,
            workflow=workflow,
            execution_id=execution_id,
            region=region,
            nodes_by_key=nodes_by_key,
            edges=edges,
            node_exec_by_key=dict(node_execution_ids),
            override_args=override_args,
            cancel_event=cancel_event,
            forced_node_keys=set(forced_node_keys),
            log=loop_log,
            disable_etl_cache_reuse=disable_etl_cache_reuse,
        )
        error_message = None if status in {ExecutionStatus.SUCCESS, ExecutionStatus.SKIPPED} else (
            f"Loop '{nodes_by_key.get(region.start_key).name if region.start_key in nodes_by_key else region.start_key}' "
            f"terminó con estado {status.value}."
        )
        return region.start_key, status, error_message
    except Exception as exc:
        error_message = f"{type(exc).__name__}: {exc}"
        try:
            for key in region.managed_keys:
                _mark_node_execution(
                    db,
                    node_execution_ids,
                    key,
                    ExecutionStatus.FAILED,
                    return_code=1,
                    error_message=error_message,
                    progress_percent=5,
                )
            loop_log(f"[dagflow] loop worker failed: {error_message}", region.start_key)
        except Exception:
            db.rollback()
        return region.start_key, ExecutionStatus.FAILED, error_message
    finally:
        db.close()


def _dispatch_payload(
    *,
    override_args: Optional[str],
    start_node_key: Optional[str],
    node_keys: Optional[Sequence[str]],
) -> Dict[str, Any]:
    return {
        "override_args": override_args,
        "start_node_key": start_node_key,
        "node_keys": list(node_keys or []),
    }


def _read_dispatch_payload(execution: Execution) -> Dict[str, Any]:
    config = dict(execution.run_config or {})
    payload = config.get(_DISPATCH_CONFIG_KEY)
    if isinstance(payload, dict):
        return payload
    return {}


def _log_execution_system(db: Session, execution_id: int, line: str) -> None:
    db.add(
        ExecutionLog(
            execution_id=execution_id,
            stream="system",
            line=line,
        )
    )
    db.commit()


def _start_embedded_execution_thread(
    execution_id: int,
    *,
    override_args: Optional[str],
    start_node_key: Optional[str],
    node_keys: Sequence[str],
) -> bool:
    cancel_event, registered = execution_registry.register_once(execution_id)
    if not registered:
        return False
    thread = threading.Thread(
        target=_run_execution_in_thread,
        args=(execution_id, cancel_event, override_args, start_node_key, list(node_keys or [])),
        name=f"dagflow-exec-{execution_id}",
        daemon=True,
    )
    thread.start()
    return True


def _dispatch_embedded_execution_after_handoff(
    execution_id: int,
    *,
    handoff_delay_seconds: float = 0.0,
    observer_handoff_timeout_seconds: float = 0.0,
) -> None:
    delay = max(0.0, float(handoff_delay_seconds or 0.0))
    if delay > 0:
        time.sleep(delay)
    observer_timeout = max(0.0, float(observer_handoff_timeout_seconds or 0.0))
    if observer_timeout > 0:
        await_execution_stream_handoff(execution_id, observer_timeout)

    db = SessionLocal()
    try:
        execution = db.get(Execution, int(execution_id))
        if execution is None or execution.status in EXECUTION_TERMINAL_STATUSES:
            return
        payload = _read_dispatch_payload(execution)
        override_args = payload.get("override_args")
        start_node_key = payload.get("start_node_key")
        node_keys = payload.get("node_keys")
        if not isinstance(node_keys, list):
            node_keys = []
    finally:
        db.close()

    _start_embedded_execution_thread(
        int(execution_id),
        override_args=override_args if isinstance(override_args, str) else None,
        start_node_key=start_node_key if isinstance(start_node_key, str) else None,
        node_keys=[str(node_key) for node_key in node_keys],
    )


def dispatch_embedded_execution(
    execution_id: int,
    *,
    handoff_delay_seconds: float = 0.0,
    observer_handoff_timeout_seconds: float = 0.0,
) -> None:
    """Start a persisted local execution after handing its ID to the client.

    A Starlette background task is still part of the HTTP response lifecycle.
    Waiting for the browser's SSE connection inside that task can therefore
    deadlock the handoff: the browser needs the response ID before it can open
    the stream. Any bounded handoff is coordinated in a tiny daemon thread so
    this function returns immediately and the 202 response can finish first.
    """
    if not settings.execution_uses_embedded_dispatcher:
        return
    delay = max(0.0, float(handoff_delay_seconds or 0.0))
    observer_timeout = max(0.0, float(observer_handoff_timeout_seconds or 0.0))
    if delay > 0 or observer_timeout > 0:
        coordinator = threading.Thread(
            target=_dispatch_embedded_execution_after_handoff,
            kwargs={
                "execution_id": int(execution_id),
                "handoff_delay_seconds": delay,
                "observer_handoff_timeout_seconds": observer_timeout,
            },
            name=f"dagflow-dispatch-{execution_id}",
            daemon=True,
        )
        coordinator.start()
        return
    _dispatch_embedded_execution_after_handoff(int(execution_id))


def _resume_approval_after_registry_handoff(execution_id: int) -> None:
    deadline = time.monotonic() + 10.0
    while execution_registry.is_active(execution_id) and time.monotonic() < deadline:
        time.sleep(0.1)
    if not execution_registry.is_active(execution_id):
        resume_paused_approval_execution(execution_id)


def resume_paused_approval_execution(execution_id: int) -> bool:
    """Resume a durable approval-paused execution without creating a new run."""
    db = SessionLocal()
    try:
        execution = db.get(Execution, int(execution_id))
        if execution is None or execution.status != ExecutionStatus.PAUSED:
            return False
        pending_request = db.scalar(
            select(ApprovalRequest.id)
            .where(ApprovalRequest.execution_id == execution.id)
            .where(ApprovalRequest.status == APPROVAL_PENDING)
            .limit(1)
        )
        if pending_request is not None:
            return False
        if execution_registry.is_active(execution.id):
            coordinator = threading.Thread(
                target=_resume_approval_after_registry_handoff,
                args=(int(execution.id),),
                name=f"dagflow-approval-resume-{execution.id}",
                daemon=True,
            )
            coordinator.start()
            return True

        workflow_info = _load_workflow_runtime_info(db, execution.workflow_id)
        if workflow_info is None:
            return False
        graph_nodes, _graph_edges, _version = _load_execution_graph(
            db,
            workflow_info,
            execution.run_config or {},
        )
        graph_keys = {node.node_key for node in graph_nodes}
        remaining_keys = [
            key for key in db.scalars(
                select(NodeExecution.node_key)
                .where(NodeExecution.execution_id == execution.id)
                .where(NodeExecution.status.notin_(tuple(NODE_TERMINAL_STATUSES)))
            ).all()
            if key in graph_keys
        ]
        super_node_key = (execution.run_config or {}).get("_dagflow_super_node_key")
        if isinstance(super_node_key, str) and super_node_key:
            remaining_keys.append(super_node_key)
        try:
            ensure_workflow_node_locks_for_execution(
                db,
                workflow_id=execution.workflow_id,
                node_keys=remaining_keys,
                execution_id=execution.id,
                trigger=execution.trigger,
                run_id=execution.run_id,
                ttl_seconds=_WORKFLOW_NODE_LOCK_TTL_SECONDS,
            )
        except RuntimeLockConflict:
            # Another run may temporarily own one of the continuation nodes.
            # Keep this execution durably paused; the approval coordinator
            # retries without asking the user to submit the decision again.
            db.rollback()
            return False
        payload = _read_dispatch_payload(execution)
        if not settings.execution_uses_embedded_dispatcher:
            resume_config = dict(execution.run_config or {})
            resume_config[_RESUME_HUMAN_APPROVAL_KEY] = True
            execution.run_config = resume_config
            transition_execution(
                execution,
                ExecutionStatus.PENDING,
                error_message=None,
                finished_at=None,
                now=datetime.utcnow(),
            )
            db.add(
                ExecutionLog(
                    execution_id=execution.id,
                    stream="system",
                    line="[dagflow] Aprobación resuelta; ejecución devuelta a la cola.",
                )
            )
            db.commit()
            return True
        try:
            register_embedded_agent(db, concurrency=_configured_max_concurrent_nodes())
            claim_execution_lease(
                db,
                execution_id=execution.id,
                agent_key=embedded_agent_key(),
                lease_seconds=_WORKFLOW_NODE_LOCK_TTL_SECONDS,
            )
        except Exception:
            db.rollback()
        override_args = payload.get("override_args")
        start_node_key = payload.get("start_node_key")
        node_keys = payload.get("node_keys")
        if not isinstance(node_keys, list):
            node_keys = []
    finally:
        db.close()

    started = _start_embedded_execution_thread(
        int(execution_id),
        override_args=override_args if isinstance(override_args, str) else None,
        start_node_key=start_node_key if isinstance(start_node_key, str) else None,
        node_keys=[str(node_key) for node_key in node_keys],
    )
    return started


def _retry_delay_seconds(node: Node, completed_attempt: int) -> float:
    base_delay = max(0, int(node.retry_delay_seconds or 0))
    multiplier = max(1.0, float(node.retry_backoff_multiplier or 1.0))
    delay = base_delay * (multiplier ** max(0, completed_attempt - 1))

    max_delay = max(0, int(node.retry_max_delay_seconds or 0))
    if max_delay > 0:
        delay = min(delay, max_delay)

    jitter = max(0, int(node.retry_jitter_seconds or 0))
    if jitter > 0 and delay > 0:
        delay += random.uniform(0, jitter)
    return max(0.0, delay)


def _wait_for_retry(cancel_event, delay_seconds: float) -> bool:
    """Return True when cancellation is detected while waiting."""
    if delay_seconds <= 0:
        return cancel_event.is_set()
    deadline = time.monotonic() + delay_seconds
    while time.monotonic() < deadline:
        if cancel_event.is_set():
            return True
        time.sleep(min(0.5, max(0.0, deadline - time.monotonic())))
    return cancel_event.is_set()


def _elapsed_seconds(started_at: Optional[datetime], finished_at: Optional[datetime] = None) -> float:
    if not started_at:
        return 0.0
    end = finished_at or datetime.utcnow()
    return max(0.0, (end - started_at).total_seconds())


def _coerce_progress_percent(value: Any) -> Optional[int]:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(number):
        return None
    return max(0, min(100, int(round(number))))


def _expected_node_seconds(node: Any) -> float:
    timeout = float(getattr(node, "timeout_seconds", 0) or 0)
    if timeout > 0:
        return max(10.0, min(timeout, 900.0))
    sla = float(getattr(node, "sla_seconds", 0) or 0)
    if sla > 0:
        return max(10.0, min(sla, 900.0))
    node_type = coerce_node_type(getattr(node, "type", None))
    if node_type == NodeType.WAIT:
        config = getattr(node, "config", None) or {}
        try:
            seconds = float(config.get("seconds", 0) or 0)
        except (TypeError, ValueError):
            seconds = 0.0
        if seconds > 0:
            return max(1.0, min(seconds, 900.0))
    defaults = {
        NodeType.ATLAS_GENERATOR_YAML: 300.0,
        NodeType.RUN_CDP_JOB: 420.0,
        NodeType.HARBOR: 300.0,
        NodeType.SPARKY: 300.0,
        NodeType.QUERY_LZ: 120.0,
        NodeType.TABLE_INGESTION_STATS: 180.0,
        NodeType.DATA_QUALITY_LZ: 600.0,
        NodeType.PYTHON_PROJECT: 180.0,
        NodeType.PYTHON_SCRIPT: 90.0,
        NodeType.SHELL_COMMAND: 90.0,
    }
    if isinstance(node_type, NodeType) and node_type in defaults:
        return defaults[node_type]
    if node_type_value(node_type).startswith("etl_"):
        return 45.0
    return 60.0


def _progress_heartbeat_loop(
    *,
    execution_id: int,
    node_key: str,
    node: Any,
    stop_event: threading.Event,
) -> None:
    expected_seconds = max(1.0, _expected_node_seconds(node))
    started_monotonic = time.monotonic()

    while not stop_event.wait(_PROGRESS_HEARTBEAT_INTERVAL_SECONDS):
        elapsed = max(0.0, time.monotonic() - started_monotonic)
        estimated = int((elapsed / expected_seconds) * _PROGRESS_HEARTBEAT_MAX_PERCENT)
        estimated = max(1, min(_PROGRESS_HEARTBEAT_MAX_PERCENT, estimated))

        db = SessionLocal()
        try:
            row = db.scalar(
                select(NodeExecution)
                .where(NodeExecution.execution_id == execution_id)
                .where(NodeExecution.node_key == node_key)
            )
            if row is None:
                return
            if row.status in NODE_TERMINAL_STATUSES:
                return
            if row.status != ExecutionStatus.RUNNING:
                continue
            current = max(0, min(100, int(row.progress_percent or 0)))
            next_progress = max(current, estimated)
            if next_progress <= current or next_progress >= 100:
                continue
            update_node_execution_progress(row, next_progress)
            db.commit()
            if current == 0 or next_progress >= current + 5:
                _log_node_runtime_event(
                    execution_id,
                    node_key=node_key,
                    status=ExecutionStatus.RUNNING,
                    node_run_id=int(row.id),
                    progress_percent=next_progress,
                )
        except SQLAlchemyError:
            db.rollback()
        finally:
            db.close()


def _start_progress_heartbeat(
    *,
    execution_id: int,
    node_key: str,
    node: Any,
    stop_event: threading.Event,
) -> threading.Thread:
    thread = threading.Thread(
        target=_progress_heartbeat_loop,
        kwargs={
            "execution_id": execution_id,
            "node_key": node_key,
            "node": node,
            "stop_event": stop_event,
        },
        name=f"dagflow-progress-{execution_id}-{node_key}",
        daemon=True,
    )
    thread.start()
    return thread


# --------------------------------------------------------------------------- #
# Public API
# --------------------------------------------------------------------------- #
def trigger_workflow_run(
    db: Session,
    workflow_id: int,
    *,
    trigger: str = "manual",
    schedule_id: Optional[int] = None,
    override_args: Optional[str] = None,
    start_node_key: Optional[str] = None,
    node_keys: Optional[Sequence[str]] = None,
    run_id: Optional[str] = None,
    logical_date: Optional[datetime] = None,
    run_config: Optional[Mapping[str, Any]] = None,
    workflow_version_id: Optional[int] = None,
    server_local_resources_allowed: bool = True,
    parent_execution_id: Optional[int] = None,
    root_execution_id: Optional[int] = None,
    recovery_attempt: int = 0,
    defer_embedded_dispatch: bool = False,
    super_node_key: Optional[str] = None,
    internal_target_node_key: Optional[str] = None,
    development_actor_id: Optional[int] = None,
) -> Execution:
    """Create an Execution and dispatch it asynchronously. Returns the row immediately."""
    workflow_info = _load_workflow_runtime_info(db, workflow_id)
    if not workflow_info:
        raise ValueError(f"Workflow id={workflow_id} not found")

    from ..services.development_nodes import active_development_nodes, development_graph_error

    if workflow_info.development_mode and (
        development_actor_id is None or development_actor_id != workflow_info.owner_id
        or schedule_id is not None or not active_development_nodes(db, development_actor_id)
    ):
        raise ValueError("Ejecuta el flujo de prueba desde tu consola con su nodo de desarrollo habilitado.")

    if not workflow_info.is_active:
        raise ValueError(f"Workflow '{workflow_info.name}' is paused (is_active=False)")

    if int(recovery_attempt or 0) < 0:
        raise ValueError("recovery_attempt cannot be negative")
    if parent_execution_id is not None:
        parent_execution = db.get(Execution, int(parent_execution_id))
        if parent_execution is None or int(parent_execution.workflow_id) != int(workflow_id):
            raise ValueError("parent_execution_id does not belong to this workflow")
    if root_execution_id is not None:
        root_execution = db.get(Execution, int(root_execution_id))
        if root_execution is None or int(root_execution.workflow_id) != int(workflow_id):
            raise ValueError("root_execution_id does not belong to this workflow")

    incoming_run_config = dict(run_config or {})
    # Recovery can copy the source configuration, but a new execution has
    # no approval checkpoint to resume.
    incoming_run_config.pop(_RESUME_HUMAN_APPROVAL_KEY, None)
    internal_run = super_node_key is not None or internal_target_node_key is not None
    if internal_run:
        if not super_node_key or not internal_target_node_key or start_node_key or node_keys:
            raise ValueError("Selecciona un Super nodo y un único nodo interno para ejecutar.")
        if workflow_version_id is not None or incoming_run_config.get("workflow_version_id") is not None:
            raise ValueError("Para ejecutar un nodo interno utiliza el diseño guardado del flujo.")
        trigger = "manual_partial"
        incoming_run_config.pop(_EXECUTION_GRAPH_SNAPSHOT_KEY, None)
        incoming_run_config.update({
            "dagflow_scope": "run_until_super_node_child",
            "target_node_key": internal_target_node_key,
            "dagflow_skip_successful_target": False,
            "_dagflow_super_node_key": super_node_key,
        })
    if not internal_run and _requires_fresh_full_run(
        trigger=trigger,
        schedule_id=schedule_id,
        start_node_key=start_node_key,
        node_keys=node_keys,
    ):
        incoming_run_config.update(
            {
                "dagflow_fresh_full_run": True,
                "dagflow_force_rerun_successful": True,
                "dagflow_freeze_successful_upstream": False,
                "dagflow_disable_etl_cache_reuse": True,
            }
        )
    effective_version_id = workflow_version_id or incoming_run_config.get("workflow_version_id")
    workflow_version: WorkflowVersion | None = None
    if effective_version_id not in (None, ""):
        try:
            version_id = int(effective_version_id)
        except (TypeError, ValueError) as exc:
            raise ValueError(f"Invalid workflow_version_id: {effective_version_id}") from exc
        workflow_version = db.get(WorkflowVersion, version_id)
        if not workflow_version or workflow_version.workflow_id != workflow_id:
            raise ValueError(
                f"Workflow version #{version_id} does not belong to workflow #{workflow_id}"
            )
    graph_run_config = dict(incoming_run_config)
    if workflow_version:
        graph_run_config["workflow_version_id"] = workflow_version.id
    preflight_nodes, preflight_edges, _ = _load_execution_graph(db, workflow_info, graph_run_config)
    development_error = development_graph_error(db, workflow_info, preflight_nodes)
    if development_error:
        raise ValueError(development_error)
    if internal_run:
        preflight_nodes, preflight_edges, node_keys = _internal_node_run_graph(
            preflight_nodes, preflight_edges, super_node_key, internal_target_node_key,
        )
    # Validate the graph actually selected for this run, including saved
    # versions. The live draft may have different nodes and parameters.
    preflight_workflow = SimpleNamespace(
        id=workflow_info.id,
        owner_id=workflow_info.owner_id,
        name=workflow_info.name,
        is_active=workflow_info.is_active,
        development_mode=workflow_info.development_mode,
        parameters=_workflow_parameters_for_run_config(db, workflow_info, graph_run_config),
        nodes=preflight_nodes,
        edges=preflight_edges,
    )
    assert_workflow_can_run(
        db,
        preflight_workflow,
        server_local_resources_allowed=server_local_resources_allowed,
        start_node_key=start_node_key,
        requested_node_keys=list(node_keys or []),
    )

    effective_logical_date = logical_date or datetime.utcnow()
    effective_run_id = run_id or _new_run_id(trigger, effective_logical_date)
    effective_run_config = dict(incoming_run_config)
    effective_run_config.setdefault(
        _EXECUTION_GRAPH_SNAPSHOT_KEY,
        {
            "contract": "dagflow.execution_graph_snapshot.v1",
            "nodes": [_runtime_node_payload(node) for node in preflight_nodes],
            "edges": [_runtime_edge_payload(edge) for edge in preflight_edges],
        },
    )
    if "dagflow_source_snapshots" not in effective_run_config:
        source_snapshots = capture_workflow_project_snapshots(db, preflight_nodes)
        if source_snapshots:
            effective_run_config["dagflow_source_snapshots"] = source_snapshots
    effective_run_config[_GRAPH_SIGNATURE_KEY] = _workflow_graph_signature(
        preflight_nodes,
        preflight_edges,
    )
    effective_run_config[_GRAPH_SIGNATURE_VERSION_KEY] = _GRAPH_SIGNATURE_VERSION
    if workflow_version:
        effective_run_config.update(
            {
                "workflow_version_id": workflow_version.id,
                "workflow_version_number": workflow_version.version_number,
                "workflow_version_checksum": workflow_version.checksum,
                "workflow_version_source": workflow_version.source,
            }
        )
    effective_run_config[_DISPATCH_CONFIG_KEY] = _dispatch_payload(
        override_args=override_args,
        start_node_key=start_node_key,
        node_keys=node_keys,
    )

    reserved_scope = _execution_request_node_keys(
        preflight_nodes,
        _graph_edges_with_xcom_dependencies(preflight_nodes, preflight_edges),
        start_node_key=start_node_key,
        requested_node_keys=list(node_keys or []),
        run_config=effective_run_config,
    )
    parent_key = effective_run_config.get("_dagflow_super_node_key")
    if isinstance(parent_key, str) and parent_key:
        reserved_scope.add(parent_key)
    reserved_node_keys = sorted(reserved_scope)
    execution: Execution | None = None
    try:
        # A manual partial run initially reserves its complete dependency
        # scope.  Its worker then freezes reusable ancestors and releases
        # those planning-only locks.  A second branch launched immediately
        # can arrive during that very short planning window; retry only this
        # contract so independent branches are not rejected by timing alone.
        retry_planning_conflict = bool(
            (start_node_key or node_keys)
            and _trigger_kind(trigger) == "manual"
            and _config_bool(
                effective_run_config.get("dagflow_freeze_successful_upstream"),
                True,
            )
            and not _config_bool(
                effective_run_config.get("dagflow_force_rerun_successful"),
                False,
            )
        )
        planning_retry_deadline = time.monotonic() + 1.5
        while True:
            try:
                acquire_workflow_node_locks(
                    db,
                    workflow_id=workflow_id,
                    node_keys=reserved_node_keys,
                    execution_id=None,
                    trigger=trigger,
                    run_id=effective_run_id,
                    ttl_seconds=_WORKFLOW_NODE_LOCK_TTL_SECONDS,
                )
                break
            except RuntimeLockConflict:
                if not retry_planning_conflict or time.monotonic() >= planning_retry_deadline:
                    raise
                time.sleep(0.025)
        execution = Execution(
            workflow_id=workflow_id,
            schedule_id=schedule_id,
            status=ExecutionStatus.PENDING,
            trigger=trigger,
            run_id=effective_run_id,
            logical_date=effective_logical_date,
            run_config={
                **effective_run_config,
                "_dagflow_reserved_node_keys": reserved_node_keys,
            },
            parent_execution_id=int(parent_execution_id) if parent_execution_id is not None else None,
            root_execution_id=int(root_execution_id) if root_execution_id is not None else None,
            recovery_attempt=int(recovery_attempt or 0),
        )
        db.add(execution)
        db.commit()
        db.refresh(execution)
        bind_workflow_node_locks_to_execution(
            db,
            workflow_id=workflow_id,
            node_keys=reserved_node_keys,
            execution_id=execution.id,
        )
    except RuntimeLockConflict as exc:
        raise ExecutionConcurrencyError(str(exc)) from exc
    except Exception:
        db.rollback()
        release_workflow_node_locks(
            db,
            workflow_id=workflow_id,
            node_keys=reserved_node_keys,
        )
        raise

    try:
        create_execution_capsule(db, execution.id)
    except Exception as exc:
        _log_execution_system(
            db,
            execution.id,
            f"[dagflow] Reproducibility capsule deferred: {type(exc).__name__}",
        )

    if settings.execution_uses_embedded_dispatcher:
        try:
            register_embedded_agent(db, concurrency=_configured_max_concurrent_nodes())
            claim_execution_lease(
                db,
                execution_id=execution.id,
                agent_key=embedded_agent_key(),
                lease_seconds=_WORKFLOW_NODE_LOCK_TTL_SECONDS,
            )
        except Exception as exc:
            db.rollback()
            _log_execution_system(
                db,
                execution.id,
                f"[dagflow] Control-plane lease unavailable; local execution continues: {type(exc).__name__}",
            )
        if not defer_embedded_dispatch:
            _start_embedded_execution_thread(
                execution.id,
                override_args=override_args,
                start_node_key=start_node_key,
                node_keys=list(node_keys or []),
            )
    else:
        _log_execution_system(
            db,
            execution.id,
            "[dagflow] Execution queued. Waiting for an external Dagflow worker.",
        )
    return execution


def cancel_execution(execution_id: int) -> bool:
    cancelled_in_process = execution_registry.cancel(execution_id)
    interrupted_odbc_operations = odbc_runner.cancel_execution_operations(execution_id)
    db = SessionLocal()
    try:
        execution = db.get(Execution, execution_id)
        if not execution:
            return cancelled_in_process

        if execution.status in EXECUTION_TERMINAL_STATUSES:
            return cancelled_in_process

        config = dict(execution.run_config or {})
        config[_CANCEL_REQUESTED_KEY] = True
        execution.run_config = config

        now = datetime.utcnow()
        # The public run state can become CANCELLED immediately, but a worker
        # may still be unwinding a subprocess or an ODBC call. Keep its node
        # reservations and lease until its finalizer has actually completed.
        # The registry covers embedded runs; the durable lease covers workers
        # in another process. An orphan with neither owner can be cleaned now.
        lease = db.scalar(select(ExecutionLease).where(ExecutionLease.execution_id == execution_id))
        worker_still_owns_resources = cancelled_in_process or bool(
            lease and lease.status == "active" and lease.expires_at > now
        )
        was_pending = execution.status in {ExecutionStatus.PENDING, ExecutionStatus.QUEUED}
        transition_execution(
            execution,
            ExecutionStatus.CANCELLED,
            allow_same=True,
            now=now,
        )

        node_executions = db.scalars(
            select(NodeExecution)
            .where(NodeExecution.execution_id == execution_id)
            .where(
                NodeExecution.status.in_(
                    [
                        ExecutionStatus.PENDING,
                        ExecutionStatus.QUEUED,
                        ExecutionStatus.RUNNING,
                        ExecutionStatus.PAUSED,
                    ]
                )
            )
        ).all()
        for node_execution in node_executions:
            transition_node_execution(
                node_execution,
                ExecutionStatus.CANCELLED,
                allow_same=True,
                return_code=node_execution.return_code or 130,
                now=now,
            )
        approval_requests = db.scalars(
            select(ApprovalRequest)
            .where(ApprovalRequest.execution_id == execution_id)
            .where(ApprovalRequest.status == APPROVAL_PENDING)
        ).all()
        for approval_request in approval_requests:
            approval_request.status = "cancelled"
            approval_request.decided_at = now
            approval_request.decided_by_name = "Dagflow (cancelación)"
            approval_request.decision_comment = "La ejecución fue cancelada."
            approval_request.updated_at = now

        message = (
            "[dagflow] Execution cancelled before a worker started it."
            if was_pending
            else "[dagflow] Cancellation requested. Dagflow marked this execution as cancelled and is stopping running work."
        )
        db.add(ExecutionLog(execution_id=execution_id, node_key=None, stream="system", line=message))
        if interrupted_odbc_operations:
            db.add(
                ExecutionLog(
                    execution_id=execution_id,
                    node_key=None,
                    stream="system",
                    line=(
                        "[dagflow] Cancellation signal sent to "
                        f"{interrupted_odbc_operations} active ODBC operation(s)."
                    ),
                )
            )
        db.commit()
        if not worker_still_owns_resources:
            release_workflow_node_instance_lock(db, execution_id=execution_id)
            release_workflow_node_locks(db, execution_id=execution_id)
            try:
                finalize_execution_capsule(db, execution_id)
                release_execution_lease(db, execution_id=execution_id, reason="execution cancelled")
            except Exception:
                pass
        return True
    finally:
        db.close()


def retry_execution(
    db: Session,
    execution_id: int,
    *,
    server_local_resources_allowed: bool = True,
    development_actor_id: Optional[int] = None,
) -> Execution:
    """Create a new Execution that re-runs the same workflow."""
    original = db.get(Execution, execution_id)
    if not original:
        raise ValueError(f"Execution id={execution_id} not found")
    return trigger_workflow_run(
        db,
        original.workflow_id,
        trigger=f"retry_of_{execution_id}",
        logical_date=original.logical_date,
        run_config={**(original.run_config or {}), "retry_of_execution_id": execution_id},
        server_local_resources_allowed=server_local_resources_allowed,
        development_actor_id=development_actor_id,
    )


class _DbBackedCancelEvent:
    """Cancellation event that also sees requests written by another process."""

    __slots__ = ("_execution_id", "_event", "_last_check")

    def __init__(self, execution_id: int, event: threading.Event) -> None:
        self._execution_id = execution_id
        self._event = event
        self._last_check = 0.0

    def is_set(self) -> bool:
        if self._event.is_set():
            return True

        now = time.monotonic()
        if now - self._last_check < 0.75:
            return False
        self._last_check = now

        db = SessionLocal()
        try:
            execution = db.get(Execution, self._execution_id)
            if not execution:
                return False
            config = dict(execution.run_config or {})
            if config.get(_CANCEL_REQUESTED_KEY) or execution.status == ExecutionStatus.CANCELLED:
                self._event.set()
                return True
            return False
        except Exception:
            return self._event.is_set()
        finally:
            db.close()


# --------------------------------------------------------------------------- #
# Thread entry point
# --------------------------------------------------------------------------- #
def _run_execution_in_thread(
    execution_id: int,
    cancel_event: threading.Event,
    override_args: Optional[str],
    start_node_key: Optional[str],
    node_keys: Sequence[str],
) -> None:
    """Entry point of the orchestrator thread. Owns its own DB session."""
    db = SessionLocal()
    db_backed_cancel_event = _DbBackedCancelEvent(execution_id, cancel_event)
    try:
        _run_execution(
            db,
            execution_id,
            db_backed_cancel_event,
            override_args,
            start_node_key,
            node_keys,
        )
    except Exception:
        try:
            ex = db.get(Execution, execution_id)
            if ex:
                if cancel_event.is_set() or ex.status == ExecutionStatus.CANCELLED:
                    transition_execution(
                        ex,
                        ExecutionStatus.CANCELLED,
                        allow_same=True,
                        now=datetime.utcnow(),
                    )
                else:
                    if ex.status in {ExecutionStatus.PENDING, ExecutionStatus.QUEUED}:
                        transition_execution(
                            ex,
                            ExecutionStatus.RUNNING,
                            now=datetime.utcnow(),
                        )
                    transition_execution(
                        ex,
                        ExecutionStatus.FAILED,
                        error_message=traceback.format_exc(),
                        now=datetime.utcnow(),
                    )
                db.commit()
        except (InvalidExecutionTransition, Exception):
            pass
    finally:
        try:
            db.expire_all()
            current_execution = db.get(Execution, execution_id)
            paused_for_approval = bool(
                current_execution and current_execution.status == ExecutionStatus.PAUSED
            )
        except Exception:
            paused_for_approval = False
        if not paused_for_approval:
            try:
                finalize_execution_capsule(db, execution_id)
            except Exception:
                pass
        try:
            release_execution_lease(db, execution_id=execution_id, reason="execution finished")
        except Exception:
            pass
        try:
            release_workflow_node_instance_lock(db, execution_id=execution_id)
        except Exception:
            pass
        try:
            release_workflow_node_locks(db, execution_id=execution_id)
        except Exception:
            pass
        if not paused_for_approval:
            try:
                # Covers every early-return and orchestration exception. The
                # service is idempotent, so the normal terminal path may already
                # have handled this execution.
                from ..services.failed_execution_recovery import handle_terminal_execution

                handle_terminal_execution(db, execution_id)
            except Exception:
                pass
        # Registry ownership is the completion barrier for embedded runs. Keep
        # the execution active until every DB-backed finalizer has released its
        # session; terminal DB status alone only describes the workflow outcome.
        try:
            db.close()
        finally:
            execution_registry.unregister(execution_id)


# --------------------------------------------------------------------------- #
# Worker
# --------------------------------------------------------------------------- #
def _execute_node_in_worker(
    workflow_id: int,
    execution_id: int,
    node_payload: Mapping[str, Any],
    override_args: Optional[str],
    cancel_event,
    email_outcome: str | None = None,
    node_invocation_scope: str = "",
    inherited_retry_attempt: int = 1,
) -> Tuple[str, ExecutionStatus, Optional[str]]:
    """Run a single node from a worker thread.

    Owns its own DB session so concurrent commits never share state with the
    orchestrator's session. Returns (node_key, terminal_status, error_message).
    """
    db = SessionLocal()
    node = None
    instance_lock_acquired = False
    try:
        node = _runtime_node_from_payload(node_payload, workflow_id)
        if not node.node_key:
            return ("?", ExecutionStatus.FAILED, "node payload missing node_key")

        ne = db.scalar(
            select(NodeExecution)
            .where(NodeExecution.execution_id == execution_id)
            .where(NodeExecution.node_key == node.node_key)
        )
        if not ne:
            ne = NodeExecution(
                execution_id=execution_id,
                node_key=node.node_key,
                node_name=node.name or node.node_key,
                status=ExecutionStatus.PENDING,
                sla_seconds=0,
                deadline_seconds=0,
                sla_missed=False,
                deadline_missed=False,
            )
            db.add(ne)
            db.commit()
            db.refresh(ne)
            _write_execution_log_safe(
                execution_id,
                node_key=node.node_key,
                stream="system",
                line="[dagflow] repaired missing node execution state before running node",
            )

        execution_row = db.get(Execution, execution_id)
        try:
            ensure_workflow_node_lock_for_execution(
                db,
                workflow_id=workflow_id,
                node_key=node.node_key,
                execution_id=execution_id,
                trigger=str(getattr(execution_row, "trigger", "") or "worker"),
                run_id=str(getattr(execution_row, "run_id", "") or f"execution-{execution_id}"),
                ttl_seconds=_WORKFLOW_NODE_LOCK_TTL_SECONDS,
            )
            acquire_workflow_node_instance_lock(
                db,
                workflow_id=workflow_id,
                node_key=node.node_key,
                execution_id=execution_id,
                trigger=str(getattr(execution_row, "trigger", "") or "worker"),
                run_id=str(getattr(execution_row, "run_id", "") or f"execution-{execution_id}"),
                ttl_seconds=_WORKFLOW_NODE_LOCK_TTL_SECONDS,
            )
            instance_lock_acquired = True
        except RuntimeLockConflict as exc:
            message = str(exc)
            now = datetime.utcnow()
            try:
                if ne.status != ExecutionStatus.RUNNING:
                    transition_node_execution(
                        ne,
                        ExecutionStatus.RUNNING,
                        allow_same=True,
                        started_at=ne.started_at or now,
                        now=now,
                    )
                transition_node_execution(
                    ne,
                    ExecutionStatus.FAILED,
                    allow_same=True,
                    started_at=ne.started_at or now,
                    finished_at=now,
                    return_code=409,
                    error_message=message,
                    progress_percent=max(int(ne.progress_percent or 0), 5),
                    now=now,
                )
            except InvalidNodeExecutionTransition:
                # Preserve a terminal state written concurrently.
                db.rollback()
                return (node.node_key, ne.status, message)
            db.add(
                ExecutionLog(
                    execution_id=execution_id,
                    node_key=node.node_key,
                    stream="stderr",
                    line=f"[dagflow] node concurrency rejected: {message}",
                )
            )
            upsert_node_xcom(
                db,
                execution_id=execution_id,
                node_key=node.node_key,
                key="status",
                value=ExecutionStatus.FAILED.value,
            )
            upsert_node_xcom(
                db,
                execution_id=execution_id,
                node_key=node.node_key,
                key="concurrency_rejected",
                value=True,
            )
            db.commit()
            _log_node_runtime_event(
                execution_id,
                node_key=node.node_key,
                status=ExecutionStatus.FAILED,
                node_run_id=int(ne.id),
                progress_percent=ne.progress_percent,
                message=message,
            )
            return (node.node_key, ExecutionStatus.FAILED, message)

        # Keep process output as close as possible to a real terminal. The
        # execution row already stores node_key, so the UI can still filter by
        # node without mutating every stdout/stderr line.
        captured_xcom: Dict[str, Any] = {}

        def log(stream: str, line: str) -> None:
            parsed_xcom = parse_xcom_stdout_line(line) if stream == "stdout" else None
            if parsed_xcom:
                key, value = parsed_xcom
                captured_xcom[key] = value
                if key == "quality_progress" and isinstance(value, dict):
                    try:
                        completed, total = int(value["completed"]), int(value["total"])
                        if 0 <= completed <= total and total > 0:
                            update_node_execution_progress(ne, min(99, completed * 95 // total))
                            upsert_node_xcom(db, execution_id=execution_id, node_key=node.node_key, key=key, value=value)
                            db.commit()
                    except (KeyError, TypeError, ValueError):
                        pass
                    return
                if key == "progress":
                    progress = _coerce_progress_percent(value)
                    if progress is not None:
                        update_node_execution_progress(ne, progress)
                        try:
                            db.commit()
                            _log_node_runtime_event(
                                execution_id,
                                node_key=node.node_key,
                                status=ExecutionStatus.RUNNING,
                                node_run_id=int(ne.id),
                                progress_percent=ne.progress_percent,
                            )
                        except Exception:
                            db.rollback()
                    return
                _write_execution_log_safe(
                    execution_id,
                    node_key=node.node_key,
                    stream="system",
                    line=f"[dagflow] captured XCom output '{key}'",
                )
                return
            _write_execution_log_safe(
                execution_id,
                node_key=node.node_key,
                stream=stream,
                line=line,
            )

        def log_batch(lines: list[tuple[str, str]]) -> None:
            plain_lines: list[tuple[str, str]] = []
            for stream, line in lines:
                if stream == "stdout" and parse_xcom_stdout_line(line):
                    if plain_lines:
                        _write_execution_logs_safe(execution_id, node_key=node.node_key, lines=plain_lines)
                        plain_lines.clear()
                    log(stream, line)
                else:
                    plain_lines.append((stream, line))
            if plain_lines:
                _write_execution_logs_safe(execution_id, node_key=node.node_key, lines=plain_lines)

        resuming_super_node = node.type == NodeType.SUPER_NODE and ne.status == ExecutionStatus.PAUSED
        transition_node_execution(
            ne,
            ExecutionStatus.RUNNING,
            progress_percent=0,
            now=datetime.utcnow(),
        )
        ne.sla_seconds = 0
        ne.deadline_seconds = 0
        ne.sla_missed = False
        ne.deadline_missed = False
        db.commit()
        _log_node_runtime_event(
            execution_id,
            node_key=node.node_key,
            status=ExecutionStatus.RUNNING,
            node_run_id=int(ne.id),
            progress_percent=0,
        )
        yield_first_transition_to_live_observer(execution_id)
        progress_stop_event = threading.Event()
        progress_thread = None if coerce_node_type(node.type) == NodeType.DATA_QUALITY_LZ else _start_progress_heartbeat(
            execution_id=execution_id,
            node_key=node.node_key,
            node=node,
            stop_event=progress_stop_event,
        )
        log(
            "system",
            f"[dagflow] >>> node '{node.name}' ({node_type_value(node.type)}) starting",
        )

        ctx = ExecutionContext(
            db=db,
            workflow_id=workflow_id,
            execution_id=execution_id,
            log=log,
            cancel_event=cancel_event,
            override_args=override_args,
            email_outcome=email_outcome,
            node_invocation_scope=node_invocation_scope,
            resuming_super_node=resuming_super_node,
            log_batch=log_batch if node.type == NodeType.HARBOR else None,
        )

        # ``NodeExecution.attempt`` is a durable, monotonic revision across
        # loop iterations and retries. Keep a local retry counter for policy
        # math; assigning it directly used to collapse iteration 2 back to
        # attempt 1 and could make clients reject the fresh lifecycle.
        durable_attempt_base = max(0, int(ne.attempt or 1) - 1)
        local_attempt = 0
        # Completed children and decisions belong to this invocation. Retry
        # policies on individual children still apply after the approval.
        max_retries = 0 if resuming_super_node else (node.max_retries or 0)
        paused_for_approval = False
        last_error: Optional[str] = None
        return_code: Optional[int] = None
        non_retryable_failure = False
        resource_sampler = NodeResourceSampler()
        resource_metrics: Dict[str, Any] = {}
        resource_sampler.start()

        try:
            while True:
                local_attempt += 1
                ne.attempt = durable_attempt_base + local_attempt
                # A Super Node retry can revisit this body invocation even
                # when it is the worker's first local subprocess attempt.
                ctx.node_retry_attempt = max(local_attempt, inherited_retry_attempt)
                db.commit()
                if max_retries > 0:
                    log(
                        "system",
                        f"[dagflow] attempt {local_attempt}/{max_retries + 1}",
                    )
                try:
                    return_code = execute_node(ctx, node)
                    last_error = None
                except SuperNodeApprovalPending:
                    paused_for_approval = True
                    break
                except Exception as exc:
                    return_code = -1
                    non_retryable_failure = isinstance(exc, (PythonProjectRecoveryBlocked, EmailSubmissionUncertain))
                    last_error = f"{type(exc).__name__}: {exc}"
                    log("stderr", f"[dagflow] {last_error}")

                branch_decision = (
                    coerce_node_type(node.type) == NodeType.BRANCH
                    and return_code in {0, 1}
                    and last_error is None
                )
                sensor_decision = (
                    coerce_node_type(node.type) == NodeType.SENSOR
                    and return_code in {
                        SENSOR_WAITING_RETURN_CODE,
                        SENSOR_DISABLED_RETURN_CODE,
                        SENSOR_BOTH_RETURN_CODE,
                        SENSOR_NO_OUTPUT_RETURN_CODE,
                    }
                    and last_error is None
                )
                if return_code == 0 or branch_decision or sensor_decision:
                    break
                if non_retryable_failure:
                    log(
                        "system",
                        "[dagflow] Reintento bloqueado: verifica Elementos enviados para evitar duplicados."
                        if node.type == NodeType.SEND_EMAIL
                        else "[dagflow] El reintento se detuvo porque no existe un checkpoint interno seguro.",
                    )
                    break
                if local_attempt > max_retries or cancel_event.is_set():
                    break

                delay_seconds = _retry_delay_seconds(node, local_attempt)
                if delay_seconds > 0:
                    log(
                        "system",
                        f"[dagflow] node failed (rc={return_code}), retrying in "
                        f"{delay_seconds:.1f}s (next attempt {local_attempt + 1}/{max_retries + 1})",
                    )
                    if _wait_for_retry(cancel_event, delay_seconds):
                        break
                else:
                    log(
                        "system",
                        f"[dagflow] node failed (rc={return_code}), retrying now "
                        f"(next attempt {local_attempt + 1}/{max_retries + 1})",
                    )
        finally:
            resource_metrics = resource_sampler.stop()
            progress_stop_event.set()
            if progress_thread is not None:
                progress_thread.join(timeout=0.2)

        if paused_for_approval:
            db.refresh(ne)
            if ne.status == ExecutionStatus.CANCELLED:
                return (node.node_key, ne.status, None)
            transition_node_execution(ne, ExecutionStatus.PAUSED)
            db.commit()
            _log_node_runtime_event(
                execution_id,
                node_key=node.node_key,
                status=ExecutionStatus.PAUSED,
                node_run_id=int(ne.id),
                message="Un nodo interno espera aprobación humana.",
            )
            return (node.node_key, ExecutionStatus.PAUSED, None)

        finished_at = datetime.utcnow()
        duration_seconds = _elapsed_seconds(ne.started_at, finished_at)
        ne.finished_at = finished_at
        ne.sla_seconds = 0
        ne.deadline_seconds = 0
        ne.sla_missed = False
        ne.deadline_missed = False
        ne.return_code = return_code
        ne.error_message = last_error

        sensor_waiting = (
            coerce_node_type(node.type) == NodeType.SENSOR
            and return_code == SENSOR_WAITING_RETURN_CODE
        )
        sensor_disabled = (
            coerce_node_type(node.type) == NodeType.SENSOR
            and return_code == SENSOR_DISABLED_RETURN_CODE
        )
        sensor_both = (
            coerce_node_type(node.type) == NodeType.SENSOR
            and return_code == SENSOR_BOTH_RETURN_CODE
        )
        sensor_no_output = (
            coerce_node_type(node.type) == NodeType.SENSOR
            and return_code == SENSOR_NO_OUTPUT_RETURN_CODE
        )
        final_status: ExecutionStatus

        cancelled_return_code = return_code == CANCELLED_RETURN_CODE
        branch_false = (
            coerce_node_type(node.type) == NodeType.BRANCH
            and return_code == 1
            and last_error is None
        )

        if return_code == 0 or sensor_both:
            transition_node_execution(ne, ExecutionStatus.SUCCESS)
            ne.progress_percent = 100
            final_status = ExecutionStatus.SUCCESS
            terminal_log = ("system", f"[dagflow] <<< node '{node.name}' OK (rc={return_code})")
        elif sensor_disabled:
            transition_node_execution(ne, ExecutionStatus.SKIPPED)
            ne.progress_percent = 0
            ne.error_message = "Sensor paused: watcher is disabled for this node."
            final_status = ExecutionStatus.SKIPPED
            terminal_log = ("system", f"[dagflow] <<< node '{node.name}' PAUSED")
        elif sensor_waiting:
            transition_node_execution(ne, ExecutionStatus.SKIPPED)
            ne.progress_percent = 0
            if captured_xcom.get("next_poke_at"):
                ne.error_message = "Sensor waiting: condition not met. Background watcher will retry."
                terminal_log = ("system", f"[dagflow] <<< node '{node.name}' WAITING (condition not met)")
            else:
                ne.error_message = "Sensor completed: FALSE output selected."
                terminal_log = ("system", f"[dagflow] <<< node '{node.name}' FALSE")
            final_status = ExecutionStatus.SKIPPED
        elif sensor_no_output:
            transition_node_execution(ne, ExecutionStatus.SKIPPED)
            ne.progress_percent = 0
            ne.error_message = "Sensor completed: no enabled output had dates."
            final_status = ExecutionStatus.SKIPPED
            terminal_log = ("system", f"[dagflow] <<< node '{node.name}' NO OUTPUT")
        elif cancel_event.is_set() or cancelled_return_code:
            transition_node_execution(ne, ExecutionStatus.CANCELLED, allow_same=True)
            final_status = ExecutionStatus.CANCELLED
            ne.return_code = CANCELLED_RETURN_CODE
            ne.error_message = ne.error_message or "Node execution was cancelled."
            terminal_log = ("system", f"[dagflow] <<< node '{node.name}' CANCELLED")
        else:
            transition_node_execution(ne, ExecutionStatus.FAILED)
            ne.progress_percent = max(int(ne.progress_percent or 0), 5)
            final_status = ExecutionStatus.FAILED
            if not last_error and not branch_false:
                timeout_seconds = int(getattr(node, "timeout_seconds", 0) or 0)
                if return_code == 124 and coerce_node_type(node.type) == NodeType.QUERY_LZ:
                    query_timeout_seconds = _query_lz_timeout_seconds(node.config or {})
                    if query_timeout_seconds:
                        last_error = (
                            "Query LZ se canceló automáticamente al alcanzar "
                            f"{query_timeout_seconds // 60} minuto(s)."
                        )
                    else:
                        last_error = "Query LZ terminó por timeout del motor ODBC."
                elif return_code == 124 and timeout_seconds > 0:
                    last_error = f"Node timed out after {timeout_seconds}s."
                else:
                    last_error = f"Node failed with return code {return_code}."
                ne.error_message = last_error
            if branch_false:
                ne.error_message = None
                terminal_log = ("system", f"[dagflow] <<< branch '{node.name}' FALSE (rc=1)")
            else:
                terminal_log = ("stderr", f"[dagflow] <<< node '{node.name}' FAILED (rc={return_code})")

        outputs = dict(captured_xcom)
        if return_code is not None:
            outputs.setdefault("return_code", return_code)
        outputs.setdefault("status", ne.status.value)
        outputs.setdefault("attempt", ne.attempt)
        outputs.setdefault("duration_seconds", round(duration_seconds, 3))
        for resource_key, resource_value in resource_metrics.items():
            if resource_value is not None:
                outputs.setdefault(resource_key, resource_value)
        for output_key, output_value in outputs.items():
            upsert_node_xcom(
                db,
                execution_id=execution_id,
                node_key=node.node_key,
                key=output_key,
                value=output_value,
            )
        dataset_log: str | None = None
        if final_status == ExecutionStatus.SUCCESS:
            try:
                handle = persist_dataset_handle(
                    db,
                    execution_id=execution_id,
                    node_key=node.node_key,
                    outputs=outputs,
                )
                if handle:
                    dataset_log = (
                        "[dagflow] dataset handle v1 registered "
                        f"({handle.get('format')}, {handle.get('size_bytes') or 0} bytes)"
                    )
            except Exception as exc:
                dataset_log = f"[dagflow] dataset metadata unavailable: {type(exc).__name__}"
        # The logger owns a separate session. Commit XComs and dataset metadata
        # first so SQLite does not wait on this session's own write lock.
        db.commit()
        log(*terminal_log)
        if dataset_log:
            log("system", dataset_log)
        if resource_metrics:
            log(
                "system",
                "[dagflow] recursos nodo: "
                f"rss_peak={_compact_resource_bytes(resource_metrics.get('resource_peak_rss_bytes'))} "
                f"cpu_avg={resource_metrics.get('resource_cpu_percent_avg') or 0}% "
                f"cpu_s={resource_metrics.get('resource_cpu_seconds') or 0}s",
            )
        _log_node_runtime_event(
            execution_id,
            node_key=node.node_key,
            status=final_status,
            node_run_id=int(ne.id),
            progress_percent=ne.progress_percent,
            message=last_error,
        )
        return (node.node_key, ne.status, last_error)
    except Exception:
        # Last-resort: try to mark failure on the row before bubbling up
        tb = traceback.format_exc()
        try:
            ne = db.scalar(
                select(NodeExecution)
                .where(NodeExecution.execution_id == execution_id)
                .where(NodeExecution.node_key == (node.node_key if node else None))
            )
            if ne:
                try:
                    transition_node_execution(
                        ne,
                        ExecutionStatus.FAILED,
                        allow_same=True,
                        error_message=tb,
                        progress_percent=max(int(ne.progress_percent or 0), 5),
                        finished_at=datetime.utcnow(),
                    )
                except InvalidNodeExecutionTransition:
                    # A concurrent terminal transition won the race. Never
                    # overwrite that durable result from this fallback path.
                    db.rollback()
                    return (node.node_key if node else "?", ne.status, tb)
                if node:
                    ne.sla_seconds = 0
                    ne.deadline_seconds = 0
                    ne.sla_missed = False
                    ne.deadline_missed = False
                db.commit()
                if node:
                    _log_node_runtime_event(
                        execution_id,
                        node_key=node.node_key,
                        status=ExecutionStatus.FAILED,
                        node_run_id=int(ne.id),
                        progress_percent=ne.progress_percent,
                        message=tb,
                    )
        except Exception:
            pass
        return (node.node_key if node else "?", ExecutionStatus.FAILED, tb)
    finally:
        if instance_lock_acquired and node is not None:
            try:
                release_workflow_node_instance_lock(
                    db,
                    execution_id=execution_id,
                    node_key=node.node_key,
                )
            except Exception:
                pass
        db.close()


# --------------------------------------------------------------------------- #
# Orchestrator
# --------------------------------------------------------------------------- #
def _request_human_approval(db: Session, workflow: Any, node: Any, ne: NodeExecution) -> None:
    """Commit the request and its paused node state in the same transaction."""
    execution_id = ne.execution_id
    parameters = _workflow_parameters_for_execution(db, workflow, execution_id)
    config = resolve_workflow_parameters(dict(node.config or {}), parameters)
    if workflow.owner_id is not None:
        config = resolve_variables(config, db=db, owner_id=workflow.owner_id, parameters=parameters)
    if contains_xcom_reference(config):
        config = resolve_xcom_references(config, db=db, execution_id=execution_id, workflow_id=workflow.id)

    request = create_approval_request(
        db,
        execution_id=execution_id,
        node=SimpleNamespace(node_key=node.node_key, name=node.name, config=config),
    )
    now = datetime.utcnow()
    if ne.status != ExecutionStatus.RUNNING:
        transition_node_execution(ne, ExecutionStatus.RUNNING, now=now)
    transition_node_execution(
        ne,
        ExecutionStatus.PAUSED,
        progress_percent=50,
        error_message=None,
        finished_at=None,
        now=now,
    )
    db.add(ExecutionLog(
        execution_id=execution_id,
        node_key=node.node_key,
        stream="system",
        line=f"[dagflow] Aprobación humana solicitada (request #{request.id}).",
    ))
    db.commit()
    _log_node_runtime_event(
        execution_id,
        node_key=node.node_key,
        status=ExecutionStatus.PAUSED,
        node_run_id=int(ne.id),
        progress_percent=50,
        message="Esperando aprobación humana.",
    )


def _run_execution(
    db: Session,
    execution_id: int,
    cancel_event: threading.Event,
    override_args: Optional[str],
    start_node_key: Optional[str],
    requested_node_keys: Sequence[str],
) -> None:
    execution = db.get(Execution, execution_id)
    if not execution:
        return
    dispatch_config = dict(execution.run_config or {})
    resume_from_queue = _config_bool(dispatch_config.get(_RESUME_HUMAN_APPROVAL_KEY), False)
    resuming_human_approval = execution.status == ExecutionStatus.PAUSED or resume_from_queue
    if _RESUME_HUMAN_APPROVAL_KEY in dispatch_config:
        dispatch_config.pop(_RESUME_HUMAN_APPROVAL_KEY)
        execution.run_config = dispatch_config

    def _release_reserved_locks() -> None:
        release_workflow_node_instance_lock(db, execution_id=execution_id)
        release_workflow_node_locks(db, execution_id=execution_id)

    if cancel_event.is_set():
        transition_execution(execution, ExecutionStatus.CANCELLED, now=datetime.utcnow())
        db.add(
            ExecutionLog(
                execution_id=execution_id,
                stream="system",
                line="[dagflow] Execution cancelled before orchestration started.",
            )
        )
        db.commit()
        _release_reserved_locks()
        return

    # Claim the canonical lifecycle before loading or validating runtime
    # resources. Any subsequent preflight error is RUNNING -> FAILED.
    transition_execution(
        execution,
        ExecutionStatus.RUNNING,
        allow_same=execution.status == ExecutionStatus.RUNNING,
        error_message=None,
        finished_at=None,
        now=datetime.utcnow(),
    )
    db.commit()

    workflow = _load_workflow_runtime_info(db, execution.workflow_id)
    if not workflow:
        transition_execution(
            execution,
            ExecutionStatus.FAILED,
            error_message=f"Workflow id={execution.workflow_id} not found.",
            now=datetime.utcnow(),
        )
        db.commit()
        _release_reserved_locks()
        return

    def sys_log(line: str, node_key: Optional[str] = None) -> None:
        db.add(
            ExecutionLog(
                execution_id=execution_id,
                node_key=node_key,
                stream="system",
                line=line,
            )
        )
        db.commit()

    sys_log(
        (
            f"[dagflow] Resuming workflow '{workflow.name}' after human approval "
            f"(execution #{execution_id})"
            if resuming_human_approval
            else f"[dagflow] Starting workflow '{workflow.name}' (execution #{execution_id})"
        )
    )

    try:
        nodes, edges, workflow_version = _load_execution_graph(db, workflow, execution.run_config or {})
    except ValueError as exc:
        sys_log(f"[dagflow] {exc}")
        transition_execution(
            execution,
            ExecutionStatus.FAILED,
            error_message=str(exc),
            now=datetime.utcnow(),
        )
        db.commit()
        _release_reserved_locks()
        return
    resumed_node_status = {
        key: status
        for key, status in db.execute(
            select(NodeExecution.node_key, NodeExecution.status)
            .where(NodeExecution.execution_id == execution_id)
        ).all()
    } if resuming_human_approval else {}
    original_node_count = len(nodes)
    edges = _graph_edges_with_xcom_dependencies(nodes, edges)
    if workflow_version:
        sys_log(
            "[dagflow] Using frozen workflow release "
            f"v{workflow_version.version_number} "
            f"({workflow_version.source}, checksum={workflow_version.checksum[:12]})"
        )

    if not nodes:
        sys_log("[dagflow] Workflow has no nodes - nothing to do.")
        transition_execution(execution, ExecutionStatus.SUCCESS, now=datetime.utcnow())
        db.commit()
        _release_reserved_locks()
        return

    execution_kind = _trigger_kind(execution.trigger)
    run_config = execution.run_config or {}
    raw_recovery_source_execution_id = run_config.get("dagflow_recovery_source_execution_id")
    try:
        recovery_source_execution_id = (
            int(raw_recovery_source_execution_id)
            if raw_recovery_source_execution_id not in (None, "")
            else None
        )
    except (TypeError, ValueError):
        recovery_source_execution_id = None
    recovery_scope = str(run_config.get("dagflow_scope") or "").strip()
    source_pinned_recovery = bool(
        recovery_source_execution_id is not None
        and recovery_scope in {"recovery_exact", "recovery_current"}
    )
    raw_required_reuse_node_keys = run_config.get("dagflow_recovery_reuse_node_keys") or []
    if isinstance(raw_required_reuse_node_keys, str):
        raw_required_reuse_node_keys = [raw_required_reuse_node_keys]
    required_reuse_node_keys: Set[str] = (
        {
            str(key).strip()
            for key in raw_required_reuse_node_keys
            if str(key).strip()
        }
        if source_pinned_recovery and isinstance(raw_required_reuse_node_keys, Sequence)
        else set()
    )
    fresh_full_run = _requires_fresh_full_run(
        trigger=execution.trigger,
        schedule_id=execution.schedule_id,
        start_node_key=start_node_key,
        node_keys=requested_node_keys,
    )
    disable_etl_cache_reuse = _config_bool(
        run_config.get("dagflow_disable_etl_cache_reuse"),
        execution_kind == "sensor" or fresh_full_run,
    )
    if fresh_full_run:
        disable_etl_cache_reuse = True
        if not resuming_human_approval:
            sys_log("[dagflow] Fresh full run: all nodes start pending and historical cache reuse is disabled.")
    frozen_upstream_node_keys: Set[str] = set()
    required_artifact_rerun_node_keys: Set[str] = set()
    graph_node_by_key = {node.node_key: node for node in nodes}
    node_by_key = graph_node_by_key
    node_keys = {node.node_key for node in nodes}
    allowed: Set[str] = set(node_keys)
    freeze_candidate_node_keys: Set[str] = set()

    if start_node_key or requested_node_keys:
        if start_node_key and start_node_key not in node_keys:
            sys_log(f"[dagflow] Partial run start node '{start_node_key}' not found.")
            transition_execution(
                execution,
                ExecutionStatus.FAILED,
                error_message=f"Node '{start_node_key}' not found.",
                now=datetime.utcnow(),
            )
            db.commit()
            _release_reserved_locks()
            return

        if requested_node_keys:
            allowed = {key for key in requested_node_keys if key in node_keys}
        else:
            children: Dict[str, List[str]] = {}
            for edge in _edges_without_loop_back_edges(nodes, edges):
                children.setdefault(edge.source_node_key, []).append(edge.target_node_key)
            allowed = set()
            stack = [start_node_key] if start_node_key else []
            while stack:
                key = stack.pop()
                if key in allowed:
                    continue
                allowed.add(key)
                stack.extend(children.get(key, []))

        allowed = _expand_run_until_scope_with_branch_alternatives(
            nodes,
            edges,
            allowed,
            run_config=run_config,
        )
        allowed = _expand_scope_with_xcom_dependencies(nodes, allowed)
        if not allowed:
            sys_log("[dagflow] Partial run scope is empty.")
            transition_execution(
                execution,
                ExecutionStatus.FAILED,
                error_message="Partial run scope is empty.",
                now=datetime.utcnow(),
            )
            db.commit()
            _release_reserved_locks()
            return

        target_node_keys: Set[str] = set()
        target_node_key = str(run_config.get("target_node_key") or "").strip()
        if target_node_key:
            target_node_keys.add(target_node_key)
        if str(run_config.get("dagflow_scope") or "").strip() == "run_selected_nodes":
            raw_targets = run_config.get("target_node_keys") or run_config.get("node_keys") or []
            if isinstance(raw_targets, str):
                raw_targets = [raw_targets]
            if isinstance(raw_targets, Sequence):
                target_node_keys.update(str(key).strip() for key in raw_targets if str(key).strip())
        target_node_keys &= allowed
        if not target_node_keys and requested_node_keys:
            target_node_keys.update(str(key).strip() for key in requested_node_keys if str(key).strip() in allowed)
        skip_successful_targets = _config_bool(
            run_config.get(
                "dagflow_skip_successful_selected",
                run_config.get("dagflow_skip_successful_target"),
            ),
            True,
        )
        visible_upstream_node_keys = _visible_upstream_keys_for_scope(nodes, edges, allowed)
        freeze_candidate_node_keys = set(allowed) | visible_upstream_node_keys
        if not skip_successful_targets:
            freeze_candidate_node_keys -= target_node_keys
            freeze_candidate_node_keys |= visible_upstream_node_keys
    else:
        freeze_candidate_node_keys = set(allowed)

    if source_pinned_recovery:
        # The planner is the only authority for source nodes that may be reused.
        # Do not let branch/XCom convenience expansion widen the exact plan:
        # only planned reruns execute and only planned successes are frozen.
        planned_rerun_node_keys = {
            str(key).strip()
            for key in requested_node_keys
            if str(key).strip() in node_keys
        }
        allowed = planned_rerun_node_keys | required_reuse_node_keys
        freeze_candidate_node_keys = set(required_reuse_node_keys)

    required_xcom_keys_by_node: Dict[str, Set[str]] = {}
    for consumer in nodes:
        if consumer.node_key not in allowed:
            continue
        for producer_key, xcom_key in referenced_xcom_refs(consumer.config or {}):
            if producer_key in node_keys and producer_key != consumer.node_key:
                required_xcom_keys_by_node.setdefault(producer_key, set()).add(xcom_key)

    force_rerun_successful = fresh_full_run or _config_bool(
        run_config.get("dagflow_force_rerun_successful"),
        False,
    )
    freeze_successful_upstream = (
        False
        if fresh_full_run
        else _config_bool(run_config.get("dagflow_freeze_successful_upstream"), True)
    )
    if resuming_human_approval:
        # The first dispatch already planned the scope and copied any reused
        # results. Include those rows and keep their outputs pinned to this run.
        allowed = node_keys & resumed_node_status.keys()
    elif (
        (execution_kind == "manual" or source_pinned_recovery)
        and freeze_successful_upstream
        and not force_rerun_successful
        and freeze_candidate_node_keys
    ):
        frozen_sources: Dict[str, int] = {}
        try:
            freeze_order = [
                node.node_key
                for node in topological_order(
                    [node for node in nodes if node.node_key in freeze_candidate_node_keys],
                    [
                        edge
                        for edge in edges
                        if edge.source_node_key in freeze_candidate_node_keys
                        and edge.target_node_key in freeze_candidate_node_keys
                    ],
                )
            ]
        except ValueError:
            freeze_order = sorted(freeze_candidate_node_keys)
        for node_key in freeze_order:
            node = node_by_key.get(node_key)
            if node is None:
                continue
            scoped_parent_keys = [
                edge.source_node_key
                for edge in edges
                if edge.target_node_key == node_key and edge.source_node_key in allowed
            ]
            if not source_pinned_recovery and any(
                parent_key not in frozen_upstream_node_keys for parent_key in scoped_parent_keys
            ):
                continue
            source_execution_id = _freeze_successful_upstream_node(
                db,
                workflow=workflow,
                execution_id=execution_id,
                node=node,
                source_execution_id=recovery_source_execution_id if source_pinned_recovery else None,
                required_xcom_keys=required_xcom_keys_by_node.get(node_key),
            )
            if source_execution_id is not None:
                frozen_upstream_node_keys.add(node_key)
                frozen_sources[node_key] = source_execution_id
            elif required_xcom_keys_by_node.get(node_key) and not source_pinned_recovery:
                # A selected downstream node needs an output that the previous
                # successful run did not retain. Re-run the producer instead
                # of starting the consumer with a guaranteed missing XCom.
                allowed.add(node_key)
                required_artifact_rerun_node_keys.add(node_key)
        if frozen_upstream_node_keys:
            db.commit()
            # Frozen nodes are historical inputs, not work owned by this
            # execution.  Keeping their planning locks until the whole run
            # finishes falsely serializes independent branches that reuse the
            # same successful ancestor.  Release only this execution's locks;
            # scheduled nodes remain exclusively reserved below.
            release_workflow_node_locks(
                db,
                workflow_id=workflow.id,
                execution_id=execution_id,
                node_keys=sorted(frozen_upstream_node_keys),
            )
            sys_log(
                "[dagflow] Frozen already-successful node(s): "
                + ", ".join(
                    f"{node_key}#{frozen_sources[node_key]}"
                    for node_key in sorted(frozen_upstream_node_keys)
                )
            )
    if source_pinned_recovery and not resuming_human_approval:
        missing_reuse_node_keys = required_reuse_node_keys - frozen_upstream_node_keys
        if missing_reuse_node_keys:
            message = (
                "Recovery blocked: successful source node(s) could not be reused from "
                f"execution #{recovery_source_execution_id}: "
                + ", ".join(sorted(missing_reuse_node_keys))
            )
            sys_log(f"[dagflow] {message}")
            transition_execution(
                execution,
                ExecutionStatus.FAILED,
                error_message=message,
                now=datetime.utcnow(),
            )
            db.commit()
            _release_reserved_locks()
            return
    historical_reuse_node_keys: Set[str] = (
        set(freeze_candidate_node_keys) - frozen_upstream_node_keys
        if (
            not source_pinned_recovery
            and not resuming_human_approval
            and execution_kind == "manual"
            and freeze_successful_upstream
            and not force_rerun_successful
        )
        else set()
    )

    if start_node_key or requested_node_keys or frozen_upstream_node_keys:
        scheduled_allowed = allowed - frozen_upstream_node_keys
        nodes = [node for node in nodes if node.node_key in scheduled_allowed]
        edges = [
            edge for edge in edges
            if edge.target_node_key in scheduled_allowed
            and (edge.source_node_key in scheduled_allowed or edge.source_node_key in frozen_upstream_node_keys)
        ]
        if start_node_key or requested_node_keys:
            sys_log(
                f"[dagflow] Partial run scope: {len(nodes)}/{original_node_count} node(s) "
                f"starting at '{start_node_key or ','.join(requested_node_keys)}'"
            )
        else:
            sys_log(
                f"[dagflow] Incremental manual run scope: {len(nodes)}/{original_node_count} node(s) need execution"
            )

    scheduled_keys = {
        node.node_key
        for node in nodes
        if resumed_node_status.get(node.node_key) not in NODE_TERMINAL_STATUSES
    }
    super_node_key = run_config.get("_dagflow_super_node_key")
    if isinstance(super_node_key, str) and super_node_key:
        scheduled_keys.add(super_node_key)
    try:
        ensure_workflow_node_locks_for_execution(
            db,
            workflow_id=workflow.id,
            node_keys=sorted(scheduled_keys),
            execution_id=execution_id,
            trigger=execution.trigger,
            run_id=execution.run_id or f"execution-{execution_id}",
            ttl_seconds=_WORKFLOW_NODE_LOCK_TTL_SECONDS,
        )
    except RuntimeLockConflict as exc:
        message = str(exc)
        sys_log(f"[dagflow] Execution rejected by node concurrency guard: {message}")
        transition_execution(
            execution,
            ExecutionStatus.FAILED,
            error_message=message,
            now=datetime.utcnow(),
        )
        db.commit()
        _release_reserved_locks()
        return

    loop_regions = _find_loop_regions(nodes, edges)
    loop_region_by_start = _loop_region_by_start(loop_regions)
    loop_managed_keys = _loop_managed_keys(loop_regions)
    scheduler_nodes = [node for node in nodes if node.node_key not in loop_managed_keys]
    scheduler_edges = _scheduler_edges_for_loop_regions(nodes, edges, loop_regions)
    if loop_regions:
        sys_log(
            "[dagflow] Loop regions: "
            + ", ".join(
                f"{region.start_key}->{region.end_key} ({len(region.body_keys)} node(s))"
                for region in loop_regions
            )
        )

    # Validate DAG shape and keep a deterministic scheduling order.
    try:
        order = topological_order(scheduler_nodes, scheduler_edges)
    except ValueError as exc:
        db.add(
            ExecutionLog(
                execution_id=execution_id,
                stream="stderr",
                line=f"[dagflow] {exc}",
            )
        )
        transition_execution(
            execution,
            ExecutionStatus.FAILED,
            error_message=str(exc),
            now=datetime.utcnow(),
        )
        db.commit()
        _release_reserved_locks()
        return

    node_by_key = {node.node_key: node for node in nodes}
    scheduler_node_by_key = {node.node_key: node for node in scheduler_nodes}
    order_index = {node.node_key: index for index, node in enumerate(order)}

    # Pre-create NodeExecution rows so SSE / UI can paint the structure immediately.
    # Frozen upstream nodes may already have rows in this execution; keep those and
    # create only the scheduled rows that do not exist yet.
    node_exec_by_key: Dict[str, int] = {
        row.node_key: int(row.id)
        for row in db.scalars(
            select(NodeExecution).where(NodeExecution.execution_id == execution_id)
        ).all()
    }
    for n in nodes:
        if n.node_key in node_exec_by_key:
            continue
        ne = NodeExecution(
            execution_id=execution_id,
            node_key=n.node_key,
            node_name=n.name,
            status=ExecutionStatus.PENDING,
            sla_seconds=0,
            deadline_seconds=0,
            sla_missed=False,
            deadline_missed=False,
        )
        db.add(ne)
        db.flush()
        node_exec_by_key[n.node_key] = int(ne.id)
    db.commit()

    frozen_node_executions = (
        {
            row.node_key: row
            for row in db.scalars(
                select(NodeExecution)
                .where(NodeExecution.execution_id == execution_id)
                .where(NodeExecution.node_key.in_(frozen_upstream_node_keys))
            ).all()
        }
        if frozen_upstream_node_keys
        else {}
    )
    current_node_executions = {
        row.node_key: row
        for row in db.scalars(
            select(NodeExecution).where(NodeExecution.execution_id == execution_id)
        ).all()
    }
    parent_status: Dict[str, ExecutionStatus] = {
        node_key: frozen_node_executions[node_key].status
        if node_key in frozen_node_executions
        else ExecutionStatus.SUCCESS
        for node_key in frozen_upstream_node_keys
    }
    parent_return_codes: Dict[str, int | None] = {
        node_key: frozen_node_executions[node_key].return_code
        if node_key in frozen_node_executions
        else 0
        for node_key in frozen_upstream_node_keys
    }
    if resuming_human_approval:
        for node_key, row in current_node_executions.items():
            if node_key not in scheduler_node_by_key or row.status not in NODE_TERMINAL_STATUSES:
                continue
            parent_status[node_key] = row.status
            parent_return_codes[node_key] = row.return_code
    parent_node_types = {
        node_key: node.type
        for node_key, node in graph_node_by_key.items()
        if node_key in scheduler_node_by_key or node_key in frozen_upstream_node_keys
    }
    parent_node_configs = {
        node_key: dict(node.config or {})
        for node_key, node in graph_node_by_key.items()
        if node_key in scheduler_node_by_key or node_key in frozen_upstream_node_keys
    }
    any_failure = any(
        row.status == ExecutionStatus.FAILED
        and coerce_node_type(scheduler_node_by_key[node_key].type)
        not in {NodeType.BRANCH, NodeType.HUMAN_APPROVAL}
        for node_key, row in current_node_executions.items()
        if node_key in scheduler_node_by_key
    ) if resuming_human_approval else False
    forced_node_keys = (
        _forced_node_keys_for_run_config(execution.run_config or {})
        | required_artifact_rerun_node_keys
    )
    node_concurrency_limit = _configured_max_concurrent_nodes()
    max_workers = max(1, min(len(scheduler_nodes) or 1, node_concurrency_limit))
    sys_log(
        f"[dagflow] Plan: {len(nodes)} node(s), {len(edges)} edge(s), "
        f"scheduled={len(scheduler_nodes)} node(s), "
        f"node_concurrency_limit={node_concurrency_limit}, "
        f"max_workers={max_workers}"
    )

    def _mark_node_terminal(
        node: Node,
        status: ExecutionStatus,
        line: str,
        *,
        return_code: Optional[int] = None,
    ) -> None:
        ne = _get_node_execution(db, node_exec_by_key, node.node_key)
        if ne:
            now = datetime.utcnow()
            if status in {ExecutionStatus.SUCCESS, ExecutionStatus.FAILED} and ne.status != ExecutionStatus.RUNNING:
                transition_node_execution(
                    ne,
                    ExecutionStatus.RUNNING,
                    allow_same=True,
                    started_at=ne.started_at or now,
                    now=now,
                )
            transition_node_execution(ne, status, allow_same=True)
            ne.finished_at = ne.finished_at or datetime.utcnow()
            if return_code is not None:
                ne.return_code = return_code
            ne.progress_percent = 100 if status in {ExecutionStatus.SUCCESS, ExecutionStatus.SKIPPED} else ne.progress_percent
        parent_status[node.node_key] = status
        if return_code is not None:
            parent_return_codes[node.node_key] = return_code
        region = loop_region_by_start.get(node.node_key)
        if region and status != ExecutionStatus.SUCCESS:
            parent_status[region.end_key] = status
            if return_code is not None:
                parent_return_codes[region.end_key] = return_code
            for managed_key in region.managed_keys:
                managed_ne = _get_node_execution(db, node_exec_by_key, managed_key)
                if managed_ne and managed_ne.status == ExecutionStatus.PENDING:
                    transition_node_execution(managed_ne, status)
                    managed_ne.started_at = managed_ne.started_at or datetime.utcnow()
                    managed_ne.finished_at = datetime.utcnow()
                    if return_code is not None:
                        managed_ne.return_code = return_code
        db.commit()
        _log_node_runtime_event(
            execution_id,
            node_key=node.node_key,
            status=status,
            node_run_id=int(ne.id) if ne else None,
            progress_percent=ne.progress_percent if ne else None,
            message=line,
        )
        sys_log(line, node.node_key)

    def _dependency_status_for_worker_result(node: Node, status: ExecutionStatus) -> ExecutionStatus:
        if (
            execution_kind == "manual"
            and status == ExecutionStatus.SKIPPED
            and _is_paused_sensor_node(node)
        ):
            return ExecutionStatus.SUCCESS
        return status

    def _parents_are_terminal(node_key: str) -> bool:
        parents = [parent for parent, _condition in parents_of(node_key, scheduler_edges)]
        return all(parent in parent_status for parent in parents if parent in scheduler_node_by_key)

    pending: Set[str] = {
        node.node_key
        for node in scheduler_nodes
        if node.node_key not in parent_status
        and (
            resumed_node_status.get(node.node_key) != ExecutionStatus.PAUSED
            or node.type == NodeType.SUPER_NODE
        )
    }
    futures: Dict[Future, Node] = {}
    suspended_super_node = False
    approval_node_keys = {
        node.node_key
        for node in scheduler_nodes
        if coerce_node_type(node.type) == NodeType.HUMAN_APPROVAL
    }

    def _refresh_resolved_approval_nodes() -> None:
        unresolved_keys = approval_node_keys - set(parent_status)
        if not unresolved_keys:
            return
        db.expire_all()
        rows = db.scalars(
            select(NodeExecution)
            .where(NodeExecution.execution_id == execution_id)
            .where(NodeExecution.node_key.in_(unresolved_keys))
            .where(NodeExecution.status.in_(tuple(NODE_TERMINAL_STATUSES)))
        ).all()
        for row in rows:
            parent_status[row.node_key] = row.status
            parent_return_codes[row.node_key] = row.return_code
            sys_log(
                f"[dagflow] aprobación '{row.node_name}' resuelta; liberando su ruta correspondiente",
                row.node_key,
            )

    def _record_worker_result(node: Node, key: str, status: ExecutionStatus, error_message: Optional[str]) -> None:
        nonlocal any_failure
        dependency_status = _dependency_status_for_worker_result(node, status)
        parent_status[key] = dependency_status
        completed_node_execution = _get_node_execution(db, node_exec_by_key, key)
        parent_return_codes[key] = (
            completed_node_execution.return_code
            if completed_node_execution is not None
            else None
        )
        if dependency_status != status:
            sys_log(
                f"[dagflow] paused sensor '{node.name}' skipped in manual run; downstream dependencies released",
                key,
            )
        sensor_false = (
            coerce_node_type(node.type) == NodeType.SENSOR
            and status == ExecutionStatus.SKIPPED
            and parent_return_codes.get(key) == SENSOR_WAITING_RETURN_CODE
        )
        sensor_both = (
            coerce_node_type(node.type) == NodeType.SENSOR
            and status == ExecutionStatus.SUCCESS
            and parent_return_codes.get(key) == SENSOR_BOTH_RETURN_CODE
        )
        branch_false = (
            coerce_node_type(node.type) == NodeType.BRANCH
            and status == ExecutionStatus.FAILED
            and not error_message
        )
        if sensor_both:
            sys_log(
                f"[dagflow] sensor '{node.name}' habilitó simultáneamente las rutas TRUE y FALSE",
                key,
            )
        elif sensor_false:
            sys_log(
                f"[dagflow] sensor '{node.name}' evaluated FALSE; routing through FALSE edges",
                key,
            )
        elif status == ExecutionStatus.FAILED and branch_false:
            sys_log(
                f"[dagflow] branch '{node.name}' evaluated FALSE; routing through on_failure edges",
                key,
            )
        elif status == ExecutionStatus.FAILED:
            any_failure = True

    def _commit_worker_terminal_state(
        node: Node,
        key: str,
        status: ExecutionStatus,
        error_message: Optional[str],
    ) -> None:
        if status not in NODE_TERMINAL_STATUSES:
            return
        ne = _get_node_execution(db, node_exec_by_key, key)
        if not ne or ne.status in NODE_TERMINAL_STATUSES:
            return
        now = datetime.utcnow()
        # A worker result can arrive without the worker having persisted its
        # start (process crash, remote agent, or test double). Repair the
        # missing edge through the state engine; never jump pending -> result.
        if ne.status != ExecutionStatus.RUNNING:
            transition_node_execution(
                ne,
                ExecutionStatus.RUNNING,
                allow_same=True,
                started_at=ne.started_at or now,
                now=now,
            )
        transition_node_execution(ne, status, allow_same=True)
        ne.started_at = ne.started_at or now
        ne.finished_at = ne.finished_at or now
        ne.error_message = ne.error_message or error_message
        if ne.return_code is None:
            if status in {ExecutionStatus.SUCCESS, ExecutionStatus.SKIPPED}:
                ne.return_code = 0
            elif status == ExecutionStatus.CANCELLED:
                ne.return_code = 130
            else:
                ne.return_code = 1
        if status in {ExecutionStatus.SUCCESS, ExecutionStatus.SKIPPED}:
            ne.progress_percent = 100
        elif ne.progress_percent is None:
            ne.progress_percent = 0
        db.commit()
        _log_node_runtime_event(
            execution_id,
            node_key=key,
            status=status,
            node_run_id=int(ne.id),
            progress_percent=ne.progress_percent,
            message=error_message or f"Node '{node.name}' finalized before downstream release.",
        )

    with ThreadPoolExecutor(
        max_workers=max_workers,
        thread_name_prefix=f"dagflow-exec-{execution_id}",
    ) as pool:
        while pending or futures:
            _refresh_resolved_approval_nodes()
            if cancel_event.is_set():
                for key in sorted(pending, key=lambda item: order_index.get(item, 999999)):
                    node = node_by_key[key]
                    _mark_node_terminal(
                        node,
                        ExecutionStatus.CANCELLED,
                        f"[dagflow] node '{node.name}' cancelled before it became runnable",
                        return_code=130,
                    )
                pending.clear()
                if not futures:
                    break

            submitted_or_skipped = False
            capacity = max_workers - len(futures)
            if capacity > 0 and not cancel_event.is_set():
                for node in sorted(
                    (node_by_key[key] for key in pending),
                    key=lambda item: order_index.get(item.node_key, 999999),
                ):
                    if capacity <= 0:
                        break
                    if not _parents_are_terminal(node.node_key):
                        continue
                    if not should_node_run(
                        node.node_key,
                        scheduler_edges,
                        parent_status,
                        parent_return_codes=parent_return_codes,
                        parent_node_types=parent_node_types,
                        parent_node_configs=parent_node_configs,
                        node_type=node.type,
                        node_config=node.config or {},
                    ):
                        pending.remove(node.node_key)
                        if coerce_node_type(node.type) == NodeType.BRANCH and parents_of(node.node_key, scheduler_edges):
                            _mark_node_terminal(
                                node,
                                ExecutionStatus.FAILED,
                                f"[dagflow] branch '{node.name}' evaluated FALSE from direct parent states",
                                return_code=1,
                            )
                        else:
                            _mark_node_terminal(
                                node,
                                ExecutionStatus.SKIPPED,
                                f"[dagflow] node '{node.name}' skipped (no satisfied direct parent edges)",
                            )
                        submitted_or_skipped = True
                        continue
                    pending.remove(node.node_key)
                    if coerce_node_type(node.type) == NodeType.HUMAN_APPROVAL:
                        ne = _get_node_execution(db, node_exec_by_key, node.node_key)
                        if ne is None:
                            any_failure = True
                            sys_log(
                                f"[dagflow] approval node '{node.name}' has no execution row",
                                node.node_key,
                            )
                            submitted_or_skipped = True
                            continue
                        _request_human_approval(db, workflow, node, ne)
                        submitted_or_skipped = True
                        continue
                    region = loop_region_by_start.get(node.node_key)
                    if region:
                        args = (
                            workflow.id,
                            execution_id,
                            region,
                            # The scoped edge list can still reference a frozen upstream
                            # producer. Keep its node metadata available to the loop
                            # shape validator so a legitimate dataset input is not
                            # mistaken for an undeclared external connection.
                            [_runtime_node_payload(graph_node) for graph_node in graph_node_by_key.values()],
                            [_runtime_edge_payload(graph_edge) for graph_edge in edges],
                            dict(node_exec_by_key),
                            override_args,
                            cancel_event,
                            set(forced_node_keys),
                            disable_etl_cache_reuse,
                        )
                        futures[pool.submit(_run_loop_region_in_worker, *args)] = node
                        capacity -= 1
                        submitted_or_skipped = True
                        continue
                    ne = _get_node_execution(db, node_exec_by_key, node.node_key)
                    if (
                        node.node_key in historical_reuse_node_keys
                        and node.node_key not in forced_node_keys
                        and ne
                        and _safe_reuse_successful_node_if_available(
                            db,
                            workflow=workflow,
                            execution_id=execution_id,
                            node=node,
                            node_execution=ne,
                            log=sys_log,
                        )
                    ):
                        parent_status[node.node_key] = ExecutionStatus.SUCCESS
                        parent_return_codes[node.node_key] = 0
                        submitted_or_skipped = True
                        continue
                    if (
                        not disable_etl_cache_reuse
                        and not resuming_human_approval
                        and node.node_key not in forced_node_keys
                        and ne
                        and _safe_reuse_etl_cache_if_available(
                            db,
                            workflow=workflow,
                            execution_id=execution_id,
                            node=node,
                            node_execution=ne,
                            log=sys_log,
                        )
                    ):
                        parent_status[node.node_key] = ExecutionStatus.SUCCESS
                        parent_return_codes[node.node_key] = 0
                        submitted_or_skipped = True
                        continue
                    args = (
                        workflow.id,
                        execution_id,
                        _runtime_node_payload(node),
                        override_args,
                        cancel_event,
                    )
                    continuing_node = ne is not None and ne.status == ExecutionStatus.PAUSED
                    if ne and not continuing_node:
                        ne.queued_at = datetime.utcnow()
                    db.add(
                        ExecutionLog(
                            execution_id=execution_id,
                            node_key=node.node_key,
                            stream="system",
                            line=f"[dagflow] node '{node.name}' became runnable after direct parents completed",
                        )
                    )
                    db.commit()
                    if not continuing_node:
                        _log_node_runtime_event(
                            execution_id,
                            node_key=node.node_key,
                            status=ExecutionStatus.PENDING,
                            node_run_id=int(ne.id) if ne else None,
                            progress_percent=0,
                        )
                    email_kwargs = {}
                    if coerce_node_type(node.type) == NodeType.SEND_EMAIL and uses_result_messages(node.config or {}):
                        email_kwargs["email_outcome"] = email_result_for_node(
                            node.node_key, edges, parent_status, parent_return_codes,
                            parent_node_types, parent_node_configs,
                        )
                    fut = pool.submit(_execute_node_in_worker, *args, **email_kwargs)
                    futures[fut] = node
                    capacity -= 1
                    submitted_or_skipped = True

            if not futures:
                if pending and not submitted_or_skipped:
                    pending_approval = db.scalar(
                        select(ApprovalRequest.id)
                        .where(ApprovalRequest.execution_id == execution_id)
                        .where(ApprovalRequest.status == APPROVAL_PENDING)
                        .limit(1)
                    )
                    if suspended_super_node or pending_approval is not None:
                        break
                    unresolved = ", ".join(
                        node_by_key[key].name
                        for key in sorted(pending, key=lambda item: order_index.get(item, 999999))
                    )
                    any_failure = True
                    execution.error_message = f"Unresolved dependency state for: {unresolved}"
                    sys_log(f"[dagflow] unresolved dependency state: {unresolved}")
                    for key in list(pending):
                        node = node_by_key[key]
                        _mark_node_terminal(
                            node,
                            ExecutionStatus.CANCELLED,
                            f"[dagflow] node '{node.name}' cancelled due to unresolved dependency state",
                            return_code=130,
                        )
                        pending.remove(key)
                continue

            done, _pending_futures = wait(
                futures.keys(),
                timeout=0.25,
                return_when=FIRST_COMPLETED,
            )
            if not done:
                continue
            for fut in done:
                node = futures.pop(fut)
                try:
                    key, status, _err = fut.result()
                except Exception as exc:
                    key = node.node_key
                    status = ExecutionStatus.FAILED
                    _err = f"{type(exc).__name__}: {exc}"
                    sys_log(
                        f"[dagflow] worker raised: {type(exc).__name__}: {exc}",
                        key,
                    )
                db.expire_all()
                if status == ExecutionStatus.PAUSED:
                    suspended_super_node = True
                    continue
                _commit_worker_terminal_state(node, key, status, _err)
                _record_worker_result(node, key, status, _err)

            # Refresh ORM cache so subsequent reads see the worker's writes.
            db.expire_all()

    pending_approval = db.scalar(
        select(ApprovalRequest.id)
        .where(ApprovalRequest.execution_id == execution_id)
        .where(ApprovalRequest.status == APPROVAL_PENDING)
        .limit(1)
    )
    # A decision can arrive while other workers are still draining. Persist
    # the pause even then, so the coordinator can dispatch the suspended group.
    if (suspended_super_node or pending_approval is not None) and not cancel_event.is_set():
        transition_execution(
            execution,
            ExecutionStatus.PAUSED,
            error_message=None,
            finished_at=None,
            now=datetime.utcnow(),
        )
        db.commit()
        sys_log(
            "[dagflow] Workflow pausado de forma durable mientras espera aprobación humana; "
            "los workers y bloqueos de ejecución fueron liberados."
        )
        _release_reserved_locks()
        return

    remaining_pending_names: List[str] = []
    for n in nodes:
        ne = _get_node_execution(db, node_exec_by_key, n.node_key)
        if ne and ne.status not in NODE_TERMINAL_STATUSES:
            remaining_pending_names.append(n.name)
            now = datetime.utcnow()
            if not cancel_event.is_set() and ne.status != ExecutionStatus.RUNNING:
                transition_node_execution(
                    ne,
                    ExecutionStatus.RUNNING,
                    allow_same=True,
                    started_at=ne.started_at or now,
                    now=now,
                )
            transition_node_execution(
                ne,
                ExecutionStatus.CANCELLED if cancel_event.is_set() else ExecutionStatus.FAILED,
                allow_same=True,
                now=now,
            )
            ne.finished_at = datetime.utcnow()
            ne.return_code = 130 if cancel_event.is_set() else 1
            ne.error_message = (
                "Execution was cancelled before this node reached a terminal state."
                if cancel_event.is_set()
                else "Scheduler finished before this node reached a terminal state."
            )
    if remaining_pending_names:
        db.commit()
        for n in nodes:
            ne = _get_node_execution(db, node_exec_by_key, n.node_key)
            if ne and ne.finished_at and ne.error_message in {
                "Execution was cancelled before this node reached a terminal state.",
                "Scheduler finished before this node reached a terminal state.",
            }:
                _log_node_runtime_event(
                    execution_id,
                    node_key=n.node_key,
                    status=ne.status,
                    node_run_id=int(ne.id),
                    progress_percent=ne.progress_percent,
                    message=ne.error_message,
                )
        sys_log(
            "[dagflow] finalized non-terminal pending node(s): "
            + ", ".join(remaining_pending_names)
        )
        if not cancel_event.is_set():
            any_failure = True

    final_execution_status = (
        ExecutionStatus.CANCELLED
        if cancel_event.is_set()
        else ExecutionStatus.FAILED if any_failure else ExecutionStatus.SUCCESS
    )
    transition_execution(
        execution,
        final_execution_status,
        error_message="One or more nodes failed."
        if final_execution_status == ExecutionStatus.FAILED
        else None,
        now=datetime.utcnow(),
    )
    db.commit()
    sys_log(f"[dagflow] Workflow finished with status: {execution.status.value}")
    _release_reserved_locks()
    recovery_outcome: Optional[str] = None
    try:
        from ..services.failed_execution_recovery import handle_terminal_execution

        recovery_outcome = handle_terminal_execution(db, execution_id)
    except Exception as exc:
        sys_log(
            "[dagflow] Recovery coordinator could not evaluate this run: "
            f"{type(exc).__name__}: {exc}"
        )
    if recovery_outcome == "scheduled":
        sys_log(
            "[dagflow] Failure triggers deferred while exact automatic recovery is pending."
        )
    else:
        _dispatch_workflow_triggers(db, workflow, execution, sys_log)


def _dispatch_workflow_triggers(
    db: Session,
    workflow: Any,
    execution: Execution,
    sys_log,
) -> None:
    if execution.status == ExecutionStatus.SUCCESS:
        matching_statuses = {WorkflowTriggerStatus.SUCCESS, WorkflowTriggerStatus.ALWAYS}
    elif execution.status == ExecutionStatus.FAILED:
        matching_statuses = {WorkflowTriggerStatus.FAILURE, WorkflowTriggerStatus.ALWAYS}
    else:
        matching_statuses = {WorkflowTriggerStatus.ALWAYS}

    triggers = db.scalars(
        select(WorkflowTrigger)
        .where(WorkflowTrigger.source_workflow_id == workflow.id)
        .where(WorkflowTrigger.is_active.is_(True))
        .where(WorkflowTrigger.on_status.in_(matching_statuses))
        .order_by(WorkflowTrigger.id)
    ).all()

    if not triggers:
        return

    for trigger in triggers:
        try:
            target_id = trigger.target_workflow_id
            target = _load_workflow_runtime_info(db, target_id)
            if target and target.owner_id != workflow.owner_id:
                sys_log(
                    f"[dagflow] Trigger #{trigger.id}: skipped target #{target_id} "
                    "because it belongs to another owner"
                )
                continue
            target_name = target.name if target else f"#{target_id}"
            sys_log(
                f"[dagflow] Trigger #{trigger.id}: launching workflow '{target_name}' "
                f"on {trigger.on_status.value}"
            )
            triggered = trigger_workflow_run(
                db,
                target_id,
                trigger=f"workflow_trigger:{workflow.id}",
            )
            sys_log(
                f"[dagflow] Trigger #{trigger.id}: execution #{triggered.id} created"
            )
        except Exception as exc:
            sys_log(
                f"[dagflow] Trigger #{trigger.id} failed: {type(exc).__name__}: {exc}"
            )
