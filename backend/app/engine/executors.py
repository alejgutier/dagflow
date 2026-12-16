"""Per-NodeType executors.

Each executor is a callable `execute(ctx, node) -> int` that returns the
process exit code (0 = success). Anything non-zero is treated as failure.
Executors may also raise exceptions, which the runner converts to FAILED.
"""
from __future__ import annotations

import shlex
import shutil
import subprocess
import sys
import time
import tempfile
import importlib
import hashlib
import html
import json
import math
import os
import re
import urllib.error
import urllib.request
from concurrent.futures import FIRST_COMPLETED, Future, ThreadPoolExecutor, wait
from dataclasses import dataclass
from datetime import datetime, time as datetime_time, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Callable, Mapping, Optional
from zoneinfo import ZoneInfo

from sqlalchemy import select, text
from sqlalchemy.orm import Session, sessionmaker

from ..models.edge import Edge
from ..config import APP_TIME_ZONE, settings
from ..models.execution import Execution, ExecutionLog, ExecutionStatus, NodeExecution, NodeXCom
from ..models.integration_connection import IntegrationConnection, IntegrationProvider
from ..models.node import Node, NodeType, coerce_node_type, node_type_value
from ..models.project import Project
from .project_environment import is_other_venv_path, is_python_launcher, read_requirements, resolve_venv, venv_python
from ..models.workflow import Workflow
from ..services.cml import (
    extract_response_id,
    extract_status,
    get_job_run,
    start_job_run,
    stop_job_run,
    upload_project_file,
)
from ..services.branch_expression import evaluate_branch_expression
from ..services import atlas_yaml as atlas_yaml_service
from ..services import odbc_runner
from ..services import project_orchestrator as project_orchestrator_service
from ..services.secret_resolver import resolve_secret_for_owner
from ..services.python_project_diagnostics import assert_prepared_environment
from ..services.runtime_security import (
    RuntimeSecurityError,
    ensure_email_attachment_allowed,
    ensure_optional_cwd_allowed,
    ensure_path_allowed,
    ensure_script_path_allowed,
    parse_shell_commands,
    resolve_shell_command,
    sanitize_log_line,
    shell_command_is_virtual,
)
from ..services.runtime_locks import (
    acquire_runtime_lock,
    cdp_job_lock_key,
    describe_runtime_lock,
    release_runtime_lock,
)
from dagflow.shell_runtime import interpreter_command, native_shell_result_code, shell_mode

from ..services.shell_execution import prepare_shell_interpreter
from ..services.schedule_conditions import (
    dates_from_impala_table_stats,
    stats_expression_is_predicate,
)
from ..services.table_ingestion_stats import (
    detect_latest_ingestion,
    filter_rows as filter_ingestion_rows,
    freshness_details,
    normalize_table_list,
    report_document as ingestion_report_document,
    rows_as_html_table,
    rows_as_text_table,
    RESULT_LABELS as INGESTION_RESULT_LABELS,
    VALUE_LABELS as INGESTION_VALUE_LABELS,
)
from ..services.report_presentation import write_csv as write_report_csv
from ..services.corporate_identity import (
    ATTACHMENT_SAFE_EMAIL_DOMAINS,
    CorporateIdentityError,
    email_recipients_outside_attachment_safe_domains,
    parse_email_recipients,
)
from .sensor_contract import TABLE_CONDITION, WATCHABLE_SENSOR_TYPES, normalize_sensor_output_mode
from .sensor_table_condition import check_table_condition
from .super_nodes import super_node_children, super_node_edges
from .execution_events import encode_node_event
from .execution_state import (
    NODE_TERMINAL_STATUSES,
    reset_node_execution_attempt,
    transition_node_execution,
    update_node_execution_progress,
)
from ..services.etl_cache import safe_cache_part
from ..services.variable_resolver import (
    VariableResolutionError,
    contains_variable_reference,
    resolve_variables,
    resolve_workflow_parameters,
)
from ..services.workflow_parameters import effective_workflow_parameters, app_timezone
from ..services.python_script_runtime import python_script_command, python_script_runtime
from ..services.project_source_snapshot import (
    PROJECT_SOURCE_SNAPSHOT_XCOM,
    ProjectSourceSnapshotError,
    capture_project_source_snapshot,
)
from ..services.python_operation_recovery import (
    PythonOperationProtocolError,
    PythonProjectRecoveryBlocked,
    assess_python_project_recovery,
    current_attempt_declared,
    finalize_python_operation_attempt,
    mark_python_operation_contract_missing,
    parse_python_operation_line,
    record_python_operation_event,
    recovery_source_for_python_project,
)
from ..services.xcom import (
    XComResolutionError,
    contains_xcom_reference,
    parse_xcom_stdout_line,
    referenced_xcom_node_keys,
    resolve_xcom_references,
    upsert_node_xcom,
)
from . import sparky_runtime
from . import source_manager
from . import external_python
from .embedded_runner import materialize as materialize_embedded_runner
from .execution_policy import (
    query_lz_result_statement_indexes,
    query_lz_statement_is_non_cacheable_result,
    query_lz_statement_is_operational,
    query_lz_statement_returns_rows,
    split_sql_statements,
    validate_query_lz_executable_sql,
)
from .graph import email_result_for_node, should_node_run, topological_order
from .email_messages import email_dependency_config, message_enabled, select_email_message, uses_result_messages
from .microsoft_graph import MicrosoftGraphClient, MicrosoftGraphSubmissionUncertain
from .process_runner import LogBatchFn, run_subprocess
from .sensor_contract import (
    SENSOR_BOTH_RETURN_CODE,
    SENSOR_DISABLED_RETURN_CODE,
    SENSOR_NO_OUTPUT_RETURN_CODE,
    SENSOR_WAITING_RETURN_CODE,
)
from .etl import (
    ETL_CONFIG_HASH_KEY,
    ETL_NODE_TYPES,
    dataframe_cache_output_path,
    etl_report_html_is_usable,
    execute_etl_node,
    materialize_dataframe_cache,
    publish_prepared_dataframe_cache_output,
    prepare_dataframe_cache_output,
    resolve_existing_etl_report_html,
)


LogFn = Callable[[str, str], None]
CANCELLED_RETURN_CODE = 130
ATLAS_GENERATOR_MIN_VERSION = "1.3.1"
ATLAS_GENERATOR_PACKAGE_SPEC = f"atlas-generator=={ATLAS_GENERATOR_MIN_VERSION}"


class SuperNodeApprovalPending(Exception):
    """Return control to the workflow scheduler while a gate is unresolved."""


@dataclass
class ExecutionContext:
    """Mutable context passed through the run."""
    db: Session
    workflow_id: int
    execution_id: int
    log: LogFn                    # writes to ExecutionLog
    cancel_event: object          # threading.Event
    override_args: Optional[str] = None
    email_outcome: str | None = None
    # A lifecycle revision may advance for a fresh loop pass. Recovery uses
    # only retries of the same invocation, never that durable UI counter.
    node_retry_attempt: int = 1
    node_invocation_scope: str = ""
    resuming_super_node: bool = False
    log_batch: Optional[LogBatchFn] = None


def _workflow_runtime_context(ctx: ExecutionContext) -> SimpleNamespace | None:
    row = ctx.db.execute(
        text(
            """
            SELECT id, owner_id, name, parameters
            FROM workflows
            WHERE id = :workflow_id
            """
        ),
        {"workflow_id": ctx.workflow_id},
    ).mappings().first()
    if not row:
        return None
    parameters = row.get("parameters") or {}
    if isinstance(parameters, str):
        try:
            parameters = json.loads(parameters)
        except json.JSONDecodeError:
            parameters = {}
    return SimpleNamespace(
        id=row.get("id"),
        owner_id=row.get("owner_id"),
        name=row.get("name"),
        parameters=parameters if isinstance(parameters, dict) else {},
    )


def _workflow_info_by_id(db: Session, workflow_id: int) -> SimpleNamespace | None:
    row = db.execute(
        text(
            """
            SELECT id, owner_id, name
            FROM workflows
            WHERE id = :workflow_id
            """
        ),
        {"workflow_id": workflow_id},
    ).mappings().first()
    if not row:
        return None
    return SimpleNamespace(
        id=row.get("id"),
        owner_id=row.get("owner_id"),
        name=row.get("name") or f"Workflow #{workflow_id}",
    )


def _runtime_workflow_parameters(ctx: ExecutionContext, workflow: Any | None) -> dict[str, Any]:
    """Merge workflow defaults with execution-scoped overrides.

    Iterated/manual runs can pass values in run_config.dagflow_parameters. Those
    values are intentionally scoped to a single execution and never mutate the
    workflow definition stored in the database.
    """
    parameters = dict(getattr(workflow, "parameters", None) or {})
    execution = ctx.db.get(Execution, ctx.execution_id) if ctx.execution_id else None
    run_config = getattr(execution, "run_config", None) or {}
    overrides = run_config.get("dagflow_parameters")
    if isinstance(overrides, Mapping):
        parameters.update(dict(overrides))
    return parameters


def _runtime_node_config_override(ctx: ExecutionContext, node_key: Optional[str]) -> dict[str, Any]:
    if not ctx.execution_id or not node_key:
        return {}
    execution = ctx.db.get(Execution, ctx.execution_id)
    run_config = getattr(execution, "run_config", None) or {}
    overrides = run_config.get("dagflow_node_config_overrides")
    if not isinstance(overrides, Mapping):
        return {}
    raw_node_override = overrides.get(node_key)
    if not isinstance(raw_node_override, Mapping):
        return {}
    config_override = raw_node_override.get("config")
    return dict(config_override) if isinstance(config_override, Mapping) else {}


