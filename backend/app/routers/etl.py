from __future__ import annotations

import csv
from datetime import datetime
import hashlib
from io import StringIO
import json
import shutil
import subprocess
import sys
from pathlib import Path
import re
from typing import Any, Mapping, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session, noload

from ..crud import workflows as crud_workflows
from ..config import settings
from ..database import get_db
from ..auth import get_current_user
from ..engine.csv_options import csv_read_options
from ..engine.super_nodes import iter_workflow_nodes
from ..engine.etl import (
    add_dataset_column,
    diagnose_model_scoring,
    etl_config_hash,
    etl_report_html_is_usable,
    filter_dataset_rows,
    rename_dataset_columns,
    render_etl_report_html,
    resolve_existing_etl_report_html,
    select_dataset_columns,
)
from ..models.execution import Execution, ExecutionStatus, NodeExecution, NodeXCom
from ..models.workflow import Workflow
from ..models.node import Node, NodeType, node_type_value
from ..models.user import User
from ..schemas.dataset_transform import DatasetTransformPreviewRequest, TransformRecipe
from ..services.etl_response_cache import (
    clear_etl_response_caches,
    etl_inventory_response_cache,
    etl_preview_response_cache,
    etl_schema_response_cache,
)
from ..services.etl_cache import delete_managed_path, managed_cache_file, managed_cache_path, managed_cache_root, safe_cache_part
from ..services.excel_io import read_polars_excel
from ..services.local_resource_policy import assert_server_local_resource_allowed
from ..services.variable_resolver import (
    VariableResolutionError,
    contains_variable_reference,
    resolve_variables,
    resolve_workflow_parameters,
)
from ..services.xcom import contains_xcom_reference, resolve_xcom_references

router = APIRouter(prefix="/api/etl", tags=["etl"])

DEFAULT_ETL_PREVIEW_ROWS = 10_000
MAX_ETL_PREVIEW_ROWS = 1_000_000
MAX_ETL_PREVIEW_COLUMNS = 500
TRANSFORM_SAMPLE_ROWS = 200
TRANSFORM_DISPLAY_ROWS = 50
TRANSFORM_DISPLAY_COLUMNS = 40