def execute_node(ctx: ExecutionContext, node: Node) -> int:
    """Dispatch to the correct executor for a node type."""
    workflow = _workflow_runtime_context(ctx)
    effective_type = coerce_node_type(getattr(node, "type", None))
    if effective_type == NodeType.NEXO:
        from ..services.nexo import execute_nexo

        return execute_nexo(ctx, node)
    if effective_type == NodeType.PARADOX:
        from ..services.paradox import execute_paradox

        return execute_paradox(ctx, node)
    if effective_type == NodeType.MIMIC:
        from ..services.mimic import execute_mimic

        return execute_mimic(ctx, node)
    if effective_type == NodeType.SEMANTIC:
        from ..services.semantic_development import execute_semantic

        return execute_semantic(ctx, node)
    raw_config = node.config or {}
    runtime_config_override = _runtime_node_config_override(ctx, getattr(node, "node_key", None))
    if runtime_config_override:
        raw_config = {**dict(raw_config or {}), **runtime_config_override}
    raw_config_hash = _stable_config_hash(raw_config)
    declared_outputs = None
    if effective_type in {NodeType.PYTHON_PROJECT, NodeType.RUN_CDP_JOB} and "output_tables" in raw_config:
        raw_config = dict(raw_config)
        declared_outputs = raw_config.pop("output_tables")
    if effective_type == NodeType.SEND_EMAIL and uses_result_messages(raw_config):
        outcome = getattr(ctx, "email_outcome", None) or "success"
        if not message_enabled(raw_config, outcome):
            raise RuntimeError(f"Send Email: el mensaje de {outcome} no está habilitado")
        raw_config = select_email_message(raw_config, outcome)
        ctx.log("system", f"[dagflow] Send Email: mensaje de {'éxito' if outcome == 'success' else 'fallo'} seleccionado.")
    elif effective_type == NodeType.SEND_EMAIL:
        raw_config = select_email_message(raw_config, "success")
    # Children resolve their own variables after their outcome is known. In
    # particular, an inactive email template must not be resolved by its parent.
    deferred_children = {}
    if effective_type == NodeType.SUPER_NODE:
        deferred_children = {
            key: value for key, value in raw_config.items()
            if key in {"internal_nodes", "internal_edges", "internal_notes"}
        }
        raw_config = {key: value for key, value in raw_config.items() if key not in deferred_children}
    runtime_parameters = _runtime_workflow_parameters(ctx, workflow) if workflow else {}
    parameterized_config = (
        resolve_workflow_parameters(raw_config, runtime_parameters)
        if workflow
        else raw_config
    )
    if (not workflow or workflow.owner_id is None) and contains_variable_reference(parameterized_config):
        raise RuntimeError("Workflow owner is required to resolve global variables")
    resolved_config = (
        resolve_variables(
            parameterized_config,
            db=ctx.db,
            owner_id=workflow.owner_id,
            parameters=runtime_parameters,
        )
        if workflow and workflow.owner_id is not None
        else parameterized_config
    )
    if effective_type != NodeType.SUPER_NODE:
        if effective_type == NodeType.RUN_CDP_JOB and isinstance(resolved_config, dict):
            # The remote file is Python source. Sensor aliases therefore need
            # Python list literals, while the rest of the node configuration
            # keeps the established CSV interpolation contract.
            script_content = resolved_config.get("job_script_content")
            config_without_script = dict(resolved_config)
            config_without_script.pop("job_script_content", None)
            if contains_xcom_reference(config_without_script):
                config_without_script = resolve_xcom_references(
                    config_without_script,
                    db=ctx.db,
                    execution_id=ctx.execution_id,
                    workflow_id=ctx.workflow_id,
                )
            if isinstance(script_content, str) and contains_xcom_reference(script_content):
                script_content = resolve_xcom_references(
                    script_content,
                    db=ctx.db,
                    execution_id=ctx.execution_id,
                    workflow_id=ctx.workflow_id,
                    sensor_alias_style="python_list",
                )
            resolved_config = {
                **config_without_script,
                "job_script_content": script_content,
            }
        elif contains_xcom_reference(resolved_config):
            resolved_config = resolve_xcom_references(
                resolved_config,
                db=ctx.db,
                execution_id=ctx.execution_id,
                workflow_id=ctx.workflow_id,
            )
    if deferred_children:
        resolved_config = {**resolved_config, **deferred_children}
    if declared_outputs:
        # Capture workflow date parameters at the start. A project can supply
        # its own output names or cutoffs via XCom, available after it finishes.
        resolved_config["output_tables"] = resolve_workflow_parameters(declared_outputs, runtime_parameters)
    if effective_type in ETL_NODE_TYPES:
        resolved_config = {**dict(resolved_config or {}), ETL_CONFIG_HASH_KEY: raw_config_hash}
    resolved_node = SimpleNamespace(
        id=node.id,
        super_node_key=getattr(node, "super_node_key", None),
        workflow_id=node.workflow_id,
        node_key=node.node_key,
        name=node.name,
        type=effective_type,
        config=resolved_config,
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

    if resolved_node.type == NodeType.PYTHON_PROJECT:
        return _execute_python_project(ctx, resolved_node)
    if resolved_node.type == NodeType.PYTHON_SCRIPT:
        return _execute_python_script(ctx, resolved_node)
    if resolved_node.type == NodeType.SHELL_COMMAND:
        return _execute_shell(ctx, resolved_node)
    if resolved_node.type == NodeType.WAIT:
        return _execute_wait(ctx, resolved_node)
    if resolved_node.type == NodeType.HTTP_REQUEST:
        return _execute_http(ctx, resolved_node)
    if resolved_node.type == NodeType.SEND_EMAIL:
        return _execute_send_email(ctx, resolved_node)
    if resolved_node.type == NodeType.SUB_WORKFLOW:
        return _execute_sub_workflow(ctx, resolved_node)
    if resolved_node.type == NodeType.QUERY_LZ:
        return _execute_query_lz(ctx, resolved_node)
    if resolved_node.type == NodeType.HARBOR:
        return _execute_harbor(ctx, resolved_node)
    if resolved_node.type == NodeType.SPARKY:
        return _execute_sparky(ctx, resolved_node)
    if resolved_node.type == NodeType.RUN_CDP_JOB:
        return _execute_run_cdp_job(ctx, resolved_node)
    if resolved_node.type == NodeType.ATLAS_GENERATOR_YAML:
        return _execute_atlas_generator_yaml(ctx, resolved_node)
    if resolved_node.type == NodeType.BRANCH:
        return _execute_branch(ctx, resolved_node)
    if resolved_node.type == NodeType.SENSOR:
        return _execute_sensor(ctx, resolved_node)
    if resolved_node.type == NodeType.SENSOR_CONTROL:
        return _execute_sensor_control(ctx, resolved_node)
    if resolved_node.type == NodeType.FLOW_CONTROL:
        return _execute_flow_control(ctx, resolved_node)
    if resolved_node.type == NodeType.HUMAN_APPROVAL:
        raise RuntimeError("Human approval nodes are orchestrated by the workflow runner")
    if resolved_node.type == NodeType.TABLE_INGESTION_STATS:
        return _execute_table_ingestion_stats(ctx, resolved_node)
    if resolved_node.type == NodeType.DATA_QUALITY_LZ:
        from .data_quality_lz_executor import execute as execute_quality_lz
        return execute_quality_lz(ctx, resolved_node)
    if resolved_node.type == NodeType.SUPER_NODE:
        return _execute_super_node(ctx, resolved_node)
    if resolved_node.type == NodeType.LOOP_START:
        _emit_xcom(ctx, "loop_node", "start")
        ctx.log("system", "[dagflow] loop start is orchestrated by the workflow runner")
        return 0
    if resolved_node.type == NodeType.LOOP_END:
        _emit_xcom(ctx, "loop_node", "end")
        ctx.log("system", "[dagflow] loop end is orchestrated by the workflow runner")
        return 0
    if resolved_node.type in ETL_NODE_TYPES:
        return execute_etl_node(ctx, resolved_node)
    raise RuntimeError(f"Unknown node type: {node_type_value(resolved_node.type)}")


def _stable_config_hash(value: Any) -> str:
    raw = json.dumps(value or {}, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _positive_int(value: Any, default: int, *, minimum: int = 1) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        parsed = default
    return max(minimum, parsed)


def _sensor_enabled(config: Mapping[str, Any]) -> bool:
    return config.get("enabled") is not False


def _sensor_recurrence_mode(config: Mapping[str, Any]) -> str:
    return "once" if str(config.get("recurrence_mode") or "").strip().lower() == "once" else "interval"


def _sensor_control_action(config: Mapping[str, Any]) -> str:
    action = str(config.get("action") or "pause").strip().lower()
    return "resume" if action in {"resume", "activate", "enable", "on"} else "pause"


def _sensor_control_target_keys(config: Mapping[str, Any]) -> set[str]:
    raw = config.get("target_sensor_node_keys") or config.get("sensor_node_keys") or config.get("target_node_keys")
    if isinstance(raw, str):
        values = re.split(r"[\n,;]+", raw)
    elif isinstance(raw, (list, tuple, set)):
        values = list(raw)
    else:
        values = []
    return {str(value).strip() for value in values if str(value).strip()}


def _sensor_control_upstream_sensor_keys(ctx: ExecutionContext, node: Node) -> set[str]:
    edges = ctx.db.scalars(
        select(Edge)
        .where(Edge.workflow_id == ctx.workflow_id)
        .order_by(Edge.id)
    ).all()
    parents: dict[str, list[str]] = {}
    for edge in edges:
        parents.setdefault(edge.target_node_key, []).append(edge.source_node_key)

    upstream: set[str] = set()
    stack = list(parents.get(node.node_key, []))
    while stack:
        key = stack.pop()
        if key in upstream:
            continue
        upstream.add(key)
        stack.extend(parents.get(key, []))

    if not upstream:
        return set()

    sensor_keys = set(
        ctx.db.scalars(
            select(Node.node_key)
            .where(Node.workflow_id == ctx.workflow_id)
            .where(Node.type == NodeType.SENSOR)
            .where(Node.node_key.in_(upstream))
        ).all()
    )
    return sensor_keys


def _sensor_control_timezone(config: Mapping[str, Any]) -> ZoneInfo:
    # Sensor reactivation follows the same immutable scheduling contract as
    # the rest of Dagflow, regardless of stale node config or host timezone.
    return ZoneInfo(APP_TIME_ZONE)


def _sensor_control_resume_at(config: Mapping[str, Any]) -> tuple[str | None, str]:
    policy = str(config.get("resume_policy") or config.get("reactivate_policy") or "manual").strip().lower()
    policy_aliases = {
        "tomorrow": "next_day",
        "tomorrow_at": "next_day",
        "next_business": "next_business_day",
        "business_day": "next_business_day",
        "one_hour": "in_1_hour",
        "four_hours": "in_4_hours",
        "custom_days": "in_x_days",
        "x_days": "in_x_days",
        "week": "in_7_days",
        "next_week": "in_7_days",
    }
    policy = policy_aliases.get(policy, policy)
    should_reactivate = bool(config.get("reactivate")) or policy not in {"", "manual", "none", "false"}
    tz = _sensor_control_timezone(config)
    timezone_name = getattr(tz, "key", "America/Bogota")
    if not should_reactivate:
        return None, timezone_name

    raw_time = str(config.get("reactivate_time") or config.get("resume_time") or "06:00").strip()
    match = re.match(r"^(\d{1,2})(?::(\d{1,2}))?$", raw_time)
    hour = 6
    minute = 0
    if match:
        hour = min(23, max(0, int(match.group(1))))
        minute = min(59, max(0, int(match.group(2) or 0)))
    now = datetime.now(tz)
    if policy == "in_1_hour":
        return (now + timedelta(hours=1)).isoformat(), timezone_name
    if policy == "in_4_hours":
        return (now + timedelta(hours=4)).isoformat(), timezone_name

    if policy == "next_business_day":
        resume_day = now.date() + timedelta(days=1)
        while resume_day.weekday() >= 5:
            resume_day += timedelta(days=1)
    elif policy == "in_x_days":
        try:
            days = int(float(config.get("resume_days") or config.get("reactivate_days") or config.get("days") or 1))
        except (TypeError, ValueError):
            days = 1
        resume_day = now.date() + timedelta(days=min(365, max(1, days)))
    elif policy == "in_7_days":
        resume_day = now.date() + timedelta(days=7)
    else:
        resume_day = now.date() + timedelta(days=1)
    resume_at = datetime.combine(resume_day, datetime_time(hour=hour, minute=minute), tzinfo=tz)
    return resume_at.isoformat(), timezone_name


def _execute_sensor_control(ctx: ExecutionContext, node: Node) -> int:
    config = node.config or {}
    action = _sensor_control_action(config)
    enable_sensors = action == "resume"
    scope = str(config.get("target_scope") or "all").strip().lower()
    target_keys = _sensor_control_target_keys(config)
    upstream_sensor_keys = _sensor_control_upstream_sensor_keys(ctx, node)
    sensors = ctx.db.scalars(
        select(Node)
        .where(Node.workflow_id == ctx.workflow_id)
        .where(Node.type == NodeType.SENSOR)
        .order_by(Node.id)
    ).all()
    if scope in {"selected", "specific", "keys"}:
        allowed_keys = target_keys & upstream_sensor_keys if upstream_sensor_keys else target_keys
        sensors = [sensor for sensor in sensors if sensor.node_key in allowed_keys]
    else:
        sensors = [sensor for sensor in sensors if sensor.node_key in upstream_sensor_keys]

    if not sensors:
        ctx.log(
            "system",
            "[dagflow] Sensor Control no encontró sensores upstream conectados para actualizar.",
        )
        _emit_xcom(ctx, "sensor_control_action", action)
        _emit_xcom(ctx, "sensor_control_count", 0)
        return 0

    resume_at, timezone_name = _sensor_control_resume_at(config)
    affected: list[str] = []
    for sensor in sensors:
        sensor_config = dict(sensor.config or {})
        sensor_config["enabled"] = enable_sensors
        if enable_sensors:
            sensor_config.pop("auto_resume_at", None)
            sensor_config.pop("auto_resume_timezone", None)
        elif resume_at:
            sensor_config["auto_resume_at"] = resume_at
            sensor_config["auto_resume_timezone"] = timezone_name
        else:
            sensor_config.pop("auto_resume_at", None)
            sensor_config.pop("auto_resume_timezone", None)
        sensor.config = sensor_config
        ctx.db.add(sensor)
        affected.append(sensor.node_key)

    ctx.db.commit()
    try:
        from .sensor_watcher import sensor_watcher_manager

        sensor_watcher_manager.sync_workflow(ctx.workflow_id)
    except Exception as exc:
        ctx.log("stderr", f"[dagflow] Sensor Control actualizó sensores pero no pudo sincronizar watchers: {exc}")

    status_label = "reactivados" if enable_sensors else "pausados"
    resume_label = f"; reactivación automática {resume_at}" if resume_at and not enable_sensors else ""
    ctx.log("system", f"[dagflow] Sensor Control: {len(affected)} sensor(es) {status_label}{resume_label}.")
    _emit_xcom(ctx, "sensor_control_action", action)
    _emit_xcom(ctx, "sensor_control_count", len(affected))
    _emit_xcom(ctx, "sensor_control_node_keys", affected)
    if resume_at and not enable_sensors:
        _emit_xcom(ctx, "sensor_control_auto_resume_at", resume_at)
        _emit_xcom(ctx, "sensor_control_auto_resume_timezone", timezone_name)
    return 0


def _execute_flow_control(ctx: ExecutionContext, node: Node) -> int:
    config = node.config or {}
    mode = "split" if str(config.get("mode") or "join").strip().lower() == "split" else "join"
    branch_count = max(2, min(5, _positive_int(config.get("branch_count"), 2)))
    _emit_xcom(ctx, "flow_control_mode", mode)
    _emit_xcom(ctx, "flow_control_branch_count", branch_count)
    ctx.log(
        "system",
        f"[dagflow] Flow Control {mode}: barrera de {branch_count} rama(s) completada.",
    )
    return 0


def _execute_sensor(ctx: ExecutionContext, node: Node) -> int:
    config = node.config or {}
    sensor_type = str(config.get("sensor_type") or "query_lz_ingestion").strip()
    recurrence_mode = _sensor_recurrence_mode(config)
    internal = bool(getattr(node, "super_node_key", None))
    if not internal and node.id is not None and node.id < 0 and ctx.execution_id:
        # Older snapshots of single-child runs predate the scope on each node.
        execution = ctx.db.get(Execution, ctx.execution_id)
        internal = bool(execution and (execution.run_config or {}).get("_dagflow_super_node_key"))
    repeat_here = (
        internal
        and str(config.get("recurrence_mode") or "").strip().lower() == "interval"
        and sensor_type != "recurrence"
    )
    watcher_retry = not internal and recurrence_mode != "once" and sensor_type in WATCHABLE_SENSOR_TYPES
    poke_interval = _positive_int(config.get("poke_interval_seconds"), 300, minimum=1)
    started = time.monotonic()
    deadline = started + _positive_int(config.get("sensor_timeout_minutes"), 60, minimum=1) * 60
    started_at = _utc_timestamp()

    if not _sensor_enabled(config):
        ctx.log("system", f"[dagflow] Sensor '{sensor_type}' is paused; watcher will not trigger runs")
        _emit_sensor_event(
            ctx,
            phase="disabled",
            sensor_type=sensor_type,
            status="disabled",
            sensor_state="disabled",
            started_at=started_at,
            completed_at=_utc_timestamp(),
            poke_interval_seconds=poke_interval,
        )
        _emit_sensor_run_payload(
            ctx,
            sensor_type=sensor_type,
            sensor_state="disabled",
            matched=False,
            observed="sensor disabled",
            attempts=0,
            started=started,
            exit_code=SENSOR_DISABLED_RETURN_CODE,
        )
        return SENSOR_DISABLED_RETURN_CODE

    check_mode = "checking once"
    if repeat_here:
        check_mode = f"checking every {poke_interval}s within the current execution"
    elif watcher_retry:
        check_mode += f" (background retry every {poke_interval}s when configured as a root sensor)"
    ctx.log("system", f"[dagflow] Sensor '{sensor_type}' {check_mode}")
    queries = _sensor_query_previews(config, sensor_type)
    _emit_sensor_event(
        ctx,
        phase="started",
        sensor_type=sensor_type,
        status="checking",
        sensor_state="checking",
        started_at=started_at,
        poke_interval_seconds=poke_interval,
        queries=queries,
    )
    attempt = 0
    poke_started_at = None
    sensor_route, observed = "none", ""
    while not ctx.cancel_event.is_set():
        attempt += 1
        poke_started_at = _utc_timestamp()
        _emit_sensor_event(
            ctx,
            phase="poke_start",
            sensor_type=sensor_type,
            status="checking",
            sensor_state="checking",
            attempt=attempt,
            started_at=started_at,
            injected_at=poke_started_at,
            queries=queries,
        )
        try:
            sensor_route, observed = _poke_sensor(ctx, config, sensor_type, node.node_key)
        except Exception as exc:
            _emit_sensor_event(
                ctx,
                phase="failed",
                sensor_type=sensor_type,
                status="failed",
                sensor_state="error",
                attempt=attempt,
                started_at=started_at,
                injected_at=poke_started_at,
                completed_at=_utc_timestamp(),
                observed=f"{type(exc).__name__}: {exc}",
                error=str(exc),
            )
            raise
        ctx.log("system", f"[dagflow] sensor check #{attempt}: route={sensor_route} ({observed})")
        if sensor_route != "none" or not repeat_here:
            break
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        delay = min(poke_interval, remaining)
        _emit_sensor_event(
            ctx,
            phase="waiting",
            sensor_type=sensor_type,
            status="running",
            sensor_state="waiting",
            attempt=attempt,
            started_at=started_at,
            observed=observed,
            next_poke_at=_utc_timestamp_after(delay) if poke_interval < remaining else None,
        )
        if _wait_for_cancel(ctx.cancel_event, delay) or time.monotonic() >= deadline:
            break

    if ctx.cancel_event.is_set():
        ctx.log("system", "[dagflow] sensor cancelado")
        _emit_sensor_event(
            ctx,
            phase="cancelled",
            sensor_type=sensor_type,
            status="cancelled",
            sensor_state="cancelled",
            attempts=attempt,
            started_at=started_at,
            completed_at=_utc_timestamp(),
        )
        return CANCELLED_RETURN_CODE

    _emit_xcom(ctx, "sensor_route", sensor_route)
    _emit_xcom(ctx, "sensor_output_mode", _sensor_output_mode(config))
    if sensor_route in {"true", "both"}:
        return_code = 0 if sensor_route == "true" else SENSOR_BOTH_RETURN_CODE
        completed_at = _utc_timestamp()
        _emit_sensor_event(
            ctx,
            phase="matched",
            sensor_type=sensor_type,
            status="success",
            sensor_state="condition_met",
            attempt=attempt,
            attempts=attempt,
            started_at=started_at,
            injected_at=poke_started_at,
            completed_at=completed_at,
            triggered_at=completed_at,
            observed=observed,
            matched=True,
            sensor_route=sensor_route,
        )
        _emit_sensor_run_payload(
            ctx,
            sensor_type=sensor_type,
            sensor_state="condition_met",
            matched=True,
            observed=observed,
            attempts=attempt,
            started=started,
            exit_code=return_code,
        )
        ctx.log(
            "system",
            "[dagflow] sensor habilitó las rutas TRUE y FALSE"
            if sensor_route == "both"
            else "[dagflow] sensor habilitó la ruta TRUE",
        )
        return return_code

    if sensor_route == "none":
        if repeat_here:
            observed = f"{observed}; se agotó el plazo de espera del sensor"
        _emit_sensor_event(
            ctx,
            phase="no_output",
            sensor_type=sensor_type,
            status="skipped",
            sensor_state="no_output",
            attempt=attempt,
            attempts=attempt,
            started_at=started_at,
            injected_at=poke_started_at,
            completed_at=_utc_timestamp(),
            observed=observed,
            matched=False,
            sensor_route="none",
        )
        _emit_sensor_run_payload(
            ctx,
            sensor_type=sensor_type,
            sensor_state="no_output",
            matched=False,
            observed=observed,
            attempts=attempt,
            started=started,
            exit_code=SENSOR_NO_OUTPUT_RETURN_CODE,
        )
        ctx.log("system", "[dagflow] sensor no encontró datos para las salidas habilitadas")
        return SENSOR_NO_OUTPUT_RETURN_CODE

    waiting_for_watcher = watcher_retry and sensor_type != TABLE_CONDITION
    next_poke_at = _utc_timestamp_after(poke_interval) if waiting_for_watcher else None
    sensor_state = "waiting" if waiting_for_watcher else "condition_not_met"
    _emit_sensor_event(
        ctx,
        phase=sensor_state,
        sensor_type=sensor_type,
        status="waiting" if waiting_for_watcher else "skipped",
        sensor_state=sensor_state,
        attempt=attempt,
        attempts=attempt,
        started_at=started_at,
        injected_at=poke_started_at,
        completed_at=_utc_timestamp(),
        next_poke_at=next_poke_at,
        observed=observed,
        matched=False,
        sensor_route="false",
    )
    _emit_sensor_run_payload(
        ctx,
        sensor_type=sensor_type,
        sensor_state=sensor_state,
        matched=False,
        observed=observed,
        attempts=attempt,
        started=started,
        exit_code=SENSOR_WAITING_RETURN_CODE,
        next_poke_at=next_poke_at,
    )
    ctx.log(
        "system",
        "[dagflow] sensor habilitó la ruta FALSE y finalizó la comprobación"
        if not waiting_for_watcher
        else "[dagflow] sensor habilitó la ruta FALSE; closing this run and waiting for the background watcher",
    )
    return SENSOR_WAITING_RETURN_CODE


def _poke_sensor(ctx: ExecutionContext, config: dict, sensor_type: str, node_key: str) -> tuple[str, str]:
    if sensor_type == "recurrence":
        if _sensor_recurrence_mode(config) == "once":
            return _sensor_route_for_condition(config, True), "recurrence mode=once"
        interval = _positive_int(config.get("poke_interval_seconds"), 300, minimum=1)
        return _sensor_route_for_condition(config, True), f"recurrence interval={interval}s"

    if sensor_type == "file_exists":
        raw_path = str(config.get("path") or "").strip()
        if not raw_path:
            raise RuntimeError("sensor file_exists requires config.path")
        path = Path(raw_path).expanduser()
        exists = path.exists()
        return _sensor_route_for_condition(config, exists), f"path={path} exists={exists}"

    if sensor_type == "file_missing":
        raw_path = str(config.get("path") or "").strip()
        if not raw_path:
            raise RuntimeError("sensor file_missing requires config.path")
        path = Path(raw_path).expanduser()
        exists = path.exists()
        return _sensor_route_for_condition(config, not exists), f"path={path} exists={exists}"

    if sensor_type == "http_status":
        url = str(config.get("url") or "").strip()
        if not url:
            raise RuntimeError("sensor http_status requires config.url")
        method = str(config.get("method") or "GET").upper()
        request_timeout = _positive_int(config.get("request_timeout_seconds"), 15, minimum=1)
        expected_min = _positive_int(config.get("expected_status_min"), 200, minimum=100)
        expected_max = _positive_int(config.get("expected_status_max"), 299, minimum=100)
        if expected_min > expected_max:
            raise RuntimeError("sensor expected_status_min cannot be greater than expected_status_max")
        req = urllib.request.Request(url, method=method)
        try:
            with urllib.request.urlopen(req, timeout=request_timeout) as resp:
                status = int(resp.status)
        except urllib.error.HTTPError as exc:
            status = int(exc.code)
        except Exception as exc:
            raise RuntimeError(f"sensor http_status failed: {type(exc).__name__}: {exc}") from exc
        return _sensor_route_for_condition(config, expected_min <= status <= expected_max), f"status={status}"

    if sensor_type == TABLE_CONDITION:
        matched, expected_date = check_table_condition(
            _query_lz_sensor_dsn(ctx, config),
            config,
            timeout_seconds=_positive_int(config.get("query_timeout_seconds"), 60, minimum=1),
            execution_id=ctx.execution_id,
            node_key=node_key,
            cancel_event=ctx.cancel_event,
        )
        if not ctx.cancel_event.is_set():
            _emit_xcom(ctx, "sensor_condition_matched", matched)
            if expected_date is not None:
                _emit_xcom(ctx, "sensor_expected_date", expected_date)
        observed = (
            f"{config['condition_table']} · {config['condition_column']} · "
            + ("Se encontró una fila que cumple la condición." if matched else "Ninguna fila cumple la condición.")
        )
        if expected_date is not None:
            observed += f" Fecha esperada {expected_date}."
        return _sensor_route_for_condition(config, matched), observed

    if sensor_type == "query_lz_ingestion":
        return _poke_query_lz_ingestion_sensor(ctx, config, node_key)

    raise RuntimeError(f"Unsupported sensor_type: {sensor_type}")


def _emit_xcom(ctx: ExecutionContext, key: str, value: Any) -> None:
    ctx.log(
        "stdout",
        "::dagflow:xcom "
        + json.dumps({"key": key, "value": value}, ensure_ascii=False, separators=(",", ":")),
    )


def _utc_timestamp() -> str:
    return datetime.utcnow().replace(microsecond=0).isoformat() + "Z"


def _utc_timestamp_after(seconds: Any) -> str:
    epoch = time.time() + max(0.0, float(seconds or 0))
    return datetime.utcfromtimestamp(epoch).replace(microsecond=0).isoformat() + "Z"


def _emit_sensor_event(ctx: ExecutionContext, **payload: Any) -> None:
    data = {"timestamp": _utc_timestamp(), **payload}
    ctx.log(
        "system",
        "::dagflow:sensor "
        + json.dumps(data, ensure_ascii=False, separators=(",", ":")),
    )


def _sensor_query_previews(config: Mapping[str, Any], sensor_type: str) -> list[dict[str, str]]:
    if sensor_type == "file_exists" or sensor_type == "file_missing":
        return [{"label": "path", "target": str(config.get("path") or "").strip()}]
    if sensor_type == "http_status":
        method = str(config.get("method") or "GET").upper()
        return [{"label": "http", "target": f"{method} {str(config.get('url') or '').strip()}"}]
    if sensor_type == TABLE_CONDITION:
        target = str(config.get("condition_table") or "").strip()
        return [{"label": TABLE_CONDITION, "target": target}] if target else []
    if sensor_type != "query_lz_ingestion":
        return []

    mode = _query_lz_ingestion_mode(dict(config))
    if mode == "table_has_date":
        table = str(config.get("table") or config.get("stats_table") or "").strip()
        return [{"label": "show_table_stats", "sql": f"SHOW TABLE STATS {table}".strip()}] if table else []
    if mode == "compare_tables":
        source_table = str(config.get("source_table") or "").strip()
        target_table = str(config.get("target_table") or "").strip()
        queries: list[dict[str, str]] = []
        if source_table:
            queries.append({"label": "source_stats", "sql": f"SHOW TABLE STATS {source_table}"})
        if target_table:
            queries.append({"label": "target_stats", "sql": f"SHOW TABLE STATS {target_table}"})
        return queries

    queries = []
    source_sql = str(config.get("source_sql") or "").strip()
    target_sql = str(config.get("target_sql") or "").strip()
    if source_sql:
        queries.append({"label": "source_sql", "sql": source_sql})
    if mode == "reference_table" and target_sql:
        queries.append({"label": "target_sql", "sql": target_sql})
    return queries


def _emit_sensor_run_payload(
    ctx: ExecutionContext,
    *,
    sensor_type: str,
    sensor_state: str,
    matched: bool,
    observed: str,
    attempts: int,
    started: float,
    exit_code: int,
    next_poke_at: str | None = None,
) -> None:
    completed_at = _utc_timestamp()
    triggered_at = completed_at if matched else None
    duration_seconds = round(max(0.0, time.monotonic() - started), 3)
    result = {
        "sensor_type": sensor_type,
        "sensor_state": sensor_state,
        "matched": matched,
        "observed": observed,
        "attempts": attempts,
        "triggered_at": triggered_at,
        "completed_at": completed_at,
        "duration_seconds": duration_seconds,
        "exit_code": exit_code,
        "next_poke_at": next_poke_at,
    }
    _emit_xcom(ctx, "sensor_state", sensor_state)
    _emit_xcom(ctx, "matched", matched)
    _emit_xcom(ctx, "observed", observed)
    _emit_xcom(ctx, "sensor_triggered_at", triggered_at)
    _emit_xcom(ctx, "triggered_at", triggered_at)
    _emit_xcom(ctx, "next_poke_at", next_poke_at)
    _emit_xcom(ctx, "completed_at", completed_at)
    _emit_xcom(ctx, "sensor_attempts", attempts)
    _emit_xcom(ctx, "sensor_duration_seconds", duration_seconds)
    _emit_xcom(ctx, "sensor_result", result)
    _emit_xcom(
        ctx,
        "sensor_summary",
        f"{completed_at} matched={str(matched).lower()} attempts={attempts} observed={observed}",
    )


def _date_parts(value: str) -> dict[str, Any]:
    raw = str(value or "").strip()
    digits = re.sub(r"\D", "", raw)
    if len(digits) >= 8:
        try:
            parsed = datetime.strptime(digits[:8], "%Y%m%d")
            return {"year": parsed.year, "month": parsed.month, "day": parsed.day}
        except ValueError:
            pass
    try:
        parsed = datetime.fromisoformat(raw[:10])
    except (TypeError, ValueError):
        return {"year": "", "month": "", "day": ""}
    return {"year": parsed.year, "month": parsed.month, "day": parsed.day}


def _validate_impala_result_sql(sql: str, label: str) -> None:
    statements = split_sql_statements(sql)
    if len(statements) != 1:
        raise RuntimeError(f"sensor query_lz_ingestion requires one SQL statement for {label}")
    normalized = " ".join(statements[0].lower().split())
    if not normalized.startswith(("select", "with")):
        raise RuntimeError(f"sensor query_lz_ingestion {label} SQL must be SELECT/WITH only")


def _query_lz_ingestion_mode(config: dict) -> str:
    mode = str(config.get("ingestion_mode") or config.get("query_lz_mode") or "").strip()
    if mode in {"parameters", "reference_table", "table_has_date", "compare_tables"}:
        return mode
    if config.get("expected_dates") and not str(config.get("target_sql") or "").strip():
        return "parameters"
    return "reference_table"


def _split_sensor_expected_dates(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, list):
        values = [str(item).strip() for item in value if str(item).strip()]
    else:
        raw = str(value).strip()
        if not raw:
            return []
        values = [part.strip() for part in re.split(r"[\n,;]+", raw) if part.strip()]
    return list(dict.fromkeys(values))


def _sensor_date_selection_mode(config: Mapping[str, Any]) -> str:
    output_mode = _sensor_output_mode(config)
    if output_mode == "both":
        return "both"
    if output_mode == "false":
        return "missing"
    return "matched"


def _sensor_output_mode(config: Mapping[str, Any]) -> str:
    return normalize_sensor_output_mode(config)


def _partition_sensor_expected_dates(
    expected_dates: list[str],
    available_dates: list[str],
) -> tuple[list[str], list[str]]:
    matched_dates: list[str] = []
    missing_dates: list[str] = []
    for expected in dict.fromkeys(expected_dates):
        target = matched_dates if _value_exists_in_result(expected, available_dates) else missing_dates
        target.append(expected)
    return matched_dates, missing_dates


def _select_sensor_dates(
    config: Mapping[str, Any],
    matched_dates: list[str],
    missing_dates: list[str],
) -> tuple[str, list[str]]:
    selection_mode = _sensor_date_selection_mode(config)
    selected_dates = (
        list(dict.fromkeys([*matched_dates, *missing_dates]))
        if selection_mode == "both"
        else missing_dates
        if selection_mode == "missing"
        else matched_dates
    )
    return selection_mode, selected_dates


def _sensor_route_for_dates(
    config: Mapping[str, Any],
    matched_dates: list[str],
    missing_dates: list[str],
    *,
    allowed: bool = True,
) -> str:
    if not allowed:
        return "none"
    output_mode = _sensor_output_mode(config)
    has_true = bool(matched_dates) and output_mode in {"true", "both"}
    has_false = bool(missing_dates) and output_mode in {"false", "both"}
    if has_true and has_false:
        return "both"
    if has_true:
        return "true"
    if has_false:
        return "false"
    return "none"


def _sensor_route_for_condition(config: Mapping[str, Any], matched: bool) -> str:
    output_mode = _sensor_output_mode(config)
    if matched:
        return "true" if output_mode in {"true", "both"} else "none"
    return "false" if output_mode in {"false", "both"} else "none"


def _limit_sensor_route_dates_to_watcher_trigger(
    ctx: ExecutionContext,
    node_key: str,
    matched_dates: list[str],
    missing_dates: list[str],
) -> tuple[list[str], list[str]]:
    execution = ctx.db.get(Execution, ctx.execution_id)
    if not execution or str(execution.trigger or "").strip().lower() != "sensor":
        return matched_dates, missing_dates
    run_config = dict(execution.run_config or {})
    triggering_sensor = run_config.get("sensor_node_key") or run_config.get("target_node_key")
    if triggering_sensor != node_key:
        return matched_dates, missing_dates
    triggered_matched = _split_sensor_expected_dates(run_config.get("matched_dates"))
    triggered_missing = _split_sensor_expected_dates(run_config.get("missing_dates"))
    if triggered_matched or triggered_missing:
        return (
            [value for value in matched_dates if _value_exists_in_result(value, triggered_matched)],
            [value for value in missing_dates if _value_exists_in_result(value, triggered_missing)],
        )
    selected = _split_sensor_expected_dates(
        run_config.get("selected_dates") or run_config.get("sensor_dates")
    )
    if not selected:
        return matched_dates, missing_dates
    return (
        [value for value in matched_dates if _value_exists_in_result(value, selected)],
        [value for value in missing_dates if _value_exists_in_result(value, selected)],
    )


def _date_aliases(value: Any) -> set[str]:
    raw = str(value or "").strip()
    if not raw:
        return set()
    lowered = raw.lower()
    aliases = {raw, lowered}
    first_token = raw.split()[0]
    aliases.add(first_token)
    aliases.add(first_token.lower())
    digits = re.sub(r"\D", "", raw)
    if len(digits) >= 8:
        aliases.add(digits[:8])
    elif len(digits) in {4, 6}:
        aliases.add(digits)
    compact_first_token = first_token.replace("-", "").replace("/", "")
    if compact_first_token:
        aliases.add(compact_first_token)
    return aliases


def _value_exists_in_result(expected: str, values: list[str]) -> bool:
    expected_aliases = _date_aliases(expected)
    if not expected_aliases:
        return False
    for value in values:
        if expected_aliases & _date_aliases(value):
            return True
    return False


def _run_impala_result_query(
    ctx: ExecutionContext,
    *,
    dsn: str,
    sql: str,
    timeout_seconds: int,
) -> tuple[list[str], str]:
    result = odbc_runner.fetch_first_column(
        str(dsn),
        sql,
        timeout_seconds=timeout_seconds,
    )
    if not result.ok:
        return [], result.message[:500]
    ctx.log("system", f"[dagflow] Query LZ sensor leyó datos con {result.driver}")
    return result.first_column, "ok"


def _current_node_connection(ctx: ExecutionContext, connection_id: int) -> IntegrationConnection | None:
    connection = ctx.db.get(IntegrationConnection, connection_id, populate_existing=True)
    if connection is not None:
        owner_id = getattr(connection, "owner_id", None)
        if owner_id is not None and owner_id != _workflow_owner_id(ctx):
            return None
    return connection


def _query_lz_sensor_dsn(ctx: ExecutionContext, config: dict) -> str:
    connection_id = config.get("connection_id")
    if not connection_id:
        raise RuntimeError("sensor query_lz_ingestion requires config.connection_id")
    conn = _current_node_connection(ctx, int(connection_id))
    if not conn or not conn.is_active:
        raise RuntimeError(f"Impala ODBC connection id={connection_id} not found or inactive")
    if conn.provider != IntegrationProvider.IMPALA_ODBC:
        raise RuntimeError("sensor query_lz_ingestion connection must be impala_odbc")
    dsn = (conn.config or {}).get("dsn")
    if not dsn:
        raise RuntimeError("La conexión Impala ODBC no tiene DSN configurado")
    return str(dsn)


def _emit_sensor_date_payload(
    ctx: ExecutionContext,
    *,
    available_dates: list[str],
    expected_dates: list[str],
    matched_dates: list[str],
    missing_dates: list[str],
    date_selection_mode: str,
    selected_dates: list[str],
    sensor_route: str,
    sensor_output_mode: str,
    routed_true_dates: list[str] | None = None,
    routed_false_dates: list[str] | None = None,
) -> None:
    expected_dates_csv = ",".join(expected_dates)
    matched_dates_csv = ",".join(matched_dates)
    missing_dates_csv = ",".join(missing_dates)
    selected_dates_csv = ",".join(selected_dates)
    true_dates = list(matched_dates if routed_true_dates is None else routed_true_dates)
    false_dates = list(missing_dates if routed_false_dates is None else routed_false_dates)
    true_dates_csv = ",".join(true_dates)
    false_dates_csv = ",".join(false_dates)
    first_expected_date = expected_dates[0] if expected_dates else ""
    first_expected_parts = _date_parts(first_expected_date)
    first_selected_date = selected_dates[0] if selected_dates else ""
    first_selected_parts = _date_parts(first_selected_date)
    match_status = (
        "complete"
        if expected_dates and not missing_dates
        else "partial"
        if matched_dates and missing_dates
        else "none"
    )
    _emit_xcom(ctx, "available_dates", available_dates)
    _emit_xcom(ctx, "expected_dates", expected_dates)
    _emit_xcom(ctx, "expected_dates_csv", expected_dates_csv)
    _emit_xcom(ctx, "matched_dates", matched_dates)
    _emit_xcom(ctx, "matched_dates_csv", matched_dates_csv)
    _emit_xcom(ctx, "missing_dates", missing_dates)
    _emit_xcom(ctx, "missing_dates_csv", missing_dates_csv)
    _emit_xcom(ctx, "true_dates", true_dates)
    _emit_xcom(ctx, "true_dates_csv", true_dates_csv)
    _emit_xcom(
        ctx,
        "true_dates_args",
        f"--true-dates {shlex.quote(true_dates_csv)}" if true_dates_csv else "",
    )
    _emit_xcom(ctx, "true_has_dates", bool(true_dates))
    _emit_xcom(ctx, "false_dates", false_dates)
    _emit_xcom(ctx, "false_dates_csv", false_dates_csv)
    _emit_xcom(
        ctx,
        "false_dates_args",
        f"--false-dates {shlex.quote(false_dates_csv)}" if false_dates_csv else "",
    )
    _emit_xcom(ctx, "false_has_dates", bool(false_dates))
    _emit_xcom(ctx, "sensor_route", sensor_route)
    _emit_xcom(ctx, "sensor_output_mode", sensor_output_mode)
    _emit_xcom(ctx, "date_match_status", match_status)
    _emit_xcom(ctx, "date_selection_mode", date_selection_mode)
    _emit_xcom(ctx, "selected_dates", selected_dates)
    _emit_xcom(ctx, "selected_dates_csv", selected_dates_csv)
    _emit_xcom(
        ctx,
        "selected_dates_args",
        f"--selected-dates {shlex.quote(selected_dates_csv)}" if selected_dates_csv else "",
    )
    _emit_xcom(
        ctx,
        "matched_dates_args",
        f"--matched-dates {shlex.quote(matched_dates_csv)}" if matched_dates_csv else "",
    )
    _emit_xcom(
        ctx,
        "missing_dates_args",
        f"--missing-dates {shlex.quote(missing_dates_csv)}" if missing_dates_csv else "",
    )
    _emit_xcom(ctx, "first_expected_date", first_expected_date)
    _emit_xcom(ctx, "first_expected_year", first_expected_parts["year"])
    _emit_xcom(ctx, "first_expected_month", first_expected_parts["month"])
    _emit_xcom(ctx, "first_expected_day", first_expected_parts["day"])
    _emit_xcom(ctx, "first_selected_date", first_selected_date)
    _emit_xcom(ctx, "first_selected_year", first_selected_parts["year"])
    _emit_xcom(ctx, "first_selected_month", first_selected_parts["month"])
    _emit_xcom(ctx, "first_selected_day", first_selected_parts["day"])
    _emit_xcom(ctx, "should_run", sensor_route != "none")


def _emit_sensor_lag_payload(
    ctx: ExecutionContext,
    *,
    source_dates: list[str],
    target_dates: list[str],
    matched_dates: list[str],
    missing_dates: list[str],
    date_selection_mode: str,
    selected_dates: list[str],
    sensor_route: str,
    sensor_output_mode: str,
    routed_true_dates: list[str] | None = None,
    routed_false_dates: list[str] | None = None,
) -> None:
    _emit_sensor_date_payload(
        ctx,
        available_dates=source_dates,
        expected_dates=source_dates,
        matched_dates=matched_dates,
        missing_dates=missing_dates,
        date_selection_mode=date_selection_mode,
        selected_dates=selected_dates,
        sensor_route=sensor_route,
        sensor_output_mode=sensor_output_mode,
        routed_true_dates=routed_true_dates,
        routed_false_dates=routed_false_dates,
    )
    first_missing_date = missing_dates[0] if missing_dates else ""
    first_missing_parts = _date_parts(first_missing_date)
    _emit_xcom(ctx, "source_dates", source_dates)
    _emit_xcom(ctx, "target_dates", target_dates)
    _emit_xcom(ctx, "first_missing_date", first_missing_date)
    _emit_xcom(ctx, "first_missing_year", first_missing_parts["year"])
    _emit_xcom(ctx, "first_missing_month", first_missing_parts["month"])
    _emit_xcom(ctx, "first_missing_day", first_missing_parts["day"])
    _emit_xcom(ctx, "should_run", sensor_route != "none")


def _poke_query_lz_table_stats_sensor(
    ctx: ExecutionContext,
    config: dict,
    mode: str,
    node_key: str,
) -> tuple[str, str]:
    dsn = _query_lz_sensor_dsn(ctx, config)
    timeout = _positive_int(config.get("query_timeout_seconds") or config.get("timeout_seconds"), 60, minimum=1)
    allowed, trigger = _query_lz_sensor_trigger_allowed(ctx, config)

    if mode == "table_has_date":
        table = str(config.get("table") or config.get("stats_table") or "").strip()
        date_expression = str(
            config.get("date_expression")
            or config.get("date_column")
            or config.get("stats_date_expression")
            or ""
        ).strip()
        expected_dates = _split_sensor_expected_dates(
            config.get("target_date")
            or config.get("expected_date")
            or config.get("stats_target_date")
            or ""
        )
        if not table:
            raise RuntimeError("sensor query_lz_ingestion table_has_date requires config.table")
        if not date_expression:
            raise RuntimeError("sensor query_lz_ingestion table_has_date requires config.date_expression")
        if not expected_dates and not stats_expression_is_predicate(date_expression):
            raise RuntimeError("sensor query_lz_ingestion table_has_date requires config.target_date")

        available_dates = dates_from_impala_table_stats(
            dsn=dsn,
            table=table,
            date_expression=date_expression,
            timeout_seconds=timeout,
        )
        if expected_dates:
            matched_dates, missing_dates = _partition_sensor_expected_dates(
                expected_dates,
                available_dates,
            )
            routed_true_dates, routed_false_dates = _limit_sensor_route_dates_to_watcher_trigger(
                ctx,
                node_key,
                matched_dates,
                missing_dates,
            )
            date_selection_mode, selected_dates = _select_sensor_dates(
                config,
                routed_true_dates,
                routed_false_dates,
            )
            sensor_route = _sensor_route_for_dates(
                config,
                routed_true_dates,
                routed_false_dates,
                allowed=allowed,
            )
        else:
            predicate_matches = _value_exists_in_result("true", available_dates)
            matched_dates = ["true"] if predicate_matches else []
            missing_dates = [] if predicate_matches else ["false"]
            routed_true_dates, routed_false_dates = matched_dates, missing_dates
            date_selection_mode = "matched"
            selected_dates = matched_dates if predicate_matches else missing_dates
            sensor_route = _sensor_route_for_dates(
                config,
                routed_true_dates,
                routed_false_dates,
                allowed=allowed,
            )
        _emit_sensor_date_payload(
            ctx,
            available_dates=available_dates,
            expected_dates=expected_dates,
            matched_dates=matched_dates,
            missing_dates=missing_dates,
            date_selection_mode=date_selection_mode,
            selected_dates=selected_dates,
            sensor_route=sensor_route,
            sensor_output_mode=_sensor_output_mode(config),
            routed_true_dates=routed_true_dates,
            routed_false_dates=routed_false_dates,
        )
        observed = (
            f"mode=table_has_date table={table} available_dates={len(available_dates)} "
            f"expected_dates={len(expected_dates) if expected_dates else 'predicate'} "
            f"matched_dates={len(matched_dates)} missing_dates={len(missing_dates)} "
            f"selected={date_selection_mode}:{len(selected_dates)} trigger={trigger}"
        )
        if sensor_route == "none" and not allowed:
            return "none", f"{observed} blocked_by_trigger={trigger}"
        return sensor_route, observed

    source_table = str(config.get("source_table") or "").strip()
    target_table = str(config.get("target_table") or "").strip()
    source_expression = str(
        config.get("source_date_expression")
        or config.get("source_date_column")
        or ""
    ).strip()
    target_expression = str(
        config.get("target_date_expression")
        or config.get("target_date_column")
        or ""
    ).strip()
    if not source_table or not target_table:
        raise RuntimeError("sensor query_lz_ingestion compare_tables requires source_table and target_table")
    if not source_expression or not target_expression:
        raise RuntimeError(
            "sensor query_lz_ingestion compare_tables requires source_date_expression and target_date_expression"
        )

    source_dates = dates_from_impala_table_stats(
        dsn=dsn,
        table=source_table,
        date_expression=source_expression,
        timeout_seconds=timeout,
    )
    target_dates = dates_from_impala_table_stats(
        dsn=dsn,
        table=target_table,
        date_expression=target_expression,
        timeout_seconds=timeout,
    )
    matched_dates, missing_dates = _partition_sensor_expected_dates(source_dates, target_dates)
    routed_true_dates, routed_false_dates = _limit_sensor_route_dates_to_watcher_trigger(
        ctx,
        node_key,
        matched_dates,
        missing_dates,
    )
    date_selection_mode, selected_dates = _select_sensor_dates(
        config,
        routed_true_dates,
        routed_false_dates,
    )
    sensor_route = _sensor_route_for_dates(
        config,
        routed_true_dates,
        routed_false_dates,
        allowed=allowed,
    )
    _emit_sensor_lag_payload(
        ctx,
        source_dates=source_dates,
        target_dates=target_dates,
        matched_dates=matched_dates,
        missing_dates=missing_dates,
        date_selection_mode=date_selection_mode,
        selected_dates=selected_dates,
        sensor_route=sensor_route,
        sensor_output_mode=_sensor_output_mode(config),
        routed_true_dates=routed_true_dates,
        routed_false_dates=routed_false_dates,
    )
    observed = (
        f"mode=compare_tables source_dates={len(source_dates)} target_dates={len(target_dates)} "
        f"matched_dates={len(matched_dates)} missing_dates={len(missing_dates)} "
        f"selected={date_selection_mode}:{len(selected_dates)} trigger={trigger}"
    )
    if sensor_route == "none" and not allowed:
        return "none", f"{observed} blocked_by_trigger={trigger}"
    return sensor_route, observed


def _query_lz_sensor_trigger_allowed(ctx: ExecutionContext, config: dict) -> tuple[bool, str]:
    execution = ctx.db.get(Execution, ctx.execution_id)
    trigger = str(execution.trigger if execution else "manual").lower()
    if trigger.startswith("manual"):
        return bool(config.get("allow_manual_run", True)), trigger
    if trigger == "sensor":
        return True, trigger
    if trigger == "schedule" or trigger.startswith("schedule_"):
        return bool(config.get("allow_scheduled_run", True)), trigger
    if trigger == "api":
        return bool(config.get("allow_api_run", False)), trigger
    return bool(config.get("allow_other_run", False)), trigger


def _poke_query_lz_ingestion_sensor(
    ctx: ExecutionContext,
    config: dict,
    node_key: str,
) -> tuple[str, str]:
    mode = _query_lz_ingestion_mode(config)
    if mode in {"table_has_date", "compare_tables"}:
        return _poke_query_lz_table_stats_sensor(ctx, config, mode, node_key)

    source_sql = str(config.get("source_sql") or "").strip()
    target_sql = str(config.get("target_sql") or "").strip()
    expected_dates = _split_sensor_expected_dates(config.get("expected_dates"))
    if not source_sql:
        raise RuntimeError("sensor query_lz_ingestion requires config.source_sql")
    if mode == "reference_table" and not target_sql:
        raise RuntimeError("sensor query_lz_ingestion requires config.target_sql")
    if mode == "parameters" and not expected_dates:
        raise RuntimeError("sensor query_lz_ingestion parameters mode requires config.expected_dates")

    _validate_impala_result_sql(source_sql, "source")
    if mode == "reference_table":
        _validate_impala_result_sql(target_sql, "target")

    dsn = _query_lz_sensor_dsn(ctx, config)
    query_timeout = _positive_int(config.get("query_timeout_seconds"), 60, minimum=1)
    source_values, source_observed = _run_impala_result_query(
        ctx,
        dsn=dsn,
        sql=source_sql,
        timeout_seconds=query_timeout,
    )
    if source_observed != "ok":
        raise RuntimeError(f"source query: {source_observed}")

    allowed, trigger = _query_lz_sensor_trigger_allowed(ctx, config)
    if mode == "parameters":
        matched_dates, missing_expected_dates = _partition_sensor_expected_dates(
            expected_dates,
            source_values,
        )
        routed_true_dates, routed_false_dates = _limit_sensor_route_dates_to_watcher_trigger(
            ctx,
            node_key,
            matched_dates,
            missing_expected_dates,
        )
        date_selection_mode, selected_dates = _select_sensor_dates(
            config,
            routed_true_dates,
            routed_false_dates,
        )
        sensor_route = _sensor_route_for_dates(
            config,
            routed_true_dates,
            routed_false_dates,
            allowed=allowed,
        )
        _emit_sensor_date_payload(
            ctx,
            available_dates=source_values,
            expected_dates=expected_dates,
            matched_dates=matched_dates,
            missing_dates=missing_expected_dates,
            date_selection_mode=date_selection_mode,
            selected_dates=selected_dates,
            sensor_route=sensor_route,
            sensor_output_mode=_sensor_output_mode(config),
            routed_true_dates=routed_true_dates,
            routed_false_dates=routed_false_dates,
        )

        observed = (
            f"mode=parameters available_dates={len(source_values)} "
            f"expected_dates={len(expected_dates)} missing_expected={len(missing_expected_dates)} "
            f"selected={date_selection_mode}:{len(selected_dates)} trigger={trigger}"
        )
        if sensor_route == "none" and not allowed:
            return "none", f"{observed} blocked_by_trigger={trigger}"
        return sensor_route, observed

    target_values, target_observed = _run_impala_result_query(
        ctx,
        dsn=dsn,
        sql=target_sql,
        timeout_seconds=query_timeout,
    )
    if target_observed != "ok":
        raise RuntimeError(f"target query: {target_observed}")

    matched_dates, missing_dates = _partition_sensor_expected_dates(
        source_values,
        target_values,
    )
    routed_true_dates, routed_false_dates = _limit_sensor_route_dates_to_watcher_trigger(
        ctx,
        node_key,
        matched_dates,
        missing_dates,
    )
    date_selection_mode, selected_dates = _select_sensor_dates(
        config,
        routed_true_dates,
        routed_false_dates,
    )
    sensor_route = _sensor_route_for_dates(
        config,
        routed_true_dates,
        routed_false_dates,
        allowed=allowed,
    )
    _emit_sensor_lag_payload(
        ctx,
        source_dates=source_values,
        target_dates=target_values,
        matched_dates=matched_dates,
        missing_dates=missing_dates,
        date_selection_mode=date_selection_mode,
        selected_dates=selected_dates,
        sensor_route=sensor_route,
        sensor_output_mode=_sensor_output_mode(config),
        routed_true_dates=routed_true_dates,
        routed_false_dates=routed_false_dates,
    )

    observed = (
        f"mode=reference_table source_dates={len(source_values)} target_dates={len(target_values)} "
        f"matched_dates={len(matched_dates)} missing_dates={len(missing_dates)} "
        f"selected={date_selection_mode}:{len(selected_dates)} trigger={trigger}"
    )
    if sensor_route == "none" and not allowed:
        return "none", f"{observed} blocked_by_trigger={trigger}"
    return sensor_route, observed


def _execute_branch(ctx: ExecutionContext, node: Node) -> int:
    config = node.config or {}
    raw_expression = config.get("expression")
    if raw_expression is None or str(raw_expression).strip() == "":
        raise RuntimeError("branch node requires config.expression")
    expression = str(raw_expression).strip()

    execution = ctx.db.get(Execution, ctx.execution_id)
    context = {
        "logical_date": execution.logical_date.isoformat() if execution and execution.logical_date else None,
        "run_config": execution.run_config if execution else {},
        "run_id": execution.run_id if execution else None,
        "trigger": execution.trigger if execution else None,
    }
    result = evaluate_branch_expression(expression, context=context)
    ctx.log("system", f"[dagflow] Branch expression evaluated to {result}")
    ctx.log("stdout", f"::dagflow:xcom result={str(result).lower()}")
    if result:
        ctx.log("system", "[dagflow] Branch TRUE: following on_success edges")
        return 0
    ctx.log("system", "[dagflow] Branch FALSE: following on_failure edges")
    return 1


def _super_node_edges_with_xcom_dependencies(
    parent: Node,
    children: list[SimpleNamespace],
    edges: list[SimpleNamespace],
) -> list[SimpleNamespace]:
    known_keys = {child.node_key for child in children}
    existing = {(edge.source_node_key, edge.target_node_key) for edge in edges}
    next_edges = list(edges)
    for child in children:
        dependency_config = child.config or {}
        if coerce_node_type(child.type) == NodeType.SEND_EMAIL:
            dependency_config = email_dependency_config(dependency_config)
        for dependency_key in sorted(referenced_xcom_node_keys(dependency_config)):
            if dependency_key not in known_keys or dependency_key == child.node_key:
                continue
            edge_key = (dependency_key, child.node_key)
            if edge_key in existing:
                continue
            existing.add(edge_key)
            next_edges.append(
                SimpleNamespace(
                    id=-(len(next_edges) + 1),
                    workflow_id=parent.workflow_id,
                    source_node_key=dependency_key,
                    target_node_key=child.node_key,
                    condition="on_success",
                    label="XCom",
                )
            )
    return next_edges


def _create_super_node_child_executions(
    ctx: ExecutionContext,
    children: list[SimpleNamespace],
) -> dict[str, NodeExecution]:
    db = getattr(ctx, "db", None)
    if db is None:
        return {}
    rows: dict[str, NodeExecution] = {}
    for child in children:
        existing = (
            db.scalar(
                select(NodeExecution)
                .where(NodeExecution.execution_id == ctx.execution_id)
                .where(NodeExecution.node_key == child.node_key)
                .order_by(NodeExecution.id.desc())
            )
            if callable(getattr(db, "scalar", None))
            else None
        )
        if existing is not None:
            if not getattr(ctx, "resuming_super_node", False) and existing.status in NODE_TERMINAL_STATUSES:
                reset_node_execution_attempt(existing)
            existing.node_name = child.name
            rows[child.node_key] = existing
            continue
        row = NodeExecution(
            execution_id=ctx.execution_id,
            node_key=child.node_key,
            node_name=child.name,
            status=ExecutionStatus.PENDING,
            sla_seconds=int(getattr(child, "sla_seconds", 0) or 0),
            deadline_seconds=int(getattr(child, "deadline_seconds", 0) or 0),
            sla_missed=False,
            deadline_missed=False,
        )
        db.add(row)
        rows[child.node_key] = row
    db.commit()
    return rows


def _mark_super_node_child_execution(
    ctx: ExecutionContext,
    rows: dict[str, NodeExecution],
    node_key: str,
    status: ExecutionStatus,
    *,
    return_code: int | None = None,
    error_message: str | None = None,
) -> None:
    row = rows.get(node_key)
    if row is None:
        return
    now = datetime.utcnow()
    # A successful child necessarily ran. Materialize that transition even if
    # the embedded executor only reported its terminal result.
    if status == ExecutionStatus.SUCCESS and row.status != ExecutionStatus.RUNNING:
        transition_node_execution(
            row,
            ExecutionStatus.RUNNING,
            allow_same=True,
            progress_percent=5,
            now=now,
        )
    transition_kwargs: dict[str, Any] = {"allow_same": True, "now": now}
    if status == ExecutionStatus.RUNNING:
        transition_kwargs["progress_percent"] = 5
    elif status in {
        ExecutionStatus.SUCCESS,
        ExecutionStatus.FAILED,
        ExecutionStatus.CANCELLED,
        ExecutionStatus.SKIPPED,
    }:
        transition_kwargs["started_at"] = row.started_at or now
        transition_kwargs["finished_at"] = row.finished_at or now
        transition_kwargs["progress_percent"] = 100
    if return_code is not None:
        transition_kwargs["return_code"] = return_code
    if error_message:
        transition_kwargs["error_message"] = error_message
    transition_node_execution(row, status, **transition_kwargs)
    db = getattr(ctx, "db", None)
    if db is not None:
        timestamp = now.isoformat()
        db.add(ExecutionLog(
            execution_id=ctx.execution_id,
            node_key=node_key,
            stream="system",
            line=encode_node_event({
                "execution_id": ctx.execution_id,
                "node_key": node_key,
                "node_run_id": row.id,
                "status": status.value,
                "event_timestamp": timestamp,
                "updated_at": timestamp,
                "progress_percent": row.progress_percent,
                "return_code": return_code,
                "message": sanitize_log_line(error_message) if error_message else None,
            }),
        ))
        db.commit()


def _coerce_super_node_progress(value: Any) -> int | None:
    try:
        progress = int(float(str(value).strip()))
    except (TypeError, ValueError):
        return None
    return max(0, min(100, progress))


def _write_super_node_child_log(
    ctx: ExecutionContext,
    node_key: str,
    stream: str,
    line: str,
) -> None:
    db = getattr(ctx, "db", None)
    fallback_log = getattr(ctx, "_super_node_fallback_log", None) or ctx.log
    if db is None:
        fallback_log(stream, line)
        return
    try:
        db.add(
            ExecutionLog(
                execution_id=ctx.execution_id,
                node_key=node_key,
                stream=stream,
                line=line,
            )
        )
        db.commit()
    except Exception:
        db.rollback()
        fallback_log(stream, line)


def _record_super_node_xcom(
    ctx: ExecutionContext,
    node_key: str,
    key: str,
    value: Any,
) -> None:
    db = getattr(ctx, "db", None)
    if db is None:
        return
    try:
        upsert_node_xcom(
            db,
            execution_id=ctx.execution_id,
            node_key=node_key,
            key=key,
            value=value,
        )
        db.commit()
    except Exception:
        db.rollback()
        raise


def _super_node_child_log(
    ctx: ExecutionContext,
    child_execution_rows: dict[str, NodeExecution],
    parent_passthrough_xcom: dict[str, Any],
    child_node_key: str,
    stream: str,
    line: str,
) -> None:
    parsed_xcom = parse_xcom_stdout_line(line) if stream == "stdout" else None
    if parsed_xcom:
        key, value = parsed_xcom
        if key == "quality_progress" and isinstance(value, dict):
            try:
                completed, total = int(value["completed"]), int(value["total"])
                if 0 <= completed <= total and total > 0:
                    row = child_execution_rows.get(child_node_key)
                    db = getattr(ctx, "db", None)
                    if row is not None and db is not None:
                        update_node_execution_progress(row, min(99, completed * 95 // total))
                        _record_super_node_xcom(ctx, child_node_key, key, value)
                        db.commit()
            except (KeyError, TypeError, ValueError):
                pass
            return
        if key == "progress":
            progress = _coerce_super_node_progress(value)
            row = child_execution_rows.get(child_node_key)
            db = getattr(ctx, "db", None)
            if progress is not None and row is not None and db is not None:
                update_node_execution_progress(row, progress)
                db.commit()
            return
        _record_super_node_xcom(ctx, child_node_key, key, value)
        parent_passthrough_xcom[key] = value
        _write_super_node_child_log(
            ctx,
            child_node_key,
            "system",
            f"[dagflow] captured XCom output '{key}'",
        )
        return

    _write_super_node_child_log(ctx, child_node_key, stream, line)


def _execute_super_node(ctx: ExecutionContext, node: Node) -> int:
    config = node.config or {}
    children = super_node_children(node)
    edges = _super_node_edges_with_xcom_dependencies(node, children, super_node_edges(node))
    if not children:
        ctx.log("system", "[dagflow] Super nodo sin nodos internos válidos.")
        return 0

    ctx.log(
        "system",
        f"[dagflow] Super nodo '{node.name}': ejecutando {len(children)} nodo(s) interno(s).",
    )
    # Use the same controlled-loop planner as the top-level workflow. A Loop
    # End -> Loop Start edge is a return path, not a normal DAG dependency.
    from . import runner as runner_module

    loop_regions = runner_module._find_loop_regions(children, edges)
    regions_by_start = runner_module._loop_region_by_start(loop_regions)
    managed_keys = runner_module._loop_managed_keys(loop_regions)
    scheduler_nodes = [child for child in children if child.node_key not in managed_keys]
    scheduler_edges = runner_module._scheduler_edges_for_loop_regions(children, edges, loop_regions)
    order = topological_order(scheduler_nodes, scheduler_edges)
    child_execution_rows = _create_super_node_child_executions(ctx, children)
    parent_status: dict[str, ExecutionStatus] = {}
    parent_return_codes: dict[str, int | None] = {}
    parent_node_types = {child.node_key: child.type for child in order}
    parent_node_configs = {child.node_key: dict(child.config or {}) for child in order}
    child_xcom: dict[str, dict[str, Any]] = {}
    any_failure = False
    order_index = {child.node_key: index for index, child in enumerate(order)}
    child_by_key = {child.node_key: child for child in order}
    all_children_by_key = {child.node_key: child for child in children}
    parent_keys = {
        child.node_key: {
            edge.source_node_key
            for edge in scheduler_edges
            if edge.target_node_key == child.node_key
        }
        for child in order
    }

    def record_result(key: str, status: ExecutionStatus, return_code: int | None, error: str | None) -> None:
        nonlocal any_failure
        parent_status[key] = (
            ExecutionStatus.SUCCESS
            if status == ExecutionStatus.SKIPPED and return_code == SENSOR_DISABLED_RETURN_CODE
            else status
        )
        parent_return_codes[key] = return_code
        kind = coerce_node_type(child_by_key[key].type)
        if status == ExecutionStatus.FAILED and not (kind == NodeType.HUMAN_APPROVAL and not error) and not (
            kind == NodeType.BRANCH and return_code == 1 and not error
        ):
            any_failure = True

    if getattr(ctx, "resuming_super_node", False):
        # Terminal children are the checkpoint for the suspended invocation.
        # The human decision is already stored on the approval child and in XCom.
        xcom_sources: dict[str, str] = {}
        for key in child_by_key:
            region = regions_by_start.get(key)
            row = child_execution_rows[key]
            if row.status in NODE_TERMINAL_STATUSES:
                record_result(key, row.status, row.return_code, row.error_message)
                if row.status != ExecutionStatus.SKIPPED or (
                    coerce_node_type(child_by_key[key].type) == NodeType.SENSOR and row.return_code is not None
                ):
                    xcom_sources[region.end_key if region else key] = key
        if xcom_sources:
            # The checkpoint is already committed. Avoid taking SQLite's
            # write lock through autoflush before dispatching child workers.
            with ctx.db.no_autoflush:
                for xcom in ctx.db.scalars(
                    select(NodeXCom)
                    .where(NodeXCom.execution_id == ctx.execution_id)
                    .where(NodeXCom.node_key.in_(xcom_sources))
                    .where(NodeXCom.key != "quality_progress")
                ).all():
                    child_xcom.setdefault(xcom_sources[xcom.node_key], {})[xcom.key] = xcom.value

    # Every concurrent child owns a SQLAlchemy session. Sharing the super
    # node's session across worker threads can corrupt ORM state even when the
    # underlying database permits concurrent connections.
    child_session_factory = None
    parent_db = getattr(ctx, "db", None)
    if parent_db is not None and callable(getattr(parent_db, "get_bind", None)):
        child_session_factory = sessionmaker(
            bind=parent_db.get_bind(),
            class_=type(parent_db),
            autoflush=False,
            expire_on_commit=False,
            future=True,
        )

    try:
        configured_concurrency = int(
            config.get("max_concurrency")
            or getattr(settings, "execution_node_concurrency", 8)
            or 8
        )
    except (TypeError, ValueError):
        configured_concurrency = 8
    max_workers = max(1, min(len(order), configured_concurrency, 64))
    ctx.log(
        "system",
        f"[dagflow] Super nodo '{node.name}': paralelismo interno max_workers={max_workers}.",
    )

    def run_child(child: SimpleNamespace, email_outcome: str | None = None) -> tuple[
        str, ExecutionStatus, int | None, str | None, dict[str, Any], Exception | None,
    ]:
        worker_db = child_session_factory() if child_session_factory is not None else parent_db
        owns_db = child_session_factory is not None
        local_xcom: dict[str, Any] = {}
        try:
            if owns_db:
                row = worker_db.scalar(
                    select(NodeExecution)
                    .where(NodeExecution.execution_id == ctx.execution_id)
                    .where(NodeExecution.node_key == child.node_key)
                )
                worker_rows = {child.node_key: row} if row is not None else {}
            else:
                worker_rows = child_execution_rows
            kind = coerce_node_type(child.type)
            row = worker_rows.get(child.node_key)
            resuming_child = (
                kind == NodeType.SUPER_NODE and row is not None and row.status == ExecutionStatus.PAUSED
            )
            worker_ctx = ExecutionContext(
                db=worker_db,
                workflow_id=ctx.workflow_id,
                execution_id=ctx.execution_id,
                log=lambda stream, line: _super_node_child_log(
                    worker_ctx,
                    worker_rows,
                    local_xcom,
                    child.node_key,
                    stream,
                    line,
                ),
                cancel_event=ctx.cancel_event,
                override_args=ctx.override_args,
                email_outcome=email_outcome,
                node_retry_attempt=getattr(ctx, "node_retry_attempt", 1),
                node_invocation_scope=getattr(ctx, "node_invocation_scope", ""),
                resuming_super_node=resuming_child,
            )
            # Avoid recursively re-entering the child DB logger if that
            # session fails while persisting a log line.
            worker_ctx._super_node_fallback_log = ctx.log
            _mark_super_node_child_execution(
                worker_ctx,
                worker_rows,
                child.node_key,
                ExecutionStatus.RUNNING,
            )
            if kind == NodeType.HUMAN_APPROVAL:
                workflow = runner_module._load_workflow_runtime_info(worker_db, ctx.workflow_id)
                if row is None or workflow is None:
                    raise RuntimeError("No se pudo registrar la aprobación del nodo interno.")
                runner_module._request_human_approval(worker_db, workflow, child, row)
                return child.node_key, ExecutionStatus.PAUSED, None, None, {}, None

            region = regions_by_start.get(child.node_key)
            if region is not None:
                workflow = runner_module._load_workflow_runtime_info(worker_db, ctx.workflow_id)
                if workflow is None:
                    raise RuntimeError(f"Workflow #{ctx.workflow_id} no existe para ejecutar el loop interno")

                def loop_log(line: str, node_key: str | None = None) -> None:
                    _write_super_node_child_log(
                        worker_ctx, node_key or region.start_key, "system", str(line),
                    )

                try:
                    region_status = runner_module._run_loop_region(
                        db=worker_db,
                        workflow=workflow,
                        execution_id=ctx.execution_id,
                        region=region,
                        nodes_by_key=all_children_by_key,
                        edges=edges,
                        node_exec_by_key={key: row.id for key, row in child_execution_rows.items()},
                        override_args=ctx.override_args,
                        cancel_event=ctx.cancel_event,
                        forced_node_keys=set(region.managed_keys),
                        log=loop_log,
                        disable_etl_cache_reuse=True,
                        parent_invocation_scope=getattr(ctx, "node_invocation_scope", ""),
                        inherited_retry_attempt=getattr(ctx, "node_retry_attempt", 1),
                    )
                except Exception as exc:
                    message = f"{type(exc).__name__}: {exc}"
                    for key in region.managed_keys:
                        _mark_super_node_child_execution(
                            worker_ctx,
                            {key: worker_db.get(NodeExecution, child_execution_rows[key].id)},
                            key,
                            ExecutionStatus.FAILED,
                            return_code=1,
                            error_message=message,
                        )
                    loop_log(message)
                    region_status = ExecutionStatus.FAILED
                worker_db.expire_all()
                for xcom in worker_db.scalars(
                    select(NodeXCom)
                    .where(NodeXCom.execution_id == ctx.execution_id)
                    .where(NodeXCom.node_key == region.end_key)
                ).all():
                    local_xcom[xcom.key] = xcom.value
                return_code = 0 if region_status == ExecutionStatus.SUCCESS else 130 if region_status == ExecutionStatus.CANCELLED else 1
                return child.node_key, region_status, return_code, None, local_xcom, None

            sensor_decisions = {SENSOR_WAITING_RETURN_CODE, SENSOR_NO_OUTPUT_RETURN_CODE,
                                SENSOR_DISABLED_RETURN_CODE, SENSOR_BOTH_RETURN_CODE}
            attempt_base = max(0, int(row.attempt or 1) - 1) if row is not None else 0
            max_attempts = 1 if resuming_child else max(0, child.max_retries) + 1
            return_code = CANCELLED_RETURN_CODE
            execution_error: str | None = None
            blocked_retry: Exception | None = None
            for attempt in range(1, max_attempts + 1):
                if worker_ctx.cancel_event.is_set():
                    break
                worker_ctx.node_retry_attempt = max(attempt, getattr(ctx, "node_retry_attempt", 1))
                if row is not None:
                    row.attempt = attempt_base + attempt
                    worker_db.commit()
                try:
                    return_code = execute_node(worker_ctx, child)
                    execution_error = None
                except SuperNodeApprovalPending:
                    if row is not None:
                        worker_db.refresh(row)
                    if row is not None and row.status == ExecutionStatus.CANCELLED:
                        return child.node_key, row.status, CANCELLED_RETURN_CODE, None, {}, None
                    _mark_super_node_child_execution(worker_ctx, worker_rows, child.node_key, ExecutionStatus.PAUSED)
                    return child.node_key, ExecutionStatus.PAUSED, None, None, {}, None
                except Exception as exc:
                    return_code = -1
                    execution_error = f"{type(exc).__name__}: {exc}"
                    if isinstance(exc, (PythonProjectRecoveryBlocked, EmailSubmissionUncertain)):
                        blocked_retry = exc
                    _write_super_node_child_log(worker_ctx, child.node_key, "stderr", f"[dagflow] {execution_error}")

                if (return_code in {0, CANCELLED_RETURN_CODE} or blocked_retry is not None
                        or (kind == NodeType.BRANCH and return_code == 1 and execution_error is None)
                        or (kind == NodeType.SENSOR and return_code in sensor_decisions and execution_error is None)
                        or attempt == max_attempts or worker_ctx.cancel_event.is_set()):
                    break
                delay = runner_module._retry_delay_seconds(child, attempt)
                _write_super_node_child_log(worker_ctx, child.node_key, "system",
                                           f"[dagflow] Reintento {attempt + 1}/{max_attempts} en {delay:.1f}s.")
                if runner_module._wait_for_retry(worker_ctx.cancel_event, delay):
                    break

            if return_code == 0 or (kind == NodeType.SENSOR and return_code == SENSOR_BOTH_RETURN_CODE):
                status = ExecutionStatus.SUCCESS
            elif kind == NodeType.SENSOR and return_code in sensor_decisions:
                status = ExecutionStatus.SKIPPED
            elif return_code == CANCELLED_RETURN_CODE or worker_ctx.cancel_event.is_set():
                status = ExecutionStatus.CANCELLED
                return_code = CANCELLED_RETURN_CODE
            else:
                status = ExecutionStatus.FAILED
                if not (kind == NodeType.BRANCH and return_code == 1) and not execution_error:
                    execution_error = f"Node failed with return code {return_code}."
            _mark_super_node_child_execution(
                worker_ctx,
                worker_rows,
                child.node_key,
                status,
                return_code=return_code,
                error_message=execution_error,
            )
            if kind == NodeType.SUPER_NODE and status == ExecutionStatus.SUCCESS and worker_db is not None:
                # Super nodes persist their passthrough outputs locally rather
                # than printing them. Collect those outputs for the outer group.
                for xcom in worker_db.scalars(
                    select(NodeXCom)
                    .where(NodeXCom.execution_id == ctx.execution_id)
                    .where(NodeXCom.node_key == child.node_key)
                ).all():
                    local_xcom[xcom.key] = xcom.value
            return child.node_key, status, return_code, execution_error, local_xcom, blocked_retry
        finally:
            if owns_db:
                worker_db.close()

    pending = set(child_by_key) - parent_status.keys()
    paused_for_approval = False
    futures: dict[Future, SimpleNamespace] = {}
    cancelled = False
    blocked_group_retry: Exception | None = None
    with ThreadPoolExecutor(
        max_workers=max_workers,
        thread_name_prefix=f"dagflow-super-{node.node_key}",
    ) as pool:
        while pending or futures:
            if cancelled or ctx.cancel_event.is_set():
                cancelled = True
                for key in sorted(pending, key=lambda item: order_index[item]):
                    child = child_by_key[key]
                    _mark_super_node_child_execution(
                        ctx,
                        child_execution_rows,
                        child.node_key,
                        ExecutionStatus.CANCELLED,
                        return_code=130,
                    )
                    parent_status[key] = ExecutionStatus.CANCELLED
                    parent_return_codes[key] = 130
                pending.clear()

            capacity = max_workers - len(futures)
            made_progress = False
            if capacity > 0 and not cancelled:
                for key in sorted(list(pending), key=lambda item: order_index[item]):
                    if capacity <= 0:
                        break
                    child = child_by_key[key]
                    if not parent_keys[key].issubset(parent_status):
                        continue
                    if not should_node_run(
                        child.node_key,
                        scheduler_edges,
                        parent_status,
                        parent_return_codes=parent_return_codes,
                        parent_node_types=parent_node_types,
                        parent_node_configs=parent_node_configs,
                        node_type=child.type,
                        node_config=child.config or {},
                    ):
                        pending.remove(key)
                        parent_status[key] = ExecutionStatus.SKIPPED
                        parent_return_codes[key] = 0
                        _mark_super_node_child_execution(
                            ctx,
                            child_execution_rows,
                            key,
                            ExecutionStatus.SKIPPED,
                        )
                        ctx.log(
                            "system",
                            f"[dagflow] Super nodo '{node.name}': '{child.name}' omitido por condiciones internas.",
                        )
                        made_progress = True
                        continue
                    pending.remove(key)
                    ctx.log(
                        "system",
                        f"[dagflow] Super nodo '{node.name}' >>> {child.name} ({node_type_value(child.type)})",
                    )
                    email_outcome = None
                    if coerce_node_type(child.type) == NodeType.SEND_EMAIL and uses_result_messages(child.config or {}):
                        email_outcome = email_result_for_node(
                            key, scheduler_edges, parent_status, parent_return_codes, parent_node_types, parent_node_configs,
                        )
                    futures[pool.submit(run_child, child, email_outcome)] = child
                    capacity -= 1
                    made_progress = True

            if not futures:
                if pending and not made_progress:
                    if paused_for_approval:
                        break
                    unresolved = ", ".join(sorted(pending, key=lambda item: order_index[item]))
                    raise RuntimeError(
                        f"Super nodo '{node.name}' tiene dependencias internas sin resolver: {unresolved}"
                    )
                continue

            done, _still_running = wait(
                futures,
                timeout=0.25,
                return_when=FIRST_COMPLETED,
            )
            for future in done:
                child = futures.pop(future)
                try:
                    key, status, return_code, execution_error, local_xcom, blocked_retry = future.result()
                    blocked_group_retry = blocked_group_retry or blocked_retry
                except Exception as exc:
                    if child_session_factory is not None:
                        parent_db.expire_all()
                    key = child.node_key
                    status = ExecutionStatus.FAILED
                    return_code = -1
                    execution_error = f"{type(exc).__name__}: {exc}"
                    local_xcom = {}
                    _mark_super_node_child_execution(
                        ctx,
                        child_execution_rows,
                        key,
                        ExecutionStatus.FAILED,
                        return_code=return_code,
                        error_message=execution_error,
                    )
                if status == ExecutionStatus.PAUSED:
                    paused_for_approval = True
                    continue
                record_result(key, status, return_code, execution_error)
                child_xcom[key] = local_xcom
                if status == ExecutionStatus.SUCCESS:
                    ctx.log("system", f"[dagflow] Super nodo '{node.name}' <<< {child.name} OK")
                elif (coerce_node_type(child.type) == NodeType.BRANCH and status == ExecutionStatus.FAILED
                      and return_code == 1 and execution_error is None):
                    ctx.log(
                        "system",
                        f"[dagflow] Super nodo '{node.name}': branch '{child.name}' evaluó FALSE.",
                    )
                elif status == ExecutionStatus.SKIPPED and coerce_node_type(child.type) == NodeType.SENSOR:
                    ctx.log(
                        "system",
                        f"[dagflow] Super nodo '{node.name}': sensor '{child.name}' terminó con rc={return_code}.",
                    )
                elif status == ExecutionStatus.CANCELLED:
                    cancelled = True
                else:
                    ctx.log(
                        "stderr",
                        f"[dagflow] Super nodo '{node.name}' <<< {child.name} FAILED (rc={return_code}): "
                        f"{execution_error or 'sin detalle adicional'}",
                    )

    if cancelled or ctx.cancel_event.is_set():
        ctx.log("system", f"[dagflow] Super nodo '{node.name}' cancelado.")
        return CANCELLED_RETURN_CODE
    if paused_for_approval:
        raise SuperNodeApprovalPending()
    if blocked_group_retry is not None:
        raise blocked_group_retry

    # The last child in topological order wins when parallel children share an output key.
    parent_passthrough_xcom: dict[str, Any] = {}
    for child in order:
        parent_passthrough_xcom.update(child_xcom.get(child.node_key, {}))

    for output_key, output_value in parent_passthrough_xcom.items():
        _record_super_node_xcom(ctx, node.node_key, output_key, output_value)
    if parent_passthrough_xcom:
        ctx.log(
            "system",
            f"[dagflow] Super nodo '{node.name}': publicó {len(parent_passthrough_xcom)} XCom(s) como salida del contenedor.",
        )

    return 1 if any_failure else 0


def _normalize_cdp_status(value: Any) -> str:
    status = re.sub(r"[^a-z0-9]+", "_", str(value or "").strip().lower()).strip("_")
    for prefix in ("engine_", "job_", "run_", "session_"):
        if status.startswith(prefix):
            return status[len(prefix):]
    return status


def _classify_cdp_status(value: Any) -> str:
    status = _normalize_cdp_status(value)
    if not status:
        return ""
    if any(token in status for token in ("succeed", "success", "completed", "finished", "complete")):
        return "success"
    if any(token in status for token in ("fail", "error", "timeout", "timedout", "cancel", "stop", "killed")):
        return "failed"
    if any(
        token in status
        for token in ("running", "starting", "queued", "pending", "scheduling", "provision", "submitted")
    ):
        return "running"
    return "unknown"


def _wait_for_cancel(cancel_event: Any, seconds: float) -> bool:
    wait = getattr(cancel_event, "wait", None)
    if callable(wait):
        return bool(wait(seconds))

    deadline = time.monotonic() + max(0.0, seconds)
    while time.monotonic() < deadline:
        if cancel_event.is_set():
            return True
        time.sleep(min(0.2, max(0.0, deadline - time.monotonic())))
    return bool(cancel_event.is_set())


def _publish_table_results(ctx: ExecutionContext, node: Node, *, node_outputs: dict | None = None) -> None:
    declared = (node.config or {}).get("output_tables")
    if not declared:
        return
    from ..services.published_tables import MAX_OUTPUTS, publish_node_tables

    outputs = declared
    if isinstance(declared, list) and len(declared) <= MAX_OUTPUTS:
        workflow = _workflow_runtime_context(ctx)
        parameters = _runtime_workflow_parameters(ctx, workflow)
        resolved = []
        for item in declared:
            try:
                if workflow and workflow.owner_id is not None and contains_variable_reference(item):
                    item = resolve_variables(item, db=ctx.db, owner_id=workflow.owner_id, parameters=parameters)
                if contains_xcom_reference(item):
                    item = resolve_xcom_references(item, db=ctx.db, execution_id=ctx.execution_id,
                                                   workflow_id=ctx.workflow_id,
                                                   node_outputs=(node.node_key, node_outputs) if node_outputs is not None else None)
                if isinstance(item, dict) and isinstance(item.get("cutoff"), list) and len(item["cutoff"]) == 1:
                    item = {**item, "cutoff": item["cutoff"][0]}
            except (VariableResolutionError, XComResolutionError):
                item = None
            resolved.append(item)
        outputs = resolved
    results = publish_node_tables(ctx, node, outputs)
    if not results:
        return
    _emit_xcom(ctx, "published_tables", results)
    for item in results:
        if item["status"] == "published":
            ctx.log("system", f"[dagflow] Tabla publicada: {item['table']} · corte {item['cutoff']} · {item['rows']} filas.")
        else:
            ctx.log("system", f"[dagflow] Registro de tabla {item.get('table', item.get('output', 'de salida'))}: {item['message']}")


def _execute_run_cdp_job(ctx: ExecutionContext, node: Node) -> int:
    config = node.config or {}
    api_key_secret_id = config.get("api_key_secret_id")
    if not api_key_secret_id:
        raise RuntimeError("run_cdp_job node requires config.api_key_secret_id")

    api_key = _resolve_node_secret(ctx, api_key_secret_id, "run_cdp_job API key")
    request_timeout = int(config.get("request_timeout_seconds") or 60)

    cml_host = str(config.get("cml_host") or "").strip()
    project_id = str(config.get("project_id") or "").strip()
    job_id = str(config.get("job_id") or "").strip()
    project_name = str(config.get("project_name") or project_id).strip()
    job_name = str(config.get("job_name") or job_id).strip()
    if not cml_host:
        raise RuntimeError("run_cdp_job node requires config.cml_host")
    if not project_id:
        raise RuntimeError("run_cdp_job node requires config.project_id")
    if not job_id:
        raise RuntimeError("run_cdp_job node requires config.job_id")

    script_path = str(config.get("job_script_path") or config.get("script") or "").strip()
    script_content = config.get("job_script_content")
    should_update_script = config.get("job_script_apply_before_run", True)
    if isinstance(should_update_script, str):
        should_update_script = should_update_script.lower() not in {"false", "0", "no"}
    else:
        should_update_script = bool(should_update_script)

    job_arguments = str(config.get("job_arguments") or "").strip() or None
    job_environment: dict[str, Any] | None = None
    raw_environment = config.get("job_environment")
    if isinstance(raw_environment, dict):
        job_environment = raw_environment
    elif isinstance(raw_environment, str) and raw_environment.strip():
        try:
            parsed_environment = json.loads(raw_environment)
            if isinstance(parsed_environment, dict):
                job_environment = parsed_environment
        except json.JSONDecodeError as exc:
            raise RuntimeError("run_cdp_job config.job_environment must be valid JSON") from exc

    wait_for_completion = config.get("wait_for_completion", True)
    if isinstance(wait_for_completion, str):
        wait_for_completion = wait_for_completion.lower() not in {"false", "0", "no"}
    else:
        wait_for_completion = bool(wait_for_completion)
    poll_interval = max(2, int(config.get("poll_interval_seconds") or 15))

    concurrency_policy = str(config.get("concurrency_policy") or "block_if_running").strip().lower()
    lock_key: str | None = None
    lock_acquired = False
    if concurrency_policy not in {"allow_parallel", "parallel", "none", "off"}:
        lock_key = cdp_job_lock_key(cml_host, project_id, job_id)
        ttl_seconds = int(
            config.get("concurrency_lock_ttl_seconds")
            or max(21600, int(getattr(node, "timeout_seconds", 0) or 0) + 600)
        )
        lock_acquired, existing_lock = acquire_runtime_lock(
            ctx.db,
            lock_key=lock_key,
            owner_type="cdp_job",
            execution_id=ctx.execution_id,
            node_key=node.node_key,
            metadata={
                "cml_host": cml_host,
                "project_id": project_id,
                "project_name": project_name,
                "job_id": job_id,
                "job_name": job_name,
            },
            ttl_seconds=ttl_seconds,
        )
        if not lock_acquired:
            raise RuntimeError(
                "El CDP/CML job ya tiene una ejecución activa en Dagflow: "
                f"{describe_runtime_lock(existing_lock)}. "
                "Espera a que termine o configura concurrency_policy='allow_parallel' si este job permite paralelismo real."
        )
        ctx.log("system", f"[dagflow] CDP/CML job lock acquired for '{job_name}'")

    run_id: str | None = None
    remote_stop_requested = False
    remote_run_detached_or_terminal = False

    def _stop_remote_run(reason: str) -> None:
        nonlocal remote_stop_requested
        if remote_stop_requested or remote_run_detached_or_terminal or not run_id:
            return
        remote_stop_requested = True
        ctx.log("system", f"[dagflow] Cancelling CDP/CML job run ({reason})")
        try:
            stop_job_run(
                cml_host,
                api_key=api_key,
                project_id=project_id,
                job_id=job_id,
                run_id=run_id,
                timeout=request_timeout,
            )
            ctx.log("system", "[dagflow] CDP/CML job run cancel requested")
        except Exception as exc:
            ctx.log("stderr", f"[dagflow] Failed to stop CDP/CML job run: {exc}")

    try:
        if ctx.cancel_event.is_set():
            ctx.log("system", "[dagflow] CDP/CML job launch skipped because node was stopped")
            return 130
        if should_update_script and script_path and isinstance(script_content, str) and script_content != "":
            ctx.log("system", f"[dagflow] Updating CML job script before launch: {script_path}")
            upload_project_file(
                cml_host,
                api_key=api_key,
                project_id=project_id,
                file_path=script_path,
                content=script_content,
                overwrite=True,
                timeout=request_timeout,
            )
            ctx.log("system", "[dagflow] CML job script updated")

        ctx.log(
            "system",
            f"[dagflow] Launching CDP/CML job '{job_name}' in project '{project_name}' via cmlapi",
        )
        created = start_job_run(
            cml_host,
            api_key=api_key,
            project_id=project_id,
            job_id=job_id,
            arguments=job_arguments,
            environment=job_environment,
            timeout=request_timeout,
        )
        run_id = extract_response_id(created)
        status = extract_status(created)
        if run_id:
            ctx.log("system", f"[dagflow] CDP/CML job run created: {run_id}")
            _emit_xcom(ctx, "cdp_run_id", run_id)
        if status:
            ctx.log("system", f"[dagflow] CDP/CML job run initial status: {status}")
        if ctx.cancel_event.is_set():
            _stop_remote_run("Dagflow node stop")
            return 130
        initial_class = _classify_cdp_status(status)
        if initial_class == "success":
            remote_run_detached_or_terminal = True
            _emit_xcom(ctx, "cdp_status", "success")
            _publish_table_results(ctx, node)
            return 0
        if initial_class == "failed":
            remote_run_detached_or_terminal = True
            _emit_xcom(ctx, "cdp_status", "failed")
            return 1

        if not wait_for_completion:
            remote_run_detached_or_terminal = True
            ctx.log("system", "[dagflow] CDP/CML job run launched in detached mode; Dagflow will not own remote cancellation after this node finishes")
            if config.get("output_tables"):
                ctx.log("system", "[dagflow] Activa la espera de finalización de CDP para publicar sus tablas de salida.")
            return 0
        if not run_id:
            ctx.log("stderr", "[dagflow] CDP/CML API did not return a run id; cannot poll completion")
            return 1

        started = time.monotonic()
        last_status = _normalize_cdp_status(status)

        while True:
            if ctx.cancel_event.is_set():
                _stop_remote_run("Dagflow node stop")
                return 130

            current = get_job_run(
                cml_host,
                api_key=api_key,
                project_id=project_id,
                job_id=job_id,
                run_id=run_id,
                timeout=request_timeout,
            )
            current_status = extract_status(current)
            current_normalized = _normalize_cdp_status(current_status)
            if current_normalized and current_normalized != last_status:
                ctx.log("system", f"[dagflow] CDP/CML job run status: {current_normalized}")
                last_status = current_normalized
            status_class = _classify_cdp_status(current_status)
            if status_class == "success":
                remote_run_detached_or_terminal = True
                ctx.log("system", "[dagflow] CDP/CML job run succeeded")
                _emit_xcom(ctx, "cdp_status", "success")
                _publish_table_results(ctx, node)
                return 0
            if status_class == "failed":
                remote_run_detached_or_terminal = True
                ctx.log("stderr", f"[dagflow] CDP/CML job run finished with status: {current_normalized or current_status}")
                _emit_xcom(ctx, "cdp_status", "failed")
                return 1
            if node.timeout_seconds and time.monotonic() - started > node.timeout_seconds:
                ctx.log("stderr", f"[dagflow] CDP/CML job run polling timed out after {node.timeout_seconds}s")
                _stop_remote_run("Dagflow node timeout")
                return 124
            if _wait_for_cancel(ctx.cancel_event, poll_interval):
                continue
    finally:
        if ctx.cancel_event.is_set():
            _stop_remote_run("Dagflow node stop")
        if lock_key and lock_acquired:
            try:
                release_runtime_lock(
                    ctx.db,
                    lock_key=lock_key,
                    execution_id=ctx.execution_id,
                    node_key=node.node_key,
                )
                ctx.log("system", f"[dagflow] CDP/CML job lock released for '{job_name}'")
            except Exception as exc:
                ctx.log("stderr", f"[dagflow] Failed to release CDP/CML job lock: {exc}")


def _split_atlas_list(value: Any) -> list[Any]:
    if value is None:
        return []
    if isinstance(value, list):
        raw_items = value
    else:
        raw_items = [part.strip() for part in re.split(r"[\n,;]+", str(value)) if part.strip()]

    parsed: list[Any] = []
    for item in raw_items:
        if isinstance(item, (int, float)) and not isinstance(item, bool):
            parsed.append(int(item))
            continue
        raw = str(item).strip()
        if not raw:
            continue
        parsed.append(int(raw) if re.fullmatch(r"\d+", raw) else raw)
    return parsed


def _atlas_bool(value: Any, default: bool = False) -> bool:
    if value is None:
        return default
    if isinstance(value, str):
        return value.strip().lower() not in {"", "0", "false", "no", "off"}
    return bool(value)


def _atlas_optional_int(value: Any) -> int | None:
    if value is None or str(value).strip() == "":
        return None
    return int(value)


def _atlas_auto_join(config: dict) -> dict[str, Any] | None:
    raw = config.get("auto_join")
    auto_join = raw if isinstance(raw, dict) else {}
    output_table = str(auto_join.get("output_table") or config.get("auto_join_output_table") or "").strip()
    enabled = (
        _atlas_bool(config.get("configure_auto_join"), False)
        if "configure_auto_join" in config
        else bool(output_table)
    )
    if not enabled:
        return None
    if not output_table:
        raise RuntimeError("atlas_generator_yaml requires auto_join.output_table")
    join_batch_size = _positive_int(auto_join.get("join_batch_size") or 2, 2, minimum=1)
    join_batch_size = min(5, join_batch_size)
    payload: dict[str, Any] = {
        "output_table": output_table,
        "use_compute": _atlas_bool(auto_join.get("use_compute"), False),
        "use_compute_result": _atlas_bool(auto_join.get("use_compute_result"), False),
        "join_batch_size": join_batch_size,
    }
    exclude_columns = _split_atlas_list(auto_join.get("exclude_columns"))
    if exclude_columns:
        payload["exclude_columns"] = [str(column) for column in exclude_columns]
    return payload


def _execute_atlas_generator_yaml(ctx: ExecutionContext, node: Node) -> int:
    config = node.config or {}
    yaml_path = str(config.get("yaml_path") or "").strip()
    yaml_text = config.get("yaml_text_override")
    if not yaml_path and not yaml_text:
        raise RuntimeError("atlas_generator_yaml requires config.yaml_path")

    python = _validate_executable_available(
        _resolve_python_executable(config.get("python_executable"), ctx=ctx),
        label="Atlas Python",
    )
    init_kwargs: dict[str, Any] = {}
    has_atlas_param_values = any(
        str(config.get(key) or "").strip()
        for key in ("memory_size_limit", "dsn_preferencia", "process_zone")
    )
    configure_atlas_params = (
        _atlas_bool(config.get("configure_atlas_params"), False)
        if "configure_atlas_params" in config
        else has_atlas_param_values
    )
    if configure_atlas_params:
        memory_size_limit = _atlas_optional_int(config.get("memory_size_limit"))
        if memory_size_limit is not None:
            init_kwargs["memory_size_limit"] = memory_size_limit
        for key in ("dsn_preferencia", "process_zone"):
            value = str(config.get(key) or "").strip()
            if value:
                init_kwargs[key] = value

    frequency = str(config.get("frequency") or "monthly").strip().lower()
    if frequency not in {"monthly", "daily", "yearly"}:
        raise RuntimeError("atlas_generator_yaml frequency must be monthly, daily or yearly")
    forced_date = _split_atlas_list(config.get("forced_date"))
    auto_join = _atlas_auto_join(config)

    selected_modules = config.get("selected_modules") if isinstance(config.get("selected_modules"), list) else []
    selected_features = config.get("selected_features") if isinstance(config.get("selected_features"), dict) else {}
    feature_overrides = config.get("feature_overrides") if isinstance(config.get("feature_overrides"), dict) else {}
    has_runtime_yaml_changes = bool(
        yaml_text
        or selected_modules
        or selected_features
        or feature_overrides
    )

    source_yaml_path: Path | None = None
    if yaml_path:
        try:
            source_yaml_path = atlas_yaml_service.resolve_yaml_path(yaml_path)
        except atlas_yaml_service.AtlasYamlError:
            if not yaml_text:
                raise
            source_yaml_path = Path(yaml_path).expanduser()
    runtime_yaml_path: Path
    temp_dir: tempfile.TemporaryDirectory[str] | None = None
    try:
        if has_runtime_yaml_changes:
            rendered = atlas_yaml_service.render_runtime_yaml(
                yaml_path=yaml_path or None,
                yaml_text=str(yaml_text) if yaml_text else None,
                selected_modules=[str(item) for item in selected_modules],
                selected_features=selected_features,  # type: ignore[arg-type]
                feature_overrides=feature_overrides,  # type: ignore[arg-type]
            )
            temp_parent = source_yaml_path.parent if source_yaml_path and source_yaml_path.parent.exists() else None
            try:
                temp_dir = tempfile.TemporaryDirectory(
                    prefix=".dagflow-atlas-",
                    dir=str(temp_parent) if temp_parent else None,
                )
            except OSError:
                temp_dir = tempfile.TemporaryDirectory(prefix=".dagflow-atlas-")
            runtime_yaml_path = Path(temp_dir.name) / (source_yaml_path.name if source_yaml_path else "atlas_runtime.yaml")
            runtime_yaml_path.write_text(str(rendered["yaml_text"]), encoding="utf-8")
            ctx.log(
                "system",
                f"[dagflow] Atlas runtime YAML materialized with "
                f"{rendered['module_count']} module(s) and {rendered['feature_count']} feature(s)",
            )
        else:
            runtime_yaml_path = source_yaml_path or Path("")
            inspected = atlas_yaml_service.inspect_atlas_yaml(yaml_path=str(runtime_yaml_path))
            atlas_yaml_service.validate_executable_atlas_yaml_summary(inspected)
            ctx.log(
                "system",
                f"[dagflow] Atlas YAML inspected with "
                f"{inspected['module_count']} module(s) and {inspected['feature_count']} feature(s)",
            )

        runtime_yaml_path = runtime_yaml_path.expanduser().resolve()
        if not runtime_yaml_path.exists():
            raise RuntimeError(f"Atlas runtime YAML was not found: {runtime_yaml_path}")
        cwd = runtime_yaml_path.parent.resolve() if runtime_yaml_path.parent.exists() else None

        if config.get("install_atlas_generator", True) is not False:
            ctx.log("system", f"[dagflow] Ensuring {ATLAS_GENERATOR_PACKAGE_SPEC} is installed ...")
            install_rc = run_subprocess(
                [python, "-m", "pip", "install", "-q", ATLAS_GENERATOR_PACKAGE_SPEC],
                cwd=cwd,
                env=_python_project_env(cwd or Path.cwd(), python),
                on_line=ctx.log,
                cancel_event=ctx.cancel_event,
                timeout=node.timeout_seconds or 0,
            )
            if install_rc != 0:
                ctx.log("stderr", f"[dagflow] atlas-generator install exited with code {install_rc}")
                return install_rc
        import_check_rc = run_subprocess(
            [
                python,
                "-c",
                (
                    "import re\n"
                    "from importlib import metadata\n"
                    "from atlas_generator.atlas import Atlas\n"
                    f"minimum = {ATLAS_GENERATOR_MIN_VERSION!r}\n"
                    "current = metadata.version('atlas-generator')\n"
                    "def _parts(value):\n"
                    "    parts = []\n"
                    "    for item in re.split(r'[^0-9]+', value):\n"
                    "        if item:\n"
                    "            parts.append(int(item))\n"
                    "    return tuple((parts + [0, 0, 0])[:3])\n"
                    "if _parts(current) < _parts(minimum) or (_parts(current) == _parts(minimum) and re.search(r'(?:a|b|rc|dev)\\d*$', current)):\n"
                    "    raise SystemExit(f'atlas-generator {current} is lower than required {minimum}')\n"
                    "print(f'atlas-generator {current} import OK')\n"
                ),
            ],
            cwd=cwd,
            env=_python_project_env(cwd or Path.cwd(), python),
            on_line=ctx.log,
            cancel_event=ctx.cancel_event,
            timeout=node.timeout_seconds or 0,
        )
        if import_check_rc != 0:
            ctx.log(
                "stderr",
                "[dagflow] No se pudo importar atlas_generator.atlas.Atlas en el Python seleccionado. "
                "Valida python_executable, entorno virtual, PATH y permisos de instalación.",
            )
            return import_check_rc

        run_kwargs: dict[str, Any] = {"frequency": frequency}
        if forced_date:
            run_kwargs["forced_date"] = forced_date
        if auto_join is not None:
            run_kwargs["auto_join"] = auto_join
        script_payload = {
            "yaml_path": str(runtime_yaml_path),
            "init_kwargs": init_kwargs,
            "run_kwargs": run_kwargs,
        }
        if temp_dir is None:
            script_parent = cwd if cwd and cwd.exists() else None
            try:
                temp_dir = tempfile.TemporaryDirectory(
                    prefix=".dagflow-atlas-run-",
                    dir=str(script_parent) if script_parent else None,
                )
            except OSError:
                temp_dir = tempfile.TemporaryDirectory(prefix=".dagflow-atlas-run-")
        script_path = (Path(temp_dir.name) / "run_atlas_yaml.py").resolve()
        script_path.write_text(
            "import json\n"
            "import os\n"
            "import sys\n"
            "import traceback\n\n"
            "os.environ.setdefault('PYTHONUTF8', '1')\n"
            "os.environ.setdefault('PYTHONIOENCODING', 'utf-8:replace')\n\n"
            "def _dagflow_force_utf8_streams():\n"
            "    for stream_name in ('stdout', 'stderr'):\n"
            "        stream = getattr(sys, stream_name, None)\n"
            "        if stream is None:\n"
            "            continue\n"
            "        reconfigure = getattr(stream, 'reconfigure', None)\n"
            "        if callable(reconfigure):\n"
            "            try:\n"
            "                reconfigure(encoding='utf-8', errors='replace')\n"
            "            except Exception:\n"
            "                pass\n\n"
            "_dagflow_force_utf8_streams()\n\n"
            "from atlas_generator.atlas import Atlas\n\n"
            f"payload = json.loads({json.dumps(json.dumps(script_payload, ensure_ascii=False))})\n"
            "try:\n"
            "    atlas = Atlas(**payload['init_kwargs'])\n"
            "    atlas.run_yaml_prod(payload['yaml_path'], **payload['run_kwargs'])\n"
            "except UnicodeEncodeError as exc:\n"
            "    print('[dagflow] Atlas failed while encoding text output. Dagflow forced UTF-8, '\n"
            "          'but a dependency still attempted to use a legacy Windows charmap.', file=sys.stderr)\n"
            "    print(f'[dagflow] Encoding error detail: {exc}', file=sys.stderr)\n"
            "    traceback.print_exc()\n"
            "    raise\n",
            encoding="utf-8",
        )
        if not script_path.exists():
            raise RuntimeError(f"Atlas runner script was not created: {script_path}")
        ctx.log("system", f"[dagflow] Running atlas-generator YAML: {runtime_yaml_path}")
        ctx.log("system", f"[dagflow] Atlas runner script: {script_path}")
        return run_subprocess(
            [python, str(script_path)],
            cwd=cwd,
            env=_python_project_env(cwd or Path.cwd(), python),
            on_line=ctx.log,
            cancel_event=ctx.cancel_event,
            timeout=node.timeout_seconds or 0,
        )
    finally:
        if temp_dir is not None:
            temp_dir.cleanup()


def _query_lz_return_statement_index(
    statements: list[str],
    raw_index: Any | None,
    result_indexes: list[int] | None = None,
) -> int | None:
    result_indexes = result_indexes or query_lz_result_statement_indexes(statements)
    if not result_indexes:
        return None
    try:
        selected = int(raw_index) - 1
    except (TypeError, ValueError):
        selected = result_indexes[0]
    return selected if selected in result_indexes else result_indexes[0]


def _validate_impala_executable_sql(
    sql: str,
    return_statement_index: Any | None = None,
    allow_non_cacheable_result: bool = False,
) -> Optional[str]:
    return validate_query_lz_executable_sql(
        sql,
        return_statement_index=return_statement_index,
        allow_non_cacheable_result=allow_non_cacheable_result,
    )


def _odbc_rows_to_dataframe(columns: list[str], rows: list[dict[str, str]]) -> Any:
    try:
        import polars as pl
    except ImportError as exc:
        raise RuntimeError(
            "El motor de datos requerido para cachear resultados de Query LZ no está instalado. "
            "Reinstala los requirements del backend."
        ) from exc
    if not columns:
        raise RuntimeError("query_lz SELECT no retornó columnas para cachear.")
    if not rows:
        return pl.DataFrame({column: pl.Series(column, [], dtype=pl.String) for column in columns})
    schema = {column: pl.String for column in columns}
    try:
        return pl.from_dicts(rows, schema=schema, strict=False)
    except TypeError:
        return pl.DataFrame({column: [row.get(column) for row in rows] for column in columns})


_QUERY_LZ_DEFAULT_PREVIEW_LIMIT = 10_000
_QUERY_LZ_DEFAULT_FETCH_BATCH_SIZE = 50_000
_QUERY_LZ_DEFAULT_MAX_PREVIEW_CELLS = 5_000_000
_QUERY_LZ_DEFAULT_MAX_BATCH_CELLS = 5_000_000
_QUERY_LZ_MAX_PREVIEW_LIMIT = 1_000_000
_QUERY_LZ_MAX_FETCH_BATCH_SIZE = 250_000
_QUERY_LZ_MAX_PREVIEW_CELLS = 100_000_000
_QUERY_LZ_MAX_BATCH_CELLS = 50_000_000
_QUERY_LZ_DEFAULT_TIMEOUT_MINUTES = 55
_QUERY_LZ_MAX_TIMEOUT_MINUTES = 10_080


@dataclass
class _QueryLzCacheResult:
    ok: bool
    exit_code: int
    output_path: str = ""
    prepared_output_path: str = ""
    schema: dict[str, str] | None = None
    row_count: int = 0
    result_mode: str = "full"
    preview_limit: int | None = None
    batch_size: int = _QUERY_LZ_DEFAULT_FETCH_BATCH_SIZE
    effective_batch_size: int | None = None
    max_preview_cells: int | None = None
    max_batch_cells: int = _QUERY_LZ_DEFAULT_MAX_BATCH_CELLS
    effective_preview_limit: int | None = None
    preview_capped_by_cells: bool = False
    message: str = ""


def _query_lz_positive_int(
    config: Mapping[str, Any],
    *keys: str,
    default: int,
    minimum: int = 1,
    maximum: int,
) -> int:
    raw: Any = None
    for key in keys:
        if key in config:
            raw = config.get(key)
            break
    try:
        value = int(raw)
    except (TypeError, ValueError):
        value = default
    return max(minimum, min(maximum, value))


def _query_lz_timeout_seconds(config: Mapping[str, Any]) -> int | None:
    if config.get("query_timeout_enabled") is False:
        return None
    minutes = _query_lz_positive_int(
        config,
        "query_timeout_minutes",
        default=_QUERY_LZ_DEFAULT_TIMEOUT_MINUTES,
        minimum=1,
        maximum=_QUERY_LZ_MAX_TIMEOUT_MINUTES,
    )
    return minutes * 60


def _query_lz_result_message(
    exit_code: int,
    message: str,
    timeout_seconds: int | None,
) -> str:
    if exit_code != 124 or timeout_seconds is None:
        return message
    minutes = max(1, int(timeout_seconds) // 60)
    return (
        "Consulta cancelada automáticamente al alcanzar el límite "
        f"configurado de {minutes} minuto(s)."
    )


def _query_lz_result_mode(config: Mapping[str, Any]) -> str:
    raw = str(
        config.get("result_mode")
        or config.get("query_lz_result_mode")
        or config.get("select_result_mode")
        or ""
    ).strip().lower()
    if raw in {"preview", "sample", "limited", "limit", "vista_previa"}:
        return "preview"
    if raw in {"full", "complete", "completo", "all", "todos"}:
        return "full"
    return "full"


def _query_lz_preview_limit(config: Mapping[str, Any]) -> int:
    return _query_lz_positive_int(
        config,
        "preview_limit",
        "query_lz_preview_limit",
        default=_QUERY_LZ_DEFAULT_PREVIEW_LIMIT,
        minimum=1,
        maximum=_QUERY_LZ_MAX_PREVIEW_LIMIT,
    )


def _query_lz_fetch_batch_size(config: Mapping[str, Any]) -> int:
    return _query_lz_positive_int(
        config,
        "fetch_batch_size",
        "query_lz_fetch_batch_size",
        default=_QUERY_LZ_DEFAULT_FETCH_BATCH_SIZE,
        minimum=1_000,
        maximum=_QUERY_LZ_MAX_FETCH_BATCH_SIZE,
    )


def _query_lz_max_preview_cells(config: Mapping[str, Any]) -> int:
    return _query_lz_positive_int(
        config,
        "max_preview_cells",
        "preview_max_cells",
        "query_lz_max_preview_cells",
        default=_QUERY_LZ_DEFAULT_MAX_PREVIEW_CELLS,
        minimum=1_000,
        maximum=_QUERY_LZ_MAX_PREVIEW_CELLS,
    )


def _query_lz_max_batch_cells(config: Mapping[str, Any]) -> int:
    return _query_lz_positive_int(
        config,
        "max_batch_cells",
        "batch_max_cells",
        "query_lz_max_batch_cells",
        default=_QUERY_LZ_DEFAULT_MAX_BATCH_CELLS,
        minimum=1_000,
        maximum=_QUERY_LZ_MAX_BATCH_CELLS,
    )


def _query_lz_preview_sql(statement: str, limit: int) -> str:
    clean = statement.strip().rstrip(";").strip()
    if not clean or not query_lz_statement_returns_rows(clean):
        return statement
    normalized = re.sub(r"\s+", " ", clean.lower()).strip()
    if normalized.startswith("with"):
        if re.search(r"\blimit\s+\d+(\s+offset\s+\d+)?\s*$", normalized):
            return clean
        return f"{clean}\nLIMIT {int(limit)}"
    return f"SELECT * FROM (\n{clean}\n) dagflow_preview LIMIT {int(limit)}"


def _query_lz_effective_result_statement(
    statement: str,
    config: Mapping[str, Any],
) -> tuple[str, str, int | None]:
    mode = _query_lz_result_mode(config)
    if mode != "preview":
        return statement, "full", None
    limit = _query_lz_preview_limit(config)
    return _query_lz_preview_sql(statement, limit), "preview", limit


def _cache_query_lz_rows_to_parquet(
    *,
    ctx: ExecutionContext,
    node: Node,
    dsn: str,
    statement: str,
    statement_number: int,
    total_statements: int,
    timeout_seconds: int | None,
    config: Mapping[str, Any],
) -> _QueryLzCacheResult:
    try:
        import pyarrow as pa
        import pyarrow.parquet as pq
    except ImportError as exc:
        raise RuntimeError(
            "pyarrow es requerido para cachear resultados grandes de Query LZ. "
            "Reinstala los requirements del backend."
        ) from exc

    effective_statement, result_mode, preview_limit = _query_lz_effective_result_statement(statement, config)
    batch_size = _query_lz_fetch_batch_size(config)
    max_batch_cells = _query_lz_max_batch_cells(config)
    max_preview_cells = _query_lz_max_preview_cells(config) if result_mode == "preview" else None
    mode_message = (
        f"Vista previa: máximo {preview_limit} fila(s) y {max_preview_cells:,} celda(s) efectivas."
        if result_mode == "preview"
        else "Modo completo: streaming por lotes hacia cache Parquet."
    )
    _log_query_lz_statement(
        ctx,
        statement_number,
        total_statements,
        "running",
        effective_statement,
        f"{mode_message} Batch ODBC solicitado={batch_size}, tope por lote={max_batch_cells:,} celda(s).",
    )

    final_output_path = dataframe_cache_output_path(ctx, node, dict(config))
    with tempfile.NamedTemporaryFile(
        delete=False,
        suffix=".parquet",
        prefix=f"dagflow_query_lz_{ctx.execution_id}_{safe_cache_part(node.node_key)}_",
    ) as temp_file:
        temp_path = Path(temp_file.name)
    temp_path.unlink(missing_ok=True)
    temp_config = dict(config)
    temp_config["output_path"] = str(temp_path)
    output_path = prepare_dataframe_cache_output(ctx, node, temp_config)
    parquet_path = Path(output_path)
    writer: Any | None = None
    columns_seen: list[str] = []
    row_count = 0
    next_log_rows = max(batch_size, 250_000)
    failed = False

    def _ensure_writer(columns: list[str]) -> None:
        nonlocal writer, columns_seen, row_count, next_log_rows
        if not columns:
            return
        if not columns_seen:
            columns_seen = list(columns)
            schema = pa.schema([(column, pa.string()) for column in columns_seen])
            writer = pq.ParquetWriter(output_path, schema, compression="zstd")

    def _write_columnar_batch(columns: list[str], column_values: list[list[str]]) -> None:
        nonlocal writer, row_count, next_log_rows
        _ensure_writer(columns)
        if writer is None or not columns_seen:
            return
        arrays = [
            pa.array(column_values[index] if index < len(column_values) else [], type=pa.string())
            for index, _column in enumerate(columns_seen)
        ]
        table = pa.Table.from_arrays(arrays, names=columns_seen)
        writer.write_table(table)
        batch_rows = table.num_rows
        row_count += batch_rows
        if row_count >= next_log_rows:
            ctx.log(
                "system",
                f"[dagflow] Query LZ recibió {row_count} fila(s) en streaming ODBC.",
            )
            while next_log_rows <= row_count:
                next_log_rows += max(batch_size, 250_000)

    def _write_batch(columns: list[str], rows: list[dict[str, str]]) -> None:
        nonlocal writer, row_count, next_log_rows
        _ensure_writer(columns)
        if writer is None or not columns_seen:
            return
        arrays = [
            pa.array([row.get(column, "") for row in rows], type=pa.string())
            for column in columns_seen
        ]
        table = pa.Table.from_arrays(arrays, names=columns_seen)
        writer.write_table(table)
        row_count += len(rows)
        if row_count >= next_log_rows:
            ctx.log(
                "system",
                f"[dagflow] Query LZ recibió {row_count} fila(s) en streaming ODBC.",
            )
            while next_log_rows <= row_count:
                next_log_rows += max(batch_size, 250_000)

    result: Any | None = None
    try:
        result = odbc_runner.fetch_rows_batched(
            dsn,
            effective_statement,
            on_batch=_write_batch,
            batch_size=batch_size,
            max_rows=preview_limit if result_mode == "preview" else None,
            max_batch_cells=max_batch_cells,
            max_result_cells=max_preview_cells if result_mode == "preview" else None,
            timeout_seconds=timeout_seconds,
            execution_id=ctx.execution_id,
            node_key="query_lz",
            cancel_event=ctx.cancel_event,
            on_columnar_batch=_write_columnar_batch,
        )
        if not result.ok:
            failed = True
            cancelled = result.exit_code == CANCELLED_RETURN_CODE or ctx.cancel_event.is_set()
            result_message = _query_lz_result_message(result.exit_code, result.message, timeout_seconds)
            _log_query_lz_statement(
                ctx,
                statement_number,
                total_statements,
                "cancelled" if cancelled else "failed",
                effective_statement,
                result_message,
            )
            if cancelled:
                ctx.log("system", "[dagflow] Query LZ cancelada mientras recuperaba filas.")
                return _QueryLzCacheResult(False, CANCELLED_RETURN_CODE, message=result_message)
            ctx.log("stderr", f"[dagflow] {result_message}")
            return _QueryLzCacheResult(False, result.exit_code or 1, message=result_message)

        if not result.columns:
            failed = True
            raise RuntimeError("query_lz SELECT no retornó columnas para cachear.")

        if writer is None:
            columns_seen = list(result.columns)
            schema = pa.schema([(column, pa.string()) for column in columns_seen])
            writer = pq.ParquetWriter(output_path, schema, compression="zstd")
            empty_arrays = [pa.array([], type=pa.string()) for _column in columns_seen]
            writer.write_table(pa.Table.from_arrays(empty_arrays, names=columns_seen))
    finally:
        if writer is not None:
            writer.close()
        if failed:
            try:
                parquet_path.unlink(missing_ok=True)
            except OSError:
                pass

    schema_map = {column: "String" for column in columns_seen}
    effective_batch_size = getattr(result, "effective_batch_size", None)
    effective_preview_limit = getattr(result, "effective_max_rows", None) if result_mode == "preview" else None
    preview_capped_by_cells = (
        result_mode == "preview"
        and preview_limit is not None
        and effective_preview_limit is not None
        and effective_preview_limit < preview_limit
        and row_count >= effective_preview_limit
    )
    if preview_capped_by_cells:
        ctx.log(
            "system",
            "[dagflow] Query LZ limitó la vista previa a "
            f"{row_count} fila(s) por tope de celdas ({max_preview_cells:,}).",
        )
    _log_query_lz_statement(
        ctx,
        statement_number,
        total_statements,
        "success",
        effective_statement,
        f"{row_count} fila(s), {len(columns_seen)} columna(s).",
    )
    ctx.log(
        "system",
        "[dagflow] Query LZ cacheará "
        f"{row_count} fila(s) y {len(columns_seen)} columna(s). "
        f"Batch efectivo={effective_batch_size or batch_size}.",
    )
    return _QueryLzCacheResult(
        True,
        0,
        output_path=final_output_path,
        prepared_output_path=output_path,
        schema=schema_map,
        row_count=row_count,
        result_mode=result_mode,
        preview_limit=preview_limit,
        batch_size=batch_size,
        effective_batch_size=effective_batch_size,
        max_preview_cells=max_preview_cells,
        max_batch_cells=max_batch_cells,
        effective_preview_limit=effective_preview_limit,
        preview_capped_by_cells=preview_capped_by_cells,
    )


def _finalize_query_lz_cache(
    ctx: ExecutionContext,
    node: Node,
    config: Mapping[str, Any],
    cache_result: _QueryLzCacheResult,
) -> int:
    rc = publish_prepared_dataframe_cache_output(
        ctx,
        node=node,
        config=dict(config),
        prepared_output_path=cache_result.prepared_output_path,
        final_output_path=cache_result.output_path,
        schema=cache_result.schema or {},
        row_count=cache_result.row_count,
        source_label="Query LZ",
    )
    _emit_xcom(ctx, "query_lz_result_mode", cache_result.result_mode)
    if cache_result.preview_limit is not None:
        _emit_xcom(ctx, "query_lz_preview_limit", cache_result.preview_limit)
    if cache_result.effective_preview_limit is not None:
        _emit_xcom(ctx, "query_lz_effective_preview_limit", cache_result.effective_preview_limit)
    if cache_result.max_preview_cells is not None:
        _emit_xcom(ctx, "query_lz_max_preview_cells", cache_result.max_preview_cells)
    _emit_xcom(ctx, "query_lz_max_batch_cells", cache_result.max_batch_cells)
    _emit_xcom(ctx, "query_lz_fetch_batch_size", cache_result.batch_size)
    if cache_result.effective_batch_size is not None:
        _emit_xcom(ctx, "query_lz_effective_fetch_batch_size", cache_result.effective_batch_size)
    _emit_xcom(ctx, "query_lz_preview_capped_by_cells", cache_result.preview_capped_by_cells)
    return rc


def _discard_query_lz_prepared_cache(cache_result: _QueryLzCacheResult | None) -> None:
    if not cache_result or not cache_result.prepared_output_path:
        return
    try:
        Path(cache_result.prepared_output_path).expanduser().unlink(missing_ok=True)
    except OSError:
        pass


def _run_query_lz_statement_batch(
    *,
    ctx: ExecutionContext,
    dsn: str,
    statements: list[str],
    timeout_seconds: int | None,
    label: str,
    statement_indexes: list[int] | None = None,
    total_statements: int | None = None,
) -> int:
    if not statements:
        return 0
    indexes = statement_indexes or list(range(1, len(statements) + 1))
    total = total_statements or len(statements)
    for index, statement in zip(indexes, statements):
        _log_query_lz_statement(ctx, index, total, "running", statement)
        result = odbc_runner.execute_statements(
            dsn,
            [statement],
            timeout_seconds=timeout_seconds,
            log=ctx.log,
            execution_id=ctx.execution_id,
            node_key="query_lz",
            cancel_event=ctx.cancel_event,
        )
        if not result.ok:
            cancelled = result.exit_code == CANCELLED_RETURN_CODE or ctx.cancel_event.is_set()
            result_message = _query_lz_result_message(result.exit_code, result.message, timeout_seconds)
            _log_query_lz_statement(ctx, index, total, "cancelled" if cancelled else "failed", statement, result_message)
            if cancelled:
                ctx.log("system", f"[dagflow] Query LZ cancelada en sentencia {index} ({label}).")
                return CANCELLED_RETURN_CODE
            ctx.log("stderr", f"[dagflow] Query LZ falló en sentencia {index} ({label}): {result_message}")
            return result.exit_code or 1
        _log_query_lz_statement(ctx, index, total, "success", statement, result.message)
    ctx.log("stdout", f"[dagflow] Query LZ ejecutó {len(statements)} sentencia(s) {label}.")
    return 0


def _fetch_query_lz_rows(
    *,
    ctx: ExecutionContext,
    dsn: str,
    statement: str,
    statement_number: int,
    total_statements: int,
    timeout_seconds: int | None,
    message: str = "Recuperando filas para cache Parquet.",
) -> Any:
    _log_query_lz_statement(
        ctx,
        statement_number,
        total_statements,
        "running",
        statement,
        message,
    )
    rows_result = odbc_runner.fetch_rows(
        dsn,
        statement,
        timeout_seconds=timeout_seconds,
        execution_id=ctx.execution_id,
        node_key="query_lz",
        cancel_event=ctx.cancel_event,
    )
    if not rows_result.ok:
        cancelled = rows_result.exit_code == CANCELLED_RETURN_CODE or ctx.cancel_event.is_set()
        result_message = _query_lz_result_message(rows_result.exit_code, rows_result.message, timeout_seconds)
        _log_query_lz_statement(
            ctx,
            statement_number,
            total_statements,
            "cancelled" if cancelled else "failed",
            statement,
            result_message,
        )
        if cancelled:
            ctx.log("system", "[dagflow] Query LZ cancelada mientras recuperaba filas.")
            return rows_result
        ctx.log("stderr", f"[dagflow] {result_message}")
        return rows_result
    _log_query_lz_statement(
        ctx,
        statement_number,
        total_statements,
        "success",
        statement,
        f"{len(rows_result.rows)} fila(s), {len(rows_result.columns)} columna(s).",
    )
    return rows_result


def _log_query_lz_statement(
    ctx: ExecutionContext,
    index: int,
    total: int,
    status: str,
    statement: str,
    message: str | None = None,
) -> None:
    preview = " ".join(statement.strip().split())
    if len(preview) > 220:
        preview = preview[:217].rstrip() + "..."
    ctx.log(
        "system",
        "::dagflow:query_lz "
        + json.dumps(
            {
                "index": index,
                "total": total,
                "status": status,
                "statement": preview,
                "message": message,
            },
            ensure_ascii=False,
        ),
    )


def _execute_query_lz_non_selected_statement(
    *,
    ctx: ExecutionContext,
    dsn: str,
    statement: str,
    statement_number: int,
    total_statements: int,
    timeout_seconds: int | None,
    selected_cache_result: _QueryLzCacheResult | None = None,
) -> int:
    if query_lz_statement_is_operational(statement):
        return _run_query_lz_statement_batch(
            ctx=ctx,
            dsn=dsn,
            statements=[statement],
            timeout_seconds=timeout_seconds,
            label="de lote",
            statement_indexes=[statement_number],
            total_statements=total_statements,
        )

    if query_lz_statement_returns_rows(statement) and not query_lz_statement_is_non_cacheable_result(statement):
        _log_query_lz_statement(
            ctx,
            statement_number,
            total_statements,
            "skipped",
            statement,
            "SELECT/WITH no seleccionado como salida del nodo; no se ejecuta ni se cachea.",
        )
        return 0

    message = (
        "Ejecutando consulta exploratoria sin cachear resultado."
        if query_lz_statement_is_non_cacheable_result(statement)
        else "Ejecutando consulta de lote sin cachear resultado."
    )
    rows_result = _fetch_query_lz_rows(
        ctx=ctx,
        dsn=dsn,
        statement=statement,
        statement_number=statement_number,
        total_statements=total_statements,
        timeout_seconds=timeout_seconds,
        message=message,
    )
    if not rows_result.ok:
        _discard_query_lz_prepared_cache(selected_cache_result)
        return rows_result.exit_code or 1
    return 0


def _execute_query_lz_ordered_batch(
    *,
    ctx: ExecutionContext,
    node: Node,
    dsn: str,
    statements: list[str],
    result_indexes: list[int],
    result_index: int,
) -> int:
    config = node.config or {}
    total_statements = len(statements)
    timeout_seconds = _query_lz_timeout_seconds(config)
    selected_cache_result: _QueryLzCacheResult | None = None

    for index, statement in enumerate(statements):
        statement_number = index + 1
        if index in result_indexes:
            if index == result_index:
                selected_cache_result = _cache_query_lz_rows_to_parquet(
                    ctx=ctx,
                    node=node,
                    dsn=dsn,
                    statement=statement,
                    statement_number=statement_number,
                    total_statements=total_statements,
                    timeout_seconds=timeout_seconds,
                    config=config,
                )
                if not selected_cache_result.ok:
                    return selected_cache_result.exit_code or 1
            else:
                rows_result = _fetch_query_lz_rows(
                    ctx=ctx,
                    dsn=dsn,
                    statement=statement,
                    statement_number=statement_number,
                    total_statements=total_statements,
                    timeout_seconds=timeout_seconds,
                    message="Ejecutando consulta de lote sin cachear resultado.",
                )
                if not rows_result.ok:
                    _discard_query_lz_prepared_cache(selected_cache_result)
                    return rows_result.exit_code or 1
            continue

        exit_code = _execute_query_lz_non_selected_statement(
            ctx=ctx,
            dsn=dsn,
            statement=statement,
            statement_number=statement_number,
            total_statements=total_statements,
            timeout_seconds=timeout_seconds,
            selected_cache_result=selected_cache_result,
        )
        if exit_code:
            return exit_code

    if selected_cache_result is None:
        ctx.log("stderr", "[dagflow] query_lz no encontró una sentencia SELECT/WITH para cachear.")
        return 1
    return _finalize_query_lz_cache(ctx, node, config, selected_cache_result)


def _execute_query_lz(ctx: ExecutionContext, node: Node) -> int:
    config = node.config or {}
    connection_id = config.get("connection_id")
    sql = str(config.get("sql") or "").strip()
    upsert_node_xcom(
        ctx.db,
        execution_id=ctx.execution_id,
        node_key=node.node_key,
        key="query_sql",
        value=sql,
    )
    if not connection_id:
        raise RuntimeError("query_lz node requires config.connection_id")

    allow_non_cacheable_result = bool(config.get("dagflow_query_lz_allow_non_cacheable_result"))
    validation_error = _validate_impala_executable_sql(
        sql,
        config.get("return_statement_index"),
        allow_non_cacheable_result=allow_non_cacheable_result,
    )
    if validation_error:
        ctx.log("stderr", f"[dagflow] {validation_error}")
        return 1

    conn = _current_node_connection(ctx, int(connection_id))
    if not conn or not conn.is_active:
        ctx.log("stderr", f"[dagflow] Impala ODBC connection id={connection_id} not found or inactive")
        return 1
    if conn.provider != IntegrationProvider.IMPALA_ODBC:
        ctx.log("stderr", "[dagflow] query_lz connection must be impala_odbc")
        return 1

    conn_config = conn.config or {}
    dsn = conn_config.get("dsn")
    if not dsn:
        ctx.log("stderr", "[dagflow] La conexión Impala ODBC no tiene DSN configurado")
        return 1

    statements = split_sql_statements(sql)
    total_statements = len(statements)
    ctx.log("system", f"[dagflow] Running Impala SQL through ODBC DSN '{dsn}'")
    timeout_seconds = _query_lz_timeout_seconds(config)
    if timeout_seconds is None:
        ctx.log("system", "[dagflow] Query LZ: cancelación automática por tiempo desactivada.")
    else:
        ctx.log(
            "system",
            "[dagflow] Query LZ cancelará automáticamente cada sentencia que supere "
            f"{timeout_seconds // 60} minuto(s).",
        )
    result_indexes = query_lz_result_statement_indexes(statements)
    non_cacheable_result_indexes = [
        index
        for index, statement in enumerate(statements)
        if query_lz_statement_is_non_cacheable_result(statement)
    ]
    if not result_indexes and non_cacheable_result_indexes:
        result_indexes = non_cacheable_result_indexes
    if not result_indexes:
        return _run_query_lz_statement_batch(
            ctx=ctx,
            dsn=str(dsn),
            statements=statements,
            timeout_seconds=timeout_seconds,
            label="operativas",
            statement_indexes=list(range(1, total_statements + 1)),
            total_statements=total_statements,
        )

    result_index = _query_lz_return_statement_index(statements, config.get("return_statement_index"), result_indexes)
    if result_index is None:
        ctx.log("stderr", "[dagflow] query_lz no encontró una sentencia SELECT/WITH para cachear.")
        return 1
    if bool(config.get("dagflow_query_lz_batch_run")):
        return _execute_query_lz_ordered_batch(
            ctx=ctx,
            node=node,
            dsn=str(dsn),
            statements=statements,
            result_indexes=result_indexes,
            result_index=result_index,
        )
    skipped_result_numbers = [index + 1 for index in result_indexes if index != result_index]
    if skipped_result_numbers:
        ctx.log(
            "system",
            "[dagflow] Query LZ conserva como consultas de trabajo las sentencias "
            f"{', '.join(str(index) for index in skipped_result_numbers)}; "
            f"cacheará la sentencia {result_index + 1}.",
        )

    result_statement = statements[result_index]
    result_statement_number = result_index + 1
    for index, statement in enumerate(statements[:result_index]):
        exit_code = _execute_query_lz_non_selected_statement(
            ctx=ctx,
            dsn=str(dsn),
            statement=statement,
            statement_number=index + 1,
            total_statements=total_statements,
            timeout_seconds=timeout_seconds,
        )
        if exit_code:
            return exit_code

    cache_result = _cache_query_lz_rows_to_parquet(
        ctx=ctx,
        node=node,
        dsn=str(dsn),
        statement=result_statement,
        statement_number=result_statement_number,
        total_statements=total_statements,
        timeout_seconds=timeout_seconds,
        config=config,
    )
    if not cache_result.ok:
        return cache_result.exit_code or 1
    if ctx.cancel_event.is_set():
        _log_query_lz_statement(
            ctx,
            result_statement_number,
            total_statements,
            "cancelled",
            result_statement,
            "Cancelado antes de materializar cache.",
        )
        _discard_query_lz_prepared_cache(cache_result)
        return CANCELLED_RETURN_CODE

    for index, statement in enumerate(statements[result_index + 1 :], start=result_index + 1):
        exit_code = _execute_query_lz_non_selected_statement(
            ctx=ctx,
            dsn=str(dsn),
            statement=statement,
            statement_number=index + 1,
            total_statements=total_statements,
            timeout_seconds=timeout_seconds,
            selected_cache_result=cache_result,
        )
        if exit_code:
            return exit_code

    return _finalize_query_lz_cache(ctx, node, config, cache_result)


def _execute_table_ingestion_stats(ctx: ExecutionContext, node: Node) -> int:
    config = node.config or {}
    connection_id = config.get("connection_id")
    tables = normalize_table_list(config.get("tables"))
    if not connection_id:
        raise RuntimeError("table_ingestion_stats requires config.connection_id")
    if not tables:
        raise RuntimeError("table_ingestion_stats requires at least one table")

    conn = _current_node_connection(ctx, int(connection_id))
    if not conn or not conn.is_active:
        raise RuntimeError(f"Impala ODBC connection id={connection_id} not found or inactive")
    if conn.provider != IntegrationProvider.IMPALA_ODBC:
        raise RuntimeError("table_ingestion_stats connection must be impala_odbc")
    dsn = str((conn.config or {}).get("dsn") or "").strip()
    if not dsn:
        raise RuntimeError("La conexión Impala ODBC no tiene DSN configurado")

    timeout_seconds = _positive_int(config.get("query_timeout_seconds"), 60, minimum=1)
    reference_date = config.get("reference_date") or config.get("freshness_reference_date") or ""
    period_reference = str(config.get("period_reference") or "closed")
    if period_reference not in ("closed", "current"):
        raise ValueError("Selecciona último período cerrado o período en curso.")
    fail_on_table_error = bool(config.get("fail_on_table_error", False))
    consolidated: list[dict[str, Any]] = []
    ctx.log("system", f"[dagflow] Consultando SHOW TABLE STATS para {len(tables)} tabla(s).")
    for index, table in enumerate(tables, start=1):
        if ctx.cancel_event.is_set():
            return CANCELLED_RETURN_CODE
        result = odbc_runner.fetch_rows(
            dsn,
            f"SHOW TABLE STATS {table}",
            timeout_seconds=timeout_seconds,
            execution_id=ctx.execution_id,
            node_key=node.node_key,
            cancel_event=ctx.cancel_event,
        )
        if not result.ok:
            if result.exit_code == CANCELLED_RETURN_CODE or ctx.cancel_event.is_set():
                return CANCELLED_RETURN_CODE
            message = str(result.message or "SHOW TABLE STATS falló").strip()
            consolidated.append(
                {
                    "table": table,
                    "partition_columns": "",
                    "date_columns": "",
                    "last_ingestion": None,
                    "date_granularity": "unknown",
                    "freshness_status": "error",
                    "lag_days": None,
                    "lag_value": None,
                    "lag_unit": None,
                    "expected_period": None,
                    "partition_count": 0,
                    "stats_row_count": 0,
                    "error": message,
                }
            )
            ctx.log("stderr", f"[dagflow] {table}: {message}")
            if fail_on_table_error:
                return result.exit_code or 1
            continue
        detection = detect_latest_ingestion(result.rows, result.columns)
        freshness = freshness_details(detection.latest_ingestion, reference_date, period_reference=period_reference)
        consolidated.append(
            {
                "table": table,
                "partition_columns": ", ".join(detection.partition_columns),
                "date_columns": ", ".join(detection.date_columns),
                "last_ingestion": detection.latest_ingestion,
                "date_granularity": detection.date_granularity,
                **freshness,
                "partition_count": detection.partition_count,
                "stats_row_count": len(result.rows),
                "error": "",
            }
        )
        ctx.log(
            "system",
            f"[dagflow] [{index}/{len(tables)}] {table}: última ingestión="
            f"{detection.latest_ingestion or 'no detectada'}; particiones="
            f"{', '.join(detection.date_columns) or 'sin campos de fecha reconocidos'}",
        )

    filtered = filter_ingestion_rows(
        consolidated,
        config.get("filters"),
        config.get("filter_combine") or "and",
    )
    columns = [
        "table",
        "partition_columns",
        "date_columns",
        "last_ingestion",
        "date_granularity",
        "freshness_status",
        "lag_days",
        "lag_value",
        "lag_unit",
        "expected_period",
        "partition_count",
        "stats_row_count",
        "error",
    ]
    frame = _odbc_rows_to_dataframe(columns, filtered)
    exit_code = materialize_dataframe_cache(
        ctx,
        node,
        frame,
        dict(config),
        source_label="Estado de ingestas",
    )
    output_path = dataframe_cache_output_path(ctx, node, dict(config))
    html_path = str(Path(output_path).with_suffix(".html"))
    Path(html_path).write_text(
        ingestion_report_document(
            filtered,
            generated_at=datetime.now(app_timezone()).isoformat(),
            reference_date=str(reference_date),
            period_reference=period_reference,
        ),
        encoding="utf-8",
    )
    csv_path = str(Path(output_path).with_suffix(".csv"))
    write_report_csv(csv_path, filtered, INGESTION_RESULT_LABELS, INGESTION_VALUE_LABELS)
    html_table = rows_as_html_table(filtered, reference_date=str(reference_date), period_reference=period_reference)
    text_table = rows_as_text_table(filtered)
    _emit_xcom(ctx, "html_path", html_path)
    _emit_xcom(ctx, "csv_path", csv_path)
    _emit_xcom(ctx, "html_table", html_table)
    _emit_xcom(ctx, "text_table", text_table)
    _emit_xcom(ctx, "table_stats_rows", filtered)
    _emit_xcom(ctx, "table_stats_all_rows", consolidated)
    _emit_xcom(ctx, "latest_ingestion_by_table", {row["table"]: row["last_ingestion"] for row in consolidated})
    _emit_xcom(ctx, "reference_date", reference_date)
    _emit_xcom(ctx, "table_count", len(consolidated))
    _emit_xcom(ctx, "filtered_table_count", len(filtered))
    ctx.log(
        "stdout",
        f"[dagflow] Estado de ingestas consolidado: {len(filtered)}/{len(consolidated)} tabla(s) después de filtros.",
    )
    return exit_code


SPARKY_ENVIRONMENTS = {"onpremise", "cloud"}
SPARKY_UPLOAD_MODES = {"dataframe", "csv", "excel"}
SPARKY_WRITE_MODES = {"overwrite", "append"}
SPARKY_HOSTNAMES = {
    "sbmdeblze003.bancolombia.corp",
    "sbmdeblze004.bancolombia.corp",
}
SPARKY_RUNNER_RESULT_PREFIX = "__DAGFLOW_SPARKY_RESULT__ "
SPARKY_PASSWORD_ENV = "DAGFLOW_SPARKY_ONPREM_PASSWORD"


def _sparky_bool(value: Any, default: bool = False) -> bool:
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        return value.strip().lower() not in {"", "0", "false", "no", "off"}
    return bool(value)


def _split_sparky_values(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, (list, tuple, set)):
        return [str(item).strip() for item in value if str(item).strip()]
    text_value = str(value).strip()
    if not text_value:
        return []
    try:
        parsed = json.loads(text_value)
    except json.JSONDecodeError:
        parsed = None
    if isinstance(parsed, list):
        return [str(item).strip() for item in parsed if str(item).strip()]
    return [part.strip() for part in re.split(r"[\n,;]+", text_value) if part.strip()]


def _parse_sparky_option_value(value: str) -> Any:
    raw = value.strip()
    lowered = raw.lower()
    if lowered in {"true", "false"}:
        return lowered == "true"
    if lowered in {"none", "null"}:
        return None
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return raw


def _parse_sparky_extra_options(value: Any) -> dict[str, Any]:
    if value is None:
        return {}
    if isinstance(value, Mapping):
        return {str(key): raw_value for key, raw_value in value.items() if str(key).strip()}
    text_value = str(value).strip()
    if not text_value:
        return {}
    try:
        parsed = json.loads(text_value)
    except json.JSONDecodeError:
        parsed = None
    if isinstance(parsed, Mapping):
        return {str(key): raw_value for key, raw_value in parsed.items() if str(key).strip()}

    options: dict[str, Any] = {}
    for line in text_value.splitlines():
        item = line.strip()
        if not item or item.startswith("#"):
            continue
        if "=" in item:
            key, raw = item.split("=", 1)
        elif ":" in item:
            key, raw = item.split(":", 1)
        else:
            raise RuntimeError(f"Sparky extra option '{item}' must use key=value")
        key = key.strip()
        if not key:
            raise RuntimeError("Sparky extra option has an empty key")
        options[key] = _parse_sparky_option_value(raw)
    return options


def _sparky_partition(value: Any) -> list[str] | None:
    parts = _split_sparky_values(value)
    return parts or None


def _sparky_dsn_for_connection(ctx: ExecutionContext, connection_id: Any) -> str:
    if not connection_id:
        raise RuntimeError("Sparky requires config.connection_id")
    conn = _current_node_connection(ctx, int(connection_id))
    if not conn or not conn.is_active:
        raise RuntimeError(f"Sparky connection id={connection_id} not found or inactive")
    if conn.provider != IntegrationProvider.IMPALA_ODBC:
        raise RuntimeError("Sparky connection must be impala_odbc")
    conn_config = conn.config or {}
    dsn = str(conn_config.get("dsn") or conn.tenant_id or "").strip()
    if not dsn:
        raise RuntimeError("Sparky connection has no DSN configured")
    return dsn


def _sparky_existing_file(value: Any, label: str) -> Path:
    raw_path = str(value or "").strip()
    if not raw_path:
        raise RuntimeError(f"{label} path is required")
    path = Path(raw_path).expanduser()
    if not path.exists():
        raise RuntimeError(f"{label} does not exist: {path}")
    if not path.is_file():
        raise RuntimeError(f"{label} must be a file: {path}")
    return path


def _sparky_username(config: Mapping[str, Any]) -> str:
    configured = str(config.get("username") or "").strip()
    if configured:
        return configured
    return (
        os.environ.get("DAGFLOW_LOCAL_USER")
        or os.environ.get("USERNAME")
        or os.environ.get("USER")
        or Path.home().name
        or "dagflow"
    )


def _sparky_backend_dir() -> Path:
    return Path(__file__).resolve().parents[2]


def _sparky_runner_source_text() -> str:
    from .embedded_runner import source_text

    return source_text(
        __file__,
        "sparky_runner.py",
        marker="def main(",
        label="Sparky",
    )


def _sparky_result_from_line(line: str) -> dict[str, Any] | None:
    text = str(line or "")
    if text.startswith("\r"):
        text = text[1:]
    if not text.startswith(SPARKY_RUNNER_RESULT_PREFIX):
        return None
    payload = text[len(SPARKY_RUNNER_RESULT_PREFIX):].strip()
    try:
        parsed = json.loads(payload)
    except json.JSONDecodeError:
        return {"result": payload}
    return parsed if isinstance(parsed, dict) else {"result": parsed}


def _execute_sparky(ctx: ExecutionContext, node: Node) -> int:
    config = node.config or {}
    environment = str(config.get("environment") or "onpremise").strip().lower()
    upload_mode = str(config.get("upload_mode") or "dataframe").strip().lower()
    if environment not in SPARKY_ENVIRONMENTS:
        raise RuntimeError("Sparky environment must be onpremise or cloud")
    if upload_mode not in SPARKY_UPLOAD_MODES:
        raise RuntimeError("Sparky upload_mode must be dataframe, csv or excel")

    target_table = str(config.get("target_table") or "").strip()
    if not target_table:
        raise RuntimeError("Sparky requires config.target_table")

    dsn = _sparky_dsn_for_connection(ctx, config.get("connection_id"))
    username = _sparky_username(config)
    write_mode = str(config.get("modo") or "overwrite").strip().lower()
    if write_mode not in SPARKY_WRITE_MODES:
        write_mode = "overwrite"
    call_kwargs: dict[str, Any] = {
        "nombre_tabla": target_table,
        "spark_options": str(config.get("spark_options") or ""),
        "modo": write_mode,
    }
    partition = _sparky_partition(config.get("partition"))
    if partition:
        call_kwargs["particion"] = partition
    call_kwargs.update(_parse_sparky_extra_options(config.get("extra_options")))

    source: dict[str, Any]
    if upload_mode == "dataframe":
        input_path = _sparky_existing_file(config.get("input_path"), "Sparky input dataset")
        if _sparky_bool(config.get("parquet"), False):
            call_kwargs["parquet"] = True
        source = {"input_path": str(input_path)}
    elif upload_mode == "csv":
        file_path = _sparky_existing_file(config.get("file_path"), "Sparky CSV")
        call_kwargs["header"] = _sparky_bool(config.get("csv_header"), True)
        call_kwargs["sep"] = str(config.get("csv_sep") or ";")
        encoding = str(config.get("encoding") or "").strip()
        if encoding:
            call_kwargs["encoding"] = encoding
        source = {"file_path": str(file_path)}
    else:
        file_path = _sparky_existing_file(config.get("file_path"), "Sparky Excel")
        sheet_name = str(config.get("sheet_name") or "").strip()
        if sheet_name:
            call_kwargs["sheetname"] = int(sheet_name) if sheet_name.isdigit() else sheet_name
        source = {"file_path": str(file_path)}

    env_overrides: dict[str, str] = {}
    if environment == "cloud":
        project_name = str(config.get("project_name") or "").strip()
        if not project_name:
            raise RuntimeError("Sparky cloud mode requires config.project_name")
        instance_config: dict[str, Any] = {"project_name": project_name}
    else:
        hostname = str(config.get("hostname") or "sbmdeblze003.bancolombia.corp").strip()
        if hostname not in SPARKY_HOSTNAMES:
            raise RuntimeError("Sparky hostname must be sbmdeblze003.bancolombia.corp or sbmdeblze004.bancolombia.corp")
        secret_id = config.get("password_secret_id")
        if not secret_id:
            raise RuntimeError("Sparky onpremise mode requires config.password_secret_id")
        env_overrides[SPARKY_PASSWORD_ENV] = _resolve_node_secret(ctx, secret_id, "sparky onpremise password")
        instance_config = {"hostname": hostname, "password_env": SPARKY_PASSWORD_ENV}

    base_python = _resolve_python_executable(settings.sparky_runtime_python, ctx=ctx)
    runtime = sparky_runtime.ensure_sparky_runtime(
        base_python=base_python,
        log=ctx.log,
        cancel_event=ctx.cancel_event,
        timeout=node.timeout_seconds or 0,
    )

    spec = {
        "environment": environment,
        "upload_mode": upload_mode,
        "dsn": dsn,
        "username": username,
        "target_table": target_table,
        "call_kwargs": call_kwargs,
        "source": source,
        "instance": instance_config,
    }
    result_payload: dict[str, Any] = {}
    secret_values = [value for value in env_overrides.values() if value]

    def _on_sparky_line(stream: str, line: str) -> None:
        nonlocal result_payload
        parsed = _sparky_result_from_line(line)
        if parsed is not None:
            result_payload = parsed
            return
        for secret_value in secret_values:
            line = line.replace(secret_value, "[redacted]")
        ctx.log(stream, line)

    temp_dir: tempfile.TemporaryDirectory[str] | None = None
    try:
        temp_dir = tempfile.TemporaryDirectory(prefix=".dagflow-sparky-run-")
        spec_path = Path(temp_dir.name) / "spec.json"
        spec_path.write_text(json.dumps(spec, ensure_ascii=False), encoding="utf-8")
        try:
            os.chmod(spec_path, 0o600)
        except OSError:
            pass

        runner_path = materialize_embedded_runner(
            __file__,
            "sparky_runner.py",
            Path(temp_dir.name),
            marker="def main(",
            label="Sparky",
        )
        env = _python_project_env(Path(temp_dir.name), runtime.python)
        env.update(env_overrides)
        env["DAGFLOW_SPARKY_ISOLATED"] = "1"
        ctx.log("system", f"[dagflow] Sparky {environment} upload to {target_table} through DSN '{dsn}'")
        ctx.log("system", f"[dagflow] Sparky isolated runtime: {runtime.venv_dir} ({runtime.package_spec})")
        rc = run_subprocess(
            [runtime.python, str(runner_path), str(spec_path)],
            cwd=Path(temp_dir.name),
            env=env,
            on_line=_on_sparky_line,
            cancel_event=ctx.cancel_event,
            timeout=node.timeout_seconds or 0,
        )
        if rc != 0:
            return rc

        _emit_xcom(ctx, "target_table", target_table)
        _emit_xcom(ctx, "upload_mode", upload_mode)
        _emit_xcom(ctx, "environment", environment)
        _emit_xcom(ctx, "dsn", dsn)
        _emit_xcom(ctx, "username", username)
        _emit_xcom(ctx, "result", "" if result_payload.get("result") is None else str(result_payload.get("result", "")))
        _emit_xcom(ctx, "sparky_runtime", str(runtime.venv_dir))
        _emit_xcom(ctx, "sparky_package", runtime.package_spec)
        _emit_xcom(ctx, "progress", 100)
        if "row_count" in result_payload:
            _emit_xcom(ctx, "row_count", result_payload["row_count"])
        if "column_count" in result_payload:
            _emit_xcom(ctx, "column_count", result_payload["column_count"])
        return 0
    finally:
        if temp_dir is not None:
            temp_dir.cleanup()


HARBOR_OPERATIONS = {
    "migrate_to_cdp": "migrate_to_cdp",
    "migrate_to_onprem": "migrate_to_onprem",
    "download_onprem": "download_table",
    "download_cdp": "download_table_from_cdp",
    "list_partitions": "list_partitions",
}
HARBOR_MIGRATION_OPERATIONS = {"migrate_to_cdp", "migrate_to_onprem"}
HARBOR_DOWNLOAD_OPERATIONS = {"download_onprem", "download_cdp"}
HARBOR_PASSWORD_OPERATIONS = HARBOR_MIGRATION_OPERATIONS | HARBOR_DOWNLOAD_OPERATIONS
HARBOR_OPERATION_LABELS = {
    "migrate_to_cdp": "OnPremise -> CDP",
    "migrate_to_onprem": "CDP -> OnPremise",
    "download_onprem": "Descargar archivo desde OnPremise",
    "download_cdp": "Descargar archivo desde CDP",
    "list_partitions": "Listar particiones",
}
_HARBOR_IDENTIFIER_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def _harbor_bool(value: Any, default: bool = False) -> bool:
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        return value.strip().lower() not in {"", "0", "false", "no", "off"}
    return bool(value)


def _split_harbor_values(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, (list, tuple, set)):
        return [str(item).strip() for item in value if str(item).strip()]
    raw = str(value).strip()
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        parsed = None
    if isinstance(parsed, list):
        return [str(item).strip() for item in parsed if str(item).strip()]
    return [item.strip() for item in re.split(r"[\n,;]+", raw) if item.strip()]


def _harbor_single_or_list(items: list[str]) -> str | list[str]:
    if len(items) == 1:
        return items[0]
    return items


def _parse_harbor_partition_mapping(raw: Any) -> dict[str, list[str]]:
    if raw is None or str(raw).strip() == "":
        return {}
    if isinstance(raw, dict):
        return {str(key): _split_harbor_values(value) for key, value in raw.items()}
    text = str(raw).strip()
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        parsed = None
    if isinstance(parsed, dict):
        return {str(key): _split_harbor_values(value) for key, value in parsed.items()}

    mapping: dict[str, list[str]] = {}
    for line in text.splitlines():
        clean = line.strip()
        if not clean:
            continue
        separator = "=" if "=" in clean else ":"
        if separator not in clean:
            raise RuntimeError("Harbor partitions_by_table must use table=partition1,partition2")
        table, values = clean.split(separator, 1)
        table_name = table.strip()
        if table_name:
            mapping[table_name] = _split_harbor_values(values)
    return mapping


def _parse_harbor_partitions(config: dict[str, Any]) -> tuple[Any | None, str]:
    mode = str(config.get("partition_mode") or "none").strip()
    if mode == "none":
        return None, mode
    if mode == "list":
        values = _split_harbor_values(config.get("partitions"))
        return (values or None), mode
    if mode == "range":
        start = str(config.get("partition_start") or "").strip()
        end = str(config.get("partition_end") or "").strip()
        if not start or not end:
            values = _split_harbor_values(config.get("partitions"))
            if len(values) >= 2:
                start, end = values[0], values[1]
        if not start or not end:
            raise RuntimeError("Harbor partition range requires start and end")
        return [start, end], mode
    if mode == "per_table":
        mapping = _parse_harbor_partition_mapping(config.get("partitions_by_table"))
        return (mapping or None), mode
    raise RuntimeError("Harbor partition_mode must be none, list, range or per_table")


def _harbor_dsn_for_connection(ctx: ExecutionContext, connection_id: Any, label: str) -> str:
    if not connection_id:
        raise RuntimeError(f"Harbor requires {label} DSN connection")
    conn = _current_node_connection(ctx, int(connection_id))
    if not conn or not conn.is_active:
        raise RuntimeError(f"Harbor {label} connection id={connection_id} not found or inactive")
    if conn.provider != IntegrationProvider.IMPALA_ODBC:
        raise RuntimeError(f"Harbor {label} connection must be impala_odbc")
    conn_config = conn.config or {}
    dsn = str(conn_config.get("dsn") or conn.tenant_id or "").strip()
    if not dsn:
        raise RuntimeError(f"Harbor {label} connection has no DSN configured")
    return dsn


def _harbor_table_parts(table_name: str) -> list[str]:
    parts = [part.strip() for part in str(table_name or "").split(".") if part.strip()]
    if len(parts) not in {1, 2, 3}:
        raise RuntimeError(
            f"Harbor table '{table_name}' must use table, schema.table or catalog.schema.table"
        )
    invalid = [part for part in parts if not _HARBOR_IDENTIFIER_RE.match(part)]
    if invalid:
        raise RuntimeError(
            f"Harbor table '{table_name}' has invalid identifier part(s): {', '.join(invalid)}. "
            "Use only letters, numbers and underscore; quote/special-character names are not supported by preflight."
        )
    return parts


def _harbor_sql_identifier(table_name: str) -> str:
    return ".".join(f"`{part}`" for part in _harbor_table_parts(table_name))


def _harbor_classify_odbc_error(message: str) -> str:
    text = (message or "").lower()
    if any(token in text for token in ("could not connect", "login timeout", "connection refused", "communication link", "dsn")):
        return "error de conexión"
    if any(token in text for token in ("authorization", "permission", "access denied", "privilege", "not authorized")):
        return "falta de permisos"
    if any(token in text for token in ("could not resolve table", "table not found", "does not exist", "unknown table")):
        return "tabla inexistente"
    if any(token in text for token in ("database does not exist", "unknown database", "schema", "namespace", "catalog")):
        return "esquema/catalogo/namespace incorrecto"
    if any(token in text for token in ("metastore", "catalogd", "inconsistent metadata", "invalidated metadata", "metadata")):
        return "visibilidad/metastore"
    if any(token in text for token in ("syntax", "parseexception", "analysisexception")):
        return "query o esquema incorrecto"
    return "error de validación"


def _harbor_action_for_error(category: str, table_name: str, dsn: str) -> str:
    if category == "tabla inexistente":
        return f"Verifica que '{table_name}' exista en el DSN '{dsn}' y que el nombre incluya schema/namespace correcto."
    if category == "falta de permisos":
        return f"Solicita permisos DESCRIBE/SELECT sobre '{table_name}' para el usuario del DSN '{dsn}'."
    if category == "error de conexión":
        return f"Valida que el DSN '{dsn}' esté activo, reachable y con credenciales vigentes."
    if category == "esquema/catalogo/namespace incorrecto":
        return "Confirma catálogo, base de datos y namespace; usa formato catalog.schema.table si tu metastore lo requiere."
    if category == "visibilidad/metastore":
        return "Ejecuta INVALIDATE METADATA/REFRESH o revisa sincronización de catálogo/metastore antes de reintentar."
    if category == "query o esquema incorrecto":
        return "Revisa caracteres especiales, mayúsculas/minúsculas y construcción del identificador de tabla."
    return "Revisa el detalle ODBC y valida conectividad, permisos y metadatos."


def _harbor_validate_tables(
    ctx: ExecutionContext,
    *,
    dsn: str,
    tables: list[str],
    role: str,
    timeout_seconds: int | None,
) -> None:
    test = odbc_runner.test_dsn(dsn, timeout_seconds=timeout_seconds or 20)
    if not test.ok:
        category = _harbor_classify_odbc_error(test.message)
        raise RuntimeError(
            f"Harbor preflight falló: {category} en DSN {role} '{dsn}'. "
            f"{_harbor_action_for_error(category, role, dsn)} Detalle: {test.message}"
        )
    ctx.log("system", f"[dagflow] Harbor preflight DSN {role} OK via {test.driver}: {dsn}")

    for table_name in tables:
        identifier = _harbor_sql_identifier(table_name)
        ctx.log("system", f"[dagflow] Harbor preflight {role}: validando visibilidad de {table_name}")
        describe = odbc_runner.fetch_rows(
            dsn,
            f"DESCRIBE FORMATTED {identifier}",
            timeout_seconds=timeout_seconds or 30,
        )
        if not describe.ok:
            category = _harbor_classify_odbc_error(describe.message)
            raise RuntimeError(
                f"Harbor preflight falló: {category} para tabla {role} '{table_name}'. "
                f"{_harbor_action_for_error(category, table_name, dsn)} Detalle: {describe.message}"
            )
        sample = odbc_runner.fetch_rows(
            dsn,
            f"SELECT 1 AS dagflow_probe FROM {identifier} LIMIT 1",
            timeout_seconds=timeout_seconds or 30,
        )
        if not sample.ok:
            category = _harbor_classify_odbc_error(sample.message)
            raise RuntimeError(
                f"Harbor preflight falló: {category} al leer tabla {role} '{table_name}'. "
                f"{_harbor_action_for_error(category, table_name, dsn)} Detalle: {sample.message}"
            )
        if not sample.rows:
            raise RuntimeError(
                f"Harbor preflight detectó tabla vacía: {role} '{table_name}' en DSN '{dsn}'. "
                "La tabla existe y es visible, pero no contiene filas para transportar/descargar."
            )
        ctx.log("system", f"[dagflow] Harbor preflight {role} OK: {table_name} visible y con datos.")


def _execute_harbor(ctx: ExecutionContext, node: Node) -> int:
    config = node.config or {}
    operation = str(config.get("operation") or "migrate_to_cdp").strip()
    if operation not in HARBOR_OPERATIONS:
        raise RuntimeError("Harbor operation is not valid")

    source_tables = _split_harbor_values(config.get("source_table"))
    if not source_tables:
        raise RuntimeError("Harbor requires at least one source table")
    source_table: str | list[str] = _harbor_single_or_list(source_tables)

    target_table: str | list[str] | None = None
    if operation in HARBOR_MIGRATION_OPERATIONS:
        target_tables = _split_harbor_values(config.get("target_table"))
        if not target_tables:
            raise RuntimeError("Harbor migration requires target_table")
        if len(source_tables) > 1 and len(target_tables) not in {1, len(source_tables)}:
            raise RuntimeError("Harbor batch migration requires one target table or the same amount as source tables")
        target_table = _harbor_single_or_list(target_tables)

    source_dsn = _harbor_dsn_for_connection(ctx, config.get("source_connection_id"), "source")
    target_dsn: str | None = None
    if operation in HARBOR_MIGRATION_OPERATIONS:
        target_dsn = _harbor_dsn_for_connection(ctx, config.get("target_connection_id"), "target")

    process_zone = str(config.get("process_zone") or "").strip()
    if operation != "list_partitions" and not process_zone:
        raise RuntimeError("Harbor requires process_zone")
    target_process_zone = process_zone
    if operation in HARBOR_MIGRATION_OPERATIONS:
        if "target_process_zone" in config:
            target_process_zone = str(config.get("target_process_zone") or "").strip()
        if not target_process_zone:
            raise RuntimeError("Harbor migration requires target_process_zone")

    partitions, partition_kind = _parse_harbor_partitions(config)
    python = _validate_executable_available(
        _resolve_python_executable(config.get("python_executable"), ctx=ctx),
        label="Harbor Python",
    )
    cwd_raw = str(config.get("cwd") or "").strip()
    cwd = Path(cwd_raw).expanduser() if cwd_raw else None
    if cwd and not cwd.exists():
        raise RuntimeError(f"Harbor cwd does not exist: {cwd}")
    if cwd and not cwd.is_dir():
        raise RuntimeError(f"Harbor cwd is not a directory: {cwd}")

    ctx.log(
        "system",
        f"[dagflow] Harbor plan: {HARBOR_OPERATION_LABELS.get(operation, operation)}; "
        f"tables={len(source_tables)}; partition_mode={partition_kind}; python={python}",
    )
    _harbor_validate_tables(
        ctx,
        dsn=source_dsn,
        tables=source_tables,
        role="source",
        timeout_seconds=node.timeout_seconds or None,
    )
    if target_dsn:
        target_test = odbc_runner.test_dsn(target_dsn, timeout_seconds=node.timeout_seconds or 20)
        if not target_test.ok:
            category = _harbor_classify_odbc_error(target_test.message)
            raise RuntimeError(
                f"Harbor preflight falló: {category} en DSN destino '{target_dsn}'. "
                f"{_harbor_action_for_error(category, 'target', target_dsn)} Detalle: {target_test.message}"
            )
        ctx.log("system", f"[dagflow] Harbor preflight DSN target OK via {target_test.driver}: {target_dsn}")
        for table_name in _split_harbor_values(config.get("target_table")):
            _harbor_table_parts(table_name)

    harbor_kwargs: dict[str, Any] = {
        "source_table": source_table,
        "source_dsn": source_dsn,
    }
    if operation in HARBOR_MIGRATION_OPERATIONS:
        harbor_kwargs.update(
            {
                "target_table": target_table,
                "target_dsn": target_dsn,
                "process_zone": process_zone,
                "target_process_zone": target_process_zone,
                "onprem_password": "env:DAGFLOW_HARBOR_ONPREM_PASSWORD",
                "return_details": True,
            }
        )
        if operation == "migrate_to_cdp":
            webhdfs_url = str(config.get("webhdfs_url") or "").strip()
            harbor_kwargs["webhdfs_url"] = webhdfs_url or None
        if partitions is not None:
            harbor_kwargs["partitions"] = partitions
        if isinstance(source_table, list):
            harbor_kwargs["fail_fast"] = _harbor_bool(config.get("fail_fast"), False)
    elif operation in HARBOR_DOWNLOAD_OPERATIONS:
        fmt = str(config.get("fmt") or "parquet").strip().lower()
        if fmt not in {"csv", "parquet"}:
            raise RuntimeError("Harbor download format must be csv or parquet")
        strategy = str(config.get("strategy") or "multiple").strip().lower()
        if strategy not in {"single", "multiple"}:
            raise RuntimeError("Harbor download strategy must be single or multiple")
        harbor_kwargs.update(
            {
                "process_zone": process_zone,
                "fmt": fmt,
                "strategy": strategy,
                "return_details": True,
            }
        )
        if operation in HARBOR_PASSWORD_OPERATIONS:
            harbor_kwargs["onprem_password"] = "env:DAGFLOW_HARBOR_ONPREM_PASSWORD"
        output_dir = str(config.get("output_dir") or "").strip()
        if output_dir:
            harbor_kwargs["output_dir"] = output_dir
        delimiter = str(config.get("delimiter") or "").strip()
        if fmt == "csv" and delimiter:
            harbor_kwargs["delimiter"] = delimiter
        if partitions is not None:
            harbor_kwargs["partitions"] = partitions
        if operation == "download_onprem" and isinstance(source_table, list):
            harbor_kwargs["fail_fast"] = _harbor_bool(config.get("fail_fast"), False)
        output_dir = Path(str(harbor_kwargs.get("output_dir") or "harbor_downloads")).expanduser()
        if not output_dir.is_absolute():
            output_dir = (cwd or Path.cwd()) / output_dir
        parent = output_dir.parent
        if not parent.exists():
            raise RuntimeError(f"Harbor output_dir parent does not exist: {parent}")
        if parent.exists() and not os.access(parent, os.W_OK):
            raise RuntimeError(f"Harbor output_dir parent is not writable: {parent}")

    password = ""
    if operation in HARBOR_PASSWORD_OPERATIONS:
        secret_id = config.get("onprem_password_secret_id")
        if not secret_id:
            raise RuntimeError("Harbor requires onprem_password_secret_id from Secrets Vault")
        password = _resolve_node_secret(ctx, secret_id, "harbor onprem password")

    managed_runtime = config.get("install_harbor", True) is not False
    if managed_runtime:
        from dagflow.harbor_runtime import ensure_harbor_python

        python = ensure_harbor_python(
            python,
            run=lambda command, directory: run_subprocess(
                command, cwd=directory, on_line=ctx.log, cancel_event=ctx.cancel_event,
                timeout=node.timeout_seconds or 0,
            ),
            log=lambda line: ctx.log("system", line),
            cancelled=ctx.cancel_event.is_set,
        )
    env = _python_project_env(cwd or Path.cwd(), python)
    if operation in HARBOR_PASSWORD_OPERATIONS:
        env["DAGFLOW_HARBOR_ONPREM_PASSWORD"] = password

    payload = {
        "operation": operation,
        "function_name": HARBOR_OPERATIONS[operation],
        "kwargs": harbor_kwargs,
        "partition_kind": partition_kind,
    }

    temp_dir: tempfile.TemporaryDirectory[str] | None = None
    try:
        try:
            temp_dir = tempfile.TemporaryDirectory(
                prefix=".dagflow-harbor-",
                dir=str(cwd) if cwd else None,
            )
        except OSError:
            temp_dir = tempfile.TemporaryDirectory(prefix=".dagflow-harbor-")
        script_path = Path(temp_dir.name) / "run_harbor.py"
        script_path.write_text(
            "import json\n"
            "import os\n"
            "import sys\n\n"
            "from importlib import metadata\n"
            "import inspect\n"
            "from harbor_transporter import (\n"
            "    download_table,\n"
            "    download_table_from_cdp,\n"
            "    list_partitions,\n"
            "    migrate_to_cdp,\n"
            "    migrate_to_onprem,\n"
            ")\n\n"
            "try:\n"
            "    from harbor_transporter.harbor import render_batch_report\n"
            "except Exception:\n"
            "    render_batch_report = None\n\n"
            "FUNCTIONS = {\n"
            "    'migrate_to_cdp': migrate_to_cdp,\n"
            "    'migrate_to_onprem': migrate_to_onprem,\n"
            "    'download_table': download_table,\n"
            "    'download_table_from_cdp': download_table_from_cdp,\n"
            "    'list_partitions': list_partitions,\n"
            "}\n\n"
            "def _classify(exc):\n"
            "    text = str(exc).lower()\n"
            "    if any(t in text for t in ('could not connect', 'login timeout', 'connection refused', 'communication link', 'dsn')):\n"
            "        return 'error de conexión'\n"
            "    if any(t in text for t in ('authorization', 'permission', 'access denied', 'privilege', 'not authorized')):\n"
            "        return 'falta de permisos'\n"
            "    if any(t in text for t in ('could not resolve table', 'table not found', 'does not exist', 'unknown table')):\n"
            "        return 'tabla inexistente'\n"
            "    if any(t in text for t in ('database does not exist', 'unknown database', 'schema', 'namespace', 'catalog')):\n"
            "        return 'esquema/catalogo/namespace incorrecto'\n"
            "    if any(t in text for t in ('metastore', 'catalogd', 'inconsistent metadata', 'invalidated metadata', 'metadata')):\n"
            "        return 'visibilidad/metastore'\n"
            "    return 'error operacional'\n\n"
            "def _failed(value):\n"
            "    if isinstance(value, list):\n"
            "        return any(_failed(item) for item in value)\n"
            "    if isinstance(value, dict):\n"
            "        # Keep aligned with dagflow.runners.harbor._failed: incomplete work is not success.\n"
            "        status = str(value.get('status') or value.get('state') or value.get('result') or '').strip().lower()\n"
            "        if status in {'failed', 'failure', 'error', 'fail', 'ko', 'partial', 'skipped'}:\n"
            "            return True\n"
            "        if value.get('success') is False or value.get('ok') is False:\n"
            "            return True\n"
            "        exit_code = value.get('exit_code')\n"
            "        if exit_code not in (None, 0, '0'):\n"
            "            return True\n"
            "    return False\n\n"
            "def _has_skipped(value):\n"
            "    if isinstance(value, list):\n"
            "        return any(_has_skipped(item) for item in value)\n"
            "    return isinstance(value, dict) and str(value.get('status') or value.get('state') or value.get('result') or '').strip().lower() == 'skipped'\n\n"
            "def _migration_kwargs_for_sdk(func, kwargs):\n"
            "    if 'target_process_zone' not in kwargs:\n"
            "        return kwargs\n"
            "    try:\n"
            "        parameters = inspect.signature(func).parameters\n"
            "    except (TypeError, ValueError):\n"
            "        return kwargs\n"
            "    accepts_target_zone = (\n"
            "        'target_process_zone' in parameters and parameters['target_process_zone'].kind is not inspect.Parameter.POSITIONAL_ONLY\n"
            "    ) or any(parameter.kind is inspect.Parameter.VAR_KEYWORD for parameter in parameters.values())\n"
            "    if accepts_target_zone:\n"
            "        return kwargs\n"
            "    if kwargs['target_process_zone'] != kwargs['process_zone']:\n"
            "        raise RuntimeError('La version instalada de harbor-transporter no admite target_process_zone; actualizala antes de migrar entre zonas de proceso distintas.')\n"
            "    return {key: value for key, value in kwargs.items() if key != 'target_process_zone'}\n\n"
            "payload = json.loads(os.environ['DAGFLOW_HARBOR_PAYLOAD'])\n"
            "kwargs = payload['kwargs']\n"
            "if payload.get('partition_kind') == 'range' and isinstance(kwargs.get('partitions'), list) and len(kwargs['partitions']) == 2:\n"
            "    kwargs['partitions'] = tuple(kwargs['partitions'])\n"
            "func = FUNCTIONS[payload['function_name']]\n"
            "kwargs = _migration_kwargs_for_sdk(func, kwargs)\n"
            "try:\n"
            "    version = metadata.version('harbor-transporter')\n"
            "except metadata.PackageNotFoundError:\n"
            "    version = 'no disponible'\n"
            "print(f'[dagflow] harbor-transporter version: {version}', flush=True)\n"
            "try:\n"
            "    result = func(**kwargs)\n"
            "except Exception as exc:\n"
            "    print(f\"[dagflow] Harbor falló: {_classify(exc)}. Detalle: {exc}\", file=sys.stderr)\n"
            "    raise\n"
            "try:\n"
            "    if render_batch_report and payload['operation'] != 'list_partitions':\n"
            "        render_batch_report(result if isinstance(result, list) else [result])\n"
            "    else:\n"
            "        print(json.dumps(result, ensure_ascii=False, default=str, indent=2))\n"
            "except Exception:\n"
            "    print(json.dumps(result, ensure_ascii=False, default=str, indent=2))\n"
            "failed = _failed(result)\n"
            "if _has_skipped(result):\n"
            "    print('[dagflow] Harbor devolvió skipped. Revise el motivo del reporte y el estado del destino antes de reintentar sobre la misma tabla. Dagflow no renombró ni eliminó el destino y no cambió la configuración para forzar la carga.', file=sys.stderr)\n"
            "if failed:\n"
            "    print('[dagflow] Harbor no completó todas las operaciones solicitadas; el nodo se marca como fallido. Revise el reporte anterior.', file=sys.stderr)\n"
            "sys.exit(1 if failed else 0)\n",
            encoding="utf-8",
        )
        env["DAGFLOW_HARBOR_PAYLOAD"] = json.dumps(payload, ensure_ascii=False)
        ctx.log(
            "system",
            f"[dagflow] Harbor {operation} using source DSN '{source_dsn}'"
            + (f" and target DSN '{target_dsn}'" if target_dsn else ""),
        )
        return run_subprocess(
            [python, "-u", *(["-I", "-X", "utf8"] if managed_runtime else []), str(script_path)],
            cwd=cwd,
            env=env,
            on_line=ctx.log,
            on_batch=getattr(ctx, "log_batch", None),
            cancel_event=ctx.cancel_event,
            timeout=node.timeout_seconds or 0,
        )
    finally:
        if temp_dir is not None:
            temp_dir.cleanup()


# --------------------------------------------------------------------------- #
# SUB_WORKFLOW
# --------------------------------------------------------------------------- #
def _execute_sub_workflow(ctx: ExecutionContext, node: Node) -> int:
    config = node.config or {}
    workflow_id = config.get("workflow_id")
    if not workflow_id:
        raise RuntimeError("sub_workflow node requires config.workflow_id")

    sub_workflow_id = int(workflow_id)
    if sub_workflow_id == ctx.workflow_id:
        raise RuntimeError("sub_workflow cannot execute its own workflow")

    parent = _workflow_info_by_id(ctx.db, ctx.workflow_id)
    sub_workflow = _workflow_info_by_id(ctx.db, sub_workflow_id)
    if not sub_workflow:
        raise RuntimeError(f"Workflow id={sub_workflow_id} not found")
    if parent and parent.owner_id != sub_workflow.owner_id:
        raise RuntimeError("sub_workflow target belongs to another owner")

    wait_for_completion = config.get("wait_for_completion", True)
    if isinstance(wait_for_completion, str):
        wait_for_completion = wait_for_completion.lower() not in {"false", "0", "no"}
    else:
        wait_for_completion = bool(wait_for_completion)

    from .runner import cancel_execution, trigger_workflow_run

    ctx.log("system", f"[dagflow] Launching sub-workflow '{sub_workflow.name}'")
    sub_execution = trigger_workflow_run(
        ctx.db,
        sub_workflow_id,
        trigger="sub_workflow",
        override_args=ctx.override_args,
    )
    ctx.log(
        "system",
        f"[dagflow] Sub-workflow execution #{sub_execution.id} created",
    )

    if not wait_for_completion:
        ctx.log("system", "[dagflow] Not waiting for sub-workflow completion")
        return 0

    terminal = {
        ExecutionStatus.SUCCESS,
        ExecutionStatus.FAILED,
        ExecutionStatus.CANCELLED,
        ExecutionStatus.SKIPPED,
    }
    last_log_id = 0

    def forward_logs() -> None:
        nonlocal last_log_id
        logs = ctx.db.scalars(
            select(ExecutionLog)
            .where(ExecutionLog.execution_id == sub_execution.id)
            .where(ExecutionLog.id > last_log_id)
            .order_by(ExecutionLog.id)
        ).all()
        for log in logs:
            ctx.log(log.stream, f"[sub-workflow] {log.line}")
            last_log_id = log.id

    while True:
        if ctx.cancel_event.is_set():
            ctx.log("system", "[dagflow] Cancelling sub-workflow execution")
            cancel_execution(sub_execution.id)
            forward_logs()
            return 130

        ctx.db.expire_all()
        forward_logs()
        current = ctx.db.get(Execution, sub_execution.id)
        if current and current.status in terminal:
            forward_logs()
            ctx.log(
                "system",
                f"[dagflow] Sub-workflow finished with status: {current.status.value}",
            )
            return 0 if current.status == ExecutionStatus.SUCCESS else 1

        time.sleep(0.5)


# --------------------------------------------------------------------------- #
# PYTHON_PROJECT
# --------------------------------------------------------------------------- #
def _resolve_node_secret(ctx: ExecutionContext, secret_id: object, usage: str) -> str:
    owner_id = _workflow_owner_id(ctx)
    if owner_id is None:
        raise RuntimeError(f"{usage} requires a workflow owner")
    return resolve_secret_for_owner(
        ctx.db,
        secret_id=secret_id,
        owner_id=owner_id,
        usage=usage,
    )


def _is_packaged_desktop_runtime() -> bool:
    """Return whether ``sys.executable`` is the Dagflow desktop host.

    A Nuitka onefile executable embeds Python to run Dagflow, but it is not a
    general-purpose interpreter: invoking ``Dagflow.exe -m venv`` relaunches
    the application instead of creating an environment.
    """

    return external_python.is_packaged_desktop_runtime()


def _normalized_executable_identity(value: object) -> str:
    raw = str(value or "").strip()
    if not raw:
        return ""
    path = Path(raw).expanduser()
    try:
        normalized = str(path.resolve())
    except OSError:
        normalized = str(path.absolute())
    return os.path.normcase(normalized).replace("\\", "/").casefold()


def _external_python_candidate_is_safe(candidate: object) -> bool:
    """Reject desktop hosts and Microsoft Store aliases as child Pythons."""

    return external_python.candidate_is_safe(candidate)


def _python_candidates_near_virtualenv() -> list[str]:
    """Find the interpreter that owns a standalone ``virtualenv`` command."""

    virtualenv_bin = shutil.which("virtualenv")
    if not virtualenv_bin:
        return []
    scripts_dir = Path(virtualenv_bin).expanduser().parent
    roots = (scripts_dir, scripts_dir.parent)
    names = ("python.exe", "python3.exe", "python", "python3")
    candidates: list[str] = []
    for root in roots:
        for name in names:
            candidate = root / name
            if candidate.is_file():
                candidates.append(str(candidate))
    return candidates


def _runtime_python_executable() -> str:
    return external_python.runtime_python()


def _resolve_python_executable(
    configured: object = None,
    *,
    ctx: Optional[ExecutionContext] = None,
) -> str:
    return external_python.resolve_python(configured, log=ctx.log if ctx else None)


def _validate_executable_available(executable: str, *, label: str) -> str:
    raw = str(executable or "").strip()
    if not raw:
        raise RuntimeError(f"{label} executable is empty")
    if any(sep in raw for sep in ("/", "\\")):
        path = Path(raw).expanduser()
        if path.exists() and path.is_file():
            return str(path.resolve())
        raise RuntimeError(f"{label} executable was not found: {path}")
    found = shutil.which(raw)
    if found:
        return str(Path(found).resolve())
    raise RuntimeError(f"{label} executable '{raw}' was not found in PATH")


def _project_venv_python(venv_dir: Path) -> Path:
    return venv_python(venv_dir)


def _executable_candidate_names(name: str) -> list[str]:
    path = Path(name)
    if os.name != "nt" or path.suffix:
        return [name]
    names = [name]
    pathext = os.environ.get("PATHEXT") or ".COM;.EXE;.BAT;.CMD;.PS1"
    for ext in pathext.split(";"):
        ext = ext.strip()
        if not ext:
            continue
        for variant in (ext.lower(), ext.upper()):
            candidate = f"{name}{variant}"
            if candidate not in names:
                names.append(candidate)
    return names


def _resolve_project_entrypoint_executable(
    command: str,
    runtime_workdir: Path,
    python_executable: str,
    env: dict[str, str],
) -> str:
    raw = str(command or "").strip()
    if not raw:
        return raw

    first_path = Path(raw)
    if first_path.is_absolute():
        candidates = [first_path]
        if os.name == "nt" and not first_path.suffix:
            candidates.extend(
                first_path.with_name(name)
                for name in _executable_candidate_names(first_path.name)[1:]
            )
        for candidate in candidates:
            if candidate.exists() and candidate.is_file():
                return str(candidate)
        return raw

    search_dirs: list[Path] = [runtime_workdir]
    python_parent = Path(python_executable).expanduser().parent
    if python_parent.exists():
        search_dirs.append(python_parent)
    for path_entry in (env.get("PATH") or os.environ.get("PATH") or "").split(os.pathsep):
        if path_entry:
            search_dirs.append(Path(path_entry))

    seen: set[str] = set()
    for directory in search_dirs:
        key = str(directory)
        if key in seen:
            continue
        seen.add(key)
        for name in _executable_candidate_names(raw):
            candidate = directory / name
            if candidate.exists() and candidate.is_file():
                return str(candidate)

    return shutil.which(raw, path=env.get("PATH") or None) or raw


def _project_venv_create_commands(base_python: str, venv_dir: Path) -> list[list[str]]:
    venv_target = str(venv_dir)
    commands: list[list[str]] = []
    virtualenv_bin = shutil.which("virtualenv")
    if virtualenv_bin:
        # The standalone command may belong to a different Python. Honor the
        # selected base interpreter rather than silently creating another one.
        if base_python and _external_python_candidate_is_safe(base_python):
            commands.append([virtualenv_bin, "--python", base_python, venv_target])

    if base_python and _external_python_candidate_is_safe(base_python):
        commands.append([base_python, "-m", "virtualenv", venv_target])
        commands.append([base_python, "-m", "venv", venv_target])

    deduped: list[list[str]] = []
    seen: set[tuple[str, ...]] = set()
    for command in commands:
        key = tuple(command)
        if key not in seen:
            seen.add(key)
            deduped.append(command)
    return deduped


def _project_virtualenv_env() -> dict[str, str]:
    """Give virtualenv a stable Dagflow-owned application-data directory.

    Some Windows/platformdirs combinations try to migrate
    ``AppData\\Local\\pypa\\virtualenv`` into its own ``Cache`` child.  The
    operation succeeds only after printing an alarming warning.  An explicit,
    writable location removes that ambiguous migration without changing the
    project environment itself.
    """

    return external_python.virtualenv_environment(settings.workspaces_dir)


def _python_operation_runtime_source_text() -> str:
    """Read the recovery helper in source and compiled-onefile runtimes.

    Nuitka compiles ``python_operation_runtime.py`` as a module, so its
    conventional ``__file__`` path exists conceptually but the source file is
    not extracted.  The desktop packager embeds the same source under a
    non-Python data filename for the child project virtualenv.
    """

    engine_dir = Path(__file__).resolve().parent
    candidates = (
        engine_dir / "python_operation_runtime.py",
        engine_dir / "python_operation_runtime.py.txt",
    )
    errors: list[str] = []
    for candidate in candidates:
        try:
            source = candidate.read_text(encoding="utf-8")
        except OSError as exc:
            errors.append(f"{candidate}: {exc}")
            continue
        if "def enable_recovery" not in source:
            errors.append(f"{candidate}: contenido inválido")
            continue
        return source
    raise RuntimeError(
        "Dagflow no encontró el runtime embebido de recuperación para Python Project. "
        + " | ".join(errors)
    )


def _resolve_project_venv_dir(workdir: Path, configured_venv_path: str | None) -> tuple[Path, bool]:
    return resolve_venv(workdir, configured_venv_path)


def _ensure_project_venv(
    ctx: ExecutionContext,
    workdir: Path,
    base_python: str,
    timeout: int | None,
    configured_venv_path: str | None = None,
) -> tuple[str, Path, bool]:
    venv_dir, explicit_venv = _resolve_project_venv_dir(
        workdir,
        configured_venv_path,
    )
    venv_python = _project_venv_python(venv_dir)
    if venv_python.is_file():
        if explicit_venv:
            ctx.log("system", f"[dagflow] Ambiente virtual externo listo: {venv_dir}")
        else:
            ctx.log("system", f"[dagflow] Virtualenv del proyecto listo: {venv_dir}")
        return str(venv_python), venv_dir, explicit_venv
    if explicit_venv:
        raise RuntimeError(
            "La carpeta de ambiente virtual configurada no contiene un Python ejecutable. "
            "Dagflow no crea ni modifica ambientes virtuales externos; selecciona una venv ya preparada. "
            f"Revisa la ruta configurada: {venv_python}"
        )

    action = "Reparando" if venv_dir.exists() else "Creando"
    ctx.log("system", f"[dagflow] {action} virtualenv del proyecto: {venv_dir}")
    venv_dir.parent.mkdir(parents=True, exist_ok=True)
    virtualenv_env = _project_virtualenv_env()
    attempted: list[str] = []
    for command in _project_venv_create_commands(base_python, venv_dir):
        if ctx.cancel_event.is_set():
            raise RuntimeError("Preparación del virtualenv cancelada")
        attempted.append(" ".join(command))
        rc = run_subprocess(
            command,
            cwd=workdir,
            env=virtualenv_env,
            on_line=ctx.log,
            cancel_event=ctx.cancel_event,
            timeout=timeout or 0,
        )
        if rc == 0 and venv_python.exists():
            ctx.log("system", f"[dagflow] Virtualenv del proyecto listo: {venv_dir}")
            return str(venv_python), venv_dir, explicit_venv
        ctx.log("system", f"[dagflow] No se pudo crear virtualenv con rc={rc}; probando fallback")

    tried = "; ".join(attempted)
    raise RuntimeError(f"No se pudo preparar el ambiente virtual del proyecto. Comandos probados: {tried}")


def _requirements_state_file(venv_dir: Path, project_id: int) -> Path:
    return venv_dir / ".dagflow" / f"requirements-project-{project_id}.json"


def _editable_state_file(venv_dir: Path, project_id: int) -> Path:
    return venv_dir / ".dagflow" / f"editable-project-{project_id}.json"


def _read_json_state(path: Path) -> dict[str, Any]:
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    return payload if isinstance(payload, dict) else {}


def _write_json_state(path: Path, payload: Mapping[str, Any]) -> None:
    """Publish runtime state atomically so another worker never sees partial JSON."""
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.{os.getpid()}.{time.time_ns()}.tmp")
    try:
        temporary.write_text(
            json.dumps(dict(payload), ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        os.replace(temporary, path)
    finally:
        try:
            temporary.unlink()
        except FileNotFoundError:
            pass


def _remove_runtime_state(path: Path) -> None:
    try:
        path.unlink()
    except FileNotFoundError:
        pass
    except OSError:
        # A failed installation must never be considered ready. If Windows has
        # the old file briefly open, overwrite it with an invalid empty state.
        try:
            _write_json_state(path, {})
        except OSError:
            pass


def _normalized_runtime_path(path: Path | str) -> str:
    try:
        resolved = Path(path).expanduser().resolve()
    except OSError:
        resolved = Path(path).expanduser().absolute()
    return os.path.normcase(str(resolved))


_PYTHON_PROJECT_RUNTIME_CACHE_CONTRACT = "dagflow.python-project-runtime.v2"


def _project_environment_fingerprint(venv_dir: Path, python: Path | str) -> str:
    """Cheaply detect out-of-band mutations to a managed Python environment.

    This replaces a subprocess-level ``pip check`` on every execution while
    still invalidating the fast path when Python, pyvenv.cfg or site-packages
    changes. The fingerprint intentionally excludes Dagflow's own state files.
    """
    digest = hashlib.sha256(_PYTHON_PROJECT_RUNTIME_CACHE_CONTRACT.encode("utf-8"))
    candidates = [Path(python), venv_dir / "pyvenv.cfg"]
    if os.name == "nt":
        candidates.append(venv_dir / "Lib" / "site-packages")
    else:
        candidates.extend(sorted((venv_dir / "lib").glob("python*/site-packages")))
    # Replacing METADATA inside an existing dist-info directory does not change
    # the parent site-packages mtime. Detect that repair/update as well.
    for site_packages in list(candidates[2:]):
        for distribution in sorted(site_packages.glob("*.dist-info")):
            candidates.extend(distribution / name for name in ("METADATA", "direct_url.json"))
    for candidate in candidates:
        digest.update(_normalized_runtime_path(candidate).encode("utf-8"))
        try:
            stat = candidate.stat()
        except OSError:
            digest.update(b"\0missing\0")
            continue
        digest.update(f"\0{stat.st_size}:{stat.st_mtime_ns}\0".encode("ascii"))
    return digest.hexdigest()


def _project_environment_lock_dir(project: Project) -> Path:
    """Return one stable lock for every project record sharing a Python env."""
    status = source_manager.get_project_source_status(project)
    workdir_raw = status.get("path") or getattr(project, "local_path", None)
    if not workdir_raw:
        managed = source_manager.get_managed_project_workdir(project)
        workdir_raw = managed or settings.workspaces_dir / f"project_{project.id}"
    workdir = Path(str(workdir_raw)).expanduser()
    venv_dir, _explicit = _resolve_project_venv_dir(workdir, getattr(project, "venv_path", None))
    identity = _normalized_runtime_path(venv_dir)
    digest = hashlib.sha256(identity.encode("utf-8")).hexdigest()[:32]
    return settings.workspaces_dir / ".locks" / "python-project" / f"{digest}.lock"


def _process_is_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    if pid == os.getpid():
        return True
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        return False
    return True


class _ProjectEnvironmentLock:
    """Cross-process lock for venv creation and pip mutations.

    Directory creation is atomic on Windows and POSIX. The owner token prevents
    a delayed cleanup from deleting a lock that was already reacquired.
    """

    def __init__(
        self,
        lock_dir: Path,
        *,
        log: LogFn,
        cancel_event: Any,
        timeout_seconds: int | None,
        stale_seconds: int = 86400,
    ) -> None:
        self.lock_dir = lock_dir
        self.log = log
        self.cancel_event = cancel_event
        self.timeout_seconds = int(timeout_seconds or 1800)
        self.stale_seconds = stale_seconds
        self.token = f"{os.getpid()}-{time.time_ns()}-{id(self)}"

    def __enter__(self) -> "_ProjectEnvironmentLock":
        deadline = time.monotonic() + max(1, self.timeout_seconds)
        notice_sent = False
        while True:
            if self.cancel_event.is_set():
                raise RuntimeError("Preparación del ambiente Python cancelada")
            try:
                self.lock_dir.parent.mkdir(parents=True, exist_ok=True)
                self.lock_dir.mkdir()
                try:
                    (self.lock_dir / "owner.json").write_text(
                        json.dumps(
                            {
                                "pid": os.getpid(),
                                "token": self.token,
                                "created_at": time.time(),
                            },
                            ensure_ascii=False,
                        ),
                        encoding="utf-8",
                    )
                except Exception:
                    shutil.rmtree(self.lock_dir, ignore_errors=True)
                    raise
                return self
            except FileExistsError:
                if self._remove_if_stale():
                    continue
                if time.monotonic() >= deadline:
                    raise RuntimeError(
                        "Timeout esperando que otro nodo termine de preparar el ambiente Python compartido"
                    )
                if not notice_sent:
                    self.log(
                        "system",
                        "[dagflow] Otro nodo está preparando este proyecto y su ambiente Python; "
                        "esperando de forma segura ...",
                    )
                    notice_sent = True
                time.sleep(0.2)

    def __exit__(self, exc_type, exc, tb) -> None:
        owner = _read_json_state(self.lock_dir / "owner.json")
        if owner.get("token") != self.token:
            return
        shutil.rmtree(self.lock_dir, ignore_errors=True)

    def _remove_if_stale(self) -> bool:
        owner_path = self.lock_dir / "owner.json"
        owner = _read_json_state(owner_path)
        try:
            created_at = float(owner.get("created_at") or self.lock_dir.stat().st_mtime)
        except (OSError, TypeError, ValueError):
            return False
        try:
            pid = int(owner.get("pid") or 0)
        except (TypeError, ValueError):
            pid = 0
        dead_owner = bool(pid) and not _process_is_alive(pid)
        age_seconds = time.time() - created_at
        abandoned_without_owner = not pid and age_seconds >= 30
        expired = age_seconds >= self.stale_seconds
        if not dead_owner and not abandoned_without_owner and not expired:
            return False
        try:
            shutil.rmtree(self.lock_dir)
        except OSError:
            return False
        self.log("system", "[dagflow] Lock obsoleto del ambiente Python removido.")
        return True


def _file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _install_project_requirements(
    ctx: ExecutionContext,
    *,
    project: Project,
    workdir: Path,
    python: str,
    venv_dir: Path,
    timeout: int,
    request_started_at: float | None = None,
) -> int:
    req = workdir / "requirements.txt"
    if not req.exists():
        ctx.log("system", "[dagflow] requirements.txt no existe; se omite instalación de dependencias.")
        return 0

    policy = str(getattr(project, "install_requirements_policy", "") or "").strip().lower()
    if not policy:
        policy = "missing_only" if project.install_requirements else "first_run"
    if policy not in {"always", "first_run", "missing_only"}:
        raise RuntimeError("Project install_requirements_policy must be always, first_run or missing_only")

    state_path = _requirements_state_file(venv_dir, int(project.id))
    requirements_manifest = read_requirements(req)
    req_hash = requirements_manifest.fingerprint
    state = _read_json_state(state_path)
    manifest_matches = (
        requirements_manifest.cacheable
        and state.get("requirements_sha256") == req_hash
        and state.get("python") == python
        and bool(state.get("upgrade_requirements"))
        == bool(getattr(project, "upgrade_requirements", False))
    )
    environment_fingerprint = _project_environment_fingerprint(venv_dir, python)
    state_matches = (
        manifest_matches
        and state.get("runtime_contract") == _PYTHON_PROJECT_RUNTIME_CACHE_CONTRACT
        and state.get("environment_fingerprint") == environment_fingerprint
    )
    try:
        state_updated_at_epoch = float(state.get("updated_at_epoch") or 0)
    except (TypeError, ValueError):
        state_updated_at_epoch = 0.0

    if policy == "first_run" and manifest_matches:
        ctx.log(
            "system",
            "[dagflow] requirements.txt ya fue instalado para este ambiente; se omite por política first_run.",
        )
        return 0

    if (
        policy == "always"
        and manifest_matches
        and request_started_at is not None
        and state_updated_at_epoch >= request_started_at
    ):
        ctx.log(
            "system",
            "[dagflow] Otro nodo simultáneo ya completó la instalación solicitada; se reutiliza el ambiente.",
        )
        return 0

    if policy == "missing_only" and state_matches:
        ctx.log(
            "system",
            "[dagflow] requirements.txt y el ambiente no cambiaron; se reutilizan sin lanzar pip.",
        )
        return 0

    if policy == "missing_only" and manifest_matches:
        check_rc = run_subprocess(
            [python, "-m", "pip", "check"],
            cwd=workdir,
            on_line=ctx.log,
            cancel_event=ctx.cancel_event,
            timeout=timeout,
        )
        if check_rc == 0:
            try:
                _write_json_state(
                    state_path,
                    {
                        **state,
                        "runtime_contract": _PYTHON_PROJECT_RUNTIME_CACHE_CONTRACT,
                        "environment_fingerprint": environment_fingerprint,
                        "updated_at": datetime.utcnow().isoformat() + "Z",
                        "updated_at_epoch": time.time(),
                    },
                )
            except OSError as exc:
                ctx.log("system", f"[dagflow] No se pudo actualizar cache de dependencias: {exc}")
            ctx.log(
                "system",
                "[dagflow] requirements.txt y el ambiente ya están íntegros; se reutilizan sin reinstalar.",
            )
            return 0
        ctx.log(
            "system",
            "[dagflow] El ambiente dejó de satisfacer sus dependencias; se reparará antes de ejecutar.",
        )

    if policy == "missing_only":
        ctx.log(
            "system",
            "[dagflow] Validando requirements.txt e instalando solo dependencias faltantes o versiones incompatibles ...",
        )
    elif policy == "first_run":
        ctx.log("system", "[dagflow] Primera instalación detectada para requirements.txt ...")
    else:
        ctx.log("system", "[dagflow] Instalando requirements.txt por política always ...")

    _remove_runtime_state(state_path)
    cmd = [python, "-m", "pip", "install", "--disable-pip-version-check"]
    if getattr(project, "upgrade_requirements", False):
        cmd.append("--upgrade")
    else:
        cmd.extend(["--upgrade-strategy", "only-if-needed"])
    cmd.extend(["-r", str(req)])
    rc = run_subprocess(
        cmd,
        cwd=workdir,
        on_line=ctx.log,
        cancel_event=ctx.cancel_event,
        timeout=timeout,
    )
    if rc != 0:
        ctx.log(
            "stderr",
            f"[dagflow] La instalación de requirements.txt falló con código {rc}. "
            "Revisa conflictos de versiones, acceso a índices privados o credenciales del repositorio de paquetes.",
        )
        return rc

    check_rc = run_subprocess(
        [python, "-m", "pip", "check"],
        cwd=workdir,
        on_line=ctx.log,
        cancel_event=ctx.cancel_event,
        timeout=timeout,
    )
    if check_rc != 0:
        ctx.log(
            "stderr",
            "[dagflow] pip check detectó conflictos de dependencias instaladas. "
            "El proyecto no se ejecutará hasta resolver las versiones incompatibles.",
        )
        return check_rc

    try:
        _write_json_state(
            state_path,
            {
                "requirements_sha256": req_hash,
                "python": python,
                "policy": policy,
                "upgrade_requirements": bool(getattr(project, "upgrade_requirements", False)),
                "runtime_contract": _PYTHON_PROJECT_RUNTIME_CACHE_CONTRACT,
                "environment_fingerprint": _project_environment_fingerprint(venv_dir, python),
                "updated_at": datetime.utcnow().isoformat() + "Z",
                "updated_at_epoch": time.time(),
            },
        )
    except OSError as exc:
        ctx.log("system", f"[dagflow] No se pudo escribir cache de dependencias: {exc}")
    return 0


def _project_package_fingerprint(workdir: Path) -> str:
    digest = hashlib.sha256(b"dagflow-editable-project-v1\0")
    found = False
    for filename in ("pyproject.toml", "setup.py", "setup.cfg"):
        path = workdir / filename
        if not path.is_file():
            continue
        found = True
        digest.update(filename.encode("utf-8"))
        digest.update(b"\0")
        digest.update(_file_sha256(path).encode("ascii"))
        digest.update(b"\0")
    return digest.hexdigest() if found else ""


_EDITABLE_INSTALL_CHECK = r'''
import json
import os
import site
import sys
from importlib import metadata
from pathlib import Path
from urllib.parse import unquote, urlparse
from urllib.request import url2pathname

target = os.path.normcase(str(Path(sys.argv[1]).resolve()))
for dist in metadata.distributions():
    raw = dist.read_text("direct_url.json")
    if not raw:
        continue
    try:
        payload = json.loads(raw)
        if not payload.get("dir_info", {}).get("editable"):
            continue
        parsed = urlparse(str(payload.get("url") or ""))
        if parsed.scheme != "file":
            continue
        value = url2pathname(unquote(parsed.path))
        if parsed.netloc and parsed.netloc.lower() != "localhost":
            value = f"//{parsed.netloc}{value}"
        if os.name == "nt" and len(value) >= 3 and value[0] == "/" and value[2] == ":":
            value = value[1:]
        source = os.path.normcase(str(Path(value).resolve()))
    except Exception:
        continue
    if source != target:
        continue
    editable_files = [
        item for item in (dist.files or ())
        if item.name.endswith(".pth") or item.name.startswith("__editable__")
    ]
    if editable_files and all(Path(dist.locate_file(item)).exists() for item in editable_files):
        raise SystemExit(0)

for base in site.getsitepackages():
    for egg_link in Path(base).glob("*.egg-link"):
        try:
            linked = egg_link.read_text(encoding="utf-8").splitlines()[0].strip()
            if os.path.normcase(str(Path(linked).resolve())) == target:
                raise SystemExit(0)
        except (OSError, IndexError):
            pass
raise SystemExit(1)
'''


def _editable_install_is_ready(
    ctx: ExecutionContext,
    *,
    python: str,
    workdir: Path,
    timeout: int,
) -> bool:
    return (
        run_subprocess(
            [python, "-c", _EDITABLE_INSTALL_CHECK, str(workdir)],
            cwd=workdir,
            on_line=ctx.log,
            cancel_event=ctx.cancel_event,
            timeout=timeout,
        )
        == 0
    )


def _ensure_project_editable_install(
    ctx: ExecutionContext,
    *,
    project: Project,
    workdir: Path,
    python: str,
    venv_dir: Path,
    timeout: int,
) -> int:
    fingerprint = _project_package_fingerprint(workdir)
    has_package_metadata = bool(fingerprint)
    state_path = _editable_state_file(venv_dir, int(project.id))
    if not has_package_metadata:
        _remove_runtime_state(state_path)
        ctx.log(
            "system",
            "[dagflow] Proyecto sin pyproject.toml/setup.py/setup.cfg; se omite pip install -e .",
        )
        return 0
    expected_state = {
        "project_root": _normalized_runtime_path(workdir),
        "python": _normalized_runtime_path(python),
        "package_fingerprint": fingerprint,
        "runtime_contract": _PYTHON_PROJECT_RUNTIME_CACHE_CONTRACT,
    }
    state = _read_json_state(state_path)
    environment_fingerprint = _project_environment_fingerprint(venv_dir, python)
    metadata_matches = has_package_metadata and all(
        state.get(key) == value
        for key, value in expected_state.items()
        if key != "runtime_contract"
    )
    cache_matches = (
        metadata_matches
        and state.get("runtime_contract") == _PYTHON_PROJECT_RUNTIME_CACHE_CONTRACT
        and state.get("environment_fingerprint") == environment_fingerprint
    )
    if cache_matches:
        ctx.log(
            "system",
            "[dagflow] Paquete editable del proyecto no cambió; "
            "se reutiliza sin reinstalar ni lanzar pip.",
        )
        return 0

    if has_package_metadata and (metadata_matches or not state):
        editable_ready = _editable_install_is_ready(
            ctx,
            python=python,
            workdir=workdir,
            timeout=timeout,
        )
        if editable_ready:
            if not cache_matches:
                try:
                    _write_json_state(
                        state_path,
                        {
                            **expected_state,
                            "environment_fingerprint": environment_fingerprint,
                            "updated_at": datetime.utcnow().isoformat() + "Z",
                        },
                    )
                except OSError as exc:
                    ctx.log("system", f"[dagflow] No se pudo adoptar cache del editable: {exc}")
            ctx.log(
                "system",
                "[dagflow] Paquete editable del proyecto ya está preparado; se reutiliza sin reinstalar.",
            )
            return 0

    if state:
        ctx.log(
            "system",
            "[dagflow] El editable cambió o está incompleto; Dagflow lo reparará antes de ejecutar.",
        )
    _remove_runtime_state(state_path)
    ctx.log("system", "[dagflow] Installing project package (pip install -e .) ...")
    rc = run_subprocess(
        [python, "-m", "pip", "install", "--disable-pip-version-check", "-e", "."],
        cwd=workdir,
        on_line=ctx.log,
        cancel_event=ctx.cancel_event,
        timeout=timeout,
    )
    if rc != 0:
        _remove_runtime_state(state_path)
        if has_package_metadata:
            return rc
        ctx.log(
            "system",
            f"[dagflow] pip install -e . exited with code {rc}; no package metadata found, continuing",
        )
        return 0

    if has_package_metadata and not _editable_install_is_ready(
        ctx,
        python=python,
        workdir=workdir,
        timeout=timeout,
    ):
        _remove_runtime_state(state_path)
        ctx.log(
            "stderr",
            "[dagflow] pip terminó sin error, pero el enlace editable no quedó íntegro. "
            "El ambiente no se marcará como listo para que el próximo intento pueda repararlo.",
        )
        return 1

    if has_package_metadata:
        try:
            _write_json_state(
                state_path,
                {
                    **expected_state,
                    "environment_fingerprint": _project_environment_fingerprint(venv_dir, python),
                    "updated_at": datetime.utcnow().isoformat() + "Z",
                },
            )
        except OSError as exc:
            ctx.log("system", f"[dagflow] No se pudo escribir cache del editable: {exc}")
    return 0


def _prepare_python_project_node_plan(
    project: Project,
    workdir: Path,
    snapshots: Any,
    log: LogFn,
) -> tuple[Path, Path, dict[str, str]]:
    plan = project_orchestrator_service.build_node_execution_plan(project, workdir, snapshots)
    plan_dir = Path(tempfile.mkdtemp(prefix="dagflow_node_plan_"))
    patched_source = plan_dir / "ejecucion.py"
    launcher = plan_dir / "run_node_plan.py"
    try:
        patched_source.write_text(plan.source, encoding="utf-8")
        launcher.write_text(
            '''\
from __future__ import annotations

import importlib.util
import os
import sys
from pathlib import Path

original_path = Path(os.environ.pop("DAGFLOW_NODE_EXECUTION_PATH"))
patched_path = Path(os.environ.pop("DAGFLOW_NODE_EXECUTION_SOURCE"))
module_name = os.environ.pop("DAGFLOW_NODE_EXECUTION_MODULE", "").strip()
package_name = module_name.rpartition(".")[0] or None
sys.argv[0] = str(original_path)
namespace = globals()
namespace.update({
    "__name__": "__main__",
    "__file__": str(original_path),
    "__package__": package_name,
    "__cached__": None,
    "__builtins__": __builtins__,
})
if module_name:
    spec = importlib.util.spec_from_file_location(module_name, original_path)
    namespace["__spec__"] = spec
    namespace["__loader__"] = spec.loader if spec else None
exec(compile(patched_path.read_text(encoding="utf-8"), str(original_path), "exec"), namespace)
''',
            encoding="utf-8",
        )
    except Exception:
        shutil.rmtree(plan_dir, ignore_errors=True)
        raise

    module_name = ".".join(part for part in (plan.package_name, plan.execution_path.stem) if part)
    enabled = [step.name for step in plan.steps if step.enabled]
    log(
        "system",
        "[dagflow] Plan independiente del nodo: "
        f"{len(enabled)}/{len(plan.steps)} paso(s) activos ({', '.join(enabled) or 'ninguno'})",
    )
    return (
        plan_dir,
        launcher,
        {
            "DAGFLOW_NODE_EXECUTION_PATH": str(plan.execution_path),
            "DAGFLOW_NODE_EXECUTION_SOURCE": str(patched_source),
            "DAGFLOW_NODE_EXECUTION_MODULE": module_name,
        },
    )


def _resolve_python_project_main_file(workdir: Path, value: Any) -> Path:
    """Resolve a node-selected script without allowing execution outside the project."""
    raw = str(value or "").strip().replace("\\", "/")
    if not raw:
        raise RuntimeError("Selecciona el archivo principal .py del proyecto.")
    if raw.startswith("/") or (len(raw) > 1 and raw[1] == ":"):
        raise RuntimeError("El archivo principal debe ser una ruta relativa al proyecto.")
    if ".." in raw.split("/"):
        raise RuntimeError("El archivo principal no puede subir fuera de su carpeta.")
    root = workdir.resolve()
    script = (root / raw).resolve()
    if not script.is_relative_to(root):
        raise RuntimeError("El archivo principal debe permanecer dentro del proyecto.")
    if script.suffix.lower() != ".py":
        raise RuntimeError("El archivo principal debe ser un archivo .py.")
    if not script.is_file():
        raise RuntimeError(f"No se encontró el archivo principal '{raw}' en el proyecto.")
    return script


def _execute_python_project(ctx: ExecutionContext, node: Node) -> int:
    config = node.config or {}
    project_id = config.get("project_id")
    if not project_id:
        raise RuntimeError("python_project node requires config.project_id")

    project = ctx.db.get(Project, int(project_id), populate_existing=True)
    if not project or (getattr(project, "owner_id", None) is not None and project.owner_id != _workflow_owner_id(ctx)):
        raise RuntimeError(f"Project id={project_id} not found")

    execution_mode = str(config.get("execution_mode") or "project")
    if execution_mode not in {"project", "file"}:
        raise RuntimeError("Modo de ejecución de Python Project no válido.")
    direct_file = execution_mode == "file"
    if not direct_file and not str(project.entry_point or "").strip():
        raise RuntimeError(
            f"El proyecto '{project.name}' necesita un punto de entrada para la ejecución orquestada. "
            "Configúralo en Proyectos o selecciona un archivo principal .py en el nodo."
        )

    execution_id = getattr(ctx, "execution_id", None)
    execution = ctx.db.get(Execution, execution_id) if execution_id is not None else None
    node_key = str(getattr(node, "node_key", "") or "")
    invocation_scope = str(getattr(ctx, "node_invocation_scope", "") or "")
    operation_attempt = 1
    if execution is not None and node_key:
        node_execution = ctx.db.scalar(
            select(NodeExecution)
            .where(NodeExecution.execution_id == execution.id)
            .where(NodeExecution.node_key == node_key)
        )
        operation_attempt = max(1, int(getattr(node_execution, "attempt", 1) or 1))
    operation_source = (
        recovery_source_for_python_project(
            ctx.db,
            execution=execution,
            node_key=node_key,
            retry_attempt=getattr(ctx, "node_retry_attempt", 1),
        )
        if execution is not None and node_key
        else None
    )
    operation_manifest: dict[str, Any] = {}
    if operation_source is not None:
        assessment = assess_python_project_recovery(
            ctx.db,
            source_execution=operation_source,
            node_key=node_key,
            invocation_scope=invocation_scope,
        )
        if not assessment.protected:
            raise PythonProjectRecoveryBlocked(assessment.message)
        operation_manifest = assessment.manifest
        ctx.log(
            "system",
            "[dagflow] Reanudación interna protegida: "
            f"{assessment.confirmed_operations} minioperación(es) confirmada(s) no se repetirán.",
        )

    # 1. Resolve the source and prepare the shared Python environment. Every
    # filesystem/pip mutation is serialized per venv, while the actual node
    # commands run outside this lock and remain concurrent.
    preparation_requested_at = time.time()
    environment_lock = _ProjectEnvironmentLock(
        _project_environment_lock_dir(project),
        log=ctx.log,
        cancel_event=ctx.cancel_event,
        timeout_seconds=node.timeout_seconds or None,
    )
    with environment_lock:
        ctx.log("system", f"[dagflow] Preparing Python project '{project.name}'")
        workdir = source_manager.get_project_workdir(
            project,
            log=ctx.log,
            force_refresh=bool(config.get("force_refresh")),
        )
        ctx.log("system", f"[dagflow] Project workdir ready: {workdir}")
        if ctx.cancel_event.is_set():
            return 130
        main_file = _resolve_python_project_main_file(workdir, config.get("main_file")) if direct_file else None

        run_config = dict(execution.run_config or {}) if execution else {}
        exact_recovery = str(run_config.get("dagflow_scope") or "").strip() == "recovery_exact"
        expected_by_node = run_config.get("dagflow_recovery_source_snapshots") or {}
        expected_snapshot = (
            expected_by_node.get(node_key)
            if isinstance(expected_by_node, Mapping)
            else None
        )
        try:
            source_snapshot = capture_project_source_snapshot(project, workdir)
        except ProjectSourceSnapshotError as exc:
            if exact_recovery:
                raise RuntimeError(
                    "No se pudo verificar el código exacto del proyecto antes de recuperarlo: "
                    f"{exc}"
                ) from exc
            ctx.log(
                "system",
                f"[dagflow] Source fingerprint unavailable; exact recovery will remain protected: {exc}",
            )
        else:
            if exact_recovery:
                expected_fingerprint = (
                    str(expected_snapshot.get("fingerprint") or "")
                    if isinstance(expected_snapshot, Mapping)
                    else ""
                )
                if not expected_fingerprint:
                    raise RuntimeError(
                        "La ejecución original no conserva una huella verificable del proyecto; "
                        "usa recuperación con correcciones actuales."
                    )
                if source_snapshot["fingerprint"] != expected_fingerprint:
                    raise RuntimeError(
                        "El código del proyecto cambió después de la ejecución original. "
                        "La recuperación exacta se detuvo antes de ejecutar; usa la opción con correcciones actuales."
                    )
            _emit_xcom(ctx, PROJECT_SOURCE_SNAPSHOT_XCOM, source_snapshot)

        configured_venv_path = getattr(project, "venv_path", None)
        resolved_venv_dir, explicit_venv_configured = _resolve_project_venv_dir(
            workdir,
            configured_venv_path,
        )
        managed_venv_ready = (
            not explicit_venv_configured
            and _project_venv_python(resolved_venv_dir).is_file()
        )
        base_python = (
            ""
            if explicit_venv_configured or managed_venv_ready
            else _resolve_python_executable(project.python_executable, ctx=ctx)
        )
        python, venv_dir, explicit_venv = _ensure_project_venv(
            ctx,
            workdir=workdir,
            base_python=base_python,
            timeout=node.timeout_seconds or 0,
            configured_venv_path=configured_venv_path,
        )

        # 2. Install requirements.txt according to the project dependency policy.
        if explicit_venv:
            ctx.log(
                "system",
                "[dagflow] Ambiente virtual externo configurado; se omiten requirements.txt y pip install -e .",
            )
        elif project.install_requirements:
            if ctx.cancel_event.is_set():
                return 130
            rc = _install_project_requirements(
                ctx,
                project=project,
                workdir=workdir,
                python=python,
                venv_dir=venv_dir,
                timeout=node.timeout_seconds or 0,
                request_started_at=preparation_requested_at,
            )
            if rc != 0:
                return rc
            if ctx.cancel_event.is_set():
                return 130

        if ctx.cancel_event.is_set():
            return 130
        if not explicit_venv and (not direct_file or bool(config.get("install_project_package"))):
            rc = _ensure_project_editable_install(
                ctx,
                project=project,
                workdir=workdir,
                python=python,
                venv_dir=venv_dir,
                timeout=node.timeout_seconds or 0,
            )
            if rc != 0:
                return rc

        python_version = assert_prepared_environment(
            workdir=workdir,
            python=python,
            venv_dir=venv_dir,
            fingerprint=_project_environment_fingerprint(venv_dir, python),
            include_package=not direct_file or bool(config.get("install_project_package")),
        )
        ctx.log("system", f"[dagflow] Python {python_version} verificado: {python}. Entorno: {venv_dir}")

    ctx.log(
        "system",
        f"[dagflow] Runtime Python preparado en {time.time() - preparation_requested_at:.2f}s.",
    )

    runtime_workdir = workdir
    password_injector_dir: Optional[Path] = None
    node_plan_dir: Optional[Path] = None
    operation_runtime_dir: Optional[Path] = None
    try:
        if ctx.cancel_event.is_set():
            return 130

        run_env = _python_project_env(runtime_workdir, python, explicit_venv=venv_dir if explicit_venv else None)
        operation_runtime_dir = Path(tempfile.mkdtemp(prefix="dagflow-python-operation-"))
        (operation_runtime_dir / "dagflow_recovery.py").write_text(
            _python_operation_runtime_source_text(),
            encoding="utf-8",
        )
        current_pythonpath = str(run_env.get("PYTHONPATH") or "")
        run_env["PYTHONPATH"] = os.pathsep.join(
            part for part in (str(operation_runtime_dir), current_pythonpath) if part
        )
        run_env["DAGFLOW_OPERATION_ATTEMPT"] = str(operation_attempt)
        if operation_manifest:
            manifest_path = operation_runtime_dir / "resume_manifest.json"
            manifest_path.write_text(
                json.dumps(operation_manifest, ensure_ascii=False, separators=(",", ":")),
                encoding="utf-8",
            )
            run_env["DAGFLOW_OPERATION_MANIFEST"] = str(manifest_path)
        node_plan_launcher: Optional[Path] = None
        if not direct_file and isinstance(config.get("orchestrator_steps"), list):
            node_plan_dir, node_plan_launcher, node_plan_env = _prepare_python_project_node_plan(
                project,
                runtime_workdir,
                config.get("orchestrator_steps"),
                ctx.log,
            )
            run_env.update(node_plan_env)
        elif not direct_file:
            ctx.log("system", "[dagflow] El plan del nodo hereda ejecucion.py del proyecto")

        # 3. Build the command
        if direct_file:
            cmd = [python, str(main_file)]
        else:
            resolved_execution_module = (
                node_plan_env.get("DAGFLOW_NODE_EXECUTION_MODULE")
                if node_plan_launcher
                else project_orchestrator_service.resolve_project_execution_module(project, runtime_workdir)
            )
            inferred_execution_module = project_orchestrator_service.infer_execution_module(
                project.entry_point,
                resolved_execution_module,
            )
            if inferred_execution_module and inferred_execution_module != project.entry_point:
                ctx.log(
                    "system",
                    f"[dagflow] Entry point '{project.entry_point}' resuelto automáticamente como módulo "
                    f"'{inferred_execution_module}'.",
                )
            if project.run_as_module:
                module_name = inferred_execution_module or project.entry_point
                cmd = [python, str(node_plan_launcher)] if node_plan_launcher else [python, "-m", module_name]
            elif inferred_execution_module:
                cmd = (
                    [python, str(node_plan_launcher)]
                    if node_plan_launcher
                    else [python, "-m", inferred_execution_module]
                )
            else:
                entrypoint_parts = shlex.split(project.entry_point, posix=os.name != "nt")
                if not entrypoint_parts:
                    raise RuntimeError(f"Project '{project.name}' has an empty entry_point")
                if explicit_venv and is_python_launcher(entrypoint_parts[0]):
                    entrypoint_parts[0] = python
                executable = Path(entrypoint_parts[0])
                if not executable.is_absolute():
                    local_executable = runtime_workdir / executable
                    if local_executable.exists():
                        entrypoint_parts[0] = str(local_executable)
                first = Path(entrypoint_parts[0])
                if first.suffix.lower() == ".py":
                    cmd = (
                        [python, str(node_plan_launcher), *entrypoint_parts[1:]]
                        if node_plan_launcher
                        else [python, entrypoint_parts[0], *entrypoint_parts[1:]]
                    )
                else:
                    if node_plan_launcher:
                        raise RuntimeError(
                            "El plan independiente por nodo requiere un archivo Python (.py) o el nombre "
                            "del paquete que contiene ejecucion.py."
                        )
                    resolved_entrypoint = _resolve_project_entrypoint_executable(
                        entrypoint_parts[0],
                        runtime_workdir,
                        python,
                        run_env,
                    )
                    if explicit_venv and is_other_venv_path(resolved_entrypoint, runtime_workdir, venv_dir):
                        raise RuntimeError(
                            "El punto de entrada pertenece a otro ambiente virtual. "
                            f"Usa un comando instalado en el entorno configurado: {venv_dir}"
                        )
                    if resolved_entrypoint != entrypoint_parts[0]:
                        ctx.log("system", f"[dagflow] Resolved project entrypoint: {resolved_entrypoint}")
                    entrypoint_parts[0] = resolved_entrypoint
                    cmd = entrypoint_parts

        # 4. Args: node.config.args overrides project.default_args overrides ctx.override_args
        args_str = (
            config.get("args")
            or project.default_args
            or ctx.override_args
            or ""
        )
        if args_str:
            cmd.extend(shlex.split(args_str, posix=os.name != "nt"))

        stdin_text = None
        stdin_fallback_seconds = None
        password_secret_id = config.get("password_secret_id")
        if password_secret_id:
            password = _resolve_node_secret(
                ctx,
                password_secret_id,
                "python_project password input",
            )
            stdin_text = password if password.endswith("\n") else f"{password}\n"
            stdin_fallback_seconds = 2.0
            configured_fallback = config.get("password_fallback_seconds")
            if configured_fallback not in (None, ""):
                try:
                    stdin_fallback_seconds = max(0.0, float(configured_fallback))
                except (TypeError, ValueError):
                    stdin_fallback_seconds = 2.0
            ctx.log("system", "[dagflow] Secret Vault password is ready for the process prompt")
            password_injector_dir = _install_python_password_stdin_adapter(run_env, ctx.log)

        ctx.log("system", f"[dagflow] Starting Python project command in {runtime_workdir}")
        protocol_errors: list[str] = []
        output_values = {} if config.get("output_tables") else None

        def operation_log(stream: str, line: str) -> None:
            try:
                marker = parse_python_operation_line(line)
            except PythonOperationProtocolError as exc:
                protocol_errors.append(str(exc))
                ctx.log("stderr", f"[dagflow] Checkpoint interno rechazado: {exc}")
                return
            if marker is None or execution is None or not node_key:
                if output_values is not None and stream == "stdout":
                    parsed = parse_xcom_stdout_line(line)
                    if parsed is not None:
                        key, value = parsed
                        output_values[key] = value
                ctx.log(stream, line)
                return
            try:
                message = record_python_operation_event(
                    ctx.db,
                    execution=execution,
                    node_key=node_key,
                    payload=marker,
                    attempt=operation_attempt,
                    invocation_scope=invocation_scope,
                )
            except PythonOperationProtocolError as exc:
                protocol_errors.append(str(exc))
                ctx.log("stderr", f"[dagflow] Checkpoint interno rechazado: {exc}")
                return
            ctx.log("system", message)

        # A declaration from a previous loop pass must never authorize a retry
        # of this subprocess. The process must opt in again before doing work.
        if execution is not None and node_key:
            mark_python_operation_contract_missing(
                ctx.db,
                execution_id=execution.id,
                node_key=node_key,
                attempt=operation_attempt,
                invocation_scope=invocation_scope,
            )
        process_rc = run_subprocess(
            cmd,
            cwd=runtime_workdir,
            env=run_env,
            stdin_text=stdin_text,
            stdin_fallback_seconds=stdin_fallback_seconds,
            on_line=operation_log,
            cancel_event=ctx.cancel_event,
            timeout=node.timeout_seconds or 0,
        )
        if execution is None or not node_key:
            return process_rc
        summary = finalize_python_operation_attempt(
            ctx.db,
            execution_id=execution.id,
            node_key=node_key,
            attempt=operation_attempt,
            invocation_scope=invocation_scope,
        )
        _emit_xcom(ctx, "python_operation_summary", summary)
        if operation_source is not None and not current_attempt_declared(
            ctx.db,
            execution_id=execution.id,
            node_key=node_key,
            attempt=operation_attempt,
            invocation_scope=invocation_scope,
        ):
            mark_python_operation_contract_missing(
                ctx.db,
                execution_id=execution.id,
                node_key=node_key,
                attempt=operation_attempt,
                invocation_scope=invocation_scope,
            )
            protocol_errors.append(
                "El proyecto no volvió a declarar sus checkpoints internos en este intento."
            )
        if int(summary.get("uncertain") or 0) > 0:
            protocol_errors.append(
                "Una minioperación terminó con resultado incierto; se requiere revisión antes de continuar."
            )
        if protocol_errors:
            mark_python_operation_contract_missing(
                ctx.db,
                execution_id=execution.id,
                node_key=node_key,
                attempt=operation_attempt,
                invocation_scope=invocation_scope,
            )
            ctx.log(
                "stderr",
                "[dagflow] Recuperación protegida detenida: " + " ".join(dict.fromkeys(protocol_errors)),
            )
            raise PythonProjectRecoveryBlocked(" ".join(dict.fromkeys(protocol_errors)))
        if process_rc == 0 and output_values is not None:
            _publish_table_results(ctx, node, node_outputs=output_values)
        return process_rc
    finally:
        if password_injector_dir:
            shutil.rmtree(password_injector_dir, ignore_errors=True)
        if node_plan_dir:
            shutil.rmtree(node_plan_dir, ignore_errors=True)
        if operation_runtime_dir:
            shutil.rmtree(operation_runtime_dir, ignore_errors=True)


def _python_project_env(
    workdir: Path,
    python_executable: Optional[str] = None,
    *,
    explicit_venv: Path | None = None,
) -> dict[str, str]:
    pythonpath = [str(workdir)]
    src = workdir / "src"
    if src.exists():
        pythonpath.insert(0, str(src))
    existing = os.environ.get("PYTHONPATH")
    if explicit_venv:
        pythonpath.extend(
            path for path in (existing or "").split(os.pathsep)
            if path and not is_other_venv_path(path, workdir, explicit_venv)
        )
    elif existing:
        pythonpath.append(existing)

    env = {
        "PYTHONPATH": os.pathsep.join(pythonpath),
        "PYTHONUNBUFFERED": "1",
        "PYTHONUTF8": "1",
        "PYTHONIOENCODING": "utf-8:replace",
    }
    if explicit_venv:
        runtime_bin = str(venv_python(explicit_venv).parent)
        path_entries = [runtime_bin]
        path_entries.extend(
            path for path in os.environ.get("PATH", "").split(os.pathsep)
            if path and not is_other_venv_path(path, workdir, explicit_venv)
        )
        env.update({
            "PATH": os.pathsep.join(dict.fromkeys(path_entries)),
            "VIRTUAL_ENV": str(explicit_venv),
            "PYTHONHOME": "",
        })
        return env
    path_entries: list[str] = []
    for candidate in (
        workdir / ".venv" / "Scripts",
        workdir / ".venv" / "bin",
        workdir / "venv" / "Scripts",
        workdir / "venv" / "bin",
    ):
        if candidate.exists():
            path_entries.append(str(candidate))
    if python_executable:
        python_path = Path(python_executable).expanduser()
        if str(python_path.parent) not in {"", "."} and python_path.parent.exists():
            path_entries.insert(0, str(python_path.parent))
    if path_entries:
        current_path = os.environ.get("PATH", "")
        env["PATH"] = os.pathsep.join([*path_entries, current_path]) if current_path else os.pathsep.join(path_entries)
    return env


def _install_python_password_stdin_adapter(env: dict[str, str], log: LogFn) -> Path:
    """Force Python getpass-style prompts to read from stdin inside Dagflow.

    Windows getpass reads from the real console instead of the subprocess pipe.
    Dagflow runs projects non-interactively, so a console-only getpass prompt can
    hang forever even after the password was written to stdin. A temporary
    sitecustomize module lets Python projects behave like a regular terminal
    session where Dagflow types the Secret Vault password and presses Enter.
    """
    adapter_dir = Path(tempfile.mkdtemp(prefix="dagflow_password_stdin_"))
    adapter = adapter_dir / "sitecustomize.py"
    adapter.write_text(
        '''\
"""Dagflow runtime adapter for non-interactive password prompts."""
from __future__ import annotations

import getpass
import sys


def _dagflow_getpass(prompt="Password: ", stream=None):
    try:
        target = stream or sys.stderr
        target.write(str(prompt))
        target.flush()
    except Exception:
        pass
    value = sys.stdin.readline()
    return value.rstrip("\\r\\n")


getpass.getpass = _dagflow_getpass

try:
    import pwinput

    pwinput.pwinput = _dagflow_getpass
except Exception:
    pass

try:
    import stdiomask

    stdiomask.getpass = _dagflow_getpass
except Exception:
    pass
''',
        encoding="utf-8",
    )
    existing = env.get("PYTHONPATH")
    env["PYTHONPATH"] = (
        os.pathsep.join([str(adapter_dir), existing])
        if existing
        else str(adapter_dir)
    )
    log("system", "[dagflow] Python password adapter enabled for getpass prompts")
    return adapter_dir


# --------------------------------------------------------------------------- #
# PYTHON_SCRIPT
# --------------------------------------------------------------------------- #
def _python_script_entries(config: Mapping[str, Any]) -> list[dict[str, Any]]:
    scripts = config.get("scripts")
    entries: list[dict[str, Any]] = []
    default_args = str(config.get("args") or "")

    if isinstance(scripts, list):
        for index, item in enumerate(scripts):
            if not isinstance(item, Mapping) or item.get("enabled") is False:
                continue
            script_path = str(item.get("path") or item.get("script_path") or "").strip()
            if not script_path:
                continue
            raw_priority = item.get("priority", index + 1)
            try:
                priority = float(raw_priority)
            except (TypeError, ValueError):
                priority = float(index + 1)
            item_args = item.get("args")
            entries.append(
                {
                    "path": script_path,
                    "args": str(item_args) if item_args not in (None, "") else default_args,
                    "priority": priority,
                    "index": index,
                }
            )

    if entries:
        return sorted(entries, key=lambda entry: (entry["priority"], entry["index"]))

    script_path = str(config.get("script_path") or "").strip()
    if not script_path:
        return []
    return [{"path": script_path, "args": default_args, "priority": 1.0, "index": 0}]


def _execute_python_script(ctx: ExecutionContext, node: Node) -> int:
    if not settings.execution_enable_python_script:
        raise RuntimeSecurityError(
            "Los nodos python_script están deshabilitados por política de seguridad."
        )
    config = node.config or {}
    from ..services.input_contracts import assert_input_contracts
    assert_input_contracts(config)
    scripts = _python_script_entries(config)
    if not scripts:
        raise RuntimeError("python_script node requires at least one active .py script")
    cwd = ensure_optional_cwd_allowed(config.get("cwd"))
    python = _resolve_python_executable(config.get("python_executable"), ctx=ctx)
    workflow = _workflow_runtime_context(ctx)
    runtime_parameters = effective_workflow_parameters(
        _runtime_workflow_parameters(ctx, workflow) if workflow else {}
    )
    input_path = str(config.get("input_path") or "").strip()
    dataframe_engine = str(config.get("dataframe_engine") or "polars").strip().lower()
    if dataframe_engine not in {"polars", "pandas"}:
        raise RuntimeError("python_script config.dataframe_engine must be 'polars' or 'pandas'")
    dataset_inputs: dict[str, dict[str, Any]] = {}
    dataframe_output_path: str | None = None
    if input_path:
        suffix = Path(input_path).suffix.lower().lstrip(".")
        dataset_format = {
            "pq": "parquet",
            "xlsx": "excel",
            "xls": "excel",
            "feather": "arrow",
            "ipc": "arrow",
            "ndjson": "jsonl",
        }.get(suffix, suffix or "unknown")
        dataset_inputs["df"] = {
            "path": input_path,
            "format": dataset_format,
            "engine": dataframe_engine,
            "source_node_key": str(config.get("input_node_key") or ""),
        }
        dataframe_output_path = dataframe_cache_output_path(ctx, node, config)

    if len(scripts) > 1:
        ctx.log("system", f"[dagflow] Python script hub: {len(scripts)} scripts en orden.")

    with python_script_runtime(
        runtime_parameters,
        dataset_inputs=dataset_inputs,
        dataframe_output_path=dataframe_output_path,
        workflow_id=getattr(ctx, "workflow_id", None),
        execution_id=getattr(ctx, "execution_id", None),
        node_key=getattr(node, "node_key", None),
    ) as runtime:
        ctx.log(
            "system",
            f"[dagflow] Python runtime: {len(runtime_parameters)} workflow parameter(s) available.",
        )
        if dataset_inputs:
            ctx.log(
                "system",
                f"[dagflow] DataFrame de entrada disponible como 'df' ({dataframe_engine}).",
            )
        for position, script in enumerate(scripts, start=1):
            resolved_script_path = ensure_script_path_allowed(str(script["path"]), cwd=cwd)
            ctx.log(
                "system",
                f"[dagflow] Python script {position}/{len(scripts)}: {resolved_script_path}",
            )
            args_str = str(script.get("args") or "")
            cmd = python_script_command(
                python,
                resolved_script_path,
                runtime.directory,
                position,
                shlex.split(args_str) if args_str else [],
            )
            exit_code = run_subprocess(
                cmd,
                cwd=cwd,
                env=runtime.env,
                on_line=ctx.log,
                cancel_event=ctx.cancel_event,
                timeout=node.timeout_seconds or 0,
                log_command=False,
            )
            if exit_code != 0:
                ctx.log(
                    "system",
                    f"[dagflow] Python script hub detenido por fallo en {resolved_script_path} (exit {exit_code}).",
                )
                return exit_code

    return 0


# --------------------------------------------------------------------------- #
# SHELL_COMMAND
# --------------------------------------------------------------------------- #
def _resolve_shell_step_path(raw: str, *, cwd: Path, label: str) -> Path:
    requested = Path(raw).expanduser()
    candidate = requested if requested.is_absolute() else cwd / requested
    return ensure_path_allowed(candidate, label=label)


def _execute_virtual_shell_step(
    ctx: ExecutionContext,
    cmd: list[str],
    *,
    cwd: Path,
) -> Path:
    executable = str(cmd[0]).lower()
    if executable in {"cd", "chdir"}:
        path_index = 2 if len(cmd) >= 2 and str(cmd[1]).lower() == "/d" else 1
        if len(cmd) <= path_index:
            ctx.log("stdout", str(cwd))
            return cwd
        destination = _resolve_shell_step_path(str(cmd[path_index]), cwd=cwd, label="carpeta de cd")
        if not destination.is_dir():
            raise RuntimeSecurityError(f"La carpeta indicada en cd no existe: {destination}")
        ctx.log("system", f"[dagflow] cwd actualizado: {destination}")
        return destination

    if executable == "pwd":
        ctx.log("stdout", str(cwd))
        return cwd

    if executable == "echo":
        ctx.log("stdout", " ".join(str(part) for part in cmd[1:]))
        return cwd

    if executable == "dir":
        bare = any(str(part).lower() == "/b" for part in cmd[1:])
        show_hidden = any(str(part).lower() in {"/a", "-a"} for part in cmd[1:])
        positional = [
            str(part) for part in cmd[1:]
            if str(part).lower() not in {"/b", "/a", "-a"}
        ]
        directory = _resolve_shell_step_path(positional[0], cwd=cwd, label="carpeta de dir") if positional else cwd
        if not directory.is_dir():
            raise RuntimeSecurityError(f"La carpeta indicada en dir no existe: {directory}")
        try:
            entries = sorted(directory.iterdir(), key=lambda item: (not item.is_dir(), item.name.casefold()))
        except OSError as exc:
            raise RuntimeSecurityError(f"No se pudo listar la carpeta: {directory}") from exc
        visible = [entry for entry in entries if show_hidden or not entry.name.startswith(".")]
        ctx.log("system", f"[dagflow] Contenido de {directory} ({len(visible)} elemento(s))")
        for entry in visible[:500]:
            if bare:
                ctx.log("stdout", entry.name)
                continue
            try:
                if entry.is_symlink():
                    detail = "<LINK>"
                else:
                    detail = "<DIR>" if entry.is_dir() else f"{entry.stat().st_size} B"
            except OSError:
                detail = "?"
            ctx.log("stdout", f"{detail:>12}  {entry.name}")
        if len(visible) > 500:
            ctx.log("system", f"[dagflow] Listado limitado a 500 de {len(visible)} elementos.")
        return cwd

    raise RuntimeSecurityError(f"Comando integrado no soportado: {executable}")


def _execute_shell_interpreter(ctx: ExecutionContext, node: Node, mode: str) -> int:
    config = node.config or {}
    workflow = _workflow_runtime_context(ctx) if mode == "batch" and ctx.db is not None else None
    executable, scripts = prepare_shell_interpreter(config, owner_id=getattr(workflow, "owner_id", None))
    timeout_seconds = float(node.timeout_seconds or 0)
    deadline = time.monotonic() + timeout_seconds if timeout_seconds > 0 else None
    source = str(config.get("command") or "")
    for index, script in enumerate(scripts, start=1):
        if ctx.cancel_event.is_set():
            return 130
        remaining = deadline - time.monotonic() if deadline is not None else 0
        if deadline is not None and remaining <= 0:
            return 124
        cwd = script.parent if script else ensure_optional_cwd_allowed(config.get("cwd") or settings.workspaces_dir)
        label = script.name if script else mode
        ctx.log("system", f"[dagflow] Shell {index}/{len(scripts)}: {label}")
        with interpreter_command(mode, executable, command=source, batch_file=script) as (command, env):
            result = run_subprocess(command, cwd=cwd, env=env, on_line=ctx.log, cancel_event=ctx.cancel_event,
                                    timeout=remaining, log_command=False, stdin_disabled=True)
        exit_code = native_shell_result_code(mode, source, result)
        if exit_code != result:
            ctx.log("system", f"[dagflow] Robocopy terminó correctamente con código {result}.")
        if exit_code != 0:
            return exit_code
    return 0


def _execute_shell(ctx: ExecutionContext, node: Node) -> int:
    config = node.config or {}
    mode = shell_mode(config)
    if mode != "protected":
        return _execute_shell_interpreter(ctx, node, mode)
    commands = parse_shell_commands(config.get("command"))
    cwd = ensure_optional_cwd_allowed(config.get("cwd") or settings.workspaces_dir)
    if cwd is None:
        raise RuntimeSecurityError("No se pudo resolver el directorio protegido de Shell.")
    timeout_seconds = float(node.timeout_seconds or 0)
    deadline = time.monotonic() + timeout_seconds if timeout_seconds > 0 else None

    for position, cmd in enumerate(commands, start=1):
        if ctx.cancel_event.is_set():
            return 130
        remaining_timeout = 0.0
        if deadline is not None:
            remaining_timeout = deadline - time.monotonic()
            if remaining_timeout <= 0:
                ctx.log("stderr", f"[dagflow] Shell agotó su timeout antes del paso {position}.")
                return 124
        rendered = sanitize_log_line(shlex.join(cmd))
        ctx.log("system", f"[dagflow] Shell paso {position}/{len(commands)}: {rendered}")
        if shell_command_is_virtual(cmd):
            cwd = _execute_virtual_shell_step(ctx, cmd, cwd=cwd)
            continue
        resolved_cmd = resolve_shell_command(cmd)
        exit_code = run_subprocess(
            resolved_cmd,
            cwd=cwd,
            on_line=ctx.log,
            cancel_event=ctx.cancel_event,
            timeout=remaining_timeout,
        )
        if exit_code != 0:
            ctx.log(
                "stderr",
                f"[dagflow] Shell detenido en el paso {position}/{len(commands)} (exit {exit_code}).",
            )
            return exit_code
    return 0


# --------------------------------------------------------------------------- #
# WAIT
# --------------------------------------------------------------------------- #
def _execute_wait(ctx: ExecutionContext, node: Node) -> int:
    try:
        seconds = float((node.config or {}).get("seconds", 0) or 0)
    except (TypeError, ValueError) as exc:
        raise RuntimeError("wait node requires a numeric seconds value") from exc
    if not math.isfinite(seconds):
        raise RuntimeError("wait node seconds value must be finite")
    seconds = max(0.0, seconds)
    ctx.log("system", f"[dagflow] Waiting {seconds:g}s ...")
    started = time.monotonic()
    end = started + seconds
    timeout_seconds = float(getattr(node, "timeout_seconds", 0) or 0)
    last_progress = -1

    def emit_progress(value: int) -> None:
        nonlocal last_progress
        progress = max(0, min(99, int(value)))
        if progress <= last_progress:
            return
        last_progress = progress
        _emit_xcom(ctx, "progress", progress)

    if seconds <= 0:
        _emit_xcom(ctx, "progress", 100)
        return 0

    emit_progress(1)
    while True:
        now = time.monotonic()
        elapsed = max(0.0, now - started)
        if ctx.cancel_event.is_set():
            ctx.log("system", "[dagflow] wait cancelled")
            return 130
        if timeout_seconds > 0 and elapsed >= timeout_seconds:
            ctx.log("stderr", f"[dagflow] wait timed out after {timeout_seconds:g}s")
            return 124

        remaining = max(0.0, end - now)
        if remaining <= 0:
            break
        emit_progress(int((elapsed / seconds) * 100))
        sleep_for = min(0.2, remaining)
        if timeout_seconds > 0:
            sleep_for = min(sleep_for, max(0.0, timeout_seconds - elapsed))
        if sleep_for <= 0:
            continue
        if _wait_for_cancel(ctx.cancel_event, sleep_for):
            ctx.log("system", "[dagflow] wait cancelled")
            return 130
    _emit_xcom(ctx, "progress", 100)
    return 0


# --------------------------------------------------------------------------- #
# HTTP_REQUEST  (basic placeholder - uses urllib so we don't add a dep)
# --------------------------------------------------------------------------- #
def _execute_http(ctx: ExecutionContext, node: Node) -> int:
    import json as _json
    import urllib.request

    config = node.config or {}
    url = config.get("url")
    if not url:
        raise RuntimeError("http_request node requires config.url")
    method = (config.get("method") or "GET").upper()
    headers = config.get("headers") or {}
    body = config.get("body")

    data = None
    if body is not None:
        if isinstance(body, (dict, list)):
            data = _json.dumps(body).encode("utf-8")
            headers.setdefault("Content-Type", "application/json")
        else:
            data = str(body).encode("utf-8")

    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    ctx.log("system", f"[dagflow] HTTP {method} {url}")
    try:
        with urllib.request.urlopen(req, timeout=node.timeout_seconds or 60) as resp:
            ctx.log("stdout", f"HTTP {resp.status}")
            chunk = resp.read(64 * 1024)
            if chunk:
                ctx.log("stdout", chunk.decode("utf-8", errors="replace"))
            return 0 if 200 <= resp.status < 400 else 1
    except Exception as exc:
        ctx.log("stderr", f"HTTP request failed: {exc}")
        return 1


# --------------------------------------------------------------------------- #
# SEND_EMAIL  (Outlook clásico local o Microsoft Graph)
# --------------------------------------------------------------------------- #
class OutlookClassicUnavailable(RuntimeError):
    """Classic Outlook could not be opened, before any submission attempt."""


class EmailSubmissionUncertain(RuntimeError):
    """A send was attempted; automatic retries can deliver a duplicate."""


def _outlook_class_is_unavailable(exc: Exception) -> bool:
    hresult = getattr(exc, "hresult", None)
    return isinstance(hresult, int) and (hresult & 0xFFFFFFFF) in {
        0x80040111,  # CLASS_E_CLASSNOTAVAILABLE
        0x80040154,  # REGDB_E_CLASSNOTREG
        0x800401F3,  # CO_E_CLASSSTRING
        0x800401F5,  # CO_E_APPNOTFOUND
    }


def _email_recipients(value: Any) -> list[str]:
    return parse_email_recipients(value)


def _email_attachments(value: Any) -> list[str]:
    if isinstance(value, list):
        return [str(item).strip() for item in value if str(item).strip()]
    return [item.strip() for item in str(value or "").split(",") if item.strip()]


def _email_attachment_node_keys(value: Any) -> list[str]:
    if isinstance(value, list):
        return [str(item).strip() for item in value if str(item).strip()]
    return [item.strip() for item in str(value or "").split(",") if item.strip()]


def _email_body_table_node_keys(value: Any) -> list[str]:
    return list(dict.fromkeys(_email_attachment_node_keys(value)))


def _email_body_table_sources(ctx: ExecutionContext, email_node_key: str) -> dict[str, Any]:
    from .runner import _load_execution_graph, _visible_upstream_keys_for_scope

    workflow = ctx.db.get(Workflow, ctx.workflow_id)
    if workflow is None:
        return {}
    execution = ctx.db.get(Execution, ctx.execution_id)
    run_config = (execution.run_config or {}) if execution else {}
    nodes, edges, _ = _load_execution_graph(ctx.db, workflow, run_config)

    def connected_sources(scope_nodes: list, scope_edges: list) -> dict[str, Any] | None:
        if any(node.node_key == email_node_key for node in scope_nodes):
            upstream = _visible_upstream_keys_for_scope(scope_nodes, scope_edges, {email_node_key})
            return {node.node_key: node for node in scope_nodes if node.node_key in upstream}
        for node in scope_nodes:
            if coerce_node_type(node.type) == NodeType.SUPER_NODE:
                sources = connected_sources(super_node_children(node), super_node_edges(node))
                if sources is not None:
                    return sources
        return None

    return connected_sources(nodes, edges) or {}


def _email_body_with_selected_tables(
    ctx: ExecutionContext,
    config: dict[str, Any],
    *,
    email_node_key: str,
) -> str:
    """Append user-selected ingestion reports without exposing XCom syntax."""
    body = str(config.get("body") or config.get("html_body") or "").strip()
    selected_keys = _email_body_table_node_keys(config.get("body_table_node_keys"))
    if not selected_keys:
        return body

    source_nodes = _email_body_table_sources(ctx, email_node_key)
    html_mode = bool(config.get("html", True))
    sections: list[str] = []
    for node_key in selected_keys:
        source_node = source_nodes.get(node_key)
        if (
            source_node is None
            or coerce_node_type(source_node.type) not in {NodeType.TABLE_INGESTION_STATS, NodeType.DATA_QUALITY_LZ}
        ):
            ctx.log(
                "stderr",
                f"[dagflow] No se incrustó la tabla '{node_key}': debe provenir de un nodo "
                "Ingestion Status o Data Quality LZ anterior y conectado al correo.",
            )
            continue
        xcom_key = "html_table" if html_mode else "text_table"
        xcom = ctx.db.scalar(
            select(NodeXCom)
            .where(NodeXCom.execution_id == ctx.execution_id)
            .where(NodeXCom.node_key == node_key)
            .where(NodeXCom.key == xcom_key)
            .order_by(NodeXCom.created_at.desc(), NodeXCom.id.desc())
        )
        if xcom is None or not str(xcom.value or "").strip():
            ctx.log(
                "stderr",
                f"[dagflow] No se incrustó la tabla de '{source_node.name}': el resultado "
                f"{xcom_key} no está disponible en esta ejecución.",
            )
            continue
        label = f"{'Data Quality LZ' if coerce_node_type(source_node.type) == NodeType.DATA_QUALITY_LZ else 'Estado de ingestas'} · {source_node.name}"
        if html_mode:
            sections.append(str(xcom.value) if 'data-dagflow-report="v2"' in str(xcom.value) else (
                '<section style="margin-top:20px">'
                f'<h3 style="font-family:Arial,sans-serif;color:#172033">{html.escape(label)}</h3>'
                f"{xcom.value}</section>"
            ))
        else:
            sections.append(f"{label}\n{str(xcom.value).strip()}")

    if not sections:
        return body
    if not html_mode:
        return "\n\n".join(part for part in (body, *sections) if part)
    tables = "\n".join(sections)
    closing_tag = re.search(r"</body\s*>", body, re.I) or re.search(r"</html\s*>", body, re.I)
    if closing_tag:
        return f"{body[:closing_tag.start()]}\n{tables}\n{body[closing_tag.start():]}"
    return "\n".join(part for part in (body, tables) if part)


_EMAIL_ATTACHMENT_XCOM_KEYS = (
    "html_path",
    "html_paths",
    "report_path",
    "report_paths",
    "output_path",
    "output_paths",
    "attachment_path",
    "attachment_paths",
)
_EMAIL_HTML_SUFFIXES = {".html", ".htm"}
_EMAIL_ATTACHMENT_TOTAL_LIMIT_BYTES = 20 * 1024 * 1024


def _email_attachment_values(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, (list, tuple, set)):
        values: list[str] = []
        for item in value:
            values.extend(_email_attachment_values(item))
        return values
    if isinstance(value, dict):
        values: list[str] = []
        for item in value.values():
            values.extend(_email_attachment_values(item))
        return values
    return [item.strip() for item in str(value or "").replace("\n", ",").split(",") if item.strip()]


def _email_path_is_html(path: str) -> bool:
    return Path(str(path)).suffix.lower() in _EMAIL_HTML_SUFFIXES


def _email_existing_html_path(path: str) -> str | None:
    raw = str(path or "").strip()
    if not raw:
        return None
    if _email_path_is_html(raw) and etl_report_html_is_usable(raw):
        return raw
    if Path(raw).expanduser().suffix.lower() != ".json":
        return None
    return resolve_existing_etl_report_html(raw)


def _email_attachment_paths_for_node(ctx: ExecutionContext, node_key: str, *, html_only: bool) -> list[str]:
    rows = ctx.db.scalars(
        select(NodeXCom)
        .where(NodeXCom.execution_id == ctx.execution_id)
        .where(NodeXCom.node_key == node_key)
        .where(NodeXCom.key.in_(_EMAIL_ATTACHMENT_XCOM_KEYS))
        .order_by(NodeXCom.created_at.desc(), NodeXCom.id.desc())
    ).all()
    by_key: dict[str, Any] = {}
    for row in rows:
        by_key.setdefault(str(row.key), row.value)
    paths: list[str] = []
    for key in _EMAIL_ATTACHMENT_XCOM_KEYS:
        for path in _email_attachment_values(by_key.get(key)):
            if html_only:
                html_path = path if key.startswith("html_") and _email_path_is_html(path) and etl_report_html_is_usable(path) else None
                if html_path is None and (key.startswith("report_") or _email_path_is_html(path)):
                    html_path = _email_existing_html_path(path)
                if html_path is None:
                    continue
                path = html_path
            if path not in paths:
                paths.append(path)
    return paths


def _email_upstream_node_keys(ctx: ExecutionContext, email_node_key: str) -> list[str]:
    edges = ctx.db.scalars(
        select(Edge)
        .where(Edge.workflow_id == ctx.workflow_id)
        .order_by(Edge.id.asc())
    ).all()
    parents: dict[str, list[str]] = {}
    for edge in edges:
        parents.setdefault(edge.target_node_key, []).append(edge.source_node_key)

    ordered: list[str] = []
    seen: set[str] = set()

    def visit(node_key: str) -> None:
        for parent_key in parents.get(node_key, []):
            if parent_key in seen:
                continue
            seen.add(parent_key)
            visit(parent_key)
            ordered.append(parent_key)

    visit(email_node_key)
    return ordered


def _email_auto_attach_upstream_html(config: dict[str, Any]) -> bool:
    raw = config.get("auto_attach_upstream_html", config.get("auto_attach_flow_html", False))
    if isinstance(raw, bool):
        return raw
    return str(raw).strip().lower() in {"1", "true", "yes", "on"}


def _email_attachment_paths(
    ctx: ExecutionContext,
    config: dict[str, Any],
    *,
    email_node_key: str | None = None,
) -> list[str]:
    paths: list[str] = []
    for path in _email_attachments(config.get("attachments")):
        if path not in paths:
            paths.append(path)
    node_keys = _email_attachment_node_keys(
        config.get("attachment_node_keys") or config.get("html_attachment_node_keys")
    )
    for node_key in node_keys:
        for path in _email_attachment_paths_for_node(ctx, node_key, html_only=True):
            if path and path not in paths:
                paths.append(path)
    if email_node_key and _email_auto_attach_upstream_html(config):
        for node_key in _email_upstream_node_keys(ctx, email_node_key):
            for path in _email_attachment_paths_for_node(ctx, node_key, html_only=True):
                if path and path not in paths:
                    paths.append(path)
    return paths


def _email_attachment_size(path_value: str) -> int:
    try:
        path = Path(path_value).expanduser()
        return path.stat().st_size if path.is_file() else 0
    except OSError:
        return 0


def _email_attachment_total_size(paths: list[str]) -> int:
    return sum(_email_attachment_size(path) for path in paths)


def _email_attachment_size_label(value: int) -> str:
    if value < 1024:
        return f"{value} B"
    units = ("KB", "MB", "GB", "TB")
    size = value / 1024
    index = 0
    while size >= 1024 and index < len(units) - 1:
        size /= 1024
        index += 1
    return f"{size:.0f} {units[index]}" if size >= 10 else f"{size:.1f} {units[index]}"


def _email_attachments_within_limit(ctx: ExecutionContext, attachments: list[str]) -> bool:
    total_size = _email_attachment_total_size(attachments)
    if total_size <= _EMAIL_ATTACHMENT_TOTAL_LIMIT_BYTES:
        return True
    ctx.log(
        "stderr",
        "[dagflow] Send Email bloqueado: los adjuntos suman "
        f"{_email_attachment_size_label(total_size)} y el limite permitido es "
        f"{_email_attachment_size_label(_EMAIL_ATTACHMENT_TOTAL_LIMIT_BYTES)}.",
    )
    return False


def _email_attachments_are_safe(ctx: ExecutionContext, attachments: list[str]) -> bool:
    for attachment in attachments:
        try:
            ensure_email_attachment_allowed(attachment)
        except RuntimeSecurityError as exc:
            ctx.log("stderr", f"[dagflow] Send Email bloqueado por seguridad: {exc}")
            return False
    return True


def _email_attachments_allowed_for_recipients(
    ctx: ExecutionContext,
    recipients: list[str],
    attachments: list[str],
) -> bool:
    if not attachments:
        return True
    blocked_recipients = email_recipients_outside_attachment_safe_domains(recipients)
    if not blocked_recipients:
        return True
    safe_domains = ", ".join(f"@{domain}" for domain in sorted(ATTACHMENT_SAFE_EMAIL_DOMAINS))
    ctx.log(
        "stderr",
        "[dagflow] Send Email bloqueado por seguridad: hay adjuntos y destinatarios fuera de "
        f"{safe_domains}. Quita los adjuntos o envia sin destinatarios externos. "
        f"Destinatarios externos: {', '.join(blocked_recipients)}",
    )
    return False


def _workflow_owner_id(ctx: ExecutionContext) -> int | None:
    workflow = _workflow_runtime_context(ctx)
    return workflow.owner_id if workflow else None


def _resolve_graph_client_secret(ctx: ExecutionContext, conn: IntegrationConnection) -> str:
    secret_id = (conn.config or {}).get("client_secret_secret_id")
    if secret_id:
        owner_id = conn.owner_id or _workflow_owner_id(ctx)
        if owner_id is None:
            raise RuntimeError("Microsoft Graph client secret requires an owner to resolve Secrets Vault")
        return resolve_secret_for_owner(
            ctx.db,
            secret_id=secret_id,
            owner_id=owner_id,
            usage=f"Microsoft Graph connection '{conn.name}'",
        )
    return conn.client_secret


def _graph_client(ctx: ExecutionContext, conn: IntegrationConnection) -> MicrosoftGraphClient:
    return MicrosoftGraphClient(conn, client_secret=_resolve_graph_client_secret(ctx, conn))


def _default_outlook_connection(ctx: ExecutionContext) -> IntegrationConnection | None:
    owner_id = _workflow_owner_id(ctx)
    if owner_id is not None:
        conn = ctx.db.scalar(
            select(IntegrationConnection).execution_options(populate_existing=True)
            .where(IntegrationConnection.provider == IntegrationProvider.MICROSOFT_OUTLOOK)
            .where(IntegrationConnection.is_active.is_(True))
            .where(IntegrationConnection.owner_id == owner_id)
            .order_by(IntegrationConnection.id.desc())
        )
        if conn:
            return conn
    return ctx.db.scalar(
        select(IntegrationConnection).execution_options(populate_existing=True)
        .where(IntegrationConnection.provider == IntegrationProvider.MICROSOFT_OUTLOOK)
        .where(IntegrationConnection.is_active.is_(True))
        .where(IntegrationConnection.owner_id.is_(None))
        .order_by(IntegrationConnection.id.desc())
    )


def _load_tulki_outlook_manager() -> tuple[type, str]:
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
            manager = getattr(module, class_name)
            return manager, f"{module_name}.{class_name}"
        except Exception as exc:
            errors.append(f"{module_name}.{class_name}: {exc}")
    raise ImportError("; ".join(errors))


def _co_initialize_for_windows(ctx: ExecutionContext, label: str) -> object | None:
    """Initialize COM for worker threads before touching local Outlook."""
    if not sys.platform.startswith("win"):
        return None
    try:
        import pythoncom  # type: ignore[import-not-found]
    except Exception as exc:
        ctx.log(
            "system",
            f"[dagflow] {label}: pythoncom no está disponible; se intentará continuar sin inicializar COM. Detalle: {exc}",
        )
        return None
    try:
        pythoncom.CoInitialize()
        return pythoncom
    except Exception as exc:
        ctx.log(
            "system",
            f"[dagflow] {label}: no se pudo inicializar COM; se intentará continuar. Detalle: {exc}",
        )
        return None


def _co_uninitialize(pythoncom_module: object | None) -> None:
    if pythoncom_module is None:
        return
    try:
        getattr(pythoncom_module, "CoUninitialize")()
    except Exception:
        pass


def _execute_send_email_outlook_com(
    ctx: ExecutionContext,
    config: dict[str, Any],
    recipients: list[str],
    subject: str,
    body: str,
) -> int:
    if not sys.platform.startswith("win"):
        raise OutlookClassicUnavailable("Outlook clásico local solo está disponible en Windows.")

    try:
        import win32com.client  # type: ignore[import-not-found]
    except Exception as exc:
        raise OutlookClassicUnavailable(
            "No se pudo cargar pywin32 para usar Outlook clásico."
        ) from exc

    pythoncom_module = _co_initialize_for_windows(ctx, "Outlook COM")
    try:
        try:
            outlook = win32com.client.Dispatch("Outlook.Application")
        except Exception as exc:
            if _outlook_class_is_unavailable(exc):
                raise OutlookClassicUnavailable(
                    "Outlook clásico no está disponible. El nuevo Outlook no ofrece Outlook.Application."
                ) from exc
            raise
        mail = outlook.CreateItem(0)
        mail.To = "; ".join(recipients)
        copy_recipients = _email_recipients(config.get("cc") or config.get("copy_recipients"))
        if copy_recipients:
            mail.CC = "; ".join(copy_recipients)
        hidden_recipients = _email_recipients(config.get("hidden_recipients") or config.get("bcc"))
        if hidden_recipients:
            mail.BCC = "; ".join(hidden_recipients)
        sender = str(config.get("sender") or config.get("from") or config.get("mailbox") or "").strip()
        if sender:
            mail.SentOnBehalfOfName = sender
        mail.Subject = subject
        if bool(config.get("html", True)):
            mail.HTMLBody = body
        else:
            mail.Body = body
        for attachment in _email_attachments(config.get("attachments")):
            mail.Attachments.Add(str(attachment))
        try:
            mail.Send()
        except Exception as exc:
            raise EmailSubmissionUncertain(
                f"Outlook clásico no confirmó el envío: {exc}. Revisa Elementos enviados antes de reintentar."
            ) from exc
    except (OutlookClassicUnavailable, EmailSubmissionUncertain):
        raise
    except Exception as exc:
        ctx.log("stderr", f"[dagflow] Outlook COM no pudo enviar el correo: {exc}")
        return 1
    finally:
        _co_uninitialize(pythoncom_module)

    ctx.log("stdout", f"[dagflow] Correo enviado con Outlook local -> {', '.join(recipients)}")
    return 0


def _execute_send_email_tulki(ctx: ExecutionContext, config: dict[str, Any], recipients: list[str], subject: str, body: str) -> int:
    try:
        OutlookManager, import_path = _load_tulki_outlook_manager()
    except Exception as exc:
        ctx.log(
            "system",
            "[dagflow] Tulki no está disponible en este entorno; usaré Outlook local directo si el backend corre en Windows. "
            f"Detalle Tulki: {exc}",
        )
        return _execute_send_email_outlook_com(ctx, config, recipients, subject, body)

    kwargs: dict[str, Any] = {
        "recipients": recipients,
        "subject": subject,
        "html_body": body,
    }
    sender = str(config.get("sender") or config.get("from") or config.get("mailbox") or "").strip()
    if sender:
        kwargs["sender"] = sender
    copy_recipients = _email_recipients(config.get("cc") or config.get("copy_recipients"))
    if copy_recipients:
        kwargs["copy_recipients"] = copy_recipients
    hidden_recipients = _email_recipients(config.get("hidden_recipients") or config.get("bcc"))
    if hidden_recipients:
        kwargs["hidden_recipients"] = hidden_recipients
    attachments = _email_attachments(config.get("attachments"))
    if attachments:
        kwargs["attachments"] = attachments

    ctx.log(
        "system",
        f"[dagflow] Enviando correo local con Tulki ({import_path}) a {len(recipients)} destinatario(s) ...",
    )
    pythoncom_module = _co_initialize_for_windows(ctx, "Tulki Outlook")
    try:
        try:
            manager = OutlookManager()
        except Exception as exc:
            ctx.log("system", f"[dagflow] Tulki no pudo abrir Outlook: {exc}")
            return _execute_send_email_outlook_com(ctx, config, recipients, subject, body)
        try:
            manager.send_mail(**kwargs)
        except Exception as exc:
            # Tulki can raise after submission. Resending by COM or Graph could
            # deliver the same message twice.
            raise EmailSubmissionUncertain(
                f"Tulki no confirmó el envío: {exc}. Revisa Elementos enviados antes de reintentar. "
                "Para el nuevo Outlook usa Microsoft Graph."
            ) from exc
    finally:
        _co_uninitialize(pythoncom_module)

    ctx.log("stdout", f"[dagflow] Correo enviado con Tulki -> {', '.join(recipients)}")
    return 0


def _execute_send_email(ctx: ExecutionContext, node: Node) -> int:
    config = node.config or {}
    try:
        recipients = _email_recipients(config.get("to") or config.get("recipients"))
        copy_recipients = _email_recipients(config.get("cc") or config.get("copy_recipients"))
        hidden_recipients = _email_recipients(config.get("hidden_recipients") or config.get("bcc"))
    except CorporateIdentityError as exc:
        ctx.log("stderr", f"[dagflow] Send Email bloqueado por política de correo: {exc}")
        return 1
    body = _email_body_with_selected_tables(ctx, config, email_node_key=node.node_key)
    normalized_config = {
        **config,
        "to": recipients,
        "cc": copy_recipients,
        "hidden_recipients": hidden_recipients,
        "body": body,
        "attachments": _email_attachment_paths(ctx, config, email_node_key=node.node_key),
    }
    attachments = _email_attachments(normalized_config.get("attachments"))
    all_recipients = recipients + copy_recipients + hidden_recipients
    if not _email_attachments_allowed_for_recipients(ctx, all_recipients, attachments):
        return 1
    if not _email_attachments_are_safe(ctx, attachments):
        return 1
    if not _email_attachments_within_limit(ctx, attachments):
        return 1
    subject = str(config.get("subject") or "").strip()

    if not recipients:
        ctx.log("stderr", "[dagflow] Send Email requiere al menos un destinatario")
        return 1
    if not subject:
        ctx.log("stderr", "[dagflow] Send Email requiere asunto")
        return 1
    if not body:
        ctx.log("stderr", "[dagflow] Send Email requiere cuerpo del mensaje")
        return 1

    engine = str(config.get("mail_engine") or "auto").strip().lower()
    graph_only = engine in {"graph", "microsoft_graph"}
    classic_only = engine == "classic"
    # Old nodes were saved as 'tulki'. Keep their local path first. Only a
    # definitive failure opening Classic Outlook can switch the transport.
    if not graph_only:
        try:
            return _execute_send_email_tulki(ctx, normalized_config, recipients, subject, body)
        except OutlookClassicUnavailable as exc:
            ctx.log("system", f"[dagflow] {exc}")
            if classic_only:
                ctx.log("stderr", "[dagflow] Selecciona Microsoft Graph en Send Email para usar el nuevo Outlook.")
                return 1

    connection_id = config.get("connection_id")
    if connection_id in (None, ""):
        if graph_only:
            conn = _default_outlook_connection(ctx)
        else:
            # An automatic migration must not pick an arbitrary sender. Only
            # use a single connection that the workflow owner configured.
            owner_id = _workflow_owner_id(ctx)
            choices = ctx.db.scalars(
                select(IntegrationConnection).execution_options(populate_existing=True)
                .where(IntegrationConnection.provider == IntegrationProvider.MICROSOFT_OUTLOOK)
                .where(IntegrationConnection.is_active.is_(True))
                .where(IntegrationConnection.owner_id == owner_id)
                .limit(2)
            ).all() if owner_id is not None else []
            conn = choices[0] if len(choices) == 1 else None
        if conn is None:
            ctx.log("stderr", "[dagflow] Send Email necesita una conexión Microsoft Graph para el nuevo Outlook. "
                    "Crea y prueba la conexión en Conexiones y selecciónala en el nodo.")
            return 1
        connection_id = conn.id
    try:
        connection_id = int(connection_id)
    except (TypeError, ValueError):
        ctx.log("stderr", "[dagflow] Selecciona una conexión Microsoft Graph válida en Send Email.")
        return 1
    node.config = normalized_config
    return _execute_send_email_graph(ctx, node, connection_id)


def _execute_send_email_graph(ctx: ExecutionContext, node: Node, connection_id: int) -> int:
    config = node.config or {}
    conn = _current_node_connection(ctx, connection_id)
    if not conn or not conn.is_active or conn.owner_id not in {None, _workflow_owner_id(ctx)}:
        ctx.log("stderr", f"[dagflow] La conexión Outlook {connection_id} está inactiva o no está disponible para este flujo.")
        return 1
    if conn.provider != IntegrationProvider.MICROSOFT_OUTLOOK:
        ctx.log("stderr", "[dagflow] send_email connection must be microsoft_outlook")
        return 1

    try:
        recipients = _email_recipients(config.get("to"))
        copy_recipients = _email_recipients(config.get("cc") or config.get("copy_recipients"))
        hidden_recipients = _email_recipients(config.get("hidden_recipients") or config.get("bcc"))
    except CorporateIdentityError as exc:
        ctx.log("stderr", f"[dagflow] Send Email bloqueado por política de correo: {exc}")
        return 1
    if not recipients:
        ctx.log("stderr", "[dagflow] send_email requires recipients")
        return 1

    mailbox = str(conn.default_mailbox or "").strip()
    sender = str(config.get("sender") or config.get("from") or config.get("mailbox") or "").strip()
    if not mailbox or (sender and sender.casefold() != mailbox.casefold()):
        ctx.log("stderr", "[dagflow] El remitente debe coincidir con el buzón autorizado en la conexión Microsoft Graph.")
        return 1
    subject = config.get("subject") or "(sin asunto)"
    body = config.get("body") or ""
    html = bool(config.get("html", True))
    attachments = _email_attachment_paths(ctx, config, email_node_key=node.node_key)
    all_recipients = recipients + copy_recipients + hidden_recipients
    if not _email_attachments_allowed_for_recipients(ctx, all_recipients, attachments):
        return 1
    if not _email_attachments_are_safe(ctx, attachments):
        return 1
    if not _email_attachments_within_limit(ctx, attachments):
        return 1

    ctx.log(
        "system",
        f"[dagflow] Sending via Microsoft Graph as {mailbox} "
        f"with {len(attachments)} attachment(s) ...",
    )
    try:
        _graph_client(ctx, conn).send_mail(
            mailbox=str(mailbox),
            to=recipients,
            cc=copy_recipients,
            bcc=hidden_recipients,
            subject=str(subject),
            body=str(body),
            html=html,
            attachments=attachments,
        )
    except MicrosoftGraphSubmissionUncertain as exc:
        raise EmailSubmissionUncertain(str(exc)) from exc
    except (RuntimeError, OSError) as exc:
        ctx.log("stderr", f"[dagflow] Microsoft Graph no pudo confirmar el envío: {exc}")
        return 1

    ctx.log("stdout", f"[dagflow] Microsoft Graph aceptó el correo -> {', '.join(recipients)}")
    return 0