def _response_signature(value: Any) -> str:
    raw = json.dumps(value or {}, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _path_stat_signature(path: Path) -> tuple[str, int, int]:
    resolved = path.expanduser().resolve()
    stat = resolved.stat()
    return str(resolved), int(stat.st_size), int(stat.st_mtime_ns)


def _node_type_can_expose_dataset(node_type: NodeType) -> bool:
    return node_type.value.startswith("etl_") or node_type in {
        NodeType.QUERY_LZ,
        NodeType.SEMANTIC,
        NodeType.NEXO,
        NodeType.PARADOX,
        NodeType.MIMIC,
        NodeType.PYTHON_SCRIPT,
        NodeType.TABLE_INGESTION_STATS,
        NodeType.DATA_QUALITY_LZ,
    }


class EtlPreviewRequest(BaseModel):
    workflow_id: int
    node_key: str
    node_type: NodeType
    config: dict[str, Any] = Field(default_factory=dict)
    limit: int = Field(default=DEFAULT_ETL_PREVIEW_ROWS, ge=0, le=MAX_ETL_PREVIEW_ROWS)
    offset: int = Field(default=0, ge=0)
    filters: dict[str, str] = Field(default_factory=dict)
    global_filter: str = ""
    sort: Optional[dict[str, str]] = None
    include_profile: bool = False
    include_filtered_count: bool = True
    column_offset: int = Field(default=0, ge=0)
    column_limit: int = Field(default=0, ge=0, le=MAX_ETL_PREVIEW_COLUMNS)
    prefer_config: bool = False
    path_key: Optional[str] = None


class EtlSchemaRequest(BaseModel):
    workflow_id: int
    node_key: str
    node_type: NodeType
    config: dict[str, Any] = Field(default_factory=dict)
    prefer_config: bool = True
    max_file_bytes: Optional[int] = Field(default=None, ge=1)


class ModelScoringDiagnosticRequest(BaseModel):
    workflow_id: int
    node_key: str = ""
    config: dict[str, Any] = Field(default_factory=dict)
    input_schema: dict[str, Any] = Field(default_factory=dict)
    metadata_only: bool = False


class EtlCacheFileDeleteRequest(BaseModel):
    workflow_id: int
    paths: list[str] = Field(default_factory=list)
    node_key: str | None = Field(default=None, min_length=1, max_length=255)
    delete_xcom_rows: bool = True
    dry_run: bool = False


class EtlCacheCompactLegacyRequest(BaseModel):
    workflow_id: Optional[int] = None
    dry_run: bool = False


class EtlCacheRevealRequest(BaseModel):
    path: str


def _dt_iso(value: Any) -> Optional[str]:
    return value.isoformat() if value is not None and hasattr(value, "isoformat") else None


def _duration_ms(started_at: Any, finished_at: Any) -> Optional[int]:
    if not started_at or not finished_at:
        return None
    try:
        return max(0, int((finished_at - started_at).total_seconds() * 1000))
    except Exception:
        return None


def _compact_bytes(value: Optional[int]) -> str:
    if value is None or value < 0:
        return ""
    if value < 1024:
        return f"{value} B"
    units = ("KB", "MB", "GB", "TB")
    size = value / 1024
    index = 0
    while size >= 1024 and index < len(units) - 1:
        size /= 1024
        index += 1
    return f"{size:.0f} {units[index]}" if size >= 10 else f"{size:.1f} {units[index]}"


def _compact_rows(value: Any) -> str:
    if not isinstance(value, (int, float)):
        return ""
    if value < 1_000:
        return str(int(value))
    if value < 1_000_000:
        return f"{value / 1_000:.1f}k" if value < 10_000 else f"{value / 1_000:.0f}k"
    return f"{value / 1_000_000:.1f}M" if value < 10_000_000 else f"{value / 1_000_000:.0f}M"


def _managed_cache_root(db: Session | None = None, owner_id: int | None = None) -> Path:
    return managed_cache_root(db, owner_id)


def _managed_cache_file(path_value: Any, root: Path) -> Optional[Path]:
    return managed_cache_file(path_value, root)


def _etl_warning_messages(
    *,
    status: str,
    error_message: Optional[str],
    duration_ms: Optional[int],
    cache_bytes: Optional[int],
    preview_available: bool,
    path_value: Any,
    row_count: Any,
) -> list[str]:
    warnings: list[str] = []
    if status == "failed":
        warnings.append(f"Ultima ejecucion fallida: {error_message or 'revisa logs'}")
    if duration_ms is not None and duration_ms >= 30_000:
        warnings.append(f"Etapa lenta: {duration_ms / 1000:.0f}s")
    if cache_bytes is not None and cache_bytes >= 128 * 1024 * 1024:
        warnings.append(f"Cache grande: {_compact_bytes(cache_bytes)}")
    if path_value and not preview_available:
        warnings.append("Cache o reporte no disponible para preview")
    if status == "success" and not preview_available:
        warnings.append("Ejecucion anterior sin cache local disponible")
    if isinstance(row_count, (int, float)) and row_count >= 1_000_000:
        warnings.append(f"Dataset grande: {_compact_rows(row_count)} filas")
    return warnings


def _node_execution_history_entry(node_execution: NodeExecution, execution: Execution) -> dict[str, Any]:
    return {
        "execution_id": execution.id,
        "run_id": execution.run_id,
        "status": node_execution.status.value,
        "started_at": _dt_iso(node_execution.started_at),
        "finished_at": _dt_iso(node_execution.finished_at),
        "duration_ms": _duration_ms(node_execution.started_at, node_execution.finished_at),
        "error_message": node_execution.error_message,
        "attempt": node_execution.attempt,
    }


def _stable_hash(value: Any) -> str:
    raw = json.dumps(value or {}, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _workflow_parameters_for_state(workflow: Any, execution: Execution | None) -> dict[str, Any]:
    parameters = getattr(workflow, "parameters", None) or {}
    if isinstance(parameters, str):
        try:
            parsed = json.loads(parameters)
        except json.JSONDecodeError:
            parsed = {}
        parameters = parsed if isinstance(parsed, dict) else {}
    else:
        parameters = dict(parameters) if isinstance(parameters, Mapping) else {}

    run_config = getattr(execution, "run_config", None) or {}
    overrides = run_config.get("dagflow_parameters")
    if isinstance(overrides, Mapping):
        parameters.update(dict(overrides))
    return parameters


def _node_config_override_for_state(execution: Execution | None, node_key: str) -> dict[str, Any]:
    run_config = getattr(execution, "run_config", None) or {}
    overrides = run_config.get("dagflow_node_config_overrides")
    if not isinstance(overrides, Mapping):
        return {}
    raw_override = overrides.get(node_key)
    if not isinstance(raw_override, Mapping):
        return {}
    config_override = raw_override.get("config")
    return dict(config_override) if isinstance(config_override, Mapping) else {}


def _resolved_etl_config_for_state(
    db: Session,
    *,
    workflow: Any,
    node: Any,
    execution: Execution | None,
) -> Optional[dict[str, Any]]:
    raw_config = dict(getattr(node, "config", None) or {})
    override = _node_config_override_for_state(execution, str(getattr(node, "node_key", "")))
    if override:
        raw_config.update(override)
    try:
        runtime_parameters = _workflow_parameters_for_state(workflow, execution)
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
        if execution is not None and contains_xcom_reference(resolved_config):
            resolved_config = resolve_xcom_references(
                resolved_config,
                db=db,
                execution_id=execution.id,
                workflow_id=getattr(workflow, "id", None),
            )
    except Exception:
        return None
    return dict(resolved_config or {})


def _runtime_state_label(
    *,
    configured: bool,
    latest_status: str,
    cache_available: bool,
    preview_available: bool,
    has_error: bool,
    config_hash: str,
    latest_config_hash: Optional[str],
    acceptable_config_hashes: Optional[set[str]] = None,
) -> str:
    if latest_status == "running":
        return "running"
    valid_hashes = acceptable_config_hashes or {config_hash}
    if latest_config_hash and latest_config_hash not in valid_hashes:
        return "stale_config"
    if cache_available and preview_available:
        return "preview_available"
    if cache_available:
        return "cache_available"
    if has_error or latest_status == "failed":
        return "error"
    if not configured:
        return "not_configured"
    return "configured"


def _schema_health(schema: Optional[dict[str, Any]], row_count: Any) -> dict[str, Any]:
    columns = list(schema.keys()) if isinstance(schema, dict) else []
    unknown_columns = [
        column
        for column, dtype in (schema or {}).items()
        if str(dtype or "").lower() in {"", "unknown", "object", "null"}
    ]
    numeric_columns = [
        column
        for column, dtype in (schema or {}).items()
        if any(token in str(dtype).lower() for token in ("int", "float", "decimal", "double"))
    ]
    return {
        "column_count": len(columns),
        "unknown_column_count": len(unknown_columns),
        "numeric_column_count": len(numeric_columns),
        "row_count": row_count if isinstance(row_count, (int, float)) else None,
        "quality": "unknown"
        if not columns
        else "warning"
        if unknown_columns
        else "ok",
        "unknown_columns": unknown_columns[:12],
    }


def _cache_health(cache_bytes: Optional[int], cache_available: bool, preview_available: bool) -> dict[str, Any]:
    if not cache_available:
        status = "missing"
    elif cache_bytes is not None and cache_bytes >= 512 * 1024 * 1024:
        status = "large"
    elif not preview_available:
        status = "not_previewable"
    else:
        status = "ok"
    return {
        "status": status,
        "bytes": cache_bytes,
        "label": _compact_bytes(cache_bytes),
        "managed": cache_available,
    }


def _performance_trend(history: list[dict[str, Any]]) -> dict[str, Any]:
    durations = [
        int(item["duration_ms"])
        for item in history
        if isinstance(item.get("duration_ms"), int)
    ]
    rows = [
        int(item["row_count"])
        for item in history
        if isinstance(item.get("row_count"), (int, float))
    ]
    cache_sizes = [
        int(item["cache_bytes"])
        for item in history
        if isinstance(item.get("cache_bytes"), int)
    ]
    last = durations[0] if durations else None
    previous = durations[1] if len(durations) > 1 else None
    direction = (
        "stable"
        if last is None or previous is None or previous == 0 or abs(last - previous) / previous < 0.15
        else "slower"
        if last > previous
        else "faster"
    )
    return {
        "runs": len(history),
        "last_duration_ms": last,
        "previous_duration_ms": previous,
        "direction": direction,
        "avg_rows": int(sum(rows) / len(rows)) if rows else None,
        "avg_cache_bytes": int(sum(cache_sizes) / len(cache_sizes)) if cache_sizes else None,
    }


def _has_any(value: Any) -> bool:
    if isinstance(value, str):
        return bool(value.strip())
    if isinstance(value, (list, tuple, set, dict)):
        return bool(value)
    return value is not None


def _node_configured(node_type: NodeType, config: dict[str, Any]) -> bool:
    node_type = NodeType(node_type_value(node_type))
    if node_type == NodeType.QUERY_LZ:
        return _has_any(config.get("connection_id")) and _has_any(config.get("sql"))
    if node_type == NodeType.DATA_QUALITY_LZ:
        from ..services.data_quality_lz import validate_config
        try:
            validate_config(config)
            return True
        except (ValueError, TypeError):
            return False
    if node_type == NodeType.TABLE_INGESTION_STATS:
        return _has_any(config.get("connection_id")) and _has_any(config.get("tables"))
    if node_type in {NodeType.ETL_READ_CSV, NodeType.ETL_READ_EXCEL, NodeType.ETL_READ_PARQUET}:
        return _has_any(config.get("path"))
    if node_type in {NodeType.ETL_WRITE_CSV, NodeType.ETL_WRITE_EXCEL, NodeType.ETL_WRITE_PARQUET}:
        return _has_any(config.get("input_path")) or _has_any(config.get("input_node_key"))
    if node_type == NodeType.ETL_SELECT_COLUMNS:
        return _has_any(config.get("columns"))
    if node_type == NodeType.ETL_RENAME_COLUMNS:
        return _has_any(config.get("columns")) or _has_any(config.get("mapping"))
    if node_type == NodeType.ETL_FILTER_ROWS:
        return _has_any(config.get("filters"))
    if node_type == NodeType.ETL_SORT_ROWS:
        return _has_any(config.get("columns")) or _has_any(config.get("by"))
    if node_type == NodeType.ETL_CAST_TYPES:
        return _has_any(config.get("types")) or _has_any(config.get("columns"))
    if node_type == NodeType.ETL_ADD_COLUMN:
        return _has_any(config.get("name")) or _has_any(config.get("column"))
    if node_type == NodeType.ETL_JOIN:
        return (
            (_has_any(config.get("left_path")) or _has_any(config.get("left_node_key")))
            and (_has_any(config.get("right_path")) or _has_any(config.get("right_node_key")))
            and (_has_any(config.get("on")) or (_has_any(config.get("left_on")) and _has_any(config.get("right_on"))))
        )
    if node_type == NodeType.ETL_UNION:
        paths = config.get("input_paths") or config.get("paths") or []
        if not isinstance(paths, (list, tuple, set)):
            paths = [paths]
        return len([item for item in paths if str(item or "").strip()]) >= 2
    if node_type == NodeType.ETL_GROUP_BY:
        return _has_any(config.get("keys")) or _has_any(config.get("by")) or _has_any(config.get("aggregations"))
    if node_type in {
        NodeType.ETL_DATA_QUALITY_PROFILE,
        NodeType.ETL_MISSING_VALUES,
        NodeType.ETL_DUPLICATE_ANALYSIS,
        NodeType.ETL_TABLE_PREVIEW,
    }:
        return _has_any(config.get("input_path")) or _has_any(config.get("input_node_key"))
    if node_type == NodeType.ETL_PSI:
        return (
            (_has_any(config.get("input_path")) or _has_any(config.get("input_node_key")))
            and (_has_any(config.get("date_column")) or _has_any(config.get("period_column")))
        )
    if node_type == NodeType.ETL_DATASET_COMPARISON:
        return (
            (_has_any(config.get("left_path")) or _has_any(config.get("left_node_key")))
            and (_has_any(config.get("right_path")) or _has_any(config.get("right_node_key")))
            and (_has_any(config.get("key_map")) or _has_any(config.get("keys")))
        )
    if node_type == NodeType.ETL_MODEL_BACKTESTING:
        return (
            (_has_any(config.get("input_path")) or _has_any(config.get("input_node_key")))
            and (_has_any(config.get("y_true_column")) or _has_any(config.get("target_column")) or _has_any(config.get("target")))
            and (
                _has_any(config.get("y_proba_column"))
                or _has_any(config.get("score_column"))
                or _has_any(config.get("proba_column"))
                or _has_any(config.get("score"))
            )
        )
    if node_type == NodeType.ETL_MODEL_SCORING:
        return (
            (_has_any(config.get("input_path")) or _has_any(config.get("input_node_key")))
            and _has_any(config.get("model_path"))
            and (_has_any(config.get("feature_columns")) or _has_any(config.get("columns")) or _has_any(config.get("features")))
        )
    return True


def _polars() -> Any:
    try:
        import polars as pl
    except ImportError as exc:
        raise HTTPException(
            status_code=500,
            detail="El motor de datos requerido para previsualizar nodos ETL no está instalado. Reinstala los requirements del backend.",
        ) from exc
    return pl


def _latest_xcom_value(
    db: Session,
    *,
    workflow_id: int,
    node_key: str,
    keys: tuple[str, ...],
    execution_id: int | None = None,
) -> tuple[Any, Optional[int], Optional[str]]:
    preferred_keys = tuple(dict.fromkeys(str(key) for key in keys if str(key)))
    if not preferred_keys:
        return None, None, None
    stmt = (
        select(NodeXCom, Execution)
        .join(Execution, Execution.id == NodeXCom.execution_id)
        .outerjoin(
            NodeExecution,
            (NodeExecution.execution_id == NodeXCom.execution_id)
            & (NodeExecution.node_key == NodeXCom.node_key),
        )
        .where(Execution.workflow_id == workflow_id)
        .where(NodeXCom.node_key == node_key)
        .where(NodeXCom.key.in_(preferred_keys))
        .where(or_(NodeExecution.id.is_(None), NodeExecution.status == ExecutionStatus.SUCCESS))
        .order_by(Execution.id.desc(), NodeXCom.created_at.desc())
        .limit(50)
    )
    if execution_id is not None:
        stmt = stmt.where(Execution.id == execution_id)
    rows = db.execute(stmt).all()
    if not rows:
        return None, None, None

    grouped: dict[int, dict[str, tuple[NodeXCom, Execution]]] = {}
    execution_order: list[int] = []
    for xcom, execution in rows:
        if execution.id not in grouped:
            grouped[execution.id] = {}
            execution_order.append(execution.id)
        grouped[execution.id].setdefault(xcom.key, (xcom, execution))

    for execution_id in execution_order:
        by_key = grouped[execution_id]
        for key in preferred_keys:
            if key in by_key:
                xcom, execution = by_key[key]
                return xcom.value, execution.id, xcom.key
    return None, None, None


def _existing_report_html_path(report_value: Any, html_value: Any = None) -> str | None:
    raw_html = str(html_value or "").strip()
    if raw_html and etl_report_html_is_usable(raw_html):
        return raw_html
    raw_report = str(report_value or "").strip()
    if not raw_report:
        return None
    return resolve_existing_etl_report_html(raw_report)


def _path_file_size(path_value: Any) -> Optional[int]:
    raw = str(path_value or "").strip()
    if not raw:
        return None
    try:
        path = Path(raw).expanduser()
        return path.stat().st_size if path.is_file() else None
    except OSError:
        return None


_RESOURCE_XCOM_KEYS = (
    "resource_sampler",
    "resource_scope",
    "resource_wall_seconds",
    "resource_cpu_seconds",
    "resource_thread_cpu_seconds",
    "resource_cpu_percent_avg",
    "resource_cpu_percent_peak",
    "resource_peak_rss_bytes",
    "resource_peak_children_rss_bytes",
    "resource_sample_count",
)

_ETL_STATE_HISTORY_LIMIT = 5
_ETL_STATE_XCOM_KEYS = (
    "output_path",
    "report_path",
    "html_path",
    "schema",
    "row_count",
    "summary",
    "config_hash",
    "query_sql",
    "memory_bytes",
    *_RESOURCE_XCOM_KEYS,
)


def _recent_etl_node_execution_rows(
    db: Session,
    *,
    workflow_id: int,
    node_keys: list[str],
) -> list[tuple[NodeExecution, Execution]]:
    """Return only the five newest runs for each canvas node.

    The previous implementation loaded the complete execution history and
    discarded everything after five rows in Python.  Editor hydration therefore
    became slower forever as a workflow accumulated runs.  Ranking in SQL keeps
    the public state payload identical while bounding both database work and ORM
    relationship hydration.
    """

    ranked_ids = (
        select(
            NodeExecution.id.label("node_execution_id"),
            func.row_number()
            .over(
                partition_by=NodeExecution.node_key,
                order_by=(Execution.id.desc(), NodeExecution.id.desc()),
            )
            .label("history_rank"),
        )
        .join(Execution, Execution.id == NodeExecution.execution_id)
        .where(Execution.workflow_id == workflow_id)
        .where(NodeExecution.node_key.in_(node_keys))
        .subquery()
    )
    stmt = (
        select(NodeExecution, Execution)
        .join(ranked_ids, ranked_ids.c.node_execution_id == NodeExecution.id)
        .join(Execution, Execution.id == NodeExecution.execution_id)
        .where(ranked_ids.c.history_rank <= _ETL_STATE_HISTORY_LIMIT)
        .order_by(Execution.id.desc(), NodeExecution.id.desc())
        .options(noload(Execution.node_executions))
    )
    return list(db.execute(stmt).all())


def _etl_state_xcom_rows(
    db: Session,
    *,
    workflow_id: int,
    node_keys: list[str],
    history_execution_ids: set[int],
) -> list[tuple[NodeXCom, Execution]]:
    """Load latest runtime metadata plus metadata for the visible history.

    A latest-per-node/key window preserves old valid caches even when many newer
    partial or failed runs exist.  The union with the five-run history supplies
    the metrics drawer without scanning every XCom ever produced by the flow.
    """

    eligible = (
        select(
            NodeXCom.id.label("xcom_id"),
            NodeXCom.execution_id.label("execution_id"),
            func.row_number()
            .over(
                partition_by=(NodeXCom.node_key, NodeXCom.key),
                order_by=(Execution.id.desc(), NodeXCom.created_at.desc(), NodeXCom.id.desc()),
            )
            .label("xcom_rank"),
        )
        .join(Execution, Execution.id == NodeXCom.execution_id)
        .outerjoin(
            NodeExecution,
            (NodeExecution.execution_id == NodeXCom.execution_id)
            & (NodeExecution.node_key == NodeXCom.node_key),
        )
        .where(Execution.workflow_id == workflow_id)
        .where(NodeXCom.node_key.in_(node_keys))
        .where(NodeXCom.key.in_(_ETL_STATE_XCOM_KEYS))
        .where(
            or_(
                NodeExecution.id.is_(None),
                NodeExecution.status == ExecutionStatus.SUCCESS,
                NodeXCom.key == "query_sql",
            )
        )
        .subquery()
    )
    visibility = eligible.c.xcom_rank == 1
    if history_execution_ids:
        visibility = or_(visibility, eligible.c.execution_id.in_(history_execution_ids))
    stmt = (
        select(NodeXCom, Execution)
        .join(eligible, eligible.c.xcom_id == NodeXCom.id)
        .join(Execution, Execution.id == NodeXCom.execution_id)
        .where(visibility)
        .order_by(Execution.id.desc(), NodeXCom.created_at.desc())
        .options(noload(Execution.node_executions))
    )
    return list(db.execute(stmt).all())


def _etl_state_payload(
    workflow_id: int,
    db: Session,
    user: User,
) -> dict[str, Any]:
    workflow = crud_workflows.get_workflow(db, workflow_id, owner_id=user.id, min_permission="view")
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    managed_root = _managed_cache_root(db, user.id)

    etl_nodes = [
        node
        for node in iter_workflow_nodes(workflow.nodes)
        if node_type_value(node.type).startswith("etl_")
        or node_type_value(node.type) in {NodeType.QUERY_LZ.value, NodeType.SEMANTIC.value, NodeType.MIMIC.value, NodeType.NEXO.value, NodeType.PARADOX.value, NodeType.TABLE_INGESTION_STATS.value, NodeType.DATA_QUALITY_LZ.value}
    ]
    node_keys = [node.node_key for node in etl_nodes]
    if not node_keys:
        return {"workflow_id": workflow_id, "nodes": []}

    latest_exec_by_node: dict[str, tuple[NodeExecution, Execution]] = {}
    history_by_node: dict[str, list[dict[str, Any]]] = {}
    recent_node_execution_rows = _recent_etl_node_execution_rows(
        db,
        workflow_id=workflow_id,
        node_keys=node_keys,
    )
    for node_execution, execution in recent_node_execution_rows:
        latest_exec_by_node.setdefault(node_execution.node_key, (node_execution, execution))
        history = history_by_node.setdefault(node_execution.node_key, [])
        if len(history) < _ETL_STATE_HISTORY_LIMIT:
            history.append(_node_execution_history_entry(node_execution, execution))

    xcoms_by_node: dict[str, dict[str, tuple[NodeXCom, Execution]]] = {}
    xcoms_by_node_execution: dict[str, dict[int, dict[str, Any]]] = {}
    history_execution_ids = {
        execution.id for _node_execution, execution in recent_node_execution_rows
    }
    for xcom, execution in _etl_state_xcom_rows(
        db,
        workflow_id=workflow_id,
        node_keys=node_keys,
        history_execution_ids=history_execution_ids,
    ):
        node_xcoms = xcoms_by_node.setdefault(xcom.node_key, {})
        node_xcoms.setdefault(xcom.key, (xcom, execution))
        execution_xcoms = xcoms_by_node_execution.setdefault(xcom.node_key, {}).setdefault(execution.id, {})
        execution_xcoms.setdefault(xcom.key, xcom.value)

    for node_key, history in history_by_node.items():
        by_execution = xcoms_by_node_execution.get(node_key, {})
        for item in history:
            execution_xcoms = by_execution.get(int(item["execution_id"]), {})
            output_path = execution_xcoms.get("output_path")
            report_path = execution_xcoms.get("report_path")
            html_path = _existing_report_html_path(report_path, execution_xcoms.get("html_path"))
            path_value = output_path or report_path
            path = Path(str(path_value)).expanduser() if path_value else None
            cache_available = bool(output_path and path and path.exists() and path.is_file())
            preview_available = bool(path_value and path and path.exists() and path.is_file())
            item["row_count"] = execution_xcoms.get("row_count")
            query_sql = execution_xcoms.get("query_sql")
            item["query_sql"] = str(query_sql) if query_sql else None
            item["cache_bytes"] = path.stat().st_size if cache_available and path is not None else None
            item["output_path"] = str(output_path) if output_path else None
            item["report_path"] = str(report_path) if report_path else None
            item["html_path"] = html_path
            item["report_bytes"] = _path_file_size(report_path)
            item["html_bytes"] = _path_file_size(html_path)
            item["preview_available"] = preview_available

    states = []
    for node in etl_nodes:
        node_xcoms = xcoms_by_node.get(node.node_key, {})
        output_xcom = node_xcoms.get("output_path")
        report_xcom = node_xcoms.get("report_path")
        html_xcom = node_xcoms.get("html_path")
        path_value = output_xcom[0].value if output_xcom else (report_xcom[0].value if report_xcom else None)
        path = Path(str(path_value)).expanduser() if path_value else None
        cache_available = bool(output_xcom and path and path.exists() and path.is_file())
        preview_available = bool((output_xcom or report_xcom) and path and path.exists() and path.is_file())
        cache_bytes = path.stat().st_size if cache_available and path is not None else None
        node_execution, execution = latest_exec_by_node.get(node.node_key, (None, None))  # type: ignore[assignment]
        schema_xcom = node_xcoms.get("schema")
        row_count_xcom = node_xcoms.get("row_count")
        memory_xcom = node_xcoms.get("memory_bytes")
        resource_peak_rss_xcom = node_xcoms.get("resource_peak_rss_bytes")
        resource_cpu_avg_xcom = node_xcoms.get("resource_cpu_percent_avg")
        resource_cpu_peak_xcom = node_xcoms.get("resource_cpu_percent_peak")
        resource_cpu_seconds_xcom = node_xcoms.get("resource_cpu_seconds")
        resource_thread_cpu_seconds_xcom = node_xcoms.get("resource_thread_cpu_seconds")
        resource_wall_seconds_xcom = node_xcoms.get("resource_wall_seconds")
        resource_sampler_xcom = node_xcoms.get("resource_sampler")
        resource_scope_xcom = node_xcoms.get("resource_scope")
        config_hash_xcom = node_xcoms.get("config_hash")
        latest_config_hash = (
            str(config_hash_xcom[0].value)
            if config_hash_xcom and config_hash_xcom[0].value
            else None
        )
        duration_ms = _duration_ms(
            node_execution.started_at if node_execution is not None else None,
            node_execution.finished_at if node_execution is not None else None,
        )
        history = history_by_node.get(node.node_key, [])
        finished_durations = [
            item["duration_ms"]
            for item in history
            if isinstance(item.get("duration_ms"), int)
        ]
        avg_duration_ms = int(sum(finished_durations) / len(finished_durations)) if finished_durations else None
        success_rate_last_5 = (
            sum(1 for item in history if item.get("status") == "success") / len(history)
            if history
            else None
        )
        execution_id = (
            execution.id
            if execution is not None
            else output_xcom[1].id
            if output_xcom
            else report_xcom[1].id
            if report_xcom
            else None
        )
        config_execution = execution or (
            output_xcom[1] if output_xcom else report_xcom[1] if report_xcom else None
        )
        resolved_config = _resolved_etl_config_for_state(
            db,
            workflow=workflow,
            node=node,
            execution=config_execution,
        )
        current_config_hash = etl_config_hash(
            resolved_config if resolved_config is not None else (node.config or {}),
            node.type,
        )
        legacy_config_hash = _stable_hash(node.config or {})
        acceptable_config_hashes = {current_config_hash, legacy_config_hash}
        status = node_execution.status.value if node_execution is not None else "idle"
        schema_value = schema_xcom[0].value if schema_xcom and isinstance(schema_xcom[0].value, dict) else None
        row_count_value = row_count_xcom[0].value if row_count_xcom else None
        memory_bytes = memory_xcom[0].value if memory_xcom else None
        resource_peak_rss_bytes = resource_peak_rss_xcom[0].value if resource_peak_rss_xcom else None
        resource_cpu_percent_avg = resource_cpu_avg_xcom[0].value if resource_cpu_avg_xcom else None
        resource_cpu_percent_peak = resource_cpu_peak_xcom[0].value if resource_cpu_peak_xcom else None
        resource_cpu_seconds = resource_cpu_seconds_xcom[0].value if resource_cpu_seconds_xcom else None
        resource_thread_cpu_seconds = (
            resource_thread_cpu_seconds_xcom[0].value if resource_thread_cpu_seconds_xcom else None
        )
        resource_wall_seconds = resource_wall_seconds_xcom[0].value if resource_wall_seconds_xcom else None
        output_path_value = str(output_xcom[0].value) if output_xcom else None
        report_path_value = str(report_xcom[0].value) if report_xcom else None
        html_path_value = _existing_report_html_path(
            report_xcom[0].value if report_xcom else None,
            html_xcom[0].value if html_xcom else None,
        )
        html_bytes = _path_file_size(html_path_value)
        report_bytes = _path_file_size(report_path_value)
        configured = _node_configured(node.type, node.config or {})
        runtime_state = _runtime_state_label(
            configured=configured,
            latest_status=status,
            cache_available=cache_available,
            preview_available=preview_available,
            has_error=bool(node_execution.error_message if node_execution is not None else None),
            config_hash=current_config_hash,
            latest_config_hash=latest_config_hash,
            acceptable_config_hashes=acceptable_config_hashes,
        )
        schema_health = _schema_health(schema_value, row_count_value)
        cache_health = _cache_health(cache_bytes, cache_available, preview_available)
        cache_health["managed"] = bool(_managed_cache_file(path_value, managed_root))
        performance_trend = _performance_trend(history)
        warnings = _etl_warning_messages(
            status=status,
            error_message=node_execution.error_message if node_execution is not None else None,
            duration_ms=duration_ms,
            cache_bytes=cache_bytes,
            preview_available=preview_available,
            path_value=path_value,
            row_count=row_count_value,
        )
        if runtime_state == "stale_config":
            warnings.append("Configuracion cambio desde el ultimo cache")
        if schema_health["quality"] == "warning":
            warnings.append(f"Schema con {schema_health['unknown_column_count']} columna(s) sin tipo claro")
        states.append(
            {
                "node_key": node.node_key,
                "execution_id": execution_id,
                "status": status,
                "runtime_state": runtime_state,
                "configured": configured,
                "cache_available": cache_available,
                "cache_bytes": cache_bytes,
                "memory_bytes": memory_bytes if isinstance(memory_bytes, (int, float)) else None,
                "memory_label": _compact_bytes(int(memory_bytes)) if isinstance(memory_bytes, (int, float)) else "",
                "resource_peak_rss_bytes": resource_peak_rss_bytes
                if isinstance(resource_peak_rss_bytes, (int, float))
                else None,
                "resource_peak_rss_label": _compact_bytes(int(resource_peak_rss_bytes))
                if isinstance(resource_peak_rss_bytes, (int, float))
                else "",
                "resource_cpu_percent_avg": resource_cpu_percent_avg
                if isinstance(resource_cpu_percent_avg, (int, float))
                else None,
                "resource_cpu_percent_peak": resource_cpu_percent_peak
                if isinstance(resource_cpu_percent_peak, (int, float))
                else None,
                "resource_cpu_seconds": resource_cpu_seconds
                if isinstance(resource_cpu_seconds, (int, float))
                else None,
                "resource_thread_cpu_seconds": resource_thread_cpu_seconds
                if isinstance(resource_thread_cpu_seconds, (int, float))
                else None,
                "resource_wall_seconds": resource_wall_seconds
                if isinstance(resource_wall_seconds, (int, float))
                else None,
                "resource_sampler": resource_sampler_xcom[0].value if resource_sampler_xcom else None,
                "resource_scope": resource_scope_xcom[0].value if resource_scope_xcom else None,
                "cache_health": cache_health,
                "preview_available": preview_available,
                "output_path": output_path_value,
                "report_path": report_path_value,
                "html_path": html_path_value,
                "html_bytes": html_bytes,
                "report_bytes": report_bytes,
                "schema": schema_value,
                "schema_health": schema_health,
                "row_count": row_count_value,
                "started_at": _dt_iso(node_execution.started_at if node_execution is not None else None),
                "finished_at": _dt_iso(node_execution.finished_at if node_execution is not None else None),
                "last_run_at": _dt_iso(node_execution.finished_at if node_execution is not None else None)
                or _dt_iso(node_execution.started_at if node_execution is not None else None),
                "duration_ms": duration_ms,
                "avg_duration_ms": avg_duration_ms,
                "success_rate_last_5": success_rate_last_5,
                "performance_trend": performance_trend,
                "config_hash": current_config_hash,
                "latest_config_hash": latest_config_hash,
                "history": history,
                "warnings": warnings,
                "error_message": node_execution.error_message if node_execution is not None else None,
            }
        )

    return {"workflow_id": workflow_id, "nodes": states}


def _etl_report_payload(
    workflow_id: int,
    db: Session,
    user: User,
) -> dict[str, Any]:
    workflow = crud_workflows.get_workflow(db, workflow_id, owner_id=user.id, min_permission="view")
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")

    state = _etl_state_payload(workflow_id, db, user)
    nodes = list(state.get("nodes") or [])
    total_cache_bytes = sum(int(node.get("cache_bytes") or 0) for node in nodes)
    total_rows = sum(
        int(node.get("row_count") or 0)
        for node in nodes
        if isinstance(node.get("row_count"), (int, float))
    )
    warnings = [
        {"node_key": node.get("node_key"), "message": warning}
        for node in nodes
        for warning in (node.get("warnings") or [])
    ]
    success_rates = [
        node.get("success_rate_last_5")
        for node in nodes
        if isinstance(node.get("success_rate_last_5"), (int, float))
    ]
    avg_success_rate = (
        sum(float(value) for value in success_rates) / len(success_rates)
        if success_rates
        else None
    )
    executed_nodes = [node for node in nodes if node.get("status") not in {None, "idle"}]
    stale_nodes = [node for node in nodes if node.get("runtime_state") == "stale_config"]
    ready_nodes = [
        node
        for node in nodes
        if node.get("runtime_state") in {"preview_available", "cache_available"}
    ]
    quality_nodes = [
        node
        for node in nodes
        if node.get("report_path") or (node.get("node_key") and "quality" in str(node.get("node_key")).lower())
    ]

    return {
        "workflow_id": workflow_id,
        "workflow_name": workflow.name,
        "generated_at": datetime.utcnow().isoformat(),
        "summary": {
            "etl_nodes": len(nodes),
            "executed_nodes": len(executed_nodes),
            "ready_nodes": len(ready_nodes),
            "stale_nodes": len(stale_nodes),
            "cache_nodes": sum(1 for node in nodes if node.get("cache_available")),
            "preview_nodes": sum(1 for node in nodes if node.get("preview_available")),
            "quality_report_nodes": len(quality_nodes),
            "total_cache_bytes": total_cache_bytes,
            "total_cache_label": _compact_bytes(total_cache_bytes),
            "total_rows": total_rows,
            "warning_count": len(warnings),
            "avg_success_rate_last_5": avg_success_rate,
        },
        "warnings": warnings,
        "nodes": nodes,
    }


def _etl_report_csv(payload: dict[str, Any]) -> str:
    buffer = StringIO()
    writer = csv.DictWriter(
        buffer,
        fieldnames=[
            "workflow_id",
            "workflow_name",
            "node_key",
            "status",
            "row_count",
            "cache_bytes",
            "duration_ms",
            "avg_duration_ms",
            "success_rate_last_5",
            "preview_available",
            "cache_available",
            "warning_count",
            "last_run_at",
        ],
    )
    writer.writeheader()
    for node in payload.get("nodes") or []:
        writer.writerow(
            {
                "workflow_id": payload.get("workflow_id"),
                "workflow_name": payload.get("workflow_name"),
                "node_key": node.get("node_key"),
                "status": node.get("status"),
                "row_count": node.get("row_count"),
                "cache_bytes": node.get("cache_bytes"),
                "duration_ms": node.get("duration_ms"),
                "avg_duration_ms": node.get("avg_duration_ms"),
                "success_rate_last_5": node.get("success_rate_last_5"),
                "preview_available": node.get("preview_available"),
                "cache_available": node.get("cache_available"),
                "warning_count": len(node.get("warnings") or []),
                "last_run_at": node.get("last_run_at"),
            }
        )
    return buffer.getvalue()


_CACHE_PREVIEWABLE_SUFFIXES = {".parquet", ".csv", ".txt", ".xlsx", ".xlsm", ".xls", ".json", ".html", ".htm"}


def _cache_format(path: Path) -> str:
    suffix = path.suffix.lower().lstrip(".")
    return suffix or "file"


def _cache_previewable(path: Path) -> bool:
    return path.suffix.lower() in _CACHE_PREVIEWABLE_SUFFIXES


def _workflow_cache_scan_roots(db: Session, workflow_id: int, root: Path) -> list[Path]:
    execution_ids = db.scalars(select(Execution.id).where(Execution.workflow_id == workflow_id)).all()
    roots = [root / f"workflow_{workflow_id}"]
    roots.extend(root / f"execution_{execution_id}" for execution_id in execution_ids)
    return roots


def _workflow_id_from_cache_path(path: Path, root: Path, execution_workflow_ids: Mapping[int, int]) -> int | None:
    try:
        parts = path.relative_to(root).parts
    except ValueError:
        return None
    if not parts:
        return None
    first = parts[0]
    if first.startswith("workflow_"):
        try:
            return int(first.removeprefix("workflow_"))
        except ValueError:
            return None
    if first.startswith("execution_"):
        try:
            execution_id = int(first.removeprefix("execution_"))
        except ValueError:
            return None
        return execution_workflow_ids.get(execution_id)
    return None


_CACHE_PATH_XCOM_KEYS = ("output_path", "report_path", "html_path")
_IGNORED_CACHE_FILE_NAMES = {".DS_Store", "Thumbs.db", "thumbs.db", "desktop.ini", "Desktop.ini"}


def _is_ignored_cache_file(path: Path) -> bool:
    name = path.name
    return name in _IGNORED_CACHE_FILE_NAMES or name.startswith("._")


def _is_legacy_frozen_upstream_path(path: Path, root: Path) -> bool:
    try:
        parts = path.resolve().relative_to(root.resolve()).parts
    except (OSError, ValueError):
        return False
    return len(parts) >= 2 and parts[0].startswith("execution_") and parts[1] == "frozen_upstream"


def _canonical_existing_source_path(key: str, value: Any) -> Path | None:
    if not value:
        return None
    try:
        path = Path(str(value)).expanduser()
    except (TypeError, ValueError):
        return None
    if not path.exists() or not path.is_file():
        return None
    if key == "html_path" and not etl_report_html_is_usable(path):
        return None
    try:
        with path.open("rb") as handle:
            handle.read(1)
    except OSError:
        return None
    try:
        return path.resolve()
    except OSError:
        return path


def _legacy_frozen_files_for_workflows(db: Session, workflow_ids: list[int], root: Path) -> set[Path]:
    if not workflow_ids:
        return set()
    execution_ids = db.scalars(select(Execution.id).where(Execution.workflow_id.in_(workflow_ids))).all()
    files: set[Path] = set()
    for execution_id in execution_ids:
        frozen_root = root / f"execution_{execution_id}" / "frozen_upstream"
        if not frozen_root.exists() or not frozen_root.is_dir():
            continue
        for path in frozen_root.rglob("*"):
            if not path.is_file():
                continue
            try:
                files.add(path.resolve())
            except OSError:
                continue
    return files


def _managed_path_reference_ids(db: Session, root: Path) -> dict[Path, set[int]]:
    references: dict[Path, set[int]] = {}
    for xcom in db.scalars(select(NodeXCom).where(NodeXCom.key.in_(_CACHE_PATH_XCOM_KEYS))).all():
        cache_path = managed_cache_path(xcom.value, root)
        if cache_path is None:
            continue
        try:
            references.setdefault(cache_path.resolve(), set()).add(int(xcom.id))
        except OSError:
            continue
    return references


def _path_inside_any(path: Path, roots: list[Path]) -> bool:
    for scan_root in roots:
        try:
            path.relative_to(scan_root.resolve())
            return True
        except (OSError, ValueError):
            continue
    return False


def _cache_reference_index(
    db: Session,
    *,
    workflow_ids: list[int],
    root: Path,
) -> dict[Path, dict[str, Any]]:
    references: dict[Path, dict[str, Any]] = {}
    if not workflow_ids:
        return references
    rows = db.execute(
        select(NodeXCom, Execution.workflow_id, Workflow.name)
        .join(Execution, Execution.id == NodeXCom.execution_id)
        .join(Workflow, Workflow.id == Execution.workflow_id)
        .where(Execution.workflow_id.in_(workflow_ids))
        .where(
            NodeXCom.key.in_(
                ("output_path", "report_path", "html_path", "memory_bytes", "row_count", "schema", *_RESOURCE_XCOM_KEYS)
            )
        )
        .order_by(Execution.id.desc(), NodeXCom.created_at.desc())
    ).all()
    by_node_execution: dict[tuple[str, int], dict[str, Any]] = {}
    node_lookup_rows = db.execute(
        select(Node)
        .where(Node.workflow_id.in_(workflow_ids))
    ).scalars().all()
    node_by_workflow_key = {(node.workflow_id, node.node_key): node for node in node_lookup_rows}
    for xcom, _workflow_id, _workflow_name in rows:
        by_node_execution.setdefault((xcom.node_key, xcom.execution_id), {})[xcom.key] = xcom.value

    for xcom, workflow_id, workflow_name in rows:
        if xcom.key not in {"output_path", "report_path", "html_path"}:
            continue
        cache_path = managed_cache_path(xcom.value, root)
        if cache_path is None:
            continue
        resolved = cache_path.resolve()
        node = node_by_workflow_key.get((workflow_id, xcom.node_key))
        payload = references.setdefault(
            resolved,
            {
                "workflow_id": workflow_id,
                "workflow_name": workflow_name,
                "workflow_ids": [],
                "node_key": xcom.node_key,
                "node_keys": [],
                "node_id": getattr(node, "id", None),
                "node_ids": [],
                "node_name": getattr(node, "name", None),
                "node_type": node_type_value(getattr(node, "type", None)) if node is not None else None,
                "execution_id": xcom.execution_id,
                "execution_ids": [],
                "xcom_ids": [],
                "xcom_keys": [],
                "row_count": None,
                "memory_bytes": None,
                "resource_peak_rss_bytes": None,
                "resource_cpu_percent_avg": None,
                "resource_cpu_percent_peak": None,
                "resource_cpu_seconds": None,
                "resource_thread_cpu_seconds": None,
                "resource_wall_seconds": None,
                "resource_sampler": None,
                "resource_scope": None,
                "schema_columns": None,
            },
        )
        if workflow_id not in payload["workflow_ids"]:
            payload["workflow_ids"].append(workflow_id)
        if xcom.node_key not in payload["node_keys"]:
            payload["node_keys"].append(xcom.node_key)
        if node is not None and node.id not in payload["node_ids"]:
            payload["node_ids"].append(node.id)
        if xcom.execution_id not in payload["execution_ids"]:
            payload["execution_ids"].append(xcom.execution_id)
        payload["xcom_ids"].append(xcom.id)
        if xcom.key not in payload["xcom_keys"]:
            payload["xcom_keys"].append(xcom.key)
        details = by_node_execution.get((xcom.node_key, xcom.execution_id), {})
        payload["row_count"] = payload["row_count"] if payload["row_count"] is not None else details.get("row_count")
        payload["memory_bytes"] = (
            payload["memory_bytes"] if payload["memory_bytes"] is not None else details.get("memory_bytes")
        )
        for resource_key in _RESOURCE_XCOM_KEYS:
            if payload.get(resource_key) is None and details.get(resource_key) is not None:
                payload[resource_key] = details.get(resource_key)
        schema = details.get("schema")
        if isinstance(schema, dict) and payload["schema_columns"] is None:
            payload["schema_columns"] = len(schema)
    return references


def _node_inventory_record(node: Node, workflow_names: Mapping[int, str]) -> dict[str, Any]:
    workflow_id = int(node.workflow_id)
    return {
        "workflow_id": workflow_id,
        "workflow_name": workflow_names.get(workflow_id),
        "node_key": node.node_key,
        "node_keys": [node.node_key],
        "node_id": node.id,
        "node_ids": [node.id],
        "node_name": node.name,
        "node_type": node_type_value(node.type),
    }


def _node_reference_from_cache_path(
    path: Path,
    root: Path,
    *,
    node_by_workflow_key: Mapping[tuple[int, str], dict[str, Any]],
    node_by_workflow_safe_key: Mapping[tuple[int, str], dict[str, Any]],
    execution_workflow_ids: Mapping[int, int],
) -> dict[str, Any] | None:
    try:
        parts = path.relative_to(root).parts
    except ValueError:
        return None
    if len(parts) < 2:
        return None

    workflow_id: int | None = None
    node_part: str | None = None
    first = parts[0]
    if first.startswith("workflow_"):
        try:
            workflow_id = int(first.removeprefix("workflow_"))
        except ValueError:
            workflow_id = None
        node_part = parts[1] if len(parts) >= 2 else None
    elif first.startswith("execution_"):
        try:
            execution_id = int(first.removeprefix("execution_"))
        except ValueError:
            execution_id = None
        workflow_id = execution_workflow_ids.get(execution_id) if execution_id is not None else None
        if len(parts) >= 4 and parts[1] == "frozen_upstream" and parts[2].startswith("workflow_"):
            try:
                workflow_id = int(parts[2].removeprefix("workflow_"))
            except ValueError:
                pass
            node_part = parts[3]
        elif len(parts) >= 3 and parts[1] == "frozen_upstream":
            node_part = parts[2]
        elif len(parts) >= 2:
            node_part = parts[1]

    if workflow_id is None or not node_part:
        return None
    return node_by_workflow_key.get((workflow_id, node_part)) or node_by_workflow_safe_key.get((workflow_id, node_part))


def _empty_node_total(node_info: Mapping[str, Any]) -> dict[str, Any]:
    return {
        "workflow_id": node_info.get("workflow_id"),
        "workflow_name": node_info.get("workflow_name"),
        "node_key": node_info.get("node_key"),
        "node_id": node_info.get("node_id"),
        "node_name": node_info.get("node_name"),
        "node_type": node_info.get("node_type"),
        "file_count": 0,
        "size_bytes": 0,
        "size_label": "0 B",
        "memory_bytes": None,
        "memory_label": "",
        "resource_peak_rss_bytes": None,
        "resource_peak_rss_label": "",
        "resource_cpu_percent_avg": None,
        "resource_cpu_percent_peak": None,
        "resource_cpu_seconds": None,
        "resource_thread_cpu_seconds": None,
        "resource_wall_seconds": None,
        "resource_sampler": None,
        "resource_scope": None,
        "largest_file": None,
    }


def _cache_inventory_payload(workflow_id: int | None, db: Session, user: User) -> dict[str, Any]:
    root = _managed_cache_root(db, user.id)
    owner_scope = None if user.is_superuser else user.id
    if workflow_id is None:
        workflows = crud_workflows.list_workflows(db, owner_id=owner_scope)
        workflow_ids = [int(workflow.id) for workflow in workflows if workflow.id is not None]
        workflow_names = {int(workflow.id): workflow.name for workflow in workflows if workflow.id is not None}
        scope = "all"
    else:
        workflow = crud_workflows.get_workflow(db, workflow_id, owner_id=owner_scope, min_permission="view")
        if not workflow:
            raise HTTPException(status_code=404, detail="Workflow not found")
        workflow_ids = [workflow_id]
        workflow_names = {workflow_id: workflow.name}
        scope = "workflow"
    node_rows = db.execute(select(Node).where(Node.workflow_id.in_(workflow_ids))).scalars().all() if workflow_ids else []
    node_by_workflow_key = {
        (int(node.workflow_id), node.node_key): _node_inventory_record(node, workflow_names)
        for node in node_rows
    }
    node_by_workflow_safe_key = {
        (workflow_node_id, safe_cache_part(node_key)): node_info
        for (workflow_node_id, node_key), node_info in node_by_workflow_key.items()
    }
    references = _cache_reference_index(db, workflow_ids=workflow_ids, root=root)
    execution_workflow_ids = {
        int(execution_id): int(execution_workflow_id)
        for execution_id, execution_workflow_id in db.execute(
            select(Execution.id, Execution.workflow_id).where(Execution.workflow_id.in_(workflow_ids))
        ).all()
    } if workflow_ids else {}
    scan_roots = [root / f"workflow_{workflow_id}" for workflow_id in workflow_ids]
    scan_roots.extend(root / f"execution_{execution_id}" for execution_id in execution_workflow_ids)

    items: list[dict[str, Any]] = []
    seen_files: set[Path] = set()
    for scan_root in scan_roots:
        if not scan_root.exists() or not scan_root.is_dir():
            continue
        for path in scan_root.rglob("*"):
            if not path.is_file():
                continue
            if _is_ignored_cache_file(path):
                continue
            try:
                resolved = path.resolve()
                resolved.relative_to(root)
            except (OSError, ValueError):
                continue
            if resolved in seen_files:
                continue
            seen_files.add(resolved)
            try:
                stat = resolved.stat()
            except OSError:
                continue  # Cache files can disappear during cleanup.
            reference = references.get(resolved, {})
            inferred_node = _node_reference_from_cache_path(
                resolved,
                root,
                node_by_workflow_key=node_by_workflow_key,
                node_by_workflow_safe_key=node_by_workflow_safe_key,
                execution_workflow_ids=execution_workflow_ids,
            )
            if not reference and inferred_node is not None:
                reference = inferred_node
            item_workflow_id = reference.get("workflow_id") or _workflow_id_from_cache_path(resolved, root, execution_workflow_ids)
            item_workflow_name = (
                reference.get("workflow_name")
                or (workflow_names.get(item_workflow_id) if item_workflow_id else None)
            )
            node_key = reference.get("node_key")
            execution_id = reference.get("execution_id")
            has_xcom_reference = bool(reference.get("xcom_ids"))
            legacy_frozen_upstream = _is_legacy_frozen_upstream_path(resolved, root)
            items.append(
                {
                    "workflow_id": item_workflow_id,
                    "workflow_name": item_workflow_name,
                    "path": str(resolved),
                    "relative_path": str(resolved.relative_to(root)),
                    "name": resolved.name,
                    "node_key": node_key,
                    "node_keys": reference.get("node_keys") or ([node_key] if node_key else []),
                    "node_id": reference.get("node_id"),
                    "node_ids": reference.get("node_ids") or ([reference.get("node_id")] if reference.get("node_id") else []),
                    "node_name": reference.get("node_name"),
                    "node_type": reference.get("node_type"),
                    "execution_id": execution_id,
                    "execution_ids": reference.get("execution_ids") or ([execution_id] if execution_id else []),
                    "xcom_ids": reference.get("xcom_ids") or [],
                    "xcom_keys": reference.get("xcom_keys") or [],
                    "referenced": has_xcom_reference,
                    "managed": True,
                    "legacy_frozen_upstream": legacy_frozen_upstream,
                    "compactable": legacy_frozen_upstream,
                    "size_bytes": stat.st_size,
                    "size_label": _compact_bytes(stat.st_size),
                    "modified_at": datetime.utcfromtimestamp(stat.st_mtime).isoformat(),
                    "extension": resolved.suffix.lower(),
                    "format": _cache_format(resolved),
                    "previewable": _cache_previewable(resolved),
                    "row_count": reference.get("row_count"),
                    "memory_bytes": reference.get("memory_bytes") if isinstance(reference.get("memory_bytes"), (int, float)) else None,
                    "memory_label": _compact_bytes(int(reference["memory_bytes"]))
                    if isinstance(reference.get("memory_bytes"), (int, float))
                    else "",
                    "resource_peak_rss_bytes": reference.get("resource_peak_rss_bytes")
                    if isinstance(reference.get("resource_peak_rss_bytes"), (int, float))
                    else None,
                    "resource_peak_rss_label": _compact_bytes(int(reference["resource_peak_rss_bytes"]))
                    if isinstance(reference.get("resource_peak_rss_bytes"), (int, float))
                    else "",
                    "resource_cpu_percent_avg": reference.get("resource_cpu_percent_avg")
                    if isinstance(reference.get("resource_cpu_percent_avg"), (int, float))
                    else None,
                    "resource_cpu_percent_peak": reference.get("resource_cpu_percent_peak")
                    if isinstance(reference.get("resource_cpu_percent_peak"), (int, float))
                    else None,
                    "resource_cpu_seconds": reference.get("resource_cpu_seconds")
                    if isinstance(reference.get("resource_cpu_seconds"), (int, float))
                    else None,
                    "resource_thread_cpu_seconds": reference.get("resource_thread_cpu_seconds")
                    if isinstance(reference.get("resource_thread_cpu_seconds"), (int, float))
                    else None,
                    "resource_wall_seconds": reference.get("resource_wall_seconds")
                    if isinstance(reference.get("resource_wall_seconds"), (int, float))
                    else None,
                    "resource_sampler": reference.get("resource_sampler"),
                    "resource_scope": reference.get("resource_scope"),
                    "schema_columns": reference.get("schema_columns"),
                }
            )

    items.sort(key=lambda item: int(item.get("size_bytes") or 0), reverse=True)
    total_bytes = sum(int(item.get("size_bytes") or 0) for item in items)
    referenced_bytes = sum(int(item.get("size_bytes") or 0) for item in items if item.get("referenced"))
    legacy_files = [item for item in items if item.get("legacy_frozen_upstream")]
    legacy_bytes = sum(int(item.get("size_bytes") or 0) for item in legacy_files)
    node_totals: dict[str, dict[str, Any]] = {}
    for node_info in node_by_workflow_key.values():
        workflow_part = str(node_info.get("workflow_id") or "global")
        node_key = str(node_info.get("node_key") or "")
        if not node_key:
            continue
        node_totals.setdefault(f"{workflow_part}:{node_key}", _empty_node_total(node_info))
    for item in items:
        workflow_part = str(item.get("workflow_id") or "global")
        node_key = str(item.get("node_key") or "")
        if not node_key:
            continue
        total_key = f"{workflow_part}:{node_key}"
        total = node_totals.setdefault(
            total_key,
            _empty_node_total(item),
        )
        total["file_count"] += 1
        total["size_bytes"] += int(item.get("size_bytes") or 0)
        if isinstance(item.get("memory_bytes"), (int, float)):
            total["memory_bytes"] = int(total["memory_bytes"] or 0) + int(item["memory_bytes"])
        if isinstance(item.get("resource_peak_rss_bytes"), (int, float)):
            current = int(total.get("resource_peak_rss_bytes") or 0)
            total["resource_peak_rss_bytes"] = max(current, int(item["resource_peak_rss_bytes"]))
        if isinstance(item.get("resource_cpu_percent_avg"), (int, float)):
            current = float(total.get("resource_cpu_percent_avg") or 0)
            total["resource_cpu_percent_avg"] = max(current, float(item["resource_cpu_percent_avg"]))
        if isinstance(item.get("resource_cpu_percent_peak"), (int, float)):
            current = float(total.get("resource_cpu_percent_peak") or 0)
            total["resource_cpu_percent_peak"] = max(current, float(item["resource_cpu_percent_peak"]))
        if isinstance(item.get("resource_cpu_seconds"), (int, float)):
            current = float(total.get("resource_cpu_seconds") or 0)
            total["resource_cpu_seconds"] = max(current, float(item["resource_cpu_seconds"]))
        if total.get("resource_sampler") is None and item.get("resource_sampler"):
            total["resource_sampler"] = item.get("resource_sampler")
        if total.get("resource_scope") is None and item.get("resource_scope"):
            total["resource_scope"] = item.get("resource_scope")
        if total["largest_file"] is None or int(item.get("size_bytes") or 0) > int(total["largest_file"].get("size_bytes") or 0):
            total["largest_file"] = item
    for total in node_totals.values():
        total["size_label"] = _compact_bytes(int(total["size_bytes"] or 0))
        if isinstance(total.get("memory_bytes"), int):
            total["memory_label"] = _compact_bytes(int(total["memory_bytes"]))
        if isinstance(total.get("resource_peak_rss_bytes"), int):
            total["resource_peak_rss_label"] = _compact_bytes(int(total["resource_peak_rss_bytes"]))

    return {
        "workflow_id": workflow_id,
        "scope": scope,
        "generated_at": datetime.utcnow().isoformat(),
        "root": str(root),
        "summary": {
            "workflow_count": len(workflow_ids),
            "total_files": len(items),
            "total_bytes": total_bytes,
            "total_label": _compact_bytes(total_bytes),
            "referenced_files": sum(1 for item in items if item.get("referenced")),
            "referenced_bytes": referenced_bytes,
            "referenced_label": _compact_bytes(referenced_bytes),
            "legacy_frozen_files": len(legacy_files),
            "legacy_frozen_bytes": legacy_bytes,
            "legacy_frozen_label": _compact_bytes(legacy_bytes),
            "largest_files": items[:5],
            "node_count": len(node_totals),
        },
        "nodes": sorted(node_totals.values(), key=lambda item: int(item.get("size_bytes") or 0), reverse=True),
        "items": items,
    }


def _cache_inventory_payload_cached(workflow_id: int | None, db: Session, user: User) -> dict[str, Any]:
    owner_scope = None if user.is_superuser else user.id
    if workflow_id is not None and not crud_workflows.get_workflow(
        db,
        workflow_id,
        owner_id=owner_scope,
        min_permission="view",
    ):
        raise HTTPException(status_code=404, detail="Workflow not found")
    key = ("inventory", workflow_id if workflow_id is not None else "all", int(user.id), bool(user.is_superuser))
    cached = etl_inventory_response_cache.get(key)
    if cached is not None:
        return cached
    payload = _cache_inventory_payload(workflow_id, db, user)
    return etl_inventory_response_cache.set(key, payload, settings.etl_inventory_cache_ttl_seconds)


def _candidate_path(payload: EtlPreviewRequest, db: Session, user: User) -> tuple[str, str, Optional[int]]:
    config = payload.config or {}
    forced_key = payload.path_key if payload.path_key in {"output_path", "report_path"} else None
    if payload.node_type in {NodeType.PYTHON_SCRIPT, NodeType.SEMANTIC, NodeType.MIMIC, NodeType.NEXO, NodeType.PARADOX}:
        forced_key = "output_path"
        config_keys: tuple[str, ...] = ()
    elif forced_key == "report_path":
        config_keys = ()
    elif forced_key == "output_path":
        config_keys = ("output_path",)
    else:
        config_keys = ("output_path", "path", "input_path", "left_path", "expected_path")
    if payload.prefer_config:
        for key in config_keys:
            raw = str(config.get(key) or "").strip()
            if raw and "{{" not in raw:
                return raw, f"config.{key}", None

    value, execution_id, key = _latest_xcom_value(
        db,
        workflow_id=payload.workflow_id,
        node_key=payload.node_key,
        keys=(forced_key,) if forced_key else ("output_path", "report_path"),
    )
    if value:
        root = _managed_cache_root(db, user.id)
        managed_path = managed_cache_path(value, root)
        if managed_path is not None and not managed_path.is_file():
            value = None
        else:
            return str(value), f"xcom.{payload.node_key}.{key}", execution_id
    if value:
        return str(value), f"xcom.{payload.node_key}.{key}", execution_id

    for key in config_keys:
        raw = str(config.get(key) or "").strip()
        if raw and "{{" not in raw:
            return raw, f"config.{key}", None
    if forced_key == "report_path":
        raise HTTPException(
            status_code=422,
            detail="No report found for this ETL node. Run the node first to generate a report.",
        )
    if forced_key == "output_path":
        raise HTTPException(
            status_code=422,
            detail="No table preview found for this ETL node. Run the node again to generate preview rows.",
        )
    raise HTTPException(
        status_code=422,
        detail="No previewable path found. Run the ETL node first or configure a local file path.",
    )


def _transform_file_options(path: Path, config: dict[str, Any]) -> dict[str, Any]:
    return csv_read_options(config) if path.suffix.lower() in {".csv", ".txt"} else {}


def _transform_revision(path_signature: tuple[str, int, int], options: dict[str, Any]) -> str:
    return _response_signature([path_signature, options])


def _can_transform_source(node_type: NodeType, suffix: str, source: str) -> bool:
    if source == "config.path":
        return node_type in {NodeType.ETL_READ_CSV, NodeType.ETL_READ_PARQUET} and suffix in {".csv", ".txt", ".parquet"}
    return suffix == ".parquet" and source.startswith("xcom.") and source.endswith(".output_path") and node_type not in {
        NodeType.ETL_MODEL_BACKTESTING, NodeType.DATA_QUALITY_LZ, NodeType.TABLE_INGESTION_STATS,
    }


def _transform_source_path(
    payload: DatasetTransformPreviewRequest, request: Request, workflow: Workflow, db: Session, user: User,
) -> tuple[Path, dict[str, Any]]:
    candidates = [node for node in iter_workflow_nodes(workflow.nodes) if node.node_key == payload.node_key]
    if len(candidates) != 1 or not _node_type_can_expose_dataset(candidates[0].type):
        raise HTTPException(status_code=404, detail="No se encontró un nodo de datos con ese identificador.")
    node = candidates[0]
    if payload.execution_id is not None:
        value, _, _ = _latest_xcom_value(
            db, workflow_id=workflow.id, node_key=node.node_key, keys=("output_path",), execution_id=payload.execution_id,
        )
        path = managed_cache_file(value, _managed_cache_root(db, workflow.owner_id))
        source = f"xcom.{node.node_key}.output_path"
        options = {}
    else:
        assert_server_local_resource_allowed(user, request, action="probar una transformación sobre un archivo local")
        config = _resolve_config_for_workflow(node.config, workflow=workflow, db=db)
        value = config.get("path")
        path = Path(str(value)).expanduser() if value else None
        source = "config.path"
        options = _transform_file_options(path, config) if path else {}
    if path is None or not path.is_file():
        raise HTTPException(status_code=404, detail="El dataset de la muestra ya no está disponible.")
    if not _can_transform_source(node.type, path.suffix.lower(), source):
        raise HTTPException(status_code=422, detail="Este resultado no admite transformaciones de muestra.")
    return path, options


def _apply_sample_recipe(pl: Any, sample: Any, recipe: TransformRecipe) -> tuple[NodeType, dict[str, Any], Any]:
    if recipe.kind == "select":
        config = {"columns": recipe.columns}
        return NodeType.ETL_SELECT_COLUMNS, config, select_dataset_columns(sample, config)
    if recipe.kind == "rename":
        name = recipe.name.strip()
        if not name or name == recipe.column:
            raise ValueError("Indica un nombre nuevo para la columna.")
        config = {"columns": {recipe.column: name}}
        return NodeType.ETL_RENAME_COLUMNS, config, rename_dataset_columns(sample, config)
    if recipe.kind == "filter":
        config = {"filters": [{"column": recipe.column, "op": recipe.operator, "value": recipe.value}], "combine": "and"}
        return NodeType.ETL_FILTER_ROWS, config, filter_dataset_rows(pl, sample, config)
    name = recipe.name.strip()
    if not name or name in sample.collect_schema():
        raise ValueError("Elige un nombre de columna que no exista en el dataset.")
    if recipe.operator == "divide" and recipe.value == 0:
        raise ValueError("El divisor debe ser diferente de cero.")
    config = {"name": name, "mode": recipe.operator, "left": recipe.column, "right_kind": "literal", "right": recipe.value}
    return NodeType.ETL_ADD_COLUMN, config, add_dataset_column(pl, sample, config)


@router.post("/transform-preview")
def preview_dataset_transform(
    payload: DatasetTransformPreviewRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = crud_workflows.get_workflow(db, payload.workflow_id, owner_id=user.id, min_permission="edit")
    if workflow is None:
        raise HTTPException(status_code=404, detail="Workflow not found")
    path, options = _transform_source_path(payload, request, workflow, db, user)
    try:
        if _transform_revision(_path_stat_signature(path), options) != payload.revision:
            raise HTTPException(status_code=409, detail="El dataset cambió. Actualiza la vista previa para volver a probar.")
        pl = _polars()
        frame = pl.scan_parquet(str(path)) if path.suffix.lower() == ".parquet" else pl.scan_csv(str(path), **options)
        sample = frame.head(TRANSFORM_SAMPLE_ROWS)
        node_type, config, result = _apply_sample_recipe(pl, sample, payload.recipe)
        schema = result.collect_schema()
        display_columns = schema.names()[:TRANSFORM_DISPLAY_COLUMNS]
        if payload.recipe.kind in {"rename", "calculate"} and payload.recipe.name.strip() not in display_columns:
            display_columns[-1:] = [payload.recipe.name.strip()]
        preview = result.select(display_columns).head(TRANSFORM_DISPLAY_ROWS).collect(engine="streaming")
        input_rows = int(sample.select(pl.len()).collect(engine="streaming").item())
        output_rows = int(result.select(pl.len()).collect(engine="streaming").item())
        if _transform_revision(_path_stat_signature(path), options) != payload.revision:
            raise HTTPException(status_code=409, detail="El dataset cambió durante la prueba. Actualiza la vista previa.")
    except HTTPException:
        raise
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="El dataset de la muestra ya no está disponible.") from exc
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"No se pudo aplicar la transformación a la muestra. {exc}") from exc
    return {
        "node_type": node_type.value, "config": config,
        "input_rows": input_rows, "output_rows": output_rows,
        "columns": display_columns, "output_columns": len(schema),
        "schema": {column: str(schema[column]) for column in display_columns},
        "rows": json.loads(preview.write_json()),
    }


def _preview_limit(value: int) -> int | None:
    return None if value <= 0 else value


def _limited_rows(rows: list[Any], limit: int) -> list[Any]:
    effective_limit = _preview_limit(limit)
    return rows if effective_limit is None else rows[:effective_limit]


def _preview_filter_expr(pl: Any, schema: dict[str, Any], column: str, raw_value: Any) -> Any | None:
    if column not in schema:
        return None
    value = str(raw_value or "").strip()
    if not value:
        return None
    column_expr = pl.col(column)
    dtype_name = str(schema.get(column) or "").lower()
    if value.upper() in {"NULL", "__NULL__"}:
        return column_expr.is_null()
    if value.upper() in {"NOT NULL", "__NOT_NULL__"}:
        return column_expr.is_not_null()
    if any(token in dtype_name for token in ("int", "float", "decimal", "double")):
        try:
            number = float(value.replace(",", "."))
            return column_expr == int(number) if "int" in dtype_name and number.is_integer() else column_expr == number
        except ValueError:
            pass
    if "bool" in dtype_name:
        lowered = value.lower()
        if lowered in {"true", "1", "si", "sí", "yes"}:
            return column_expr == True  # noqa: E712 - polars builds an expression here.
        if lowered in {"false", "0", "no"}:
            return column_expr == False  # noqa: E712 - polars builds an expression here.
    return column_expr.cast(pl.Utf8).str.contains(re.escape(value), strict=False)


def _apply_preview_filters(
    pl: Any,
    lf: Any,
    schema: dict[str, Any],
    *,
    global_filter: str,
    filters: dict[str, str],
    global_filter_columns: list[str] | None = None,
) -> Any:
    filtered = lf
    for column, value in (filters or {}).items():
        expr = _preview_filter_expr(pl, schema, column, value)
        if expr is not None:
            filtered = filtered.filter(expr)
    global_value = str(global_filter or "").strip()
    if global_value:
        exprs = [
            pl.col(column).cast(pl.Utf8).str.contains(re.escape(global_value), strict=False)
            for column in (global_filter_columns if global_filter_columns is not None else schema)
            if column in schema
        ]
        if exprs:
            combined = exprs[0]
            for expr in exprs[1:]:
                combined = combined | expr
            filtered = filtered.filter(combined)
    return filtered


def _apply_preview_sort(lf: Any, schema: dict[str, Any], sort: Optional[dict[str, str]]) -> Any:
    if not isinstance(sort, dict):
        return lf
    column = str(sort.get("column") or "").strip()
    if not column or column not in schema:
        return lf
    direction = str(sort.get("direction") or "asc").strip().lower()
    return lf.sort(column, descending=direction == "desc")


def _preview_profile(pl: Any, lf: Any, schema: dict[str, Any]) -> dict[str, Any]:
    columns = list(schema.keys())[:40]
    aggregations = [pl.len().alias("__row_count")]
    for column in columns:
        aggregations.append(pl.col(column).null_count().alias(f"{column}__nulls"))
        # HyperLogLog avoids materializing every distinct value from
        # multi-million-row previews. Exact uniqueness is not required for
        # this diagnostic profile and would dominate its latency/memory.
        aggregations.append(pl.col(column).approx_n_unique().alias(f"{column}__unique"))
    stats = lf.select(aggregations).collect(engine="streaming").to_dicts()[0]
    row_count = int(stats.get("__row_count") or 0)
    return {
        "row_count": row_count,
        "unique_count_method": "approximate",
        "columns": [
            {
                "column": column,
                "dtype": str(schema.get(column) or ""),
                "null_count": int(stats.get(f"{column}__nulls") or 0),
                "null_pct": round((int(stats.get(f"{column}__nulls") or 0) / row_count) * 100, 3)
                if row_count
                else 0,
                "unique_count": int(stats.get(f"{column}__unique") or 0),
            }
            for column in columns
        ],
    }


def _preview_from_lazy_frame(
    pl: Any,
    lf: Any,
    *,
    payload: EtlPreviewRequest,
    total_rows_hint: int | None = None,
) -> dict[str, Any]:
    full_schema = dict(lf.collect_schema())
    available_columns = list(full_schema)
    requested_column_limit = max(0, int(payload.column_limit or 0))
    if requested_column_limit > 0 and available_columns:
        max_offset = max(0, len(available_columns) - 1)
        column_offset = min(max(0, int(payload.column_offset or 0)), max_offset)
        display_columns = available_columns[column_offset : column_offset + requested_column_limit]
    else:
        column_offset = 0
        display_columns = available_columns

    filter_columns = [
        column
        for column, value in (payload.filters or {}).items()
        if column in full_schema and str(value or "").strip()
    ]
    sort_column = str((payload.sort or {}).get("column") or "").strip()
    processing_columns = list(
        dict.fromkeys(
            [
                *display_columns,
                *filter_columns,
                *([sort_column] if sort_column in full_schema else []),
            ]
        )
    )
    processing_lf = lf.select(processing_columns) if processing_columns else lf
    processing_schema = {column: full_schema[column] for column in processing_columns}
    filtered_lf = _apply_preview_filters(
        pl,
        processing_lf,
        processing_schema,
        global_filter=payload.global_filter,
        filters=payload.filters,
        global_filter_columns=display_columns,
    )
    has_filters = bool(filter_columns or str(payload.global_filter or "").strip())
    should_count_rows = payload.include_filtered_count or payload.include_profile
    total_rows = total_rows_hint
    if total_rows is None and should_count_rows and (has_filters or not payload.include_profile):
        total_rows = int(lf.select(pl.len().alias("rows")).collect().item())
    if not has_filters and total_rows is not None:
        filtered_rows = total_rows
    elif payload.include_filtered_count and not payload.include_profile:
        filtered_rows = int(filtered_lf.select(pl.len().alias("rows")).collect().item())
    else:
        filtered_rows = None
    sorted_lf = _apply_preview_sort(filtered_lf, processing_schema, payload.sort)
    if display_columns:
        sorted_lf = sorted_lf.select(display_columns)
    effective_limit = _preview_limit(payload.limit)
    if effective_limit is None:
        page_size = (
            max(0, filtered_rows - payload.offset)
            if filtered_rows is not None
            else DEFAULT_ETL_PREVIEW_ROWS
        )
    else:
        page_size = effective_limit
    collect_size = page_size
    if effective_limit is not None and filtered_rows is None:
        collect_size += 1
    df = sorted_lf.slice(payload.offset, collect_size).collect(engine="streaming")
    has_more = (
        payload.offset + min(df.height, page_size) < filtered_rows
        if filtered_rows is not None
        else effective_limit is not None and df.height > page_size
    )
    if effective_limit is not None and df.height > page_size:
        df = df.head(page_size)
    display_schema = {column: full_schema[column] for column in display_columns}
    profile = None
    if payload.include_profile:
        profile = _preview_profile(
            pl,
            filtered_lf.select(display_columns) if display_columns else filtered_lf,
            display_schema,
        )
        filtered_rows = int(profile.get("row_count") or 0)
        if not has_filters and total_rows is None:
            total_rows = filtered_rows
        has_more = payload.offset + min(df.height, page_size) < filtered_rows
    return {
        "columns": df.columns,
        "available_columns": available_columns,
        "column_offset": column_offset,
        "column_limit": len(display_columns),
        "schema": {name: str(dtype) for name, dtype in display_schema.items()},
        "rows": df.to_dicts(),
        "total_rows": total_rows,
        "filtered_rows": filtered_rows,
        "has_more": has_more,
        "offset": payload.offset,
        "limit": page_size,
        "profile": profile,
    }


def _parquet_row_count(path: Path) -> int | None:
    try:
        import pyarrow.parquet as pq

        return int(pq.ParquetFile(str(path)).metadata.num_rows)
    except Exception:
        return None


def _resolve_config_for_workflow(
    config: dict[str, Any],
    *,
    workflow: Any,
    db: Session,
) -> dict[str, Any]:
    parameterized = resolve_workflow_parameters(config or {}, workflow.parameters or {})
    try:
        return resolve_variables(parameterized, db=db, owner_id=workflow.owner_id)
    except VariableResolutionError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


_MODEL_BACKTESTING_LEGACY_DECILE_SECTIONS = {"deciles", "deciles_by_segment"}
_MODEL_BACKTESTING_LEGACY_DECILE_COLUMNS = {"decile", "lift", "gain"}


def _is_model_backtesting_report_payload(payload: Any) -> bool:
    if not isinstance(payload, dict):
        return False
    if any(
        key in payload
        for key in (
            "metrics_by_period",
            "metrics_by_segment",
            "metrics_by_period_segment",
            "confusion_matrix",
            "deciles",
            "deciles_by_segment",
        )
    ):
        return True
    rows = payload.get("rows")
    return isinstance(rows, list) and any(
        isinstance(row, dict) and str(row.get("section") or "") in _MODEL_BACKTESTING_LEGACY_DECILE_SECTIONS
        for row in rows
    )


def _strip_model_backtesting_legacy_deciles(payload: Any) -> Any:
    if not _is_model_backtesting_report_payload(payload):
        return payload
    cleaned = {
        key: value
        for key, value in payload.items()
        if key not in _MODEL_BACKTESTING_LEGACY_DECILE_SECTIONS
    }
    if isinstance(cleaned.get("rows"), list):
        cleaned["rows"] = _strip_model_backtesting_decile_rows(cleaned["rows"])
    if isinstance(cleaned.get("columns"), list):
        cleaned["columns"] = [
            column
            for column in cleaned["columns"]
            if str(column) not in _MODEL_BACKTESTING_LEGACY_DECILE_COLUMNS
        ]
    return cleaned


def _strip_model_backtesting_decile_rows(rows: Any) -> list[Any]:
    if not isinstance(rows, list):
        return []
    cleaned_rows = []
    for row in rows:
        if isinstance(row, dict) and str(row.get("section") or "") in _MODEL_BACKTESTING_LEGACY_DECILE_SECTIONS:
            continue
        if isinstance(row, dict):
            cleaned_rows.append({
                key: value
                for key, value in row.items()
                if key not in _MODEL_BACKTESTING_LEGACY_DECILE_COLUMNS
            })
        else:
            cleaned_rows.append(row)
    return cleaned_rows


def _sanitize_model_backtesting_lazy_frame(pl: Any, lf: Any) -> Any:
    schema = dict(lf.collect_schema())
    if "section" in schema:
        lf = lf.filter(~pl.col("section").cast(pl.String).is_in(list(_MODEL_BACKTESTING_LEGACY_DECILE_SECTIONS)))
    drop_columns = [column for column in _MODEL_BACKTESTING_LEGACY_DECILE_COLUMNS if column in schema]
    if drop_columns:
        lf = lf.drop(drop_columns)
    return lf


def _sanitize_model_backtesting_schema(schema: dict[str, Any]) -> dict[str, Any]:
    return {
        key: value
        for key, value in schema.items()
        if key not in _MODEL_BACKTESTING_LEGACY_DECILE_COLUMNS
    }


def _sanitized_model_backtesting_html_from_json(cache_path: Path) -> str | None:
    report_path = cache_path.with_suffix(".json")
    if not report_path.exists() or not report_path.is_file():
        return None
    try:
        payload = json.loads(report_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if not _is_model_backtesting_report_payload(payload):
        return None
    cleaned = _strip_model_backtesting_legacy_deciles(payload)
    try:
        generated_at = datetime.fromtimestamp(cache_path.stat().st_mtime).strftime("%Y-%m-%d %H:%M")
    except OSError:
        generated_at = datetime.now().strftime("%Y-%m-%d %H:%M")
    return render_etl_report_html(cleaned, NodeType.ETL_MODEL_BACKTESTING, generated_at=generated_at)


def _json_preview(path: Path, limit: int) -> dict[str, Any]:
    payload = _strip_model_backtesting_legacy_deciles(json.loads(path.read_text(encoding="utf-8")))
    if isinstance(payload, dict) and isinstance(payload.get("rows"), list):
        rows = _limited_rows(payload["rows"], limit)
        columns = payload.get("columns") or sorted({key for row in rows if isinstance(row, dict) for key in row})
        return {"columns": columns, "rows": rows, "total_rows": len(payload["rows"]), "report": payload}
    if isinstance(payload, dict):
        preferred = next(
            (
                key
                for key in (
                    "quality_trend",
                    "missing_by_column",
                    "profile_columns",
                    "differences",
                    "columns",
                    "metrics_by_period_segment",
                    "metrics_by_period",
                    "metrics_by_segment",
                )
                if isinstance(payload.get(key), list)
            ),
            None,
        )
        if preferred:
            rows = _limited_rows(payload[preferred], limit)
            columns = sorted({key for row in rows if isinstance(row, dict) for key in row})
            return {
                "columns": columns,
                "rows": rows,
                "total_rows": len(payload[preferred]),
                "section": preferred,
                "report": payload,
            }
        rows = [{"key": key, "value": value} for key, value in payload.items()]
        return {"columns": ["key", "value"], "rows": _limited_rows(rows, limit), "total_rows": len(rows), "report": payload}
    if isinstance(payload, list):
        rows = _limited_rows(payload, limit)
        columns = sorted({key for row in rows if isinstance(row, dict) for key in row})
        return {"columns": columns, "rows": rows, "total_rows": len(payload), "report": payload}
    return {"columns": ["value"], "rows": [{"value": payload}], "total_rows": 1, "report": payload}


def _preview_etl_payload(
    payload: EtlPreviewRequest,
    db: Session,
    user: User,
) -> dict[str, Any]:
    workflow = crud_workflows.get_workflow(db, payload.workflow_id, owner_id=user.id, min_permission="view")
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    if not _node_type_can_expose_dataset(payload.node_type):
        raise HTTPException(status_code=422, detail="Only dataset-producing nodes can be previewed")
    payload = payload.model_copy(
        update={"config": _resolve_config_for_workflow(payload.config or {}, workflow=workflow, db=db)}
    )

    path_value, source, execution_id = _candidate_path(payload, db, user)
    path = Path(path_value).expanduser()
    if not path.exists() or not path.is_file():
        raise HTTPException(status_code=404, detail=f"Preview file not found: {path}")

    suffix = path.suffix.lower()
    path_id, path_size, path_mtime_ns = _path_stat_signature(path)
    preview_cache_key = (
        "preview",
        int(payload.workflow_id),
        int(user.id),
        str(payload.node_key),
        node_type_value(payload.node_type),
        str(source),
        int(execution_id or 0),
        str(path_id),
        int(path_size),
        int(path_mtime_ns),
        etl_config_hash(payload.config or {}, payload.node_type),
        int(payload.limit),
        int(payload.offset),
        _response_signature(payload.filters or {}),
        str(payload.global_filter or ""),
        _response_signature(payload.sort or {}),
        bool(payload.include_profile),
        bool(payload.include_filtered_count),
        int(payload.column_offset),
        int(payload.column_limit),
        bool(payload.prefer_config),
        str(payload.path_key or ""),
    )
    if payload.limit <= DEFAULT_ETL_PREVIEW_ROWS:
        cached = etl_preview_response_cache.get(preview_cache_key)
        if cached is not None:
            return cached

    pl = _polars()
    try:
        if suffix == ".parquet":
            lf = pl.scan_parquet(str(path))
            presentation = None
            if payload.node_type in {NodeType.TABLE_INGESTION_STATS, NodeType.DATA_QUALITY_LZ}:
                from ..services import table_ingestion_stats, data_quality_reports
                from ..services.report_presentation import localized_frame
                presentation = table_ingestion_stats if payload.node_type == NodeType.TABLE_INGESTION_STATS else data_quality_reports
                lf = localized_frame(pl, lf, presentation.RESULT_LABELS, presentation.VALUE_LABELS)
            if payload.node_type == NodeType.ETL_MODEL_BACKTESTING:
                lf = _sanitize_model_backtesting_lazy_frame(pl, lf)
            preview = _preview_from_lazy_frame(
                pl,
                lf,
                payload=payload,
                total_rows_hint=_parquet_row_count(path),
            )
            if presentation:
                preview["summary_columns"] = presentation.SUMMARY_COLUMNS
        elif suffix in {".csv", ".txt"}:
            lf = pl.scan_csv(str(path), **csv_read_options(payload.config or {}))
            preview = _preview_from_lazy_frame(pl, lf, payload=payload)
        elif suffix in {".xlsx", ".xlsm", ".xls"}:
            df = read_polars_excel(pl, path)
            preview = _preview_from_lazy_frame(pl, df.lazy(), payload=payload)
        elif suffix == ".json":
            preview = _json_preview(path, payload.limit)
            result = {
                "node_key": payload.node_key,
                "source": source,
                "execution_id": execution_id,
                "path": str(path),
                "format": "json",
                "filtered_rows": preview.get("total_rows"),
                "offset": 0,
                "limit": payload.limit,
                "profile": None,
                **preview,
            }
            if payload.limit <= DEFAULT_ETL_PREVIEW_ROWS:
                return etl_preview_response_cache.set(
                    preview_cache_key,
                    result,
                    settings.etl_preview_cache_ttl_seconds,
                )
            return result
        else:
            raise HTTPException(status_code=415, detail=f"Unsupported preview format: {suffix or path.name}")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not preview ETL file: {exc}") from exc

    result = {
        "node_key": payload.node_key,
        "source": source,
        "execution_id": execution_id,
        "path": str(path),
        "format": suffix.lstrip(".") or "file",
        **preview,
    }
    if _can_transform_source(payload.node_type, suffix, source) and (
        execution_id is None or managed_cache_path(path, _managed_cache_root(db, workflow.owner_id)) is not None
    ):
        result["transform_source"] = {
            "revision": _transform_revision((path_id, path_size, path_mtime_ns), _transform_file_options(path, payload.config)),
            "execution_id": execution_id,
        }
    if payload.limit <= DEFAULT_ETL_PREVIEW_ROWS:
        return etl_preview_response_cache.set(
            preview_cache_key,
            result,
            settings.etl_preview_cache_ttl_seconds,
        )
    return result


def _model_scoring_diagnostic_payload(
    payload: ModelScoringDiagnosticRequest,
    db: Session,
    user: User,
) -> dict[str, Any]:
    workflow = crud_workflows.get_workflow(db, payload.workflow_id, owner_id=user.id, min_permission="view")
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    config = _resolve_config_for_workflow(payload.config or {}, workflow=workflow, db=db)
    input_node_key = str(
        config.get("input_node_key")
        or config.get("dataset_node_key")
        or config.get("source_node_key")
        or ""
    ).strip()
    input_schema = payload.input_schema or {}
    if input_node_key:
        schema_value, _, _ = _latest_xcom_value(
            db,
            workflow_id=payload.workflow_id,
            node_key=input_node_key,
            keys=("schema",),
        )
        if isinstance(schema_value, dict) and not input_schema:
            input_schema = schema_value
        path_value, _, _ = _latest_xcom_value(
            db,
            workflow_id=payload.workflow_id,
            node_key=input_node_key,
            keys=("output_path",),
        )
        if path_value and ("{{" in str(config.get("input_path") or "") or not str(config.get("input_path") or "").strip()):
            root = _managed_cache_root(db, user.id)
            managed_path = managed_cache_path(path_value, root)
            config["input_path"] = str(managed_path or path_value)
    return diagnose_model_scoring(
        config,
        input_schema=input_schema,
        workflow_id=payload.workflow_id,
        node_key=payload.node_key or None,
        metadata_only=payload.metadata_only,
    )


def _schema_etl_payload(
    payload: EtlSchemaRequest,
    db: Session,
    user: User,
) -> dict[str, Any]:
    workflow = crud_workflows.get_workflow(db, payload.workflow_id, owner_id=user.id, min_permission="view")
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    if not _node_type_can_expose_dataset(payload.node_type):
        raise HTTPException(status_code=422, detail="Only dataset-producing nodes can expose schema")
    resolved_config = _resolve_config_for_workflow(payload.config or {}, workflow=workflow, db=db)

    path_payload = EtlPreviewRequest(
        workflow_id=payload.workflow_id,
        node_key=payload.node_key,
        node_type=payload.node_type,
        config=resolved_config,
        prefer_config=payload.prefer_config,
        limit=1,
    )
    path_value, source, execution_id = _candidate_path(path_payload, db, user)
    path = Path(path_value).expanduser()
    if not path.exists() or not path.is_file():
        raise HTTPException(status_code=404, detail=f"Schema file not found: {path}")

    suffix = path.suffix.lower()
    path_id, path_size, path_mtime_ns = _path_stat_signature(path)
    if payload.max_file_bytes is not None and path_size > payload.max_file_bytes:
        raise HTTPException(
            status_code=413,
            detail=(
                "Automatic schema inference skipped because the source is larger "
                f"than {payload.max_file_bytes} bytes"
            ),
        )
    schema_cache_key = (
        "schema",
        int(payload.workflow_id),
        int(user.id),
        str(payload.node_key),
        node_type_value(payload.node_type),
        str(source),
        int(execution_id or 0),
        str(path_id),
        int(path_size),
        int(path_mtime_ns),
        etl_config_hash(resolved_config, payload.node_type),
        bool(payload.prefer_config),
    )
    cached = etl_schema_response_cache.get(schema_cache_key)
    if cached is not None:
        return cached

    pl = _polars()
    try:
        if suffix == ".parquet":
            schema = {name: str(dtype) for name, dtype in pl.scan_parquet(str(path)).collect_schema().items()}
            if payload.node_type == NodeType.ETL_MODEL_BACKTESTING:
                schema = _sanitize_model_backtesting_schema(schema)
            total_rows = None
        elif suffix in {".csv", ".txt"}:
            lf = pl.scan_csv(
                str(path),
                **csv_read_options(resolved_config),
            )
            schema = {name: str(dtype) for name, dtype in lf.collect_schema().items()}
            total_rows = None
        elif suffix in {".xlsx", ".xlsm", ".xls"}:
            df = read_polars_excel(
                pl,
                path,
                sheet_name=resolved_config.get("sheet_name") or None,
            )
            schema = {name: str(dtype) for name, dtype in df.schema.items()}
            total_rows = df.height
        elif suffix == ".json":
            preview = _json_preview(path, 25)
            columns = preview.get("columns") or []
            rows = preview.get("rows") or []
            schema = {
                str(column): type(next((row.get(column) for row in rows if isinstance(row, dict) and row.get(column) is not None), "")).__name__
                for column in columns
            }
            total_rows = preview.get("total_rows")
        else:
            raise HTTPException(status_code=415, detail=f"Unsupported schema format: {suffix or path.name}")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not inspect ETL schema: {exc}") from exc

    result = {
        "node_key": payload.node_key,
        "source": source,
        "execution_id": execution_id,
        "path": str(path),
        "format": suffix.lstrip(".") or "file",
        "columns": list(schema.keys()),
        "schema": schema,
        "total_rows": total_rows,
    }
    return etl_schema_response_cache.set(
        schema_cache_key,
        result,
        settings.etl_schema_cache_ttl_seconds,
    )


@router.post("/preview")
def preview_etl_node(
    payload: EtlPreviewRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    return _preview_etl_payload(payload, db, user)


@router.post("/schema")
def schema_etl_node(
    payload: EtlSchemaRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    return _schema_etl_payload(payload, db, user)


@router.post("/model-scoring/diagnose")
def diagnose_model_scoring_node(
    payload: ModelScoringDiagnosticRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    return _model_scoring_diagnostic_payload(payload, db, user)


@router.get("/state")
def etl_state(
    workflow_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    return _etl_state_payload(workflow_id, db, user)


@router.get("/cache/inventory")
def etl_cache_inventory(
    workflow_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    return _cache_inventory_payload_cached(workflow_id, db, user)


@router.get("/cache/inventory/all")
def etl_cache_inventory_all(
    overview: bool = False,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    inventory = _cache_inventory_payload_cached(None, db, user)
    if not overview:
        return inventory

    workflow_totals: dict[int | None, dict[str, Any]] = {}
    node_keys_by_workflow: dict[int | None, set[str]] = {}
    for item in inventory["items"]:
        workflow_id = item["workflow_id"]
        if workflow_id not in workflow_totals:
            workflow_totals[workflow_id] = {
                "workflow_id": workflow_id, "workflow_name": item.get("workflow_name"),
                "total_bytes": 0, "file_count": 0,
            }
            node_keys_by_workflow[workflow_id] = set()
        total = workflow_totals[workflow_id]
        total["total_bytes"] += item["size_bytes"]
        total["file_count"] += 1
        node_keys_by_workflow[workflow_id].update(_inventory_item_node_keys(item))

    workflows = sorted(workflow_totals.values(), key=lambda total: total["total_bytes"], reverse=True)
    for total in workflows:
        total["node_count"] = len(node_keys_by_workflow[total["workflow_id"]])
        total["total_label"] = _compact_bytes(total["total_bytes"])
    return {
        "root": inventory["root"], "generated_at": inventory["generated_at"],
        "summary": inventory["summary"], "workflows": workflows,
        "nodes": [
            {
                **{key: value for key, value in node.items() if key != "largest_file"},
                "has_cache_paths": node["node_key"] in node_keys_by_workflow.get(node["workflow_id"], ()),
            }
            for node in inventory["nodes"]
        ],
    }


def _inventory_item_node_keys(item: Mapping[str, Any]) -> list[str]:
    return item.get("node_keys") or ([item["node_key"]] if item.get("node_key") else [])


def _open_path_in_file_manager(path: Path) -> None:
    target = path if path.exists() else path.parent
    if not target.exists():
        raise HTTPException(status_code=404, detail="Cache file or folder not found")

    try:
        if sys.platform == "darwin":
            cmd = ["open", "-R", str(path)] if path.is_file() else ["open", str(target)]
        elif sys.platform.startswith("win"):
            explorer = shutil.which("explorer") or shutil.which("explorer.exe")
            if not explorer:
                raise HTTPException(status_code=500, detail="Windows Explorer is not available")
            cmd = [explorer, "/select,", str(path)] if path.is_file() else [explorer, str(target)]
        else:
            opener = shutil.which("xdg-open") or shutil.which("gio") or shutil.which("open")
            if not opener:
                raise HTTPException(status_code=500, detail="No file manager opener is available")
            cmd = [opener, "open", str(target)] if Path(opener).name == "gio" else [opener, str(target)]
        subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except HTTPException:
        raise
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Could not open file manager: {exc}") from exc


@router.post("/cache/reveal")
def reveal_etl_cache_file(
    payload: EtlCacheRevealRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    root = _managed_cache_root(db, user.id)
    cache_path = managed_cache_path(payload.path, root)
    if cache_path is None:
        raise HTTPException(status_code=403, detail="Path is outside the managed ETL cache")
    target = cache_path if cache_path.exists() else cache_path.parent
    if not target.exists():
        raise HTTPException(status_code=404, detail="Cache file or folder not found")
    _open_path_in_file_manager(cache_path)
    return {
        "path": str(cache_path),
        "directory": str(cache_path.parent if cache_path.is_file() else target),
        "opened": True,
    }


@router.post("/cache/html")
def preview_etl_cache_html(
    payload: EtlCacheRevealRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    root = _managed_cache_root(db, user.id)
    cache_path = managed_cache_path(payload.path, root)
    if cache_path is None:
        raise HTTPException(status_code=403, detail="Path is outside the managed ETL cache")
    if cache_path.suffix.lower() not in {".html", ".htm"}:
        raise HTTPException(status_code=415, detail="Only cached HTML reports can be previewed")
    if not cache_path.exists() or not cache_path.is_file():
        raise HTTPException(status_code=404, detail="HTML report not found")
    if not etl_report_html_is_usable(cache_path):
        raise HTTPException(status_code=422, detail="HTML report is not available for preview")
    sanitized = _sanitized_model_backtesting_html_from_json(cache_path)
    if sanitized is not None:
        return Response(content=sanitized, media_type="text/html; charset=utf-8")
    try:
        html = cache_path.read_text(encoding="utf-8", errors="ignore")
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Could not read HTML report: {exc}") from exc
    return Response(content=html, media_type="text/html; charset=utf-8")


def _compact_legacy_cache_payload(payload: EtlCacheCompactLegacyRequest, db: Session, user: User) -> dict[str, Any]:
    owner_scope = None if user.is_superuser else user.id
    if payload.workflow_id is None:
        workflows = crud_workflows.list_workflows(db, owner_id=owner_scope)
        editable_workflows = [
            workflow
            for workflow in workflows
            if workflow.id is not None
            and (user.is_superuser or crud_workflows.user_can_access(db, workflow, user.id, "edit"))
        ]
        workflow_ids = [int(workflow.id) for workflow in editable_workflows]
        scope = "all"
    else:
        workflow = crud_workflows.get_workflow(
            db,
            payload.workflow_id,
            owner_id=owner_scope,
            min_permission="edit",
        )
        if not workflow:
            raise HTTPException(status_code=404, detail="Workflow not found")
        workflow_ids = [int(payload.workflow_id)]
        scope = "workflow"

    root = _managed_cache_root(db, user.id)
    if not workflow_ids or not root.exists():
        return {
            "workflow_id": payload.workflow_id,
            "scope": scope,
            "dry_run": payload.dry_run,
            "workflow_count": len(workflow_ids),
            "legacy_xcoms_found": 0,
            "xcoms_rewritten": 0,
            "skipped_xcoms": 0,
            "inspected_legacy_files": 0,
            "deleted_files": 0,
            "deleted_bytes": 0,
            "deleted_label": "0 B",
            "remaining_legacy_files": 0,
            "remaining_legacy_bytes": 0,
            "remaining_legacy_label": "0 B",
        }

    source_keys = tuple(f"frozen_source_{key}" for key in _CACHE_PATH_XCOM_KEYS)
    source_rows = db.scalars(
        select(NodeXCom)
        .join(Execution, Execution.id == NodeXCom.execution_id)
        .where(Execution.workflow_id.in_(workflow_ids))
        .where(NodeXCom.key.in_(source_keys))
    ).all()
    source_by_node: dict[tuple[int, str, str], Any] = {
        (int(row.execution_id), str(row.node_key), str(row.key)): row.value for row in source_rows
    }

    path_rows = db.execute(
        select(NodeXCom, Execution)
        .join(Execution, Execution.id == NodeXCom.execution_id)
        .where(Execution.workflow_id.in_(workflow_ids))
        .where(NodeXCom.key.in_(_CACHE_PATH_XCOM_KEYS))
    ).all()

    legacy_xcoms_found = 0
    xcoms_rewritten = 0
    skipped_xcoms = 0
    candidate_delete_paths: set[Path] = set()
    updated_xcom_ids_by_path: dict[Path, set[int]] = {}

    for xcom, _execution in path_rows:
        cache_path = managed_cache_path(xcom.value, root)
        if cache_path is None:
            continue
        try:
            legacy_path = cache_path.resolve()
        except OSError:
            continue
        if not _is_legacy_frozen_upstream_path(legacy_path, root):
            continue

        legacy_xcoms_found += 1
        source_key = f"frozen_source_{xcom.key}"
        source_value = source_by_node.get((int(xcom.execution_id), str(xcom.node_key), source_key))
        source_path = _canonical_existing_source_path(str(xcom.key), source_value)
        managed_source = managed_cache_path(str(source_path), root) if source_path is not None else None
        if source_path is None or (
            managed_source is not None and _is_legacy_frozen_upstream_path(managed_source, root)
        ):
            skipped_xcoms += 1
            continue

        candidate_delete_paths.add(legacy_path)
        updated_xcom_ids_by_path.setdefault(legacy_path, set()).add(int(xcom.id))
        xcoms_rewritten += 1
        if not payload.dry_run:
            xcom.value = str(source_path)

    legacy_files = _legacy_frozen_files_for_workflows(db, workflow_ids, root)
    candidate_delete_paths.update(legacy_files)

    if not payload.dry_run:
        db.flush()

    references_by_path = _managed_path_reference_ids(db, root)
    deleted_files = 0
    deleted_bytes = 0
    deleted_paths: list[str] = []
    deleted_path_set: set[Path] = set()
    for legacy_path in sorted(candidate_delete_paths, key=str):
        remaining_reference_ids = set(references_by_path.get(legacy_path, set()))
        if payload.dry_run:
            remaining_reference_ids -= updated_xcom_ids_by_path.get(legacy_path, set())
        if remaining_reference_ids:
            continue
        if not legacy_path.is_file():
            continue
        try:
            size = legacy_path.stat().st_size
        except OSError:
            continue
        if payload.dry_run:
            deleted_files += 1
            deleted_bytes += size
            deleted_paths.append(str(legacy_path))
            deleted_path_set.add(legacy_path)
            continue
        result = delete_managed_path(legacy_path, root=root)
        if result.files_deleted:
            deleted_files += result.files_deleted
            deleted_bytes += result.bytes_deleted
            deleted_paths.append(str(legacy_path))
            deleted_path_set.add(legacy_path)

    if not payload.dry_run and (xcoms_rewritten or deleted_files):
        db.commit()
        clear_etl_response_caches(payload.workflow_id)

    remaining_files = _legacy_frozen_files_for_workflows(db, workflow_ids, root)
    if payload.dry_run:
        remaining_files = {path for path in remaining_files if path not in deleted_path_set}
    remaining_bytes = 0
    for path in remaining_files:
        try:
            remaining_bytes += path.stat().st_size
        except OSError:
            continue

    return {
        "workflow_id": payload.workflow_id,
        "scope": scope,
        "dry_run": payload.dry_run,
        "workflow_count": len(workflow_ids),
        "legacy_xcoms_found": legacy_xcoms_found,
        "xcoms_rewritten": xcoms_rewritten,
        "skipped_xcoms": skipped_xcoms,
        "inspected_legacy_files": len(legacy_files),
        "deleted_files": deleted_files,
        "deleted_bytes": deleted_bytes,
        "deleted_label": _compact_bytes(deleted_bytes),
        "deleted_paths": deleted_paths[:100],
        "remaining_legacy_files": len(remaining_files),
        "remaining_legacy_bytes": remaining_bytes,
        "remaining_legacy_label": _compact_bytes(remaining_bytes),
    }


@router.post("/cache/compact-legacy")
def compact_legacy_etl_cache(
    payload: EtlCacheCompactLegacyRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    return _compact_legacy_cache_payload(payload, db, user)


@router.delete("/cache/files")
def delete_etl_cache_files(
    payload: EtlCacheFileDeleteRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = crud_workflows.get_workflow(db, payload.workflow_id, owner_id=user.id, min_permission="edit")
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    paths = payload.paths
    if payload.node_key is not None:
        if not payload.dry_run or paths:
            raise HTTPException(status_code=422, detail="A node can only be selected when previewing cleanup")
        inventory = _cache_inventory_payload_cached(None, db, user)
        paths = [
            item["path"] for item in inventory["items"]
            if item["workflow_id"] == payload.workflow_id and payload.node_key in _inventory_item_node_keys(item)
        ]
    root = _managed_cache_root(db, user.id)
    scan_roots = _workflow_cache_scan_roots(db, payload.workflow_id, root)
    references = _cache_reference_index(db, workflow_ids=[payload.workflow_id], root=root)

    deleted_paths: list[str] = []
    rejected_paths: list[str] = []
    affected_xcom_ids: set[int] = set()
    affected_node_keys: set[str] = set()
    deleted_bytes = 0
    seen_paths: set[Path] = set()
    for raw_path in paths:
        cache_path = managed_cache_path(raw_path, root)
        if cache_path is None:
            rejected_paths.append(str(raw_path))
            continue
        try:
            resolved = cache_path.resolve()
        except OSError:
            rejected_paths.append(str(raw_path))
            continue
        if resolved in seen_paths:
            continue
        seen_paths.add(resolved)
        if not resolved.is_file() or not _path_inside_any(resolved, scan_roots):
            rejected_paths.append(str(raw_path))
            continue
        try:
            size = resolved.stat().st_size
        except OSError:
            rejected_paths.append(str(raw_path))
            continue
        if not payload.dry_run:
            try:
                resolved.unlink()
            except OSError:
                rejected_paths.append(str(raw_path))
                continue
        reference = references.get(resolved, {})
        affected_xcom_ids.update(reference.get("xcom_ids", ()))
        affected_node_keys.update(reference.get("node_keys", ()))
        deleted_paths.append(str(resolved))
        deleted_bytes += size

    deleted_xcoms = 0
    if affected_xcom_ids and payload.delete_xcom_rows and not payload.dry_run:
        db.execute(delete(NodeXCom).where(NodeXCom.id.in_(affected_xcom_ids)))
        db.commit()
        deleted_xcoms = len(affected_xcom_ids)
    if deleted_paths and not payload.dry_run:
        clear_etl_response_caches(payload.workflow_id)

    return {
        "workflow_id": payload.workflow_id,
        "dry_run": payload.dry_run,
        "deleted_files": len(deleted_paths),
        "deleted_bytes": deleted_bytes,
        "deleted_label": _compact_bytes(deleted_bytes),
        "deleted_paths": deleted_paths,
        "rejected_paths": rejected_paths,
        "deleted_xcoms": deleted_xcoms,
        "affected_xcoms": len(affected_xcom_ids),
        "affected_node_keys": sorted(affected_node_keys),
    }


@router.delete("/cache")
def cleanup_etl_cache(
    workflow_id: int,
    keep_latest: bool = Query(default=True),
    dry_run: bool = Query(default=False),
    max_age_hours: int = Query(default=0, ge=0, le=24 * 365),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = crud_workflows.get_workflow(db, workflow_id, owner_id=user.id, min_permission="edit")
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")

    root = _managed_cache_root(db, user.id)
    if not root.exists():
        return {
            "workflow_id": workflow_id,
            "dry_run": dry_run,
            "inspected_files": 0,
            "deleted_files": 0,
            "deleted_bytes": 0,
            "kept_files": 0,
        }

    keep_paths: set[Path] = set()
    if keep_latest:
        state = _etl_state_payload(workflow_id, db, user)
        for node in state.get("nodes") or []:
            for key in ("output_path", "report_path", "html_path"):
                cache_file = _managed_cache_file(node.get(key), root)
                if cache_file is not None:
                    keep_paths.add(cache_file)

    managed_xcom_ids_by_path: dict[Path, list[int]] = {}
    for xcom in db.execute(
        select(NodeXCom)
        .join(Execution, Execution.id == NodeXCom.execution_id)
        .where(Execution.workflow_id == workflow_id)
        .where(NodeXCom.key.in_(("output_path", "report_path", "html_path")))
    ).scalars().all():
        cache_file = _managed_cache_file(xcom.value, root)
        if cache_file is not None:
            managed_xcom_ids_by_path.setdefault(cache_file.resolve(), []).append(xcom.id)

    cutoff_ts = (
        datetime.utcnow().timestamp() - max_age_hours * 3600
        if max_age_hours > 0
        else None
    )
    inspected = 0
    kept = 0
    deleted = 0
    deleted_bytes = 0
    deleted_xcom_ids: set[int] = set()
    execution_ids = db.scalars(select(Execution.id).where(Execution.workflow_id == workflow_id)).all()
    scan_roots = [root / f"execution_{execution_id}" for execution_id in execution_ids]
    scan_roots.append(root / f"workflow_{workflow_id}")
    seen_files: set[Path] = set()
    for cache_dir in scan_roots:
        if not cache_dir.exists() or not cache_dir.is_dir():
            continue
        for path in cache_dir.rglob("*"):
            if not path.is_file():
                continue
            resolved = path.resolve()
            if resolved in seen_files:
                continue
            seen_files.add(resolved)
            inspected += 1
            if resolved in keep_paths:
                kept += 1
                continue
            if cutoff_ts is not None and path.stat().st_mtime > cutoff_ts:
                kept += 1
                continue
            size = path.stat().st_size
            if not dry_run:
                try:
                    path.unlink()
                except OSError:
                    kept += 1
                    continue
                deleted_xcom_ids.update(managed_xcom_ids_by_path.get(resolved, []))
            deleted += 1
            deleted_bytes += size
        if not dry_run:
            try:
                cache_dir.rmdir()
            except OSError:
                pass

    if deleted_xcom_ids and not dry_run:
        db.execute(delete(NodeXCom).where(NodeXCom.id.in_(deleted_xcom_ids)))
        db.commit()
    if deleted and not dry_run:
        clear_etl_response_caches(workflow_id)

    return {
        "workflow_id": workflow_id,
        "dry_run": dry_run,
        "keep_latest": keep_latest,
        "max_age_hours": max_age_hours,
        "inspected_files": inspected,
        "deleted_files": deleted,
        "deleted_bytes": deleted_bytes,
        "deleted_xcoms": len(deleted_xcom_ids) if not dry_run else 0,
        "kept_files": kept,
    }


@router.get("/report")
def etl_report(
    workflow_id: int,
    format: str = Query(default="json", pattern="^(json|csv)$"),
    download: bool = Query(default=False),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    payload = _etl_report_payload(workflow_id, db, user)
    filename = f"dagflow-etl-report-{workflow_id}.{format}"
    if format == "csv":
        return Response(
            _etl_report_csv(payload),
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )
    if download:
        return Response(
            json.dumps(payload, ensure_ascii=False, default=str),
            media_type="application/json",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )
    return payload


@router.get("/preview")
def preview_etl_node_get(
    workflow_id: int,
    node_key: str,
    node_type: NodeType,
    config_json: str = Query(default="{}"),
    limit: int = Query(default=DEFAULT_ETL_PREVIEW_ROWS, ge=0, le=MAX_ETL_PREVIEW_ROWS),
    offset: int = Query(default=0, ge=0),
    filters_json: str = Query(default="{}"),
    global_filter: str = Query(default=""),
    sort_json: str = Query(default="null"),
    include_profile: bool = Query(default=False),
    include_filtered_count: bool = Query(default=True),
    column_offset: int = Query(default=0, ge=0),
    column_limit: int = Query(default=0, ge=0, le=MAX_ETL_PREVIEW_COLUMNS),
    prefer_config: bool = Query(default=False),
    path_key: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    try:
        config = json.loads(config_json or "{}")
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=422, detail="Invalid config_json") from exc
    if not isinstance(config, dict):
        raise HTTPException(status_code=422, detail="config_json must be an object")
    try:
        filters = json.loads(filters_json or "{}")
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=422, detail="Invalid filters_json") from exc
    if not isinstance(filters, dict):
        raise HTTPException(status_code=422, detail="filters_json must be an object")
    try:
        sort = json.loads(sort_json or "null")
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=422, detail="Invalid sort_json") from exc
    if sort is not None and not isinstance(sort, dict):
        raise HTTPException(status_code=422, detail="sort_json must be an object or null")
    return _preview_etl_payload(
        EtlPreviewRequest(
            workflow_id=workflow_id,
            node_key=node_key,
            node_type=node_type,
            config=config,
            limit=limit,
            offset=offset,
            filters={str(key): str(value) for key, value in filters.items()},
            global_filter=global_filter,
            sort=sort,
            include_profile=include_profile,
            include_filtered_count=include_filtered_count,
            column_offset=column_offset,
            column_limit=column_limit,
            prefer_config=prefer_config,
            path_key=path_key,
        ),
        db,
        user,
    )


@router.get("/schema")
def schema_etl_node_get(
    workflow_id: int,
    node_key: str,
    node_type: NodeType,
    config_json: str = Query(default="{}"),
    prefer_config: bool = Query(default=True),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    try:
        config = json.loads(config_json or "{}")
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=422, detail="Invalid config_json") from exc
    if not isinstance(config, dict):
        raise HTTPException(status_code=422, detail="config_json must be an object")
    return _schema_etl_payload(
        EtlSchemaRequest(
            workflow_id=workflow_id,
            node_key=node_key,
            node_type=node_type,
            config=config,
            prefer_config=prefer_config,
        ),
        db,
        user,
    )
