"""ETL node execution.

ETL nodes exchange paths through XCom and materialize intermediate data as
Parquet. This keeps the existing Dagflow node contract intact while avoiding
large in-memory payloads between nodes.
"""
from __future__ import annotations

import csv
import errno
import html as html_lib
import hashlib
import json
import math
import os
import pickle
import re
import shutil
import tempfile
import time
import warnings
from collections.abc import Iterable as RuntimeIterable
from datetime import date, datetime
from pathlib import Path
from typing import Any, Callable, Iterable, Optional

from sqlalchemy import text

from .csv_options import csv_read_options
from . import model_scoring_runtime
from .embedded_runner import materialize as materialize_embedded_runner
from .embedded_runner import source_text as embedded_runner_source_text
from .process_runner import run_subprocess
from ..models.node import NodeType, node_type_value
from ..services.etl_cache import purge_managed_cache_for_nodes, safe_cache_part
from ..services.excel_io import read_polars_excel
from ..services.user_settings import etl_cache_root_for_owner


ETL_NODE_TYPES = {
    NodeType.ETL_READ_CSV,
    NodeType.ETL_READ_EXCEL,
    NodeType.ETL_READ_PARQUET,
    NodeType.ETL_SELECT_COLUMNS,
    NodeType.ETL_RENAME_COLUMNS,
    NodeType.ETL_FILTER_ROWS,
    NodeType.ETL_SORT_ROWS,
    NodeType.ETL_CAST_TYPES,
    NodeType.ETL_ADD_COLUMN,
    NodeType.ETL_DROP_DUPLICATES,
    NodeType.ETL_JOIN,
    NodeType.ETL_UNION,
    NodeType.ETL_GROUP_BY,
    NodeType.ETL_DATA_QUALITY_PROFILE,
    NodeType.ETL_MISSING_VALUES,
    NodeType.ETL_DUPLICATE_ANALYSIS,
    NodeType.ETL_PSI,
    NodeType.ETL_DATASET_COMPARISON,
    NodeType.ETL_MODEL_BACKTESTING,
    NodeType.ETL_MODEL_SCORING,
    NodeType.ETL_WRITE_CSV,
    NodeType.ETL_WRITE_EXCEL,
    NodeType.ETL_WRITE_PARQUET,
    NodeType.ETL_TABLE_PREVIEW,
}

ETL_CONFIG_HASH_KEY = "__dagflow_config_hash"
ETL_ENGINE_VERSION = "2026-06-10-smart-cast-v4"
ETL_NODE_ENGINE_VERSIONS = {
    "etl_model_backtesting": "2026-07-30-backtesting-single-pass-v4",
    "etl_model_scoring": "2026-08-06-artifact-output-full-mode-v1",
}

_MODEL_BACKTESTING_DEFAULT_METRICS = (
    "auc",
    "gini",
    "ks",
    "precision",
    "recall",
    "f1",
    "accuracy",
    "specificity",
)
_MODEL_BACKTESTING_METRIC_ALIASES = {
    "auc": "auc",
    "gini": "gini",
    "ks": "ks",
    "precision": "precision",
    "recall": "recall",
    "f1": "f1",
    "f1_score": "f1",
    "f1score": "f1",
    "accuracy": "accuracy",
    "specificity": "specificity",
}
_MODEL_BACKTESTING_SUMMARY_KEYS = {
    "auc": "auc",
    "gini": "gini",
    "ks": "ks",
    "precision": "precision",
    "recall": "recall",
    "f1": "f1_score",
    "accuracy": "accuracy",
    "specificity": "specificity",
}
_MODEL_BACKTESTING_CONFUSION_METRICS = {"precision", "recall", "f1", "accuracy", "specificity"}
_MODEL_BACKTESTING_CURVE_METRICS = {"auc", "gini", "ks"}
_MODEL_BACKTESTING_AUC_METHODS = {"approximate", "exact"}
_MODEL_BACKTESTING_DEFAULT_AUC_BINS = 1_000
_MODEL_BACKTESTING_MIN_AUC_BINS = 10
_MODEL_BACKTESTING_MAX_AUC_BINS = 100_000
_MODEL_BACKTESTING_CUBE_COUNT_COLUMNS = (
    "rows",
    "__positives",
    "__negatives",
    "tp",
    "fp",
    "tn",
    "fn",
)
MODEL_SCORING_RUNNER_RESULT_PREFIX = "__DAGFLOW_MODEL_SCORING_RESULT__ "
MODEL_SCORING_RUNNER_PROGRESS_PREFIX = "__DAGFLOW_MODEL_SCORING_PROGRESS__ "
LogFn = Callable[[str, str], None]

_TYPE_MAP = {
    "text": "String",
    "texto": "String",
    "str": "String",
    "string": "String",
    "int": "Int64",
    "int64": "Int64",
    "integer": "Int64",
    "entero": "Int64",
    "number": "Float64",
    "numeric": "Float64",
    "decimal": "Float64",
    "money": "Float64",
    "currency": "Float64",
    "moneda": "Float64",
    "monto": "Float64",
    "float": "Float64",
    "float64": "Float64",
    "double": "Float64",
    "bool": "Boolean",
    "boolean": "Boolean",
    "booleano": "Boolean",
    "fecha": "Date",
    "date": "Date",
    "timestamp": "Datetime",
    "datetime": "Datetime",
}

_DATE_FORMATS = (
    "%d/%m/%Y",
    "%d/%m/%y",
    "%Y-%m-%d",
    "%Y/%m/%d",
    "%d-%m-%Y",
    "%d.%m.%Y",
    "%m/%d/%Y",
    "%m/%d/%y",
)

_DATETIME_FORMATS = (
    "%d/%m/%Y %H:%M:%S",
    "%d/%m/%Y %H:%M",
    "%d/%m/%y %H:%M:%S",
    "%d/%m/%y %H:%M",
    "%Y-%m-%d %H:%M:%S",
    "%Y-%m-%d %H:%M",
    "%Y-%m-%dT%H:%M:%S",
    "%Y-%m-%dT%H:%M",
    "%Y/%m/%d %H:%M:%S",
    "%Y/%m/%d %H:%M",
    "%d-%m-%Y %H:%M:%S",
    "%d-%m-%Y %H:%M",
    "%d.%m.%Y %H:%M:%S",
    "%d.%m.%Y %H:%M",
    "%m/%d/%Y %H:%M:%S",
    "%m/%d/%Y %H:%M",
)


def execute_etl_node(ctx: Any, node: Any) -> int:
    pl = _polars()
    config = dict(node.config or {})
    config_hash = etl_config_hash(config, node.type)
    config[ETL_CONFIG_HASH_KEY] = config_hash
    _hydrate_input_path_from_xcom(
        ctx, config,
        node_key=node.node_key if node.type in {
            NodeType.ETL_WRITE_CSV, NodeType.ETL_WRITE_EXCEL, NodeType.ETL_WRITE_PARQUET,
        } else None,
    )
    from ..services.input_contracts import assert_input_contracts
    assert_input_contracts(config)
    _emit(ctx, "config_hash", config_hash)
    ctx.log("system", f"[dagflow] ETL node {node_type_value(node.type)} starting")

    if node.type == NodeType.ETL_READ_PARQUET:
        lf = pl.scan_parquet(_required_path(config, "path"))
        return _finish_dataset(ctx, node, lf, config)
    if node.type == NodeType.ETL_READ_CSV:
        lf = pl.scan_csv(
            _required_path(config, "path"),
            **csv_read_options(config),
        )
        return _finish_dataset(ctx, node, lf, config)
    if node.type == NodeType.ETL_READ_EXCEL:
        lf = _read_excel_lazy(pl, config)
        return _finish_dataset(ctx, node, lf, config)

    if node.type == NodeType.ETL_WRITE_PARQUET:
        input_path = _input_path(config)
        output_path = _output_path(ctx, node, config)
        _assert_output_parent_writable(output_path)
        _purge_previous_managed_output(ctx, node, config, output_path)
        _assert_output_overwrite_allowed(config, output_path)
        _assert_output_parent_writable(output_path)
        frame = pl.scan_parquet(input_path).collect(engine="streaming")
        frame.write_parquet(output_path)
        _emit_eager_dataset_xcom(ctx, output_path, frame, fallback_lazy=pl.scan_parquet(output_path))
        _emit(ctx, "cache_reused", False)
        _emit(ctx, "progress", 100)
        ctx.log("system", f"[dagflow] ETL wrote Parquet file: {output_path}")
        return 0
    if node.type == NodeType.ETL_WRITE_CSV:
        input_path = _input_path(config)
        output_path = _output_path(ctx, node, config, suffix=".csv")
        _assert_output_parent_writable(output_path)
        _purge_previous_managed_output(ctx, node, config, output_path)
        _assert_output_overwrite_allowed(config, output_path)
        _assert_output_parent_writable(output_path)
        frame = pl.scan_parquet(input_path).collect(engine="streaming")
        frame.write_csv(
            output_path,
            separator=_delimiter(config.get("separator") or config.get("delimiter") or ","),
        )
        _emit_file_xcom(ctx, output_path, frame=frame)
        _emit(ctx, "cache_reused", False)
        _emit(ctx, "progress", 100)
        ctx.log("system", f"[dagflow] ETL wrote CSV file: {output_path}")
        return 0
    if node.type == NodeType.ETL_WRITE_EXCEL:
        input_path = _input_path(config)
        output_path = _output_path(ctx, node, config, suffix=".xlsx")
        _assert_output_parent_writable(output_path)
        _purge_previous_managed_output(ctx, node, config, output_path)
        _assert_output_overwrite_allowed(config, output_path)
        _assert_output_parent_writable(output_path)
        frame = pl.scan_parquet(input_path).collect(engine="streaming")
        _write_excel(frame, output_path, sheet_name=str(config.get("sheet_name") or config.get("sheet") or "data"))
        _emit_file_xcom(ctx, output_path, frame=frame)
        _emit(ctx, "cache_reused", False)
        _emit(ctx, "progress", 100)
        ctx.log("system", f"[dagflow] ETL wrote Excel file: {output_path}")
        return 0

    if node.type == NodeType.ETL_JOIN:
        lf = pl.scan_parquet(_required_path(config, "left_path")).join(
            pl.scan_parquet(_required_path(config, "right_path")),
            left_on=_string_list(config.get("left_on") or config.get("on")),
            right_on=_string_list(config.get("right_on") or config.get("on")),
            how=str(config.get("how") or "inner"),
            suffix=str(config.get("suffix") or "_right"),
        )
        return _finish_dataset(ctx, node, lf, config)
    if node.type == NodeType.ETL_UNION:
        paths = _string_list(config.get("input_paths") or config.get("paths"))[:3]
        if not paths:
            paths = [_input_path(config)]
        how = str(config.get("how") or "vertical_relaxed")
        lf = pl.concat([pl.scan_parquet(path) for path in paths], how=how)
        return _finish_dataset(ctx, node, lf, config)
    if node.type == NodeType.ETL_GROUP_BY:
        lf = _group_by(pl.scan_parquet(_input_path(config)), config)
        return _finish_dataset(ctx, node, lf, config)
    if node.type == NodeType.ETL_MODEL_SCORING:
        return _finish_model_scoring(ctx, node, config)

    if node.type in {
        NodeType.ETL_DATA_QUALITY_PROFILE,
        NodeType.ETL_MISSING_VALUES,
        NodeType.ETL_DUPLICATE_ANALYSIS,
        NodeType.ETL_PSI,
        NodeType.ETL_DATASET_COMPARISON,
        NodeType.ETL_MODEL_BACKTESTING,
        NodeType.ETL_TABLE_PREVIEW,
    }:
        return _finish_report(ctx, node, config)

    lf = pl.scan_parquet(_input_path(config))
    if node.type == NodeType.ETL_SELECT_COLUMNS:
        lf = select_dataset_columns(lf, config)
    elif node.type == NodeType.ETL_RENAME_COLUMNS:
        lf = rename_dataset_columns(lf, config)
    elif node.type == NodeType.ETL_FILTER_ROWS:
        lf = filter_dataset_rows(pl, lf, config)
    elif node.type == NodeType.ETL_SORT_ROWS:
        lf = lf.sort(
            _string_list(config.get("columns") or config.get("by")),
            descending=_bool_list(config.get("descending"), default=False),
        )
    elif node.type == NodeType.ETL_CAST_TYPES:
        lf = _cast_types(pl, lf, config)
    elif node.type == NodeType.ETL_ADD_COLUMN:
        lf = add_dataset_column(pl, lf, config)
    elif node.type == NodeType.ETL_DROP_DUPLICATES:
        subset = _string_list(config.get("subset"))
        lf = lf.unique(subset=subset or None, keep=str(config.get("keep") or "first"))
    else:
        raise RuntimeError(f"Unsupported ETL node type: {node.type}")
    return _finish_dataset(ctx, node, lf, config)


def select_dataset_columns(lf: Any, config: dict[str, Any]) -> Any:
    return lf.select(_string_list(config.get("columns")))


def rename_dataset_columns(lf: Any, config: dict[str, Any]) -> Any:
    return lf.rename(_mapping(config.get("columns") or config.get("mapping")))


def filter_dataset_rows(pl: Any, lf: Any, config: dict[str, Any]) -> Any:
    return lf.filter(_filter_expr(pl, config, lf.collect_schema()))


def add_dataset_column(pl: Any, lf: Any, config: dict[str, Any]) -> Any:
    return lf.with_columns(_add_column_expr(pl, config))


def _polars() -> Any:
    try:
        import polars as pl
    except ImportError as exc:
        raise RuntimeError("El motor de datos requerido para nodos ETL no está instalado. Reinstala los requirements del backend.") from exc
    return pl


def _input_path(config: dict[str, Any]) -> str:
    return _required_path(config, "input_path")


def _required_path(config: dict[str, Any], key: str) -> str:
    value = str(config.get(key) or "").strip()
    if not value:
        raise RuntimeError(f"ETL node requires config.{key}")
    return value


def _coerce_xcom_path_value(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        text_value = value.strip()
        if not text_value:
            return ""
        try:
            decoded = json.loads(text_value)
        except Exception:
            return text_value
        if isinstance(decoded, str):
            return decoded.strip()
        return text_value
    return str(value).strip()


def _latest_input_path_from_xcom(ctx: Any, source_node_key: str) -> str:
    db = getattr(ctx, "db", None)
    execution_id = getattr(ctx, "execution_id", None)
    workflow_id = getattr(ctx, "workflow_id", None)
    if db is None or not execution_id or not source_node_key:
        return ""
    current = db.execute(
        text(
            """
            SELECT value
            FROM node_xcoms
            WHERE execution_id = :execution_id
              AND node_key = :node_key
              AND key = 'output_path'
            ORDER BY id DESC
            LIMIT 1
            """
        ),
        {"execution_id": execution_id, "node_key": source_node_key},
    ).scalar()
    current_path = _coerce_xcom_path_value(current)
    if current_path:
        return current_path
    # A producer that participated in this run owns its output, even when it
    # published nothing. Historical data is only a fallback for untouched
    # upstream producers in a partial run.
    if db.execute(
        text("SELECT 1 FROM node_executions WHERE execution_id = :execution_id AND node_key = :node_key LIMIT 1"),
        {"execution_id": execution_id, "node_key": source_node_key},
    ).scalar():
        return ""
    if not workflow_id:
        return ""
    previous = db.execute(
        text(
            """
            SELECT nx.value
            FROM node_xcoms nx
            JOIN executions e ON e.id = nx.execution_id
            JOIN node_executions ne
              ON ne.execution_id = nx.execution_id
             AND ne.node_key = nx.node_key
            WHERE e.workflow_id = :workflow_id
              AND nx.execution_id != :execution_id
              AND nx.node_key = :node_key
              AND nx.key = 'output_path'
              AND ne.status IN ('SUCCESS', 'success')
            ORDER BY e.id DESC, ne.id DESC, nx.id DESC
            LIMIT 1
            """
        ),
        {"workflow_id": workflow_id, "execution_id": execution_id, "node_key": source_node_key},
    ).scalar()
    return _coerce_xcom_path_value(previous)


def _infer_single_upstream_dataset_path(ctx: Any, node_key: str) -> str:
    """Follow control nodes to one available dataset; never guess at a join."""
    db = getattr(ctx, "db", None)
    workflow_id = getattr(ctx, "workflow_id", None)
    if db is None or not workflow_id or not node_key:
        return ""
    node_types: dict[str, str] = {}
    node_configs: dict[str, dict[str, Any]] = {}
    for key, node_type, raw_config in db.execute(text(
        "SELECT node_key, type, config FROM nodes WHERE workflow_id = :workflow_id"
    ), {"workflow_id": workflow_id}).all():
        node_types[key] = str(node_type or "").lower()
        try:
            parsed_config = json.loads(raw_config) if isinstance(raw_config, str) else raw_config
        except (TypeError, ValueError):
            parsed_config = {}
        node_configs[key] = parsed_config if isinstance(parsed_config, dict) else {}
    parents: dict[str, list[str]] = {}
    for source, target in db.execute(text(
        "SELECT source_node_key, target_node_key FROM edges WHERE workflow_id = :workflow_id"
    ), {"workflow_id": workflow_id}).all():
        if node_types.get(source) == "loop_end" and node_types.get(target) == "loop_start":
            continue
        parents.setdefault(target, []).append(source)
    frontier = list(parents.get(node_key, []))
    visited = {node_key}
    paths: set[str] = set()
    while frontier:
        source = frontier.pop()
        if source in visited:
            continue
        visited.add(source)
        if node_types.get(source) == "loop_start" and node_configs.get(source, {}).get("dataset_filter_body") is False:
            frontier.extend(parents.get(source, []))
            continue
        path = _latest_input_path_from_xcom(ctx, source)
        if path:
            paths.add(path)
        else:
            frontier.extend(parents.get(source, []))
    return next(iter(paths)) if len(paths) == 1 else ""


def _hydrate_input_path_from_xcom(ctx: Any, config: dict[str, Any], *, node_key: str | None = None) -> None:
    input_path = str(config.get("input_path") or "").strip()
    if input_path and "{{ xcom." not in input_path:
        return
    source_node_key = str(
        config.get("input_node_key")
        or config.get("dataset_node_key")
        or config.get("source_node_key")
        or ""
    ).strip()
    input_path = (
        _latest_input_path_from_xcom(ctx, source_node_key)
        if source_node_key else _infer_single_upstream_dataset_path(ctx, node_key or "")
    )
    if input_path:
        config["input_path"] = input_path


def _cache_dir(ctx: Any) -> Path:
    path = etl_cache_root_for_owner(getattr(ctx, "db", None), _workflow_owner_id(ctx)) / f"execution_{ctx.execution_id}"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _workflow_owner_id(ctx: Any) -> int | None:
    owner_id = None
    db = getattr(ctx, "db", None)
    if db is not None:
        row = db.execute(
            text("SELECT owner_id FROM workflows WHERE id = :workflow_id"),
            {"workflow_id": getattr(ctx, "workflow_id", None)},
        ).mappings().first()
        owner_id = row.get("owner_id") if row else None
    return owner_id


def _managed_cache_dir(ctx: Any, node: Any, config: dict[str, Any]) -> Path:
    owner_id = _workflow_owner_id(ctx)
    config_hash = str(config.get(ETL_CONFIG_HASH_KEY) or _stable_hash(_cache_hash_payload(config)))[:20]
    path = (
        etl_cache_root_for_owner(getattr(ctx, "db", None), owner_id)
        / f"workflow_{getattr(ctx, 'workflow_id', 'unknown')}"
        / safe_cache_part(getattr(node, "node_key", "node"))
        / config_hash
    )
    path.mkdir(parents=True, exist_ok=True)
    return path


def _output_path(ctx: Any, node: Any, config: dict[str, Any], suffix: str = ".parquet") -> str:
    raw = str(config.get("output_path") or "").strip()
    if raw:
        path = Path(raw).expanduser()
        if raw.endswith(("/", "\\")) or path.is_dir():
            path = path / f"{safe_cache_part(node.node_key)}{suffix}"
        elif suffix and not path.suffix:
            path = path.with_suffix(suffix)
    else:
        path = _managed_cache_dir(ctx, node, config) / f"{safe_cache_part(node.node_key)}{suffix}"
    path.parent.mkdir(parents=True, exist_ok=True)
    return str(path)


def _model_backtesting_output_paths(ctx: Any, node: Any, config: dict[str, Any]) -> tuple[str, str]:
    raw = str(config.get("output_path") or "").strip()
    if raw:
        base = Path(raw).expanduser()
    else:
        base = _managed_cache_dir(ctx, node, config) / safe_cache_part(node.node_key)
    report_path = base if base.suffix.lower() == ".json" else base.with_suffix(".json")
    table_path = base if base.suffix.lower() == ".parquet" else base.with_suffix(".parquet")
    report_path.parent.mkdir(parents=True, exist_ok=True)
    table_path.parent.mkdir(parents=True, exist_ok=True)
    return str(report_path), str(table_path)


def _report_and_table_output_paths(ctx: Any, node: Any, config: dict[str, Any]) -> tuple[str, str]:
    raw = str(config.get("output_path") or "").strip()
    if raw:
        base = Path(raw).expanduser()
    else:
        base = _managed_cache_dir(ctx, node, config) / safe_cache_part(node.node_key)
    report_path = base if base.suffix.lower() == ".json" else base.with_suffix(".json")
    table_path = base if base.suffix.lower() == ".parquet" else base.with_suffix(".parquet")
    report_path.parent.mkdir(parents=True, exist_ok=True)
    table_path.parent.mkdir(parents=True, exist_ok=True)
    return str(report_path), str(table_path)


def _uses_managed_output(config: dict[str, Any]) -> bool:
    return not str(config.get("output_path") or "").strip()


def _config_bool(config: dict[str, Any], key: str, default: bool) -> bool:
    value = config.get(key, default)
    if isinstance(value, bool):
        return value
    if value is None:
        return default
    if isinstance(value, str):
        normalized = value.strip().lower()
        if normalized in {"1", "true", "yes", "y", "si", "sí", "on"}:
            return True
        if normalized in {"0", "false", "no", "n", "off"}:
            return False
    return bool(value)


def _assert_output_overwrite_allowed(config: dict[str, Any], output_path: str) -> None:
    if _uses_managed_output(config):
        return
    if _config_bool(config, "overwrite", True):
        return
    path = Path(output_path).expanduser()
    if path.exists():
        raise FileExistsError(
            "El archivo de salida ya existe y overwrite está desactivado. "
            f"Activa overwrite o elige otra ruta: {path}"
        )


def _purge_previous_managed_output(ctx: Any, node: Any, config: dict[str, Any], output_path: str) -> None:
    if not _uses_managed_output(config):
        return
    db = getattr(ctx, "db", None)
    workflow_id = getattr(ctx, "workflow_id", None)
    if workflow_id is None:
        return
    result = purge_managed_cache_for_nodes(
        db,
        workflow_id=int(workflow_id),
        node_keys=[getattr(node, "node_key", "node")],
        owner_id=_workflow_owner_id(ctx),
        delete_xcom_rows=True,
    )
    Path(output_path).parent.mkdir(parents=True, exist_ok=True)
    if db is not None:
        try:
            db.commit()
        except Exception:
            db.rollback()
            raise
    if result.files_deleted or result.xcoms_deleted:
        ctx.log(
            "system",
            "[dagflow] ETL purged previous managed cache for "
            f"{getattr(node, 'node_key', 'node')}: "
            f"{result.files_deleted} file(s), {result.bytes_deleted} bytes",
        )


def _assert_output_parent_writable(output_path: str) -> None:
    path = Path(output_path).expanduser()
    parent = path.parent
    try:
        parent.mkdir(parents=True, exist_ok=True)
        probe = parent / f".dagflow_write_probe_{safe_cache_part(path.stem)}.tmp"
        with probe.open("wb") as fh:
            fh.write(b"ok")
        probe.unlink(missing_ok=True)
    except OSError as exc:
        raise RuntimeError(
            "Dagflow no puede escribir el cache de este nodo. "
            f"Revisa permisos o cambia la carpeta de cache en Configuracion: {parent}"
        ) from exc


_REPORT_HTML_SUFFIXES = {".html", ".htm"}
_GENERIC_REPORT_HTML_MARKER = "Generado por Dagflow -"
_DAGFLOW_REPORT_HTML_VERSION = "dagflow-report-html-v2"


def _json_for_inline_script(value: Any) -> str:
    return (
        json.dumps(value, ensure_ascii=False, default=str)
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("&", "\\u0026")
        .replace("\u2028", "\\u2028")
        .replace("\u2029", "\\u2029")
    )


def _report_html_title(kind: str) -> str:
    return {
        "model_backtesting": "Dagflow · Backtesting del modelo",
        "data_quality_profile": "Dagflow · Calidad de datos",
        "missing_values": "Dagflow · Valores faltantes",
        "duplicate_analysis": "Dagflow · Duplicados",
        "psi": "Dagflow · PSI",
        "dataset_comparison": "Dagflow · Comparación de datasets",
    }.get(kind, "Dagflow · Reporte")


def _report_html_kind(report: Any, node_type: Any = None) -> str:
    node_value = node_type_value(node_type) if node_type is not None else ""
    if node_value == NodeType.ETL_MODEL_BACKTESTING.value:
        return "model_backtesting"
    if node_value == NodeType.ETL_DATA_QUALITY_PROFILE.value:
        return "data_quality_profile"
    if node_value == NodeType.ETL_MISSING_VALUES.value:
        return "missing_values"
    if node_value == NodeType.ETL_DUPLICATE_ANALYSIS.value:
        return "duplicate_analysis"
    if node_value == NodeType.ETL_PSI.value:
        return "psi"
    if node_value == NodeType.ETL_DATASET_COMPARISON.value:
        return "dataset_comparison"
    if isinstance(report, dict):
        summary = report.get("summary") if isinstance(report.get("summary"), dict) else {}
        summary_report = str(summary.get("report") or report.get("report") or "").lower()
        if summary_report:
            return summary_report
        if any(key in report for key in ("metrics_by_period", "metrics_by_segment", "metrics_by_period_segment", "confusion_matrix")):
            return "model_backtesting"
        if any(key in report for key in ("profile_columns", "missing_by_column", "quality_trend")):
            return "data_quality_profile"
        if any(key in report for key in ("psi_by_column", "psi_trend", "periods")):
            return "psi"
        if any(key in report for key in ("differences_by_column", "missing_records")):
            return "dataset_comparison"
    return "report"


def _report_html_document(report: dict[str, Any], *, kind: str, generated_at: str) -> str:
    title = _report_html_title(kind)
    title_escaped = html_lib.escape(title)
    payload = _json_for_inline_script({"kind": kind, "generated_at": generated_at, "report": report})
    return f"""<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="dagflow-report-html-version" content="{_DAGFLOW_REPORT_HTML_VERSION}" />
  <title>{title_escaped}</title>
  <style>
    :root {{
      color-scheme: light;
      --bg: #f6f8fb;
      --panel: #ffffff;
      --soft: #f8fafc;
      --ink: #172033;
      --muted: #718096;
      --line: #d9e3f1;
      --brand: #a8662d;
      --brand-soft: #fff6ed;
      --green: #1fa96d;
      --green-soft: #ecfdf4;
      --amber: #d5921c;
      --amber-soft: #fff7df;
      --red: #dc4960;
      --red-soft: #fff0f2;
      --blue: #2563eb;
      --shadow: 0 24px 80px rgba(18, 31, 54, .12);
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }}
    * {{ box-sizing: border-box; }}
    body {{
      margin: 0;
      background:
        radial-gradient(circle at 10% 0%, rgba(168, 102, 45, .15), transparent 340px),
        radial-gradient(circle at 88% 8%, rgba(37, 99, 235, .10), transparent 320px),
        var(--bg);
      color: var(--ink);
    }}
    button, input {{ font: inherit; }}
    .page {{ width: min(1380px, calc(100% - 40px)); margin: 28px auto 52px; }}
    .hero, .panel, .card {{
      border: 1px solid var(--line);
      background: rgba(255, 255, 255, .94);
      box-shadow: var(--shadow);
    }}
    .hero {{ border-radius: 28px; padding: 26px; }}
    .heroTop {{ display: flex; align-items: flex-start; justify-content: space-between; gap: 20px; }}
    .eyebrow {{ color: var(--brand); font-size: 12px; font-weight: 950; letter-spacing: .18em; text-transform: uppercase; }}
    h1 {{ margin: 8px 0 0; font-size: clamp(30px, 4vw, 52px); line-height: 1; letter-spacing: -.035em; }}
    .subtitle {{ margin: 12px 0 0; max-width: 820px; color: var(--muted); font-size: 15px; line-height: 1.58; }}
    .stamp {{ min-width: 220px; border: 1px solid var(--line); border-radius: 18px; background: rgba(255,255,255,.78); padding: 14px; color: var(--muted); font-size: 12px; }}
    .stamp strong {{ display: block; margin-top: 4px; color: var(--ink); font-size: 15px; }}
    .toolbar {{ display: flex; flex-wrap: wrap; gap: 8px; margin-top: 18px; }}
    .btn, .tab {{
      border: 1px solid var(--line);
      border-radius: 999px;
      background: var(--panel);
      color: var(--muted);
      padding: 8px 12px;
      font-size: 12px;
      font-weight: 900;
      cursor: pointer;
    }}
    .btn.primary, .tab.active {{ border-color: var(--brand); background: var(--brand); color: #fff; }}
    .search {{ min-width: 260px; border: 1px solid var(--line); border-radius: 14px; background: var(--soft); padding: 10px 12px; outline: 0; }}
    .kpis {{ display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-top: 18px; }}
    .card {{ border-radius: 18px; box-shadow: 0 14px 44px rgba(18, 31, 54, .07); padding: 16px; overflow: hidden; }}
    .card.good {{ border-color: rgba(31,169,109,.38); background: linear-gradient(180deg, #fff, var(--green-soft)); }}
    .card.warn {{ border-color: rgba(213,146,28,.38); background: linear-gradient(180deg, #fff, var(--amber-soft)); }}
    .card.bad {{ border-color: rgba(220,73,96,.38); background: linear-gradient(180deg, #fff, var(--red-soft)); }}
    .label {{ color: var(--muted); font-size: 11px; font-weight: 950; letter-spacing: .14em; text-transform: uppercase; }}
    .value {{ margin-top: 8px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 28px; font-weight: 950; letter-spacing: -.03em; overflow-wrap: anywhere; }}
    .hint {{ margin-top: 6px; color: var(--muted); font-size: 12px; line-height: 1.45; }}
    .panel {{ margin-top: 16px; border-radius: 22px; box-shadow: 0 16px 52px rgba(18,31,54,.08); overflow: hidden; }}
    .panelHeader {{ display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; padding: 18px 18px 0; }}
    h2 {{ margin: 0; font-size: 18px; letter-spacing: -.01em; }}
    .panelHint {{ margin-top: 4px; color: var(--muted); font-size: 13px; }}
    .tableWrap {{ margin: 16px 18px 18px; max-height: 540px; overflow: auto; border: 1px solid var(--line); border-radius: 18px; background: var(--panel); }}
    table {{ width: 100%; border-collapse: separate; border-spacing: 0; }}
    th {{ position: sticky; top: 0; z-index: 1; background: #f4f7fb; color: var(--muted); font-size: 11px; font-weight: 950; letter-spacing: .12em; text-transform: uppercase; }}
    th, td {{ border-bottom: 1px solid var(--line); padding: 11px 12px; text-align: left; vertical-align: top; }}
    tr:last-child td {{ border-bottom: 0; }}
    .mono {{ font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }}
    .pill {{ display: inline-flex; border: 1px solid var(--line); border-radius: 999px; background: var(--soft); padding: 7px 10px; font-size: 12px; font-weight: 900; }}
    .barRow {{ display: grid; grid-template-columns: minmax(120px, 1fr) 74px; align-items: center; gap: 10px; }}
    .bar {{ height: 10px; border-radius: 999px; background: #e9eef6; overflow: hidden; }}
    .bar i {{ display: block; height: 100%; border-radius: inherit; }}
    .chartGrid {{ display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin: 16px 18px 0; }}
    .chartPanel {{ border: 1px solid var(--line); border-radius: 18px; background: linear-gradient(180deg, #fff, #f8fafc); padding: 14px; }}
    .chartTitle {{ display: flex; align-items: center; justify-content: space-between; gap: 10px; color: var(--ink); font-size: 13px; font-weight: 950; }}
    .chartWrap {{ margin-top: 10px; width: 100%; overflow: hidden; border-radius: 14px; background: #f4f7fb; }}
    .chartSvg {{ display: block; width: 100%; height: 220px; }}
    .axis {{ stroke: #d9e3f1; stroke-width: 1; }}
    .gridLine {{ stroke: #e5edf7; stroke-width: 1; stroke-dasharray: 4 7; }}
    .linePath {{ fill: none; stroke: var(--brand); stroke-width: 4; stroke-linecap: round; stroke-linejoin: round; }}
    .lineFill {{ fill: rgba(168, 102, 45, .13); }}
    .point {{ fill: var(--panel); stroke: var(--brand); stroke-width: 3; }}
    .chartLabel {{ fill: var(--muted); font: 700 11px Inter, ui-sans-serif, system-ui, sans-serif; }}
    .empty {{ margin: 18px; border: 1px dashed var(--line); border-radius: 16px; padding: 28px; color: var(--muted); text-align: center; }}
    @media (max-width: 900px) {{
      .heroTop {{ flex-direction: column; }}
      .kpis {{ grid-template-columns: repeat(2, minmax(0, 1fr)); }}
      .chartGrid {{ grid-template-columns: 1fr; }}
      .stamp {{ min-width: 0; }}
    }}
    @media (max-width: 640px) {{
      .page {{ width: min(100% - 20px, 1380px); margin-top: 12px; }}
      .hero {{ padding: 16px; border-radius: 20px; }}
      .kpis {{ grid-template-columns: 1fr; }}
      .search {{ min-width: 100%; }}
    }}
    @media print {{
      body {{ background: white; }}
      .page {{ width: auto; margin: 0; }}
      .hero, .panel, .card {{ box-shadow: none; }}
      .toolbar, .search {{ display: none; }}
      .tableWrap {{ max-height: none; overflow: visible; }}
    }}
  </style>
</head>
<body>
  <main class="page">
    <section class="hero">
      <div class="heroTop">
        <div>
          <div class="eyebrow" id="eyebrow"></div>
          <h1 id="title"></h1>
          <p class="subtitle" id="subtitle"></p>
        </div>
        <div class="stamp">
          Generado
          <strong id="generatedAt"></strong>
          <div style="margin-top:10px">Artefacto cacheado del nodo</div>
          <button class="btn primary" style="margin-top:12px" type="button" onclick="window.print()">Imprimir / PDF</button>
        </div>
      </div>
      <div class="toolbar">
        <input id="search" class="search" placeholder="Buscar en el reporte..." />
        <div id="tabs" class="toolbar"></div>
      </div>
      <div class="kpis" id="kpis"></div>
    </section>
    <section class="panel" id="chartPanel" hidden>
      <div class="panelHeader">
        <div>
          <h2>Tendencias principales</h2>
          <div class="panelHint">Lectura rápida de métricas por periodo cuando el reporte las incluye.</div>
        </div>
      </div>
      <div class="chartGrid" id="charts"></div>
    </section>
    <div id="sections"></div>
  </main>
  <script>
    const MODEL = {payload};
    const REPORT = MODEL.report || {{}};
    const state = {{ search: "", section: "all" }};
    const titleByKind = {{
      model_backtesting: "Reporte de backtesting",
      data_quality_profile: "Reporte de calidad de datos",
      missing_values: "Reporte de valores faltantes",
      duplicate_analysis: "Reporte de duplicados",
      psi: "Reporte PSI",
      dataset_comparison: "Comparación de datasets",
      report: "Reporte Dagflow"
    }};
    const subtitleByKind = {{
      model_backtesting: "Vista interactiva con métricas, segmentos, periodos y matriz de confusión disponible.",
      data_quality_profile: "Perfil ejecutivo para revisar faltantes, duplicados, cardinalidad, tendencia y estabilidad.",
      missing_values: "Lectura enfocada en concentración de nulos por variable.",
      duplicate_analysis: "Diagnóstico de duplicados y criterio utilizado.",
      psi: "Estabilidad poblacional por variable y periodo.",
      dataset_comparison: "Resumen de diferencias, columnas y registros faltantes entre fuentes.",
      report: "Reporte interactivo generado como artefacto cacheado del nodo."
    }};
    const clean = (value) => value === null || value === undefined || value === "" ? "NULL" : String(value);
    const html = (value) => clean(value).replace(/[&<>"']/g, (char) => ({{ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }}[char]));
    const isObj = (value) => value && typeof value === "object" && !Array.isArray(value);
    const rows = (value) => Array.isArray(value) ? value.filter(isObj) : [];
    const numeric = (value) => {{
      if (typeof value === "number" && Number.isFinite(value)) return value;
      if (typeof value === "string" && value.trim()) {{
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : null;
      }}
      return null;
    }};
    const label = (key) => key.replace(/_/g, " ").replace(/\\b\\w/g, (char) => char.toUpperCase());
    const scalar = (value) => value === null || value === undefined || ["string", "number", "boolean"].includes(typeof value);
    const metricValue = (key, value) => {{
      const number = numeric(value);
      if (number === null) return clean(value);
      if (key.includes("pct") || key.includes("rate")) return (number * 100).toFixed(2) + "%";
      if (Math.abs(number) >= 1000) return Math.round(number).toLocaleString("es-CO");
      return Number.isInteger(number) ? String(number) : number.toFixed(4).replace(/0+$/, "").replace(/\\.$/, "");
    }};
    const tone = (key, value) => {{
      const number = numeric(value);
      if (number === null) return "";
      const lower = key.toLowerCase();
      if (["auc", "precision", "recall", "f1_score", "accuracy"].includes(lower)) return number >= .8 ? "good" : number >= .65 ? "warn" : "bad";
      if (lower === "gini") return number >= .6 ? "good" : number >= .35 ? "warn" : "bad";
      if (lower === "ks") return number >= .45 ? "good" : number >= .25 ? "warn" : "bad";
      if (lower.includes("missing") || lower.includes("duplicate") || lower.includes("psi")) return number === 0 ? "good" : number < .05 ? "warn" : "bad";
      return "";
    }};
    function sectionEntries(value, prefix = "") {{
      if (!isObj(value)) return [];
      const hiddenSections = MODEL.kind === "model_backtesting"
        ? new Set(["summary", "deciles", "deciles_by_segment"])
        : new Set(["summary"]);
      return Object.entries(value)
        .filter(([key]) => !hiddenSections.has(key))
        .map(([key, item]) => ({{ key: prefix ? prefix + "." + key : key, title: label(key), value: item }}));
    }}
    function flattenObject(value) {{
      const hiddenColumns = MODEL.kind === "model_backtesting" ? new Set(["decile", "lift", "gain"]) : new Set();
      return Object.fromEntries(Object.entries(value || {{}}).filter(([key, item]) => scalar(item) && !hiddenColumns.has(key)));
    }}
    function columnsFor(tableRows) {{
      const preferred = ["column", "group", "period", "date", "rows", "missing", "missing_pct", "duplicate_rows", "duplicate_pct", "auc", "gini", "ks", "precision", "recall", "f1_score", "accuracy", "bad_rate"];
      const seen = new Set(tableRows.flatMap((row) => Object.keys(flattenObject(row))));
      return preferred.filter((column) => seen.has(column)).concat(Array.from(seen).filter((column) => !preferred.includes(column)).sort());
    }}
    function matchesSearch(value) {{
      const needle = state.search.trim().toLowerCase();
      if (!needle) return true;
      return JSON.stringify(value ?? "").toLowerCase().includes(needle);
    }}
    function renderTable(tableRows) {{
      const visible = tableRows.map(flattenObject).filter(matchesSearch);
      const cols = columnsFor(visible);
      if (!visible.length || !cols.length) return '<div class="empty">No hay filas para mostrar con el filtro actual.</div>';
      return '<div class="tableWrap"><table><thead><tr>' + cols.map((col) => '<th>' + html(label(col)) + '</th>').join("") + '</tr></thead><tbody>' +
        visible.map((row) => '<tr>' + cols.map((col) => '<td class="mono">' + html(metricValue(col, row[col])) + '</td>').join("") + '</tr>').join("") +
        '</tbody></table></div>';
    }}
    function renderKeyValue(value) {{
      const entries = Object.entries(flattenObject(value)).filter((entry) => matchesSearch({{ [entry[0]]: entry[1] }}));
      if (!entries.length) return '<div class="empty">No hay datos escalares para mostrar.</div>';
      return '<div class="kpis" style="padding:18px;margin-top:0">' + entries.map(([key, item]) =>
        '<div class="card ' + tone(key, item) + '"><div class="label">' + html(label(key)) + '</div><div class="value">' + html(metricValue(key, item)) + '</div></div>'
      ).join("") + '</div>';
    }}
    function renderNested(value) {{
      if (Array.isArray(value)) return renderTable(rows(value));
      if (!isObj(value)) return '<div class="empty">' + html(value) + '</div>';
      const directRows = rows(value.rows || value.columns || value.profile_columns);
      const nested = sectionEntries(value);
      return renderKeyValue(value) + (directRows.length ? renderTable(directRows) : "") + nested.map(renderSection).join("");
    }}
    function renderSection(section) {{
      if (state.section !== "all" && state.section !== section.key) return "";
      if (!matchesSearch(section.value)) return "";
      const content = Array.isArray(section.value)
        ? renderTable(rows(section.value))
        : isObj(section.value)
          ? renderNested(section.value)
          : '<div class="empty">' + html(section.value) + '</div>';
      return '<section class="panel"><div class="panelHeader"><div><h2>' + html(section.title) + '</h2><div class="panelHint mono">' + html(section.key) + '</div></div></div>' + content + '</section>';
    }}
    function renderKpis() {{
      const summary = isObj(REPORT.summary) ? REPORT.summary : {{}};
      const metrics = Object.entries(summary).filter(([, value]) => scalar(value)).slice(0, 8);
      document.getElementById("kpis").innerHTML = metrics.length
        ? metrics.map(([key, value]) => '<div class="card ' + tone(key, value) + '"><div class="label">' + html(label(key)) + '</div><div class="value">' + html(metricValue(key, value)) + '</div></div>').join("")
        : '<div class="empty">Este reporte no incluye resumen ejecutivo.</div>';
    }}
    function chartRowLabel(row, index) {{
      return clean(row.period || row.periodo || row.fecha || row.date || row.group || row.column || index + 1);
    }}
    function renderLineChart(metric, values) {{
      const width = Math.max(720, values.length * 96 + 96);
      const height = 260;
      const pad = {{ left: 58, right: 24, top: 30, bottom: 58 }};
      const nums = values.map((item) => item.value);
      const min = Math.min(...nums, 0);
      const max = Math.max(...nums, 1);
      const span = Math.max(0.0001, max - min);
      const points = values.map((item, index) => {{
        const x = pad.left + (values.length === 1 ? (width - pad.left - pad.right) / 2 : (index / Math.max(1, values.length - 1)) * (width - pad.left - pad.right));
        const y = pad.top + (1 - ((item.value - min) / span)) * (height - pad.top - pad.bottom);
        return {{ ...item, x, y }};
      }});
      const line = points.map((point, index) => (index ? "L " : "M ") + point.x.toFixed(1) + " " + point.y.toFixed(1)).join(" ");
      const area = line + " L " + points[points.length - 1].x.toFixed(1) + " " + (height - pad.bottom) + " L " + points[0].x.toFixed(1) + " " + (height - pad.bottom) + " Z";
      const ticks = Array.from({{ length: 4 }}, (_, index) => max - (index / 3) * span);
      return '<div class="chartWrap"><svg class="chartSvg" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="' + html(label(metric)) + '">' +
        ticks.map((tick) => {{
          const y = pad.top + (1 - ((tick - min) / span)) * (height - pad.top - pad.bottom);
          return '<line class="gridLine" x1="' + pad.left + '" x2="' + (width - pad.right) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '"></line>' +
            '<text class="chartLabel" x="' + (pad.left - 10) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="end">' + html(metricValue(metric, tick)) + '</text>';
        }}).join("") +
        '<line class="axis" x1="' + pad.left + '" x2="' + pad.left + '" y1="' + pad.top + '" y2="' + (height - pad.bottom) + '"></line>' +
        '<line class="axis" x1="' + pad.left + '" x2="' + (width - pad.right) + '" y1="' + (height - pad.bottom) + '" y2="' + (height - pad.bottom) + '"></line>' +
        '<path class="lineFill" d="' + area + '"></path><path class="linePath" d="' + line + '"></path>' +
        points.map((point, index) => {{
          const showLabel = index === 0 || index === points.length - 1 || index % Math.ceil(points.length / 5) === 0;
          return '<circle class="point" cx="' + point.x.toFixed(1) + '" cy="' + point.y.toFixed(1) + '" r="5"><title>' + html(point.label + ": " + metricValue(metric, point.value)) + '</title></circle>' +
            '<text class="chartLabel" x="' + point.x.toFixed(1) + '" y="' + Math.max(16, point.y - 12).toFixed(1) + '" text-anchor="middle">' + html(metricValue(metric, point.value)) + '</text>' +
            (showLabel ? '<text class="chartLabel" x="' + point.x.toFixed(1) + '" y="' + (height - 22) + '" text-anchor="middle">' + html(point.label).slice(0, 14) + '</text>' : '');
        }}).join("") +
        '</svg></div>';
    }}
    function renderCharts() {{
      const sourceRows = rows(REPORT.metrics_by_period).length ? rows(REPORT.metrics_by_period) : rows(REPORT.quality_trend).length ? rows(REPORT.quality_trend) : rows(REPORT.metrics_by_segment);
      const metrics = ["auc", "gini", "ks", "bad_rate", "rows", "missing_pct", "duplicate_pct", "psi_max"].filter((key) => sourceRows.some((row) => numeric(row[key]) !== null));
      if (!sourceRows.length || !metrics.length) return;
      document.getElementById("chartPanel").hidden = false;
      document.getElementById("charts").innerHTML = metrics.slice(0, 4).map((metric) => {{
        const values = sourceRows.map((row, index) => ({{ index, label: chartRowLabel(row, index), value: numeric(row[metric]) }})).filter((item) => item.value !== null);
        if (!values.length) return "";
        return '<div class="chartPanel"><div class="chartTitle"><span>' + html(label(metric)) + '</span><span class="mono">' + html(metricValue(metric, values[values.length - 1].value)) + '</span></div>' + renderLineChart(metric, values) + '</div>';
      }}).join("");
    }}
    function renderTabs(sections) {{
      document.getElementById("tabs").innerHTML =
        '<button type="button" class="tab ' + (state.section === "all" ? "active" : "") + '" data-section="all">Todo</button>' +
        sections.map((section) => '<button type="button" class="tab ' + (state.section === section.key ? "active" : "") + '" data-section="' + html(section.key) + '">' + html(section.title) + '</button>').join("");
      document.querySelectorAll("[data-section]").forEach((button) => button.addEventListener("click", () => {{
        state.section = button.getAttribute("data-section") || "all";
        render();
      }}));
    }}
    function render() {{
      const sections = sectionEntries(REPORT);
      renderTabs(sections);
      renderKpis();
      renderCharts();
      const htmlSections = sections.map(renderSection).join("");
      document.getElementById("sections").innerHTML = htmlSections || '<section class="panel"><div class="empty">No hay secciones para mostrar.</div></section>';
    }}
    document.getElementById("eyebrow").textContent = "Dagflow · " + MODEL.kind.replace(/_/g, " ");
    document.getElementById("title").textContent = titleByKind[MODEL.kind] || titleByKind.report;
    document.getElementById("subtitle").textContent = subtitleByKind[MODEL.kind] || subtitleByKind.report;
    document.getElementById("generatedAt").textContent = MODEL.generated_at;
    document.getElementById("search").addEventListener("input", (event) => {{ state.search = event.target.value || ""; render(); }});
    render();
  </script>
</body>
</html>"""


def render_etl_report_html(report: dict[str, Any], node_type: Any = None, generated_at: str | None = None) -> str:
    return _report_html_document(
        report,
        kind=_report_html_kind(report, node_type),
        generated_at=generated_at or datetime.now().strftime("%Y-%m-%d %H:%M"),
    )


def _write_report_html_artifact(path: Path, report: dict[str, Any], node_type: Any = None) -> str | None:
    html_path = path if path.suffix.lower() in _REPORT_HTML_SUFFIXES else path.with_suffix(".html")
    try:
        html_path.parent.mkdir(parents=True, exist_ok=True)
        html = render_etl_report_html(report, node_type)
        html_path.write_text(html, encoding="utf-8")
    except OSError:
        return None
    return str(html_path) if etl_report_html_is_usable(html_path) else None


def etl_report_html_is_usable(path_value: Any) -> bool:
    try:
        path = Path(str(path_value)).expanduser()
    except (TypeError, ValueError):
        return False
    if path.suffix.lower() not in _REPORT_HTML_SUFFIXES:
        return False
    if not path.exists() or not path.is_file():
        return False
    try:
        head = path.read_text(encoding="utf-8", errors="ignore")[:50_000]
    except OSError:
        return False
    if _GENERIC_REPORT_HTML_MARKER in head:
        return False
    if "Artefacto cacheado del nodo" in head and _DAGFLOW_REPORT_HTML_VERSION not in head:
        return False
    return True


def resolve_existing_etl_report_html(report_path: Any) -> str | None:
    try:
        path = Path(str(report_path)).expanduser()
    except (TypeError, ValueError):
        return None
    candidates: list[Path] = []
    if path.suffix.lower() in _REPORT_HTML_SUFFIXES:
        candidates.append(path)
    else:
        candidates.append(path.with_suffix(".html"))
        candidates.append(path.with_suffix(".htm"))
    seen: set[str] = set()
    for candidate in candidates:
        raw = str(candidate)
        if raw in seen:
            continue
        seen.add(raw)
        if etl_report_html_is_usable(candidate):
            return raw
    if path.suffix.lower() == ".json" and path.exists() and path.is_file():
        try:
            report = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return None
        if isinstance(report, dict):
            return _write_report_html_artifact(path, report)
    return None


def _finish_dataset(ctx: Any, node: Any, lf: Any, config: dict[str, Any]) -> int:
    pl = _polars()
    output_path = _output_path(ctx, node, config)
    _assert_output_parent_writable(output_path)
    _purge_previous_managed_output(ctx, node, config, output_path)
    _assert_output_parent_writable(output_path)
    lf.sink_parquet(output_path)
    _emit_dataset_xcom(ctx, output_path, pl.scan_parquet(output_path))
    _emit(ctx, "cache_reused", False)
    _emit(ctx, "progress", 100)
    ctx.log("system", f"[dagflow] ETL wrote Parquet cache: {output_path}")
    return 0


def materialize_dataframe_cache(
    ctx: Any,
    node: Any,
    frame: Any,
    config: dict[str, Any],
    *,
    source_label: str = "Dataset",
) -> int:
    pl = _polars()
    output_path = _output_path(ctx, node, config)
    _assert_output_parent_writable(output_path)
    _purge_previous_managed_output(ctx, node, config, output_path)
    _assert_output_parent_writable(output_path)
    try:
        frame.write_parquet(output_path, compression="zstd")
    except TypeError:
        frame.write_parquet(output_path)
    _emit_eager_dataset_xcom(ctx, output_path, frame, fallback_lazy=pl.scan_parquet(output_path))
    _emit(ctx, "cache_reused", False)
    _emit(ctx, "progress", 100)
    ctx.log("system", f"[dagflow] {source_label} escribió cache Parquet: {output_path}")
    return 0


def prepare_dataframe_cache_output(ctx: Any, node: Any, config: dict[str, Any]) -> str:
    output_path = _output_path(ctx, node, config)
    _assert_output_parent_writable(output_path)
    _purge_previous_managed_output(ctx, node, config, output_path)
    _assert_output_parent_writable(output_path)
    return output_path


def dataframe_cache_output_path(ctx: Any, node: Any, config: dict[str, Any]) -> str:
    return _output_path(ctx, node, config)


def finalize_dataframe_cache_output(
    ctx: Any,
    output_path: str,
    *,
    schema: dict[str, str],
    row_count: int,
    source_label: str = "Dataset",
    memory_bytes: int | None = None,
) -> int:
    _emit(ctx, "output_path", output_path)
    _emit(ctx, "row_count", int(row_count))
    _emit(ctx, "schema", schema)
    if memory_bytes is not None:
        _emit(ctx, "memory_bytes", int(memory_bytes))
    _emit(ctx, "cache_reused", False)
    _emit(ctx, "progress", 100)
    ctx.log("system", f"[dagflow] {source_label} escribió cache Parquet: {output_path}")
    return 0


def publish_prepared_dataframe_cache_output(
    ctx: Any,
    node: Any,
    config: dict[str, Any],
    *,
    prepared_output_path: str,
    final_output_path: str,
    schema: dict[str, str],
    row_count: int,
    source_label: str = "Dataset",
    memory_bytes: int | None = None,
) -> int:
    _assert_output_parent_writable(final_output_path)
    _purge_previous_managed_output(ctx, node, config, final_output_path)
    _assert_output_parent_writable(final_output_path)
    prepared = Path(prepared_output_path).expanduser()
    final = Path(final_output_path).expanduser()
    final.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.replace(str(prepared), str(final))
    except OSError as exc:
        if getattr(exc, "errno", None) != errno.EXDEV:
            raise
        shutil.move(str(prepared), str(final))
    return finalize_dataframe_cache_output(
        ctx,
        str(final),
        schema=schema,
        row_count=row_count,
        source_label=source_label,
        memory_bytes=memory_bytes,
    )


def _model_scoring_should_use_isolated_runtime(config: dict[str, Any]) -> bool:
    if not model_scoring_runtime.model_scoring_runtime_enabled():
        return False
    model_path = str(config.get("model_path") or "").strip()
    model_format = str(config.get("model_format") or "auto").strip() or "auto"
    return bool(model_path) and model_scoring_runtime.model_scoring_supports_isolation(model_path, model_format)


def _model_scoring_backend_dir() -> Path:
    return Path(__file__).resolve().parents[2]


def _model_scoring_runner_source_text() -> str:
    return embedded_runner_source_text(
        __file__,
        "model_scoring_runner.py",
        marker="def main(",
        label="Model Scoring",
    )


def _model_scoring_result_from_line(line: str) -> dict[str, Any] | None:
    text = line.strip()
    if not text.startswith(MODEL_SCORING_RUNNER_RESULT_PREFIX):
        return None
    payload = text[len(MODEL_SCORING_RUNNER_RESULT_PREFIX):].strip()
    try:
        parsed = json.loads(payload)
    except json.JSONDecodeError:
        return {}
    return parsed if isinstance(parsed, dict) else {}


def _model_scoring_progress_from_line(line: str) -> int | None:
    text = line.strip()
    if not text.startswith(MODEL_SCORING_RUNNER_PROGRESS_PREFIX):
        return None
    payload = text[len(MODEL_SCORING_RUNNER_PROGRESS_PREFIX):].strip()
    try:
        parsed = json.loads(payload)
    except json.JSONDecodeError:
        return None
    try:
        return int(parsed.get("progress"))
    except Exception:
        return None


def _model_scoring_runner_env(backend_dir: Path) -> dict[str, str]:
    env = os.environ.copy()
    existing = env.get("PYTHONPATH", "")
    paths = [str(backend_dir)]
    if existing:
        paths.append(existing)
    env["PYTHONPATH"] = os.pathsep.join(paths)
    env["DAGFLOW_MODEL_SCORING_ISOLATED_RUNNER"] = "1"
    return env


def _finish_model_scoring(ctx: Any, node: Any, config: dict[str, Any]) -> int:
    if _model_scoring_should_use_isolated_runtime(config):
        return _finish_model_scoring_isolated(ctx, node, config)
    return _finish_model_scoring_embedded(ctx, node, config)


def _finish_model_scoring_isolated(ctx: Any, node: Any, config: dict[str, Any]) -> int:
    pl = _polars()
    input_path = _input_path(config)
    model_path = _required_path(config, "model_path")
    output_path = _output_path(ctx, node, config)
    _assert_output_parent_writable(output_path)
    _purge_previous_managed_output(ctx, node, config, output_path)
    _assert_output_parent_writable(output_path)
    runtime = model_scoring_runtime.ensure_model_scoring_runtime(
        workflow_id=getattr(node, "workflow_id", getattr(ctx, "workflow_id", "unknown")),
        node_key=str(getattr(node, "node_key", "model_scoring") or "model_scoring"),
        model_path=model_path,
        model_format=str(config.get("model_format") or "auto"),
        log=ctx.log,
        cancel_event=getattr(ctx, "cancel_event", None),
        timeout=getattr(node, "timeout_seconds", 0) or 0,
    )
    spec = {
        "mode": "score",
        "input_path": input_path,
        "output_path": output_path,
        "model_path": model_path,
        "model_format": str(config.get("model_format") or "auto"),
        "config": {
            "feature_source": config.get("feature_source"),
            "feature_columns": _string_list(config.get("feature_columns") or config.get("columns") or config.get("features")),
            "prediction_column": config.get("prediction_column") or "prediction",
            "proba_column": config.get("proba_column") or config.get("score_column") or "score",
            "score_column": config.get("score_column") or config.get("proba_column") or "score",
            "bucket_column": config.get("bucket_column") or "",
            "append_input": config.get("append_input", True),
            "scoring_mode": config.get("scoring_mode") or "full",
            "batch_size": config.get("batch_size") or 1_000_000,
            "positive_class_index": config.get("positive_class_index") or 1,
            "sklearn_version_policy": config.get("sklearn_version_policy") or "warn",
        },
    }
    result_payload: dict[str, Any] = {}

    def _on_model_scoring_line(stream: str, line: str) -> None:
        nonlocal result_payload
        parsed_result = _model_scoring_result_from_line(line)
        if parsed_result is not None:
            result_payload = parsed_result
            return
        progress = _model_scoring_progress_from_line(line)
        if progress is not None:
            _emit(ctx, "progress", max(0, min(100, progress)))
            return
        ctx.log(stream, line)

    with tempfile.TemporaryDirectory(prefix=".dagflow-model-scoring-run-") as temp_name:
        spec_path = Path(temp_name) / "spec.json"
        spec_path.write_text(json.dumps(spec, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
        runner_path = materialize_embedded_runner(
            __file__,
            "model_scoring_runner.py",
            Path(temp_name),
            marker="def main(",
            label="Model Scoring",
        )
        ctx.log(
            "system",
            f"[dagflow] Model Scoring isolated runtime: {runtime.venv_dir} "
            f"(sklearn={runtime.sklearn_version or 'unpinned'})",
        )
        rc = run_subprocess(
            [runtime.python, str(runner_path), str(spec_path)],
            cwd=Path(temp_name),
            env=_model_scoring_runner_env(Path(temp_name)),
            on_line=_on_model_scoring_line,
            cancel_event=getattr(ctx, "cancel_event", None),
            timeout=getattr(node, "timeout_seconds", 0) or 0,
        )
    if rc != 0:
        raise RuntimeError(f"Model Scoring isolated runner failed with rc={rc}")
    if not output_path or not Path(output_path).exists():
        raise RuntimeError("Model Scoring isolated runner finished without output Parquet.")

    model_payload = result_payload.get("model") if isinstance(result_payload.get("model"), dict) else {}
    _emit_dataset_xcom(ctx, output_path, pl.scan_parquet(output_path))
    _emit(ctx, "cache_reused", False)
    _emit(ctx, "progress", 100)
    _emit(ctx, "model_format", model_payload.get("format") or model_scoring_runtime.infer_model_format(model_path, str(config.get("model_format") or "auto")))
    _emit(ctx, "model_feature_columns", list(model_payload.get("feature_columns") or []))
    _emit(ctx, "model_feature_source", model_payload.get("feature_source") or "artifact")
    output_columns = model_payload.get("output_columns") if isinstance(model_payload.get("output_columns"), dict) else {}
    _emit(ctx, "prediction_column", output_columns.get("prediction") or spec["config"]["prediction_column"])
    _emit(ctx, "score_column", output_columns.get("score") or spec["config"]["proba_column"])
    _emit(ctx, "sklearn_artifact_version", model_payload.get("detected_sklearn_version") or "")
    _emit(ctx, "sklearn_runtime_version", model_payload.get("current_sklearn_version") or "")
    _emit(ctx, "model_scoring_runtime", str(runtime.venv_dir))
    _emit(ctx, "model_scoring_runtime_scope", "node")
    _emit(ctx, "scoring_mode", result_payload.get("scoring_mode") or spec["config"]["scoring_mode"])
    _emit(ctx, "batch_size", int(result_payload.get("batch_size") or spec["config"]["batch_size"] or 1_000_000))
    _emit(ctx, "bucket_column", result_payload.get("bucket_column") or "")
    ctx.log("system", f"[dagflow] ETL model scoring wrote Parquet cache: {output_path}")
    return 0


def _finish_model_scoring_embedded(ctx: Any, node: Any, config: dict[str, Any]) -> int:
    pl = _polars()
    input_path = _input_path(config)
    model_path = _required_path(config, "model_path")
    manual_features = _string_list(config.get("feature_columns") or config.get("columns") or config.get("features"))
    feature_source = str(config.get("feature_source") or ("manual" if manual_features else "auto")).strip().lower()
    scoring_mode = _model_scoring_mode(config)
    configured_bucket_column = str(config.get("bucket_column") or "").strip()
    bucket_column = configured_bucket_column if scoring_mode == "batch" else ""
    append_input = bool(config.get("append_input", True))
    batch_size = max(1_000, min(1_000_000, int(config.get("batch_size") or 1_000_000)))
    source_lf = pl.scan_parquet(input_path)
    schema = source_lf.collect_schema()
    scorer = _load_model_scorer(model_path, str(config.get("model_format") or "auto"), config)
    prediction_column, proba_column = _resolved_model_output_columns(config, scorer)
    inferred_features = scorer.get("feature_names") or []
    features = manual_features if feature_source == "manual" and manual_features else list(inferred_features)
    if not features:
        raise RuntimeError(
            "Model Scoring no pudo inferir variables del artefacto. "
            "Usa un modelo sklearn con feature_names_in_ o activa Override manual y define feature_columns."
        )
    missing = [column for column in features if column not in schema]
    if missing:
        raise RuntimeError(f"etl_model_scoring no encuentra columna(s): {', '.join(missing)}")
    if bucket_column and bucket_column not in schema:
        raise RuntimeError(f"etl_model_scoring no encuentra la columna bucket: {bucket_column}")
    row_count = int(source_lf.select(pl.len().alias("rows")).collect().item())
    _emit(ctx, "model_format", scorer.get("format") or "")
    _emit(ctx, "model_feature_columns", features)
    _emit(ctx, "model_feature_source", "manual" if manual_features and feature_source == "manual" else "artifact")
    _emit(ctx, "prediction_column", prediction_column)
    _emit(ctx, "score_column", proba_column)
    _emit(ctx, "sklearn_artifact_version", scorer.get("detected_sklearn_version") or "")
    _emit(ctx, "sklearn_runtime_version", scorer.get("current_sklearn_version") or "")
    _emit(ctx, "batch_size", batch_size)
    _emit(ctx, "scoring_mode", scoring_mode)
    _emit(ctx, "bucket_column", bucket_column)
    output_path = _output_path(ctx, node, config)
    _assert_output_parent_writable(output_path)
    _purge_previous_managed_output(ctx, node, config, output_path)
    _assert_output_parent_writable(output_path)
    temp_dir = _cache_dir(ctx) / f"{node.node_key}_scoring_parts"
    temp_dir.mkdir(parents=True, exist_ok=True)
    part_paths: list[str] = []
    sklearn_info = _scorer_sklearn_message(scorer)
    if sklearn_info:
        ctx.log("system", sklearn_info)
    ctx.log(
        "system",
        "[dagflow] Model Scoring "
        f"rows={row_count} mode={scoring_mode} "
        f"batch_size={batch_size if scoring_mode == 'batch' else 'all'} features={len(features)} "
        f"feature_source={'manual' if manual_features and feature_source == 'manual' else 'artifact'} "
        f"bucket={bucket_column or '-'} model={Path(model_path).name}",
    )

    def score_batch(batch: Any, completed_rows: int) -> int:
        scored = _score_model_batch(pl, batch, features, scorer, prediction_column, proba_column, append_input)
        part_path = temp_dir / f"part_{len(part_paths):05d}.parquet"
        scored.write_parquet(part_path)
        part_paths.append(str(part_path))
        completed_rows += int(batch.height)
        _emit(ctx, "progress", min(99, int((completed_rows / max(1, row_count)) * 100)))
        return completed_rows

    completed = 0
    if scoring_mode == "full":
        if row_count:
            completed = score_batch(source_lf.collect(engine="streaming"), completed)
    elif bucket_column:
        bucket_values = source_lf.select(pl.col(bucket_column).unique().alias(bucket_column)).collect()[bucket_column].to_list()
        ctx.log("system", f"[dagflow] Model Scoring buckets={len(bucket_values)} column={bucket_column}")
        for bucket_value in bucket_values:
            bucket_lf = source_lf.filter(
                pl.col(bucket_column).is_null() if bucket_value is None else pl.col(bucket_column) == bucket_value
            )
            bucket_count = int(bucket_lf.select(pl.len().alias("rows")).collect().item())
            for offset in range(0, bucket_count, batch_size):
                batch = bucket_lf.slice(offset, batch_size).collect(engine="streaming")
                completed = score_batch(batch, completed)
    else:
        for offset in range(0, row_count, batch_size):
            batch = source_lf.slice(offset, batch_size).collect(engine="streaming")
            completed = score_batch(batch, completed)
    if not part_paths:
        empty = pl.DataFrame({prediction_column: [], **({proba_column: []} if proba_column else {})})
        empty.write_parquet(output_path)
    else:
        pl.scan_parquet(part_paths).sink_parquet(output_path)
        for part_path in part_paths:
            try:
                Path(part_path).unlink(missing_ok=True)
            except Exception:
                pass
        try:
            temp_dir.rmdir()
        except Exception:
            pass
    _emit_dataset_xcom(ctx, output_path, pl.scan_parquet(output_path))
    _emit(ctx, "cache_reused", False)
    _emit(ctx, "progress", 100)
    ctx.log("system", f"[dagflow] ETL model scoring wrote Parquet cache: {output_path}")
    return 0


def _inspect_model_scoring_isolated(
    config: dict[str, Any],
    *,
    workflow_id: int | str,
    node_key: str,
    log: LogFn | None = None,
    cancel_event: Any = None,
    timeout: int | None = None,
) -> dict[str, Any]:
    logger = log or (lambda _stream, _line: None)
    model_path = str(config.get("model_path") or "").strip()
    model_format = str(config.get("model_format") or "auto")
    runtime = model_scoring_runtime.ensure_model_scoring_runtime(
        workflow_id=workflow_id,
        node_key=node_key,
        model_path=model_path,
        model_format=model_format,
        log=logger,
        cancel_event=cancel_event,
        timeout=timeout or 0,
    )
    spec = {
        "mode": "inspect",
        "model_path": model_path,
        "model_format": model_format,
        "config": {
            "feature_source": config.get("feature_source"),
            "feature_columns": _string_list(config.get("feature_columns") or config.get("columns") or config.get("features")),
            "positive_class_index": config.get("positive_class_index") or 1,
            "sklearn_version_policy": config.get("sklearn_version_policy") or "warn",
        },
    }
    result_payload: dict[str, Any] = {}

    def _on_model_scoring_line(stream: str, line: str) -> None:
        nonlocal result_payload
        parsed_result = _model_scoring_result_from_line(line)
        if parsed_result is not None:
            result_payload = parsed_result
            return
        logger(stream, line)

    with tempfile.TemporaryDirectory(prefix=".dagflow-model-scoring-inspect-") as temp_name:
        spec_path = Path(temp_name) / "spec.json"
        spec_path.write_text(json.dumps(spec, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
        runner_path = materialize_embedded_runner(
            __file__,
            "model_scoring_runner.py",
            Path(temp_name),
            marker="def main(",
            label="Model Scoring",
        )
        rc = run_subprocess(
            [runtime.python, str(runner_path), str(spec_path)],
            cwd=Path(temp_name),
            env=_model_scoring_runner_env(Path(temp_name)),
            on_line=_on_model_scoring_line,
            cancel_event=cancel_event,
            timeout=timeout or 0,
        )
    if rc != 0:
        raise RuntimeError(f"Model Scoring isolated inspector failed with rc={rc}")
    model_payload = result_payload.get("model") if isinstance(result_payload.get("model"), dict) else {}
    if not model_payload:
        raise RuntimeError("Model Scoring isolated inspector did not return model metadata.")
    return {
        "format": model_payload.get("format") or model_scoring_runtime.infer_model_format(model_path, model_format),
        "kind": model_payload.get("kind") or "python",
        "feature_names": list(model_payload.get("feature_columns") or []),
        "feature_source": model_payload.get("feature_source") or "artifact",
        "output_columns": dict(model_payload.get("output_columns") or {}),
        "detected_sklearn_version": model_payload.get("detected_sklearn_version") or "",
        "current_sklearn_version": model_payload.get("current_sklearn_version") or "",
        "sklearn_version_policy": model_payload.get("sklearn_version_policy") or str(config.get("sklearn_version_policy") or "warn"),
        "runtime": {
            "isolated": True,
            "scope": "node",
            "path": str(runtime.venv_dir),
            "sklearn_version": runtime.sklearn_version,
            "installed_sklearn_version": model_payload.get("current_sklearn_version") or "",
        },
    }


def _model_scoring_metadata_runtime(
    *,
    config: dict[str, Any],
    model_path: str,
    model_format: str,
    detected_sklearn_version: str,
) -> dict[str, Any]:
    if _model_scoring_should_use_isolated_runtime({**config, "model_path": model_path, "model_format": model_format}):
        return {
            "isolated": True,
            "scope": "metadata",
            "path": "",
            "sklearn_version": detected_sklearn_version,
            "installed_sklearn_version": "",
        }
    return {
        "isolated": False,
        "scope": "process",
        "path": "",
        "sklearn_version": "",
        "installed_sklearn_version": _current_sklearn_version(),
    }


def _model_scoring_metadata_fallback(
    model_path: str,
    model_format: str,
    config: dict[str, Any],
) -> dict[str, Any] | None:
    path = Path(model_path).expanduser()
    if not path.exists():
        return None
    fmt = _infer_model_format(model_path, model_format)
    detected = _detect_sklearn_version_from_bytes(model_path)
    return {
        "format": fmt,
        "kind": "python" if fmt in {"pickle", "joblib"} else fmt,
        "feature_names": [],
        "feature_source": "artifact",
        "output_columns": {},
        "detected_sklearn_version": detected,
        "current_sklearn_version": "",
        "sklearn_version_policy": str(config.get("sklearn_version_policy") or "warn").strip().lower(),
        "runtime": _model_scoring_metadata_runtime(
            config=config,
            model_path=model_path,
            model_format=model_format,
            detected_sklearn_version=detected,
        ),
    }


def _model_scoring_as_metadata_only(
    scorer: dict[str, Any],
    *,
    config: dict[str, Any],
    model_path: str,
    model_format: str,
) -> dict[str, Any]:
    detected = str(scorer.get("detected_sklearn_version") or "").strip()
    if not _model_scoring_should_use_isolated_runtime({**config, "model_path": model_path, "model_format": model_format}):
        return scorer
    return {
        **scorer,
        "current_sklearn_version": "",
        "runtime": _model_scoring_metadata_runtime(
            config=config,
            model_path=model_path,
            model_format=model_format,
            detected_sklearn_version=detected,
        ),
    }


def diagnose_model_scoring(
    config: dict[str, Any],
    input_schema: Optional[dict[str, Any]] = None,
    *,
    workflow_id: int | str | None = None,
    node_key: str | None = None,
    log: LogFn | None = None,
    cancel_event: Any = None,
    timeout: int | None = None,
    metadata_only: bool = False,
) -> dict[str, Any]:
    """Inspect a scoring configuration without materializing predictions."""
    pl = _polars()
    issues: list[dict[str, str]] = []
    warnings_payload: list[dict[str, str]] = []
    model_path = str(config.get("model_path") or "").strip()
    model_format = str(config.get("model_format") or "auto").strip() or "auto"
    manual_features = _string_list(config.get("feature_columns") or config.get("columns") or config.get("features"))
    feature_source = str(config.get("feature_source") or ("manual" if manual_features else "auto")).strip().lower()
    scoring_mode = _model_scoring_mode(config)
    configured_bucket_column = str(config.get("bucket_column") or "").strip()
    bucket_column = configured_bucket_column if scoring_mode == "batch" else ""
    batch_size = max(1_000, min(1_000_000, int(config.get("batch_size") or 1_000_000)))
    dataset_path = str(config.get("input_path") or "").strip()
    dataset_schema: dict[str, str] = {str(key): str(value) for key, value in (input_schema or {}).items()}
    row_count: Optional[int] = None

    scorer: dict[str, Any] | None = None
    if not model_path:
        issues.append(
            {
                "level": "error",
                "title": "Modelo pendiente",
                "detail": "Selecciona un artefacto .pkl, .joblib u otro formato soportado antes de ejecutar scoring.",
            }
        )
    else:
        try:
            if (
                not metadata_only
                and workflow_id is not None
                and node_key
                and _model_scoring_should_use_isolated_runtime({**config, "model_path": model_path, "model_format": model_format})
            ):
                scorer = _inspect_model_scoring_isolated(
                    {**config, "model_path": model_path, "model_format": model_format},
                    workflow_id=workflow_id,
                    node_key=node_key,
                    log=log,
                    cancel_event=cancel_event,
                    timeout=timeout,
                )
            else:
                scorer = _load_model_scorer(model_path, model_format, config)
                if metadata_only:
                    scorer = _model_scoring_as_metadata_only(
                        scorer,
                        config=config,
                        model_path=model_path,
                        model_format=model_format,
                    )
        except Exception as exc:
            fallback = _model_scoring_metadata_fallback(model_path, model_format, config)
            if fallback is not None:
                scorer = fallback
                payload = {
                    "level": "warning" if metadata_only else "error",
                    "title": "Inspección parcial del modelo" if metadata_only else "No se pudo preparar el modelo",
                    "detail": str(exc),
                }
                if metadata_only:
                    warnings_payload.append(payload)
                else:
                    issues.append(payload)
            else:
                issues.append(
                    {
                        "level": "error",
                        "title": "No se pudo abrir el modelo",
                        "detail": str(exc),
                    }
                )

    if not dataset_schema and dataset_path and "{{" not in dataset_path and Path(dataset_path).expanduser().exists():
        suffix = Path(dataset_path).expanduser().suffix.lower()
        try:
            if suffix == ".parquet":
                lf = pl.scan_parquet(str(Path(dataset_path).expanduser()))
                dataset_schema = {name: str(dtype) for name, dtype in lf.collect_schema().items()}
                row_count = int(lf.select(pl.len().alias("rows")).collect().item())
            elif suffix in {".csv", ".txt"}:
                lf = pl.scan_csv(str(Path(dataset_path).expanduser()), **csv_read_options(config))
                dataset_schema = {name: str(dtype) for name, dtype in lf.collect_schema().items()}
                row_count = int(lf.select(pl.len().alias("rows")).collect().item())
        except Exception as exc:
            warnings_payload.append(
                {
                    "level": "warning",
                    "title": "Dataset sin inspección completa",
                    "detail": str(exc),
                }
            )

    inferred_features = list((scorer or {}).get("feature_names") or [])
    features = manual_features if feature_source == "manual" and manual_features else inferred_features
    prediction_column, score_column = _resolved_model_output_columns(config, scorer or {})
    if scorer is not None and not inferred_features and feature_source != "manual":
        issues.append(
            {
                "level": "error",
                "title": "Variables no detectadas",
                "detail": "El artefacto no expone feature_names_in_ ni metadatos equivalentes. Usa Override manual o reexporta el modelo con nombres.",
            }
        )
    if feature_source == "manual" and not manual_features:
        issues.append(
            {
                "level": "error",
                "title": "Variables manuales vacías",
                "detail": "Agrega las columnas en el mismo orden de entrenamiento del modelo.",
            }
        )

    missing = [column for column in features if dataset_schema and column not in dataset_schema]
    extra = [column for column in dataset_schema if features and column not in features]
    if missing:
        issues.append(
            {
                "level": "error",
                "title": "Faltan variables en el dataset",
                "detail": ", ".join(missing[:12]) + ("..." if len(missing) > 12 else ""),
            }
        )
    if extra:
        warnings_payload.append(
            {
                "level": "warning",
                "title": "Columnas extra ignoradas",
                "detail": (
                    f"{len(extra)} columna(s) no están en el contrato del modelo: "
                    + ", ".join(extra[:12])
                    + ("..." if len(extra) > 12 else "")
                ),
            }
        )
    if bucket_column and dataset_schema and bucket_column not in dataset_schema:
        issues.append(
            {
                "level": "error",
                "title": "Bucket inexistente",
                "detail": f"La columna {bucket_column} no aparece en el dataset conectado.",
            }
        )
    if not dataset_schema:
        warnings_payload.append(
            {
                "level": "warning",
                "title": "Dataset sin esquema detectado",
                "detail": "Ejecuta o conecta el nodo anterior para comparar columnas antes de lanzar el millón de filas.",
            }
        )

    detected = str((scorer or {}).get("detected_sklearn_version") or "").strip()
    current = str((scorer or {}).get("current_sklearn_version") or "").strip()
    policy = str(config.get("sklearn_version_policy") or "warn").strip().lower()
    version_match = not detected or not current or detected == current
    if detected and current and detected != current:
        payload = {
            "level": "error" if policy == "strict" else "warning",
            "title": "Versión sklearn diferente",
            "detail": f"Artefacto {detected}, runtime {current}. Para máxima reproducibilidad usa la misma versión de entrenamiento.",
        }
        if policy == "strict":
            issues.append(payload)
        else:
            warnings_payload.append(payload)

    estimated_batches = None
    if row_count is not None:
        estimated_batches = 1 if scoring_mode == "full" else max(1, math.ceil(row_count / max(1, batch_size)))
    ready = not issues
    status = "ready" if ready and not warnings_payload else "warning" if ready else "blocked"
    return {
        "ready": ready,
        "status": status,
        "issues": issues,
        "warnings": warnings_payload,
        "model": {
            "path": model_path,
            "format": (scorer or {}).get("format") or _infer_model_format(model_path, model_format) if model_path else model_format,
            "kind": (scorer or {}).get("kind") or "",
            "feature_columns": features,
            "feature_source": "manual" if feature_source == "manual" and manual_features else "artifact",
            "output_columns": {
                "prediction": prediction_column,
                "score": score_column,
            },
            "detected_sklearn_version": detected,
            "current_sklearn_version": current,
            "sklearn_version_match": version_match,
            "sklearn_version_policy": policy,
            "runtime": (scorer or {}).get("runtime") or {
                "isolated": False,
                "scope": "process",
                "path": "",
                "sklearn_version": "",
                "installed_sklearn_version": current,
            },
        },
        "dataset": {
            "path": dataset_path,
            "columns": list(dataset_schema.keys()),
            "schema": dataset_schema,
            "row_count": row_count,
        },
        "validation": {
            "feature_count": len(features),
            "missing_features": missing,
            "extra_columns": extra[:50],
            "extra_column_count": len(extra),
            "bucket_column": bucket_column,
            "bucket_valid": not bucket_column or not dataset_schema or bucket_column in dataset_schema,
            "scoring_mode": scoring_mode,
            "batch_size": batch_size,
            "estimated_batches": estimated_batches,
        },
    }


def _infer_model_format(model_path: str, requested: str) -> str:
    value = requested.strip().lower().replace("-", "_")
    if value and value != "auto":
        return value
    suffix = Path(model_path).suffix.lower()
    if suffix in {".pkl", ".pickle"}:
        return "pickle"
    if suffix == ".joblib":
        return "joblib"
    if suffix == ".onnx":
        return "onnx"
    if suffix == ".pmml":
        return "pmml"
    if suffix in {".keras", ".h5"}:
        return "keras"
    if suffix in {".pt", ".pth"}:
        return "pytorch"
    if suffix == ".safetensors":
        return "safetensors"
    if suffix in {".json", ".ubj", ".model"}:
        return "xgboost"
    if suffix == ".txt":
        return "lightgbm"
    if suffix == ".cbm":
        return "catboost"
    if Path(model_path).is_dir():
        return "tensorflow_savedmodel"
    return "pickle"


def _current_sklearn_version() -> str:
    try:
        import sklearn  # type: ignore

        return str(getattr(sklearn, "__version__", "") or "")
    except Exception:
        return ""


def _detect_sklearn_version_from_bytes(model_path: str) -> str:
    """Best-effort metadata scan without relying on private sklearn APIs."""
    try:
        raw = Path(model_path).expanduser().read_bytes()
    except OSError:
        return ""
    marker = b"_sklearn_version"
    index = raw.find(marker)
    if index < 0:
        return ""
    window = raw[index : index + 240]
    matches = re.findall(rb"\d+\.\d+(?:\.\d+)?(?:[A-Za-z0-9_.+-]*)?", window)
    if not matches:
        return ""
    return matches[-1].decode("ascii", errors="ignore")


def _load_with_sklearn_warning_capture(loader: Any) -> tuple[Any, str]:
    with warnings.catch_warnings(record=True) as captured:
        warnings.simplefilter("always")
        model = loader()
    version = ""
    for warning in captured:
        message = warning.message
        version = str(getattr(message, "original_sklearn_version", "") or version)
        if not version:
            match = re.search(r"version\s+([0-9][A-Za-z0-9_.+-]*)", str(message))
            if match:
                version = match.group(1)
    return model, version


def _normalise_feature_names(value: Any) -> list[str]:
    if value is None:
        return []
    if hasattr(value, "tolist"):
        value = value.tolist()
    try:
        items = list(value)
    except TypeError:
        return []
    return [str(item).strip() for item in items if str(item).strip()]


def _infer_model_feature_names(scorer: dict[str, Any]) -> list[str]:
    model = scorer.get("model")
    kind = scorer.get("kind")
    candidates: list[Any] = []
    if model is not None:
        candidates.extend(
            [
                getattr(model, "feature_names_in_", None),
                getattr(model, "feature_name_", None),
                getattr(model, "feature_names_", None),
                getattr(model, "feature_names", None),
            ]
        )
        if hasattr(model, "get_booster"):
            try:
                candidates.append(model.get_booster().feature_names)
            except Exception:
                pass
        if kind == "lightgbm" and hasattr(model, "feature_name"):
            try:
                candidates.append(model.feature_name())
            except Exception:
                pass
        if kind == "catboost" and hasattr(model, "feature_names_"):
            candidates.append(getattr(model, "feature_names_", None))
    for candidate in candidates:
        names = _normalise_feature_names(candidate)
        if names:
            return names
    return []


def _artifact_model_output_columns(model: Any) -> dict[str, str]:
    """Return prediction/score names persisted by an artifact, when present."""

    models = [model]
    steps = getattr(model, "steps", None)
    if isinstance(steps, list) and steps:
        final_step = steps[-1]
        if isinstance(final_step, (list, tuple)) and len(final_step) > 1:
            models.append(final_step[1])
    prediction_keys = (
        "prediction_column",
        "prediction_column_",
        "prediction_name",
        "prediction_name_",
        "output_column",
        "output_column_",
    )
    score_keys = (
        "score_column",
        "score_column_",
        "proba_column",
        "proba_column_",
        "probability_column",
        "probability_column_",
    )
    metadata_keys = ("dagflow_metadata_", "dagflow_metadata", "model_metadata_", "metadata_")

    def first_value(source: Any, keys: tuple[str, ...]) -> str:
        for key in keys:
            value = source.get(key) if isinstance(source, dict) else getattr(source, key, None)
            text = str(value or "").strip()
            if text:
                return text
        return ""

    prediction = ""
    score = ""
    for candidate in models:
        prediction = prediction or first_value(candidate, prediction_keys)
        score = score or first_value(candidate, score_keys)
        nested_outputs = candidate.get("output_columns") if isinstance(candidate, dict) else getattr(candidate, "output_columns_", None)
        if not isinstance(nested_outputs, dict) and not isinstance(candidate, dict):
            nested_outputs = getattr(candidate, "output_columns", None)
        if isinstance(nested_outputs, dict):
            prediction = prediction or str(nested_outputs.get("prediction") or "").strip()
            score = score or str(nested_outputs.get("score") or nested_outputs.get("probability") or "").strip()
        for metadata_key in metadata_keys:
            metadata = getattr(candidate, metadata_key, None)
            if not isinstance(metadata, dict):
                continue
            prediction = prediction or first_value(metadata, prediction_keys)
            score = score or first_value(metadata, score_keys)
            nested_metadata_outputs = metadata.get("output_columns")
            if isinstance(nested_metadata_outputs, dict):
                prediction = prediction or str(nested_metadata_outputs.get("prediction") or "").strip()
                score = score or str(
                    nested_metadata_outputs.get("score") or nested_metadata_outputs.get("probability") or ""
                ).strip()
        output_names = getattr(candidate, "output_names_", None)
        if output_names is None:
            output_names = getattr(candidate, "output_names", None)
        names = _normalise_feature_names(output_names)
        if names:
            prediction = prediction or names[0]
            if len(names) > 1:
                score = score or names[1]
    payload = {"prediction": prediction, "score": score}
    return {key: value for key, value in payload.items() if value}


def _resolved_model_output_columns(config: dict[str, Any], scorer: dict[str, Any]) -> tuple[str, str]:
    artifact = scorer.get("output_columns") if isinstance(scorer.get("output_columns"), dict) else {}
    prediction = str(
        artifact.get("prediction") or config.get("prediction_column") or "prediction"
    ).strip() or "prediction"
    score = str(
        artifact.get("score") or config.get("proba_column") or config.get("score_column") or "score"
    ).strip() or "score"
    return prediction, score


def _model_scoring_mode(config: dict[str, Any]) -> str:
    value = str(config.get("scoring_mode") or "full").strip().lower().replace("-", "_")
    return "batch" if value in {"batch", "batches", "batched", "por_lotes"} else "full"


def _scorer_sklearn_message(scorer: dict[str, Any]) -> str:
    detected = str(scorer.get("detected_sklearn_version") or "").strip()
    current = str(scorer.get("current_sklearn_version") or "").strip()
    if not detected or not current:
        return ""
    policy = str(scorer.get("sklearn_version_policy") or "warn").strip().lower()
    if detected == current:
        return f"[dagflow] Model Scoring sklearn_version={current}"
    message = (
        "[dagflow] Model Scoring sklearn version mismatch: "
        f"artifact={detected} runtime={current}. "
        "Para máxima reproducibilidad usa la misma versión con la que se entrenó el PKL."
    )
    if policy == "strict":
        raise RuntimeError(message)
    if policy == "ignore":
        return ""
    return message


def _load_model_scorer(model_path: str, model_format: str, config: dict[str, Any]) -> dict[str, Any]:
    path = str(Path(model_path).expanduser())
    fmt = _infer_model_format(path, model_format)
    detected_sklearn_version = _detect_sklearn_version_from_bytes(path)
    current_sklearn_version = _current_sklearn_version()
    base = {
        "format": fmt,
        "positive_class_index": int(config.get("positive_class_index") or 1),
        "sklearn_version_policy": str(config.get("sklearn_version_policy") or "warn").strip().lower(),
        "detected_sklearn_version": detected_sklearn_version,
        "current_sklearn_version": current_sklearn_version,
    }
    if fmt == "pickle":
        with open(path, "rb") as fh:
            model, warning_version = _load_with_sklearn_warning_capture(lambda: pickle.load(fh))
            detected = warning_version or detected_sklearn_version
            scorer = {**base, "kind": "python", "model": model, "detected_sklearn_version": detected}
            return {
                **scorer,
                "feature_names": _infer_model_feature_names(scorer),
                "output_columns": _artifact_model_output_columns(model),
            }
    if fmt == "joblib":
        try:
            import joblib  # type: ignore
        except ImportError as exc:
            raise RuntimeError("Model Scoring requiere joblib para archivos .joblib.") from exc
        model, warning_version = _load_with_sklearn_warning_capture(lambda: joblib.load(path))
        detected = warning_version or detected_sklearn_version
        scorer = {**base, "kind": "python", "model": model, "detected_sklearn_version": detected}
        return {
            **scorer,
            "feature_names": _infer_model_feature_names(scorer),
            "output_columns": _artifact_model_output_columns(model),
        }
    if fmt == "xgboost":
        try:
            import xgboost as xgb  # type: ignore
        except ImportError as exc:
            raise RuntimeError("Model Scoring requiere xgboost para archivos .json/.ubj/.model.") from exc
        model = xgb.Booster()
        model.load_model(path)
        scorer = {**base, "kind": "xgboost", "model": model}
        return {**scorer, "feature_names": _infer_model_feature_names(scorer)}
    if fmt == "lightgbm":
        try:
            import lightgbm as lgb  # type: ignore
        except ImportError as exc:
            raise RuntimeError("Model Scoring requiere lightgbm para archivos .txt de LightGBM.") from exc
        scorer = {**base, "kind": "lightgbm", "model": lgb.Booster(model_file=path)}
        return {**scorer, "feature_names": _infer_model_feature_names(scorer)}
    if fmt == "catboost":
        try:
            from catboost import CatBoost  # type: ignore
        except ImportError as exc:
            raise RuntimeError("Model Scoring requiere catboost para archivos .cbm.") from exc
        model = CatBoost()
        model.load_model(path)
        scorer = {**base, "kind": "catboost", "model": model}
        return {**scorer, "feature_names": _infer_model_feature_names(scorer)}
    if fmt == "onnx":
        try:
            import onnxruntime as ort  # type: ignore
        except ImportError as exc:
            raise RuntimeError("Model Scoring requiere onnxruntime para archivos .onnx.") from exc
        session = ort.InferenceSession(path, providers=["CPUExecutionProvider"])
        return {**base, "kind": "onnx", "model": session}
    if fmt in {"keras", "tensorflow", "tensorflow_savedmodel", "savedmodel"}:
        try:
            import tensorflow as tf  # type: ignore
        except ImportError as exc:
            raise RuntimeError("Model Scoring requiere tensorflow para modelos Keras/SavedModel.") from exc
        return {**base, "kind": "keras", "model": tf.keras.models.load_model(path)}
    if fmt in {"pytorch", "torchscript"}:
        try:
            import torch  # type: ignore
        except ImportError as exc:
            raise RuntimeError("Model Scoring requiere torch para archivos .pt/.pth.") from exc
        map_location = str(config.get("map_location") or "cpu")
        if fmt == "torchscript" or bool(config.get("torchscript")):
            model = torch.jit.load(path, map_location=map_location)
        else:
            model = torch.load(path, map_location=map_location)
        if hasattr(model, "eval"):
            model.eval()
        return {**base, "kind": "pytorch", "model": model}
    if fmt == "pmml":
        raise RuntimeError("Model Scoring acepta .pmml, pero requiere agregar un runtime PMML corporativo antes de ejecutarlo.")
    if fmt == "safetensors":
        raise RuntimeError("Model Scoring acepta .safetensors como artefacto, pero necesita la arquitectura del modelo para ejecutarlo.")
    raise RuntimeError(f"Formato de modelo no soportado por Model Scoring: {fmt}")


def _as_probability_vector(raw: Any, positive_class_index: int = 1) -> Optional[list[float]]:
    try:
        import numpy as np  # type: ignore
    except ImportError:
        np = None  # type: ignore
    arr = np.asarray(raw) if np is not None else raw
    shape = getattr(arr, "shape", ())
    if len(shape) == 0:
        return [float(arr)]
    if len(shape) == 1:
        return [float(value) for value in arr.tolist()]
    index = min(max(0, positive_class_index), shape[1] - 1)
    return [float(value) for value in arr[:, index].tolist()]


def _score_model_batch(
    pl: Any,
    batch: Any,
    features: list[str],
    scorer: dict[str, Any],
    prediction_column: str,
    proba_column: str,
    append_input: bool,
) -> Any:
    try:
        import numpy as np  # type: ignore
    except ImportError as exc:
        raise RuntimeError("Model Scoring requiere numpy para ejecutar predicciones.") from exc
    feature_df = batch.select(features)
    matrix = feature_df.to_numpy()
    kind = scorer["kind"]
    model = scorer["model"]
    positive_class_index = int(scorer.get("positive_class_index") or 1)
    predictions: list[Any] | None = None
    probabilities: list[float] | None = None
    pandas_features = None

    if kind == "python":
        try:
            pandas_features = feature_df.to_pandas()
            model_input = pandas_features
        except ModuleNotFoundError:
            model_input = matrix
        with warnings.catch_warnings():
            warnings.filterwarnings("ignore", message="X does not have valid feature names.*")
            if hasattr(model, "predict"):
                predictions = list(model.predict(model_input))
            if hasattr(model, "predict_proba"):
                probabilities = _as_probability_vector(model.predict_proba(model_input), positive_class_index)
            elif hasattr(model, "decision_function"):
                probabilities = _as_probability_vector(model.decision_function(model_input), 0)
    elif kind == "xgboost":
        import xgboost as xgb  # type: ignore

        probabilities = _as_probability_vector(model.predict(xgb.DMatrix(matrix)), 0)
    elif kind == "lightgbm":
        probabilities = _as_probability_vector(model.predict(matrix), positive_class_index)
    elif kind == "catboost":
        if hasattr(model, "predict"):
            predictions = list(model.predict(matrix))
        if hasattr(model, "predict_proba"):
            probabilities = _as_probability_vector(model.predict_proba(matrix), positive_class_index)
    elif kind == "onnx":
        input_name = model.get_inputs()[0].name
        outputs = model.run(None, {input_name: matrix.astype(np.float32)})
        if outputs:
            probabilities = _as_probability_vector(outputs[-1], positive_class_index)
            predictions = _as_probability_vector(outputs[0], 0)
    elif kind == "keras":
        probabilities = _as_probability_vector(model.predict(matrix, verbose=0), positive_class_index)
    elif kind == "pytorch":
        import torch  # type: ignore

        with torch.no_grad():
            output = model(torch.tensor(matrix, dtype=torch.float32))
        probabilities = _as_probability_vector(output.detach().cpu().numpy(), positive_class_index)

    if predictions is None and probabilities is not None:
        predictions = [int(value >= 0.5) for value in probabilities]
    if predictions is None:
        raise RuntimeError("El modelo no produjo predicciones. Revisa formato, columnas y librerías instaladas.")
    if append_input:
        out = batch
        columns = [pl.Series(prediction_column, predictions)]
    else:
        out = pl.DataFrame({prediction_column: predictions})
        columns = []
    if proba_column and probabilities is not None and proba_column != prediction_column:
        columns.append(pl.Series(proba_column, probabilities))
    return out.with_columns(columns)


def _emit_dataset_xcom(ctx: Any, output_path: str, lf: Any) -> None:
    schema = {name: str(dtype) for name, dtype in lf.collect_schema().items()}
    row_count = lf.select(_polars().len().alias("rows")).collect().item()
    _emit(ctx, "output_path", output_path)
    _emit(ctx, "row_count", row_count)
    _emit(ctx, "schema", schema)


def _emit_eager_dataset_xcom(ctx: Any, output_path: str, frame: Any, *, fallback_lazy: Any) -> None:
    try:
        schema = {name: str(dtype) for name, dtype in frame.schema.items()}
        row_count = int(frame.height)
        memory_bytes = int(frame.estimated_size()) if hasattr(frame, "estimated_size") else None
    except Exception:
        _emit_dataset_xcom(ctx, output_path, fallback_lazy)
        return
    _emit(ctx, "output_path", output_path)
    _emit(ctx, "row_count", row_count)
    _emit(ctx, "schema", schema)
    if memory_bytes is not None:
        _emit(ctx, "memory_bytes", memory_bytes)


def _emit_file_xcom(ctx: Any, output_path: str, *, frame: Any | None = None) -> None:
    _emit(ctx, "output_path", output_path)
    if frame is None:
        return
    try:
        _emit(ctx, "row_count", int(frame.height))
        _emit(ctx, "schema", {name: str(dtype) for name, dtype in frame.schema.items()})
        if hasattr(frame, "estimated_size"):
            _emit(ctx, "memory_bytes", int(frame.estimated_size()))
    except Exception:
        return


def _emit(ctx: Any, key: str, value: Any) -> None:
    ctx.log("stdout", "::dagflow:xcom " + json.dumps({"key": key, "value": value}, ensure_ascii=False))


def _stable_hash(value: Any) -> str:
    raw = json.dumps(value or {}, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def etl_config_hash(config: Optional[dict[str, Any]], node_type: Any = None) -> str:
    clean = dict(config or {})
    clean.pop(ETL_CONFIG_HASH_KEY, None)
    return _stable_hash(_cache_hash_payload(clean, node_type=node_type))


def _path_fingerprint(path_value: Any) -> dict[str, Any]:
    raw = str(path_value or "").strip()
    if not raw or "{{" in raw or "}}" in raw:
        return {"path": raw}
    path = Path(raw).expanduser()
    try:
        stat = path.stat()
    except OSError:
        return {"path": str(path)}
    return {
        "path": str(path),
        "size": stat.st_size,
        "mtime_ns": stat.st_mtime_ns,
    }


def _cache_hash_payload(config: dict[str, Any], *, node_type: Any = None) -> dict[str, Any]:
    payload = {key: value for key, value in (config or {}).items() if key != "output_path"}
    payload["_engine_version"] = ETL_ENGINE_VERSION
    effective_type = node_type_value(node_type) if node_type is not None else ""
    node_version = ETL_NODE_ENGINE_VERSIONS.get(effective_type)
    if node_version:
        payload["_node_engine_version"] = node_version
    fingerprints: dict[str, Any] = {}
    for key in (
        "path",
        "input_path",
        "left_path",
        "right_path",
        "expected_path",
        "actual_path",
        "model_path",
    ):
        if key in payload:
            fingerprints[key] = _path_fingerprint(payload.get(key))
    if fingerprints:
        payload["_source_fingerprints"] = fingerprints
    return payload


def _string_list(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, str):
        return [part.strip() for part in value.replace("\n", ",").split(",") if part.strip()]
    if isinstance(value, Iterable):
        return [str(item).strip() for item in value if str(item).strip()]
    return [str(value).strip()]


def _bool_list(value: Any, default: bool) -> Any:
    if isinstance(value, list):
        return [bool(item) for item in value]
    if value in (None, ""):
        return default
    return bool(value)


def _mapping(value: Any) -> dict[str, str]:
    if isinstance(value, dict):
        return {str(k): str(v) for k, v in value.items() if str(k).strip() and str(v).strip()}
    if isinstance(value, list):
        out = {}
        for item in value:
            if isinstance(item, dict) and item.get("from") and item.get("to"):
                out[str(item["from"])] = str(item["to"])
        return out
    return {}


def _delimiter(value: Any) -> str:
    raw = str(value or ",")
    if raw == "\\t":
        return "\t"
    return (raw or ",")[0]


def _parse_literal(value: Any) -> Any:
    if not isinstance(value, str):
        return value
    raw = value.strip()
    if raw == "":
        return value
    lower = raw.lower()
    if lower == "true":
        return True
    if lower == "false":
        return False
    if lower in {"null", "none"}:
        return None
    try:
        if raw.isdigit() or (raw.startswith("-") and raw[1:].isdigit()):
            return int(raw)
        return float(raw)
    except ValueError:
        return value


def _dtype_name(dtype: Any) -> str:
    return str(dtype or "").lower()


def _is_string_dtype(dtype: Any) -> bool:
    return "string" in _dtype_name(dtype) or "str" == _dtype_name(dtype)


def _is_integer_dtype(dtype: Any) -> bool:
    name = _dtype_name(dtype)
    return any(token in name for token in ("int8", "int16", "int32", "int64", "uint8", "uint16", "uint32", "uint64"))


def _is_float_dtype(dtype: Any) -> bool:
    name = _dtype_name(dtype)
    return any(token in name for token in ("float", "decimal", "double"))


def _is_boolean_dtype(dtype: Any) -> bool:
    return "bool" in _dtype_name(dtype)


def _is_date_dtype(dtype: Any) -> bool:
    return _dtype_name(dtype) == "date"


def _is_datetime_dtype(dtype: Any) -> bool:
    return "datetime" in _dtype_name(dtype)


def _normalize_number_text(value: str) -> str:
    text = (
        str(value)
        .strip()
        .replace("\u00a0", " ")
        .replace("\u202f", " ")
        .replace("\u2007", " ")
        .replace("\u2212", "-")
        .replace("_", "")
    )
    if not text:
        return ""

    negative_parentheses = bool(re.match(r"^\s*\(.*\)\s*$", text))
    raw = text[1:-1] if negative_parentheses else text
    cleaned = re.sub(r"[^0-9,\.\-\+]", "", raw)
    if not cleaned:
        return ""

    negative = negative_parentheses or cleaned.strip().startswith("-")
    positive = cleaned.strip().startswith("+")
    unsigned = re.sub(r"[+-]", "", cleaned)
    if not unsigned or not any(ch.isdigit() for ch in unsigned):
        return ""

    sign = "-" if negative else "+" if positive else ""

    def normalize_single_separator(number: str, separator: str) -> str:
        parts = number.split(separator)
        if len(parts) == 1:
            return number
        if any(part == "" or not part.isdigit() for part in parts):
            return number.replace(separator, "")
        last = parts[-1]
        first = parts[0]
        if len(parts) > 2:
            if len(last) in {1, 2}:
                return f"{''.join(parts[:-1])}.{last}"
            if all(len(part) == 3 for part in parts[1:]):
                return "".join(parts)
            return f"{''.join(parts[:-1])}.{last}"
        if len(last) in {1, 2}:
            return f"{first}.{last}"
        if len(last) == 3 and first != "0" and 1 <= len(first) <= 3:
            return f"{first}{last}"
        return f"{first}.{last}"

    last_dot = unsigned.rfind(".")
    last_comma = unsigned.rfind(",")
    if last_dot >= 0 and last_comma >= 0:
        decimal_separator = "." if last_dot > last_comma else ","
        thousands_separator = "," if decimal_separator == "." else "."
        normalized = unsigned.replace(thousands_separator, "").replace(decimal_separator, ".")
    elif last_dot >= 0:
        normalized = normalize_single_separator(unsigned, ".")
    elif last_comma >= 0:
        normalized = normalize_single_separator(unsigned, ",")
    else:
        normalized = unsigned

    normalized = re.sub(r"[^0-9.]", "", normalized)
    if normalized.count(".") > 1:
        parts = normalized.split(".")
        normalized = f"{''.join(parts[:-1])}.{parts[-1]}"
    if not normalized or normalized == ".":
        return ""
    return f"{sign}{normalized}"


def _coerce_filter_value(raw_value: Any, dtype: Any, column: str) -> Any:
    if raw_value is None:
        return None
    if dtype is None:
        return _parse_literal(raw_value)
    if _is_string_dtype(dtype):
        return str(raw_value)
    if _is_boolean_dtype(dtype):
        if isinstance(raw_value, bool):
            return raw_value
        raw = str(raw_value).strip().lower()
        if raw in {"true", "1", "yes", "y", "si", "sí"}:
            return True
        if raw in {"false", "0", "no", "n"}:
            return False
        raise RuntimeError(f"El filtro de '{column}' espera un valor booleano: true/false, 1/0 o si/no.")
    if _is_integer_dtype(dtype) or _is_float_dtype(dtype):
        if isinstance(raw_value, (int, float)) and not isinstance(raw_value, bool):
            numeric = float(raw_value)
        else:
            raw = _normalize_number_text(str(raw_value))
            try:
                numeric = float(raw)
            except ValueError as exc:
                raise RuntimeError(
                    f"El filtro de '{column}' espera un numero porque la columna es {dtype}. "
                    "Usa un valor numerico o cambia el tipo de la columna antes de filtrar."
                ) from exc
        if _is_integer_dtype(dtype):
            if not numeric.is_integer():
                raise RuntimeError(
                    f"El filtro de '{column}' espera un entero porque la columna es {dtype}. "
                    "Usa un entero o castea la columna a Float antes de filtrar."
                )
            return int(numeric)
        return numeric
    if _is_date_dtype(dtype):
        parsed_date = _parse_date_value(raw_value)
        if parsed_date is None:
            raise RuntimeError(
                f"El filtro de '{column}' espera una fecha porque la columna es {dtype}. "
                "Usa formatos como 2026-06-01 o 01/06/2026."
            )
        return parsed_date
    if _is_datetime_dtype(dtype):
        parsed_datetime = _parse_datetime_value(raw_value)
        if parsed_datetime is None:
            raise RuntimeError(
                f"El filtro de '{column}' espera fecha/hora porque la columna es {dtype}. "
                "Usa formatos como 2026-06-01 13:45:00 o 01/06/2026 13:45:00."
            )
        return parsed_datetime
    return _parse_literal(raw_value)


def _filter_literal(pl: Any, value: Any, dtype: Any) -> Any:
    if dtype is None:
        return value
    return pl.lit(value).cast(dtype)


def _filter_expr(pl: Any, config: dict[str, Any], schema: Any = None) -> Any:
    filters = config.get("filters")
    if not isinstance(filters, list) or not filters:
        raise RuntimeError("etl_filter_rows requires config.filters")
    exprs = []
    for item in filters:
        if not isinstance(item, dict):
            continue
        column = str(item.get("column") or "").strip()
        op = str(item.get("op") or item.get("operator") or "==").strip().lower()
        if not column:
            continue
        dtype = schema.get(column) if schema is not None and hasattr(schema, "get") else None
        exprs.append(_single_filter_expr(pl, column, op, item.get("value"), dtype, item))
    if not exprs:
        raise RuntimeError("etl_filter_rows has no valid filters")
    joiner = str(config.get("combine") or "and").lower()
    expr = exprs[0]
    for item in exprs[1:]:
        expr = (expr | item) if joiner == "or" else (expr & item)
    return expr


def _single_filter_expr(pl: Any, column: str, op: str, raw_value: Any, dtype: Any, item: dict[str, Any]) -> Any:
    col = pl.col(column)
    if op == "contains":
        return col.cast(pl.String).str.contains(str(raw_value or ""), literal=True)
    if op == "is_null":
        return col.is_null()
    if op == "is_not_null":
        return col.is_not_null()
    if op == "in":
        return _filter_in_expr(pl, column, raw_value, dtype, item)
    if op not in {"=", "==", "eq", "!=", "<>", "ne", ">", "gt", ">=", "gte", "<", "lt", "<=", "lte"}:
        raise RuntimeError(f"Unsupported filter operator: {op}")

    mode = _filter_mode(dtype, raw_value, op, item)
    if mode == "numeric":
        value = _parse_number_value(raw_value)
        if value is None:
            raise RuntimeError(
                f"El filtro de '{column}' espera un numero y no pudo interpretar '{raw_value}'. "
                "Dagflow acepta moneda, separadores de miles y decimales."
            )
        left = _clean_number_float_expr(pl, column, strict=False)
        return _apply_filter_operator(left, op, pl.lit(value), value)
    if mode == "date":
        value = _parse_date_value(raw_value)
        if value is None:
            raise RuntimeError(f"El filtro de '{column}' no pudo interpretar '{raw_value}' como fecha.")
        left = _clean_date_expr(pl, column) if _is_string_dtype(dtype) else col.cast(pl.Date, strict=False)
        return _apply_filter_operator(left, op, pl.lit(value), value)
    if mode == "datetime":
        value = _parse_datetime_value(raw_value)
        if value is None:
            raise RuntimeError(f"El filtro de '{column}' no pudo interpretar '{raw_value}' como fecha/hora.")
        left = _clean_datetime_expr(pl, column) if _is_string_dtype(dtype) else col.cast(pl.Datetime, strict=False)
        return _apply_filter_operator(left, op, pl.lit(value), value)

    value = _coerce_filter_value(raw_value, dtype, column)
    literal = _filter_literal(pl, value, dtype)
    return _apply_filter_operator(col, op, literal, value)


def _apply_filter_operator(left: Any, op: str, literal: Any, value: Any) -> Any:
    if op in {"=", "==", "eq"}:
        return left.is_null() if value is None else left == literal
    if op in {"!=", "<>", "ne"}:
        return left.is_not_null() if value is None else left != literal
    if op in {">", "gt"}:
        return left > literal
    if op in {">=", "gte"}:
        return left >= literal
    if op in {"<", "lt"}:
        return left < literal
    if op in {"<=", "lte"}:
        return left <= literal
    raise RuntimeError(f"Unsupported filter operator: {op}")


def _filter_in_expr(pl: Any, column: str, raw_value: Any, dtype: Any, item: dict[str, Any]) -> Any:
    raw_items = raw_value if isinstance(raw_value, list) else _string_list(raw_value)
    if not raw_items:
        return pl.lit(False)
    mode = _filter_mode(dtype, raw_items, "in", item)
    if mode == "numeric":
        values = [_parse_number_value(raw_item) for raw_item in raw_items]
        if any(value is None for value in values):
            raise RuntimeError(f"El filtro de '{column}' contiene valores que no son numericos.")
        return _clean_number_float_expr(pl, column, strict=False).is_in(values)
    if mode == "date":
        values = [_parse_date_value(raw_item) for raw_item in raw_items]
        if any(value is None for value in values):
            raise RuntimeError(f"El filtro de '{column}' contiene valores que no son fechas.")
        left = _clean_date_expr(pl, column) if _is_string_dtype(dtype) else pl.col(column).cast(pl.Date, strict=False)
        return left.is_in(values)
    if mode == "datetime":
        values = [_parse_datetime_value(raw_item) for raw_item in raw_items]
        if any(value is None for value in values):
            raise RuntimeError(f"El filtro de '{column}' contiene valores que no son fecha/hora.")
        left = _clean_datetime_expr(pl, column) if _is_string_dtype(dtype) else pl.col(column).cast(pl.Datetime, strict=False)
        return left.is_in(values)
    return pl.col(column).is_in([_coerce_filter_value(raw_item, dtype, column) for raw_item in raw_items])


def _filter_mode(dtype: Any, raw_value: Any, op: str, item: dict[str, Any]) -> str:
    hint = str(
        item.get("value_type")
        or item.get("valueType")
        or item.get("cast_as")
        or item.get("castAs")
        or ""
    ).strip().lower()
    if hint in {"number", "numeric", "float", "float64", "double", "decimal", "money", "currency", "moneda", "monto"}:
        return "numeric"
    if hint in {"date", "fecha"}:
        return "date"
    if hint in {"datetime", "timestamp", "fecha_hora"}:
        return "datetime"
    if _is_integer_dtype(dtype) or _is_float_dtype(dtype):
        return "numeric"
    if _is_date_dtype(dtype):
        return "date"
    if _is_datetime_dtype(dtype):
        return "datetime"
    if not _is_string_dtype(dtype):
        return "native"
    values = raw_value if isinstance(raw_value, list) else [raw_value]
    if values and all(_looks_like_date_value(value) for value in values):
        return "datetime" if any(_looks_like_datetime_value(value) for value in values) else "date"
    if op in {"in", ">", "gt", ">=", "gte", "<", "lt", "<=", "lte", "=", "==", "eq", "!=", "<>", "ne"}:
        if values and all(_parse_number_value(value) is not None for value in values):
            return "numeric"
    return "native"


def _parse_number_value(raw_value: Any) -> Optional[float]:
    if raw_value is None or isinstance(raw_value, bool):
        return None
    if isinstance(raw_value, (int, float)):
        return float(raw_value)
    raw = _normalize_number_text(str(raw_value))
    if raw in {"", "+", "-", ".", "+.", "-."}:
        return None
    try:
        return float(raw)
    except ValueError:
        return None


def _looks_like_date_value(raw_value: Any) -> bool:
    if isinstance(raw_value, (date, datetime)):
        return True
    raw = str(raw_value or "").strip()
    return bool(raw) and any(separator in raw for separator in ("-", "/", ".", "T")) and _parse_date_value(raw) is not None


def _looks_like_datetime_value(raw_value: Any) -> bool:
    if isinstance(raw_value, datetime):
        return True
    raw = str(raw_value or "").strip()
    return bool(raw) and (":" in raw or "T" in raw) and _parse_datetime_value(raw) is not None


def _parse_date_value(raw_value: Any) -> Optional[date]:
    if isinstance(raw_value, datetime):
        return raw_value.date()
    if isinstance(raw_value, date):
        return raw_value
    raw = (
        str(raw_value or "")
        .strip()
        .replace("\u00a0", " ")
        .replace("\u202f", " ")
        .replace("\u2007", " ")
    )
    if not raw:
        return None
    raw = re.sub(r"\s+", " ", raw)
    for fmt in _DATE_FORMATS:
        try:
            return datetime.strptime(raw, fmt).date()
        except ValueError:
            continue
    parsed_datetime = _parse_datetime_value(raw)
    return parsed_datetime.date() if parsed_datetime else None


def _parse_datetime_value(raw_value: Any) -> Optional[datetime]:
    if isinstance(raw_value, datetime):
        return raw_value
    if isinstance(raw_value, date):
        return datetime.combine(raw_value, datetime.min.time())
    raw = (
        str(raw_value or "")
        .strip()
        .replace("\u00a0", " ")
        .replace("\u202f", " ")
        .replace("\u2007", " ")
    )
    if not raw:
        return None
    raw = re.sub(r"\s+", " ", raw)
    normalized = raw.removesuffix("Z")
    try:
        return datetime.fromisoformat(normalized)
    except ValueError:
        pass
    for fmt in _DATETIME_FORMATS:
        try:
            return datetime.strptime(raw, fmt)
        except ValueError:
            continue
    for fmt in _DATE_FORMATS:
        try:
            return datetime.combine(datetime.strptime(raw, fmt).date(), datetime.min.time())
        except ValueError:
            continue
    return None


def _cast_types(pl: Any, lf: Any, config: dict[str, Any]) -> Any:
    mapping = _mapping(config.get("types") or config.get("columns"))
    exprs = []
    strict = bool(config.get("strict", False))
    for column, dtype_name in mapping.items():
        attr = _TYPE_MAP.get(dtype_name.lower(), dtype_name)
        dtype = getattr(pl, attr, None)
        if dtype is None:
            raise RuntimeError(f"Tipo de dato ETL no soportado: {dtype_name}")
        exprs.append(_smart_cast_expr(pl, column, dtype, strict).alias(column))
    return lf.with_columns(exprs)


def _smart_cast_expr(pl: Any, column: str, dtype: Any, strict: bool) -> Any:
    if _is_integer_dtype(dtype):
        return _clean_number_float_expr(pl, column, strict=strict).round(0).cast(dtype, strict=strict)
    if _is_float_dtype(dtype):
        return _clean_number_float_expr(pl, column, strict=strict).cast(dtype, strict=strict)
    if _is_boolean_dtype(dtype):
        return _clean_bool_expr(pl, column).cast(dtype, strict=strict)
    name = _dtype_name(dtype)
    if name == "date":
        return _clean_date_expr(pl, column)
    if "datetime" in name:
        return _clean_datetime_expr(pl, column)
    return pl.col(column).cast(dtype, strict=strict)


def _clean_number_expr(pl: Any, column: str) -> Any:
    text = (
        pl.col(column)
        .cast(pl.String)
        .str.strip_chars()
        .str.replace_all(r"[\u00a0\u202f\u2007_]", "")
    )
    cleaned = text.str.replace_all(r"[^0-9,\.\-\+]", "")
    accounting_negative = text.str.contains(r"^\s*\(.*\)\s*$")
    cleaned = (
        pl.when(accounting_negative & ~cleaned.str.starts_with("-") & ~cleaned.str.starts_with("+"))
        .then(pl.lit("-") + cleaned)
        .otherwise(cleaned)
    )
    european_decimal = cleaned.str.contains(r"^[+-]?\d{1,3}(\.\d{3})+,\d+$")
    european_integer = cleaned.str.contains(r"^[+-]?\d{1,3}(\.\d{3})+$")
    us_grouped = cleaned.str.contains(r"^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$")
    comma_decimal = cleaned.str.contains(r"^[+-]?\d+,\d+$")
    return (
        pl.when(european_decimal)
        .then(cleaned.str.replace_all(r"\.", "").str.replace_all(",", "."))
        .when(european_integer)
        .then(cleaned.str.replace_all(r"\.", ""))
        .when(us_grouped)
        .then(cleaned.str.replace_all(",", ""))
        .when(comma_decimal)
        .then(cleaned.str.replace_all(",", "."))
        .otherwise(cleaned.str.replace_all(",", ""))
    )


def _clean_number_float_expr(pl: Any, column: str, *, strict: bool) -> Any:
    normalized = _clean_number_expr(pl, column).cast(pl.Float64, strict=False)
    python_fallback = pl.col(column).map_elements(_parse_number_value, return_dtype=pl.Float64)
    parsed = pl.coalesce([normalized, python_fallback])
    return parsed.cast(pl.Float64, strict=strict)


def _clean_bool_expr(pl: Any, column: str) -> Any:
    text = pl.col(column).cast(pl.String).str.strip_chars().str.to_lowercase()
    return (
        pl.when(text.is_in(["true", "1", "yes", "y", "si", "sí", "s"]))
        .then(pl.lit(True))
        .when(text.is_in(["false", "0", "no", "n"]))
        .then(pl.lit(False))
        .otherwise(None)
    )


def _clean_date_expr(pl: Any, column: str) -> Any:
    text = (
        pl.col(column)
        .cast(pl.String)
        .str.strip_chars()
        .str.replace_all(r"[\u00a0\u202f\u2007]", " ")
        .str.replace_all(r"\s+", " ")
    )
    date_exprs = [text.str.strptime(pl.Date, format=fmt, strict=False) for fmt in _DATE_FORMATS]
    datetime_exprs = [text.str.strptime(pl.Datetime, format=fmt, strict=False).dt.date() for fmt in _DATETIME_FORMATS]
    python_fallback = pl.col(column).map_elements(_parse_date_value, return_dtype=pl.Date)
    return pl.coalesce(date_exprs + datetime_exprs + [python_fallback])


def _clean_datetime_expr(pl: Any, column: str) -> Any:
    text = (
        pl.col(column)
        .cast(pl.String)
        .str.strip_chars()
        .str.replace_all(r"[\u00a0\u202f\u2007]", " ")
        .str.replace_all(r"\s+", " ")
    )
    datetime_exprs = [text.str.strptime(pl.Datetime, format=fmt, strict=False) for fmt in _DATETIME_FORMATS]
    date_exprs = [text.str.strptime(pl.Date, format=fmt, strict=False).cast(pl.Datetime) for fmt in _DATE_FORMATS]
    python_fallback = pl.col(column).map_elements(_parse_datetime_value, return_dtype=pl.Datetime)
    return pl.coalesce(datetime_exprs + date_exprs + [python_fallback])


def _add_column_expr(pl: Any, config: dict[str, Any]) -> Any:
    name = str(config.get("name") or config.get("column") or "").strip()
    if not name:
        raise RuntimeError("etl_add_column requires config.name")
    mode = str(config.get("mode") or "literal").lower()
    if mode == "literal":
        return pl.lit(_parse_literal(config.get("value"))).alias(name)
    if mode == "copy":
        return pl.col(str(config.get("source") or "")).alias(name)
    if mode == "concat":
        columns = _string_list(config.get("columns"))
        separator = str(config.get("separator") or "")
        return pl.concat_str([pl.col(c).cast(pl.String) for c in columns], separator=separator).alias(name)
    if mode in {"add", "subtract", "multiply", "divide"}:
        left = pl.col(str(config.get("left") or ""))
        right_value = config.get("right")
        right_kind = str(config.get("right_kind") or config.get("right_mode") or "column").lower()
        right = (
            pl.lit(_parse_literal(right_value))
            if right_kind == "literal"
            else pl.col(str(right_value or ""))
        )
        expr = {"add": left + right, "subtract": left - right, "multiply": left * right, "divide": left / right}[mode]
        return expr.alias(name)
    raise RuntimeError(f"Unsupported add column mode: {mode}")


def _group_by(lf: Any, config: dict[str, Any]) -> Any:
    pl = _polars()
    keys = _string_list(config.get("keys") or config.get("by"))
    aggs = config.get("aggregations")
    if not keys:
        raise RuntimeError("etl_group_by requires config.keys")
    if not isinstance(aggs, list) or not aggs:
        raise RuntimeError("etl_group_by requires config.aggregations")
    exprs = []
    for item in aggs:
        if not isinstance(item, dict):
            continue
        column = str(item.get("column") or "").strip()
        op = str(item.get("op") or item.get("function") or "count").lower()
        alias = str(item.get("alias") or f"{column or 'rows'}_{op}")
        col = pl.col(column) if column else pl.len()
        if op == "count":
            exprs.append((pl.len() if not column else col.count()).alias(alias))
        elif op == "sum":
            exprs.append(col.sum().alias(alias))
        elif op in {"avg", "mean"}:
            exprs.append(col.mean().alias(alias))
        elif op == "min":
            exprs.append(col.min().alias(alias))
        elif op == "max":
            exprs.append(col.max().alias(alias))
        elif op == "n_unique":
            exprs.append(col.n_unique().alias(alias))
        else:
            raise RuntimeError(f"Unsupported aggregation: {op}")
    return lf.group_by(keys).agg(exprs)


def _finish_report(ctx: Any, node: Any, config: dict[str, Any]) -> int:
    pl = _polars()
    if node.type == NodeType.ETL_MODEL_BACKTESTING:
        report_path, table_path = _model_backtesting_output_paths(ctx, node, config)
        _assert_output_parent_writable(report_path)
        _assert_output_parent_writable(table_path)
        _purge_previous_managed_output(ctx, node, config, table_path)
        _assert_output_parent_writable(report_path)
        _assert_output_parent_writable(table_path)
        metrics_started_at = time.perf_counter()
        report = _model_backtesting(pl.scan_parquet(_input_path(config)), config)
        metrics_seconds = time.perf_counter() - metrics_started_at
        table = _model_backtesting_table_frame(pl, report)
        table.write_parquet(table_path)
        Path(report_path).write_text(json.dumps(report, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
        html_path = resolve_existing_etl_report_html(report_path)
        _emit_eager_dataset_xcom(ctx, table_path, table, fallback_lazy=pl.scan_parquet(table_path))
        _emit(ctx, "report_path", report_path)
        if html_path:
            _emit(ctx, "html_path", html_path)
        _emit(ctx, "summary", report.get("summary", report))
        _emit(ctx, "cache_reused", False)
        _emit(ctx, "progress", 100)
        ctx.log(
            "system",
            "[dagflow] ETL model backtesting metrics: "
            f"{metrics_seconds:.3f}s · "
            f"strategy={report.get('calculation', {}).get('strategy', 'legacy')} · "
            f"auc={report.get('auc_method', 'exact')}",
        )
        ctx.log("system", f"[dagflow] ETL model backtesting wrote table: {table_path}")
        ctx.log("system", f"[dagflow] ETL model backtesting wrote report: {report_path}")
        return 0

    if node.type == NodeType.ETL_DATA_QUALITY_PROFILE:
        report_path, table_path = _report_and_table_output_paths(ctx, node, config)
        _assert_output_parent_writable(report_path)
        _assert_output_parent_writable(table_path)
        _purge_previous_managed_output(ctx, node, config, table_path)
        _assert_output_parent_writable(report_path)
        _assert_output_parent_writable(table_path)
        report = _data_quality_profile(pl, config)
        table = _data_quality_summary_table_frame(pl, report)
        table.write_parquet(table_path)
        Path(report_path).write_text(json.dumps(report, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
        html_path = resolve_existing_etl_report_html(report_path)
        _emit_eager_dataset_xcom(ctx, table_path, table, fallback_lazy=pl.scan_parquet(table_path))
        _emit(ctx, "report_path", report_path)
        if html_path:
            _emit(ctx, "html_path", html_path)
        _emit(ctx, "summary", report.get("summary", report))
        _emit(ctx, "cache_reused", False)
        _emit(ctx, "progress", 100)
        ctx.log("system", f"[dagflow] ETL data quality wrote table: {table_path}")
        ctx.log("system", f"[dagflow] ETL data quality wrote report: {report_path}")
        return 0

    output_path = _output_path(ctx, node, config, suffix=".json")
    _assert_output_parent_writable(output_path)
    _purge_previous_managed_output(ctx, node, config, output_path)
    _assert_output_parent_writable(output_path)
    if node.type == NodeType.ETL_TABLE_PREVIEW:
        raw_limit = config.get("limit")
        limit = int(raw_limit) if raw_limit is not None else 10_000
        lf = pl.scan_parquet(_input_path(config))
        df = lf.collect() if limit <= 0 else lf.head(limit).collect()
        report = {"columns": df.columns, "rows": df.to_dicts()}
    elif node.type == NodeType.ETL_MISSING_VALUES:
        report = _missing_values(pl.scan_parquet(_input_path(config)).collect(engine="streaming"))
    elif node.type == NodeType.ETL_DUPLICATE_ANALYSIS:
        report = _duplicate_analysis(pl.scan_parquet(_input_path(config)).collect(engine="streaming"), config)
    elif node.type == NodeType.ETL_PSI:
        report = _psi_report(pl, config)
    elif node.type == NodeType.ETL_DATASET_COMPARISON:
        report = _dataset_comparison(pl, config)
    else:
        raise RuntimeError(f"Unsupported ETL report node: {node.type}")
    _assert_output_parent_writable(output_path)
    Path(output_path).write_text(json.dumps(report, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
    html_path = resolve_existing_etl_report_html(output_path)
    _emit(ctx, "report_path", output_path)
    if html_path:
        _emit(ctx, "html_path", html_path)
    _emit(ctx, "summary", report.get("summary", report))
    _emit(ctx, "cache_reused", False)
    _emit(ctx, "progress", 100)
    ctx.log("system", f"[dagflow] ETL wrote report: {output_path}")
    return 0


def _profile(df: Any) -> dict[str, Any]:
    rows = df.height
    columns = []
    total_missing = 0
    for name, dtype in df.schema.items():
        series = df[name]
        missing = int(series.null_count())
        total_missing += missing
        columns.append({
            "column": name,
            "dtype": str(dtype),
            "missing": missing,
            "missing_pct": (missing / rows) if rows else 0,
            "n_unique": int(series.n_unique()),
        })
    duplicate_rows = int(df.is_duplicated().sum()) if rows else 0
    return {
        "summary": {
            "report": "data_quality_profile",
            "rows": rows,
            "columns": len(df.columns),
            "missing_cells": total_missing,
            "duplicate_rows": duplicate_rows,
        },
        "profile_columns": columns,
    }


def _selected_quality_reports(config: dict[str, Any]) -> set[str]:
    raw = config.get("selected_reports") or config.get("reports")
    if raw in (None, "", []):
        reports = {"profile", "missing", "duplicates"}
    else:
        reports = {item.strip().lower() for item in _string_list(raw)}
    alias_map = {
        "data_quality_profile": "profile",
        "quality": "profile",
        "missing_values": "missing",
        "duplicate_analysis": "duplicates",
        "drift": "psi",
        "stability": "psi",
        "period_trend": "trend",
        "quality_trend": "trend",
    }
    normalized = {alias_map.get(item, item) for item in reports}
    valid = {"profile", "missing", "duplicates", "trend", "psi"}
    selected = {item for item in normalized if item in valid}
    return selected or {"profile"}


def _quality_date_column(config: dict[str, Any]) -> str:
    return str(
        config.get("analysis_date_column")
        or config.get("date_column")
        or config.get("period_column")
        or ""
    ).strip()


def _duplicate_subset(config: dict[str, Any]) -> list[str]:
    return _string_list(config.get("duplicate_subset") or config.get("subset"))


def _data_quality_profile(pl: Any, config: dict[str, Any]) -> dict[str, Any]:
    df = pl.scan_parquet(_input_path(config)).collect(engine="streaming")
    selected = _selected_quality_reports(config)
    base = _profile(df)
    summary = dict(base.get("summary") or {})
    summary["selected_reports"] = sorted(selected)
    date_column = _quality_date_column(config)
    if date_column and date_column not in df.columns:
        raise RuntimeError(f"Data Quality no encuentra la columna de fecha de análisis: {date_column}")
    summary["analysis_scope"] = "by_period" if date_column else "full_dataset"
    summary["analysis_date_column"] = date_column or None
    report: dict[str, Any] = {"summary": summary}
    if "profile" in selected:
        report["profile_columns"] = base.get("profile_columns", [])

    if "missing" in selected:
        missing = _missing_values(df)
        report["missing_values"] = missing
        report["missing_by_column"] = missing.get("columns", [])
        summary["columns_with_missing"] = missing.get("summary", {}).get("columns_with_missing", 0)

    if "duplicates" in selected:
        duplicate_config = {**config, "subset": _duplicate_subset(config)}
        duplicates = _duplicate_analysis(df, duplicate_config)
        report["duplicate_analysis"] = duplicates
        summary["duplicate_subset"] = duplicates.get("summary", {}).get("subset")
        summary["duplicate_rows"] = duplicates.get("summary", {}).get("duplicate_rows", summary.get("duplicate_rows", 0))

    trend = _quality_period_trend(pl, df, date_column=date_column, duplicate_subset=_duplicate_subset(config))
    report["quality_trend"] = trend
    summary["trend_points"] = len(trend)

    if "psi" in selected:
        if date_column:
            psi_config = {
                **config,
                "date_column": date_column,
                "period_column": date_column,
                "columns": _string_list(config.get("psi_columns") or config.get("columns")),
                "bins": config.get("psi_bins") or config.get("bins") or 10,
            }
            psi = _psi_report_for_single_dataset_df(pl, df, psi_config)
            _merge_psi_trend_into_quality_trend(trend, psi)
        else:
            psi = _psi_not_applicable_report(df)
            warnings_list = list(report.get("warnings") or [])
            warnings_list.append("PSI requiere una fecha de análisis para comparar periodos; se omitió porque el análisis está sobre toda la base.")
            report["warnings"] = warnings_list
        report["psi"] = psi
        summary["max_psi"] = psi.get("summary", {}).get("max_psi", 0.0)
        summary["mean_psi"] = psi.get("summary", {}).get("mean_psi", 0.0)
        summary["psi_alert_columns"] = psi.get("summary", {}).get("alert_columns", 0)
        summary["psi_warning_columns"] = psi.get("summary", {}).get("warning_columns", 0)
        summary["psi_worst_column"] = psi.get("summary", {}).get("worst_column")
        summary["psi_periods_analyzed"] = psi.get("summary", {}).get("periods_analyzed", 0)

    return report


def _data_quality_summary_table_frame(pl: Any, report: dict[str, Any]) -> Any:
    summary = report.get("summary") if isinstance(report.get("summary"), dict) else {}
    trend_rows = report.get("quality_trend") if isinstance(report.get("quality_trend"), list) else []
    rows: list[dict[str, Any]] = []
    for raw in trend_rows:
        if not isinstance(raw, dict):
            continue
        rows.append(
            {
                "analysis_period": raw.get("period"),
                "analysis_scope": raw.get("scope") or summary.get("analysis_scope"),
                "rows": raw.get("rows"),
                "columns": raw.get("columns"),
                "missing_cells": raw.get("missing_cells"),
                "missing_pct": raw.get("missing_pct"),
                "columns_with_missing": raw.get("columns_with_missing"),
                "duplicate_rows": raw.get("duplicate_rows"),
                "duplicate_pct": raw.get("duplicate_pct"),
                "psi_max": raw.get("psi_max"),
                "psi_mean": raw.get("psi_mean"),
                "psi_alert_columns": raw.get("psi_alert_columns"),
                "psi_warning_columns": raw.get("psi_warning_columns"),
                "psi_worst_column": raw.get("psi_worst_column"),
                "analysis_date_column": summary.get("analysis_date_column"),
                "selected_reports": ",".join(str(item) for item in summary.get("selected_reports") or []),
            }
        )
    if not rows:
        rows.append(
            {
                "analysis_period": "Base completa",
                "analysis_scope": summary.get("analysis_scope") or "full_dataset",
                "rows": summary.get("rows"),
                "columns": summary.get("columns"),
                "missing_cells": summary.get("missing_cells"),
                "missing_pct": None,
                "columns_with_missing": summary.get("columns_with_missing"),
                "duplicate_rows": summary.get("duplicate_rows"),
                "duplicate_pct": None,
                "psi_max": summary.get("max_psi"),
                "psi_mean": summary.get("mean_psi"),
                "psi_alert_columns": summary.get("psi_alert_columns"),
                "psi_warning_columns": summary.get("psi_warning_columns"),
                "psi_worst_column": summary.get("psi_worst_column"),
                "analysis_date_column": summary.get("analysis_date_column"),
                "selected_reports": ",".join(str(item) for item in summary.get("selected_reports") or []),
            }
        )
    return pl.DataFrame(rows)


def _missing_values(df: Any) -> dict[str, Any]:
    rows = df.height
    by_column = [
        {"column": name, "missing": int(df[name].null_count()), "missing_pct": (df[name].null_count() / rows) if rows else 0}
        for name in df.columns
    ]
    return {"summary": {"rows": rows, "columns_with_missing": sum(1 for item in by_column if item["missing"])}, "columns": by_column}


def _duplicate_analysis(df: Any, config: dict[str, Any]) -> dict[str, Any]:
    subset = _string_list(config.get("subset"))
    duplicated = df.is_duplicated().sum() if not subset else df.select(subset).is_duplicated().sum()
    return {"summary": {"rows": df.height, "duplicate_rows": int(duplicated), "subset": subset or None}}


def _quality_period_trend(
    pl: Any,
    df: Any,
    *,
    date_column: str,
    duplicate_subset: list[str],
) -> list[dict[str, Any]]:
    if not date_column:
        return [_quality_trend_row(df, period="Base completa", duplicate_subset=duplicate_subset, scope="full_dataset")]
    period_values = [value for value in df[date_column].drop_nulls().unique().to_list()]
    ordered_periods = sorted(period_values, key=_period_sort_key)
    trend: list[dict[str, Any]] = []
    for period in ordered_periods:
        period_df = df.filter(pl.col(date_column) == period)
        trend.append(_quality_trend_row(period_df, period=period, duplicate_subset=duplicate_subset, scope="period"))
    return trend


def _quality_trend_row(df: Any, *, period: Any, duplicate_subset: list[str], scope: str) -> dict[str, Any]:
    profile = _profile(df)
    missing = _missing_values(df)
    duplicates = _duplicate_analysis(df, {"subset": duplicate_subset})
    summary = profile.get("summary", {})
    rows = int(summary.get("rows") or 0)
    columns = int(summary.get("columns") or 0)
    missing_cells = int(summary.get("missing_cells") or 0)
    duplicate_rows = int(duplicates.get("summary", {}).get("duplicate_rows") or 0)
    total_cells = rows * columns
    return {
        "period": period,
        "scope": scope,
        "rows": rows,
        "columns": columns,
        "missing_cells": missing_cells,
        "missing_pct": (missing_cells / total_cells) if total_cells else 0,
        "columns_with_missing": int(missing.get("summary", {}).get("columns_with_missing") or 0),
        "duplicate_rows": duplicate_rows,
        "duplicate_pct": (duplicate_rows / rows) if rows else 0,
    }


def _merge_psi_trend_into_quality_trend(quality_trend: list[dict[str, Any]], psi: dict[str, Any]) -> None:
    by_period = {str(row.get("period")): row for row in quality_trend}
    for psi_row in psi.get("period_trend") or []:
        if not isinstance(psi_row, dict):
            continue
        target = by_period.get(str(psi_row.get("period")))
        if target is None:
            continue
        target["psi_expected_period"] = psi_row.get("expected_period")
        target["psi_max"] = psi_row.get("max_psi")
        target["psi_mean"] = psi_row.get("mean_psi")
        target["psi_alert_columns"] = psi_row.get("alert_columns")
        target["psi_warning_columns"] = psi_row.get("warning_columns")
        target["psi_worst_column"] = psi_row.get("worst_column")


def _psi_not_applicable_report(df: Any) -> dict[str, Any]:
    return {
        "summary": {
            "report": "psi",
            "columns": max(0, len(df.columns)),
            "mode": "not_applicable_without_analysis_date",
            "reason": "PSI requiere una fecha de análisis para comparar periodos.",
            "max_psi": 0.0,
            "mean_psi": 0.0,
            "alert_columns": 0,
            "warning_columns": 0,
            "periods_analyzed": 0,
            "trend_points": 0,
            "thresholds": {"watch": 0.1, "alert": 0.25},
        },
        "columns": [],
        "period_trend": [],
    }


def _psi_report(pl: Any, config: dict[str, Any]) -> dict[str, Any]:
    if str(config.get("input_path") or "").strip():
        return _psi_report_single_dataset(pl, config)
    expected = pl.scan_parquet(_required_path(config, "expected_path")).collect(engine="streaming")
    actual = pl.scan_parquet(_required_path(config, "actual_path")).collect(engine="streaming")
    columns = _string_list(config.get("columns")) or [c for c in expected.columns if c in actual.columns]
    values = _psi_values_for_frames(expected, actual, columns, int(config.get("bins") or 10))
    return {
        "summary": {
            "report": "psi",
            "columns": len(values),
            "mode": "legacy_two_datasets",
            **_psi_values_summary(values),
            "thresholds": {"watch": 0.1, "alert": 0.25},
        },
        "columns": values,
    }


def _period_sort_key(value: Any) -> tuple[int, Any]:
    parsed_dt = _parse_datetime_value(value)
    if parsed_dt is not None:
        return (0, parsed_dt)
    parsed_date = _parse_date_value(value)
    if parsed_date is not None:
        return (0, parsed_date)
    number = _parse_number_value(value)
    if number is not None:
        return (1, number)
    return (2, str(value))


def _psi_report_single_dataset(pl: Any, config: dict[str, Any]) -> dict[str, Any]:
    df = pl.scan_parquet(_input_path(config)).collect(engine="streaming")
    return _psi_report_for_single_dataset_df(pl, df, config)


def _psi_report_for_single_dataset_df(pl: Any, df: Any, config: dict[str, Any]) -> dict[str, Any]:
    date_column = str(config.get("date_column") or config.get("period_column") or "").strip()
    if not date_column:
        raise RuntimeError("etl_psi requiere config.date_column o config.period_column")
    if date_column not in df.columns:
        raise RuntimeError(f"etl_psi no encuentra la columna de fecha/periodo: {date_column}")
    period_values = [value for value in df[date_column].drop_nulls().unique().to_list()]
    if len(period_values) < 2:
        raise RuntimeError("etl_psi requiere al menos dos periodos no nulos para comparar.")
    ordered_periods = sorted(period_values, key=_period_sort_key)
    actual_period = config.get("actual_period")
    expected_period = config.get("expected_period") or config.get("reference_period")
    if actual_period in (None, ""):
        actual_period = ordered_periods[-1]
    if expected_period in (None, ""):
        actual_index = ordered_periods.index(actual_period) if actual_period in ordered_periods else len(ordered_periods) - 1
        expected_period = ordered_periods[max(0, actual_index - 1)]
    actual = df.filter(pl.col(date_column) == actual_period)
    expected = df.filter(pl.col(date_column) == expected_period)
    columns = _string_list(config.get("columns")) or [column for column in df.columns if column != date_column]
    values = _psi_values_for_frames(expected, actual, columns, int(config.get("bins") or 10))
    period_trend = _psi_period_trend(
        pl,
        df,
        date_column=date_column,
        ordered_periods=ordered_periods,
        columns=columns,
        bins=int(config.get("bins") or 10),
    )
    return {
        "summary": {
            "report": "psi",
            "columns": len(values),
            "mode": "single_dataset_period",
            "date_column": date_column,
            "expected_period": expected_period,
            "actual_period": actual_period,
            "expected_rows": expected.height,
            "actual_rows": actual.height,
            **_psi_values_summary(values),
            "periods_analyzed": len(ordered_periods),
            "trend_points": len(period_trend),
            "thresholds": {"watch": 0.1, "alert": 0.25},
        },
        "columns": values,
        "period_trend": period_trend,
    }


def _psi_values_summary(values: list[dict[str, Any]]) -> dict[str, Any]:
    psi_values = [
        (str(item.get("column") or ""), float(item.get("psi") or 0.0))
        for item in values
        if item.get("psi") is not None
    ]
    if not psi_values:
        return {
            "max_psi": 0.0,
            "mean_psi": 0.0,
            "alert_columns": 0,
            "warning_columns": 0,
            "stable_columns": 0,
            "worst_column": None,
        }
    max_column, max_psi = max(psi_values, key=lambda item: item[1])
    total = sum(value for _column, value in psi_values)
    alert_columns = sum(1 for _column, value in psi_values if value >= 0.25)
    warning_columns = sum(1 for _column, value in psi_values if 0.1 <= value < 0.25)
    return {
        "max_psi": max_psi,
        "mean_psi": total / len(psi_values),
        "alert_columns": alert_columns,
        "warning_columns": warning_columns,
        "stable_columns": len(psi_values) - alert_columns - warning_columns,
        "worst_column": max_column,
    }


def _psi_period_trend(
    pl: Any,
    df: Any,
    *,
    date_column: str,
    ordered_periods: list[Any],
    columns: list[str],
    bins: int,
) -> list[dict[str, Any]]:
    trend: list[dict[str, Any]] = []
    for index in range(1, len(ordered_periods)):
        expected_period = ordered_periods[index - 1]
        actual_period = ordered_periods[index]
        expected = df.filter(pl.col(date_column) == expected_period)
        actual = df.filter(pl.col(date_column) == actual_period)
        values = _psi_values_for_frames(expected, actual, columns, bins)
        trend.append(
            {
                "period": actual_period,
                "expected_period": expected_period,
                "expected_rows": expected.height,
                "actual_rows": actual.height,
                **_psi_values_summary(values),
                "columns": values,
            }
        )
    return trend


def _psi_values_for_frames(expected: Any, actual: Any, columns: list[str], bins: int) -> list[dict[str, Any]]:
    bins = max(2, min(50, int(bins or 10)))
    values = []
    for column in columns:
        if column not in expected.columns or column not in actual.columns:
            continue
        exp = expected[column].drop_nulls()
        act = actual[column].drop_nulls()
        if exp.is_empty() or act.is_empty():
            continue
        try:
            cuts = [exp.quantile(i / bins, interpolation="nearest") for i in range(1, bins)]
        except Exception:
            values.append(_categorical_psi(column, exp, act))
            continue
        edges = sorted(set([float("-inf")] + [float(x) for x in cuts if x is not None] + [float("inf")]))
        if len(edges) < 3:
            values.append(_categorical_psi(column, exp, act))
            continue
        psi = 0.0
        for low, high in zip(edges, edges[1:]):
            e_pct = max(((exp > low) & (exp <= high)).sum() / len(exp), 1e-6)
            a_pct = max(((act > low) & (act <= high)).sum() / len(act), 1e-6)
            psi += (a_pct - e_pct) * math.log(a_pct / e_pct)
        values.append({"column": column, "psi": psi})
    return values


def _categorical_psi(column: str, expected: Any, actual: Any) -> dict[str, Any]:
    exp_counts = expected.value_counts().to_dicts()
    act_counts = actual.value_counts().to_dicts()
    exp_total = len(expected)
    act_total = len(actual)
    exp_map = {str(row[column]): row["count"] / exp_total for row in exp_counts}
    act_map = {str(row[column]): row["count"] / act_total for row in act_counts}
    psi = 0.0
    for key in set(exp_map) | set(act_map):
        e_pct = max(exp_map.get(key, 0.0), 1e-6)
        a_pct = max(act_map.get(key, 0.0), 1e-6)
        psi += (a_pct - e_pct) * math.log(a_pct / e_pct)
    return {"column": column, "psi": psi}


def _dataset_comparison(pl: Any, config: dict[str, Any]) -> dict[str, Any]:
    left = pl.scan_parquet(_required_path(config, "left_path")).collect(engine="streaming")
    right = pl.scan_parquet(_required_path(config, "right_path")).collect(engine="streaming")
    key_map = _pair_map(config.get("key_map") or config.get("keys"))
    column_map = _pair_map(config.get("column_map") or config.get("columns"))
    if not key_map:
        raise RuntimeError("etl_dataset_comparison requires key_map")
    if not column_map:
        common = [c for c in left.columns if c in right.columns and c not in key_map]
        column_map = [(c, c) for c in common]
    left_key = "__dagflow_key"
    right_key = "__dagflow_key"
    left = left.with_columns(_key_expr(pl, key_map, left_side=True).alias(left_key))
    right = right.with_columns(_key_expr(pl, key_map, left_side=False).alias(right_key))
    left_keys = set(left[left_key].to_list())
    right_keys = set(right[right_key].to_list())
    shared = left_keys & right_keys
    only_left = sorted(left_keys - right_keys)
    only_right = sorted(right_keys - left_keys)
    l_by_key = {row[left_key]: row for row in left.filter(pl.col(left_key).is_in(list(shared))).to_dicts()}
    r_by_key = {row[right_key]: row for row in right.filter(pl.col(right_key).is_in(list(shared))).to_dicts()}
    differences = []
    by_column = {left_col: 0 for left_col, _ in column_map}
    for key in sorted(shared):
        lrow = l_by_key[key]
        rrow = r_by_key[key]
        for left_col, right_col in column_map:
            if not _values_equal(lrow.get(left_col), rrow.get(right_col), config):
                by_column[left_col] = by_column.get(left_col, 0) + 1
                differences.append({
                    "key": key,
                    "left_column": left_col,
                    "right_column": right_col,
                    "left_value": lrow.get(left_col),
                    "right_value": rrow.get(right_col),
                })
    total_fields = max(1, len(shared) * max(1, len(column_map)))
    match_pct = 1 - (len(differences) / total_fields)
    return {
        "summary": {
            "left_rows": left.height,
            "right_rows": right.height,
            "shared_keys": len(shared),
            "only_left": len(only_left),
            "only_right": len(only_right),
            "differences": len(differences),
            "match_pct": match_pct,
        },
        "differences": differences,
        "missing_records": {"only_left": only_left, "only_right": only_right},
        "differences_by_column": by_column,
    }


def _pair_map(value: Any) -> list[tuple[str, str]]:
    if isinstance(value, dict):
        return [(str(k), str(v)) for k, v in value.items()]
    pairs = []
    if isinstance(value, list):
        for item in value:
            if isinstance(item, dict):
                left = item.get("left") or item.get("from")
                right = item.get("right") or item.get("to") or left
                if left and right:
                    pairs.append((str(left), str(right)))
            elif isinstance(item, str):
                pairs.append((item, item))
    elif isinstance(value, str):
        pairs = [(item, item) for item in _string_list(value)]
    return pairs


def _key_expr(pl: Any, key_map: list[tuple[str, str]], left_side: bool) -> Any:
    cols = [left if left_side else right for left, right in key_map]
    return pl.concat_str([pl.col(col).cast(pl.String).fill_null("<NULL>") for col in cols], separator="||")


def _values_equal(left: Any, right: Any, config: dict[str, Any]) -> bool:
    if left is None and right is None:
        return bool(config.get("null_equals_null", True))
    if isinstance(left, str) or isinstance(right, str):
        lval = "" if left is None else str(left)
        rval = "" if right is None else str(right)
        if config.get("trim_strings", True):
            lval = lval.strip()
            rval = rval.strip()
        if config.get("ignore_case", False):
            lval = lval.lower()
            rval = rval.lower()
        return lval == rval
    try:
        tolerance = float(config.get("numeric_tolerance") or 0)
        return abs(float(left) - float(right)) <= tolerance
    except (TypeError, ValueError):
        return left == right


def _model_backtesting_selected_metrics(config: dict[str, Any]) -> set[str]:
    raw_metrics = config.get("metrics")
    if raw_metrics is None:
        return set(_MODEL_BACKTESTING_DEFAULT_METRICS)
    if isinstance(raw_metrics, str):
        items: Iterable[Any] = re.split(r"[,;\s]+", raw_metrics)
    elif isinstance(raw_metrics, RuntimeIterable):
        items = raw_metrics
    else:
        items = []
    selected: list[str] = []
    for raw in items:
        key = str(raw or "").strip().lower().replace("-", "_").replace(" ", "_")
        normalized = _MODEL_BACKTESTING_METRIC_ALIASES.get(key)
        if normalized and normalized not in selected:
            selected.append(normalized)
    return set(selected) if selected else set(_MODEL_BACKTESTING_DEFAULT_METRICS)


def _filter_model_backtesting_summary(metrics: dict[str, Any], selected: set[str]) -> dict[str, Any]:
    filtered = {
        "rows": metrics.get("rows", 0),
        "engine": metrics.get("engine", "dagflow"),
        "positive_rate": metrics.get("positive_rate", 0.0),
        "negative_rate": metrics.get("negative_rate", 0.0),
    }
    for metric, key in _MODEL_BACKTESTING_SUMMARY_KEYS.items():
        if metric in selected and key in metrics:
            filtered[key] = metrics[key]
    return filtered


def _model_backtesting_table_rows(report: dict[str, Any]) -> list[dict[str, Any]]:
    segment_cols = [str(column) for column in report.get("segment_columns") or []]
    period_col = str(report.get("period_column") or "period")
    metric_keys = [
        "auc",
        "gini",
        "ks",
        "precision",
        "recall",
        "f1_score",
        "accuracy",
        "specificity",
        "positive_rate",
        "negative_rate",
        "bad_rate",
        "tp",
        "fp",
        "tn",
        "fn",
    ]
    base_columns = [
        "section",
        "scope",
        "segment_level",
        "segment_column",
        "segment_value",
        "parent_group",
        "period",
        "group",
        *segment_cols,
        "rows",
        *metric_keys,
    ]
    base_output_columns = {
        "section",
        "scope",
        "segment_level",
        "segment_column",
        "segment_value",
        "parent_group",
        "period",
        "group",
        *segment_cols,
        "rows",
    }

    def clean_row(row: dict[str, Any]) -> dict[str, Any]:
        return {
            column: row.get(column)
            for column in base_columns
            if column in base_output_columns or column in row
        }

    def metric_payload(source: dict[str, Any]) -> dict[str, Any]:
        payload = {key: source.get(key) for key in metric_keys if key in source}
        if "rows" in source:
            payload["rows"] = source.get("rows")
        confusion = source.get("confusion_matrix")
        if isinstance(confusion, dict):
            for key in ("tp", "fp", "tn", "fn"):
                if key in confusion:
                    payload[key] = confusion[key]
        return payload

    rows: list[dict[str, Any]] = []
    summary = report.get("summary")
    if isinstance(summary, dict):
        rows.append(clean_row({
            "section": "summary",
            "scope": "global",
            "period": None,
            "group": "Todo",
            **metric_payload({**summary, "confusion_matrix": report.get("confusion_matrix")}),
        }))

    def period_value(item: dict[str, Any]) -> Any:
        if period_col and period_col in item:
            return item.get(period_col)
        return item.get("period") or item.get("group")

    for item in report.get("metrics_by_period") or []:
        if not isinstance(item, dict):
            continue
        rows.append(clean_row({
            "section": "metrics_by_period",
            "scope": "period",
            "period": period_value(item),
            "group": item.get("group"),
            **{column: item.get(column) for column in segment_cols},
            **metric_payload(item),
        }))

    for item in report.get("metrics_by_segment") or []:
        if not isinstance(item, dict):
            continue
        rows.append(clean_row({
            "section": "metrics_by_segment",
            "scope": "segment_combination" if len(segment_cols) > 1 else "segment",
            "period": None,
            "group": item.get("group"),
            **{column: item.get(column) for column in segment_cols},
            **metric_payload(item),
        }))

    for item in report.get("metrics_by_segment_breakdown") or []:
        if not isinstance(item, dict):
            continue
        segment_column = str(item.get("segment_column") or "")
        rows.append(clean_row({
            "section": "metrics_by_segment_breakdown",
            "scope": f"segment:{segment_column}" if segment_column else "segment",
            "segment_column": segment_column,
            "segment_value": item.get("segment_value"),
            "period": None,
            "group": item.get("group"),
            **{column: item.get(column) for column in segment_cols},
            **metric_payload(item),
        }))

    for item in report.get("metrics_by_segment_cascade") or []:
        if not isinstance(item, dict):
            continue
        segment_column = str(item.get("segment_column") or "")
        rows.append(clean_row({
            "section": "metrics_by_segment_cascade",
            "scope": f"segment_cascade:{item.get('segment_level') or ''}:{segment_column}".rstrip(":"),
            "segment_level": item.get("segment_level"),
            "segment_column": segment_column,
            "segment_value": item.get("segment_value"),
            "parent_group": item.get("parent_group"),
            "period": None,
            "group": item.get("group"),
            **{column: item.get(column) for column in segment_cols},
            **metric_payload(item),
        }))

    for item in report.get("metrics_by_period_segment") or []:
        if not isinstance(item, dict):
            continue
        rows.append(clean_row({
            "section": "metrics_by_period_segment",
            "scope": "period_segment_combination" if len(segment_cols) > 1 else "period_segment",
            "period": item.get("period"),
            "group": item.get("group"),
            **{column: item.get(column) for column in segment_cols},
            **metric_payload(item),
        }))

    for item in report.get("metrics_by_period_segment_breakdown") or []:
        if not isinstance(item, dict):
            continue
        segment_column = str(item.get("segment_column") or "")
        rows.append(clean_row({
            "section": "metrics_by_period_segment_breakdown",
            "scope": f"period_segment:{segment_column}" if segment_column else "period_segment",
            "segment_column": segment_column,
            "segment_value": item.get("segment_value"),
            "period": item.get("period"),
            "group": item.get("group"),
            **{column: item.get(column) for column in segment_cols},
            **metric_payload(item),
        }))

    for item in report.get("metrics_by_period_segment_cascade") or []:
        if not isinstance(item, dict):
            continue
        segment_column = str(item.get("segment_column") or "")
        rows.append(clean_row({
            "section": "metrics_by_period_segment_cascade",
            "scope": f"period_segment_cascade:{item.get('segment_level') or ''}:{segment_column}".rstrip(":"),
            "segment_level": item.get("segment_level"),
            "segment_column": segment_column,
            "segment_value": item.get("segment_value"),
            "parent_group": item.get("parent_group"),
            "period": item.get("period"),
            "group": item.get("group"),
            **{column: item.get(column) for column in segment_cols},
            **metric_payload(item),
        }))

    return rows


def _model_backtesting_table_frame(pl: Any, report: dict[str, Any]) -> Any:
    rows = _model_backtesting_table_rows(report)
    segment_cols = [str(column) for column in report.get("segment_columns") or []]
    preferred_columns = [
        "section",
        "scope",
        "segment_level",
        "segment_column",
        "segment_value",
        "parent_group",
        "period",
        "group",
        *segment_cols,
        "rows",
        "auc",
        "gini",
        "ks",
        "precision",
        "recall",
        "f1_score",
        "accuracy",
        "specificity",
        "positive_rate",
        "negative_rate",
        "bad_rate",
        "tp",
        "fp",
        "tn",
        "fn",
    ]
    if not rows:
        return pl.DataFrame({column: [] for column in preferred_columns[:7]})
    present_columns = set().union(*(row.keys() for row in rows))
    columns = [
        *[column for column in preferred_columns if column in present_columns],
        *sorted(column for column in present_columns if column not in preferred_columns),
    ]
    return pl.DataFrame({column: [row.get(column) for row in rows] for column in columns})


def _collect_streaming(lf: Any) -> Any:
    return lf.collect(engine="streaming")


def _frame_columns(frame: Any) -> list[str]:
    if hasattr(frame, "collect_schema"):
        return list(frame.collect_schema().names())
    return list(getattr(frame, "columns", []) or [])


def _metric_key(row: dict[str, Any], group_cols: list[str]) -> tuple[Any, ...]:
    return tuple(row.get(column) for column in group_cols)


def _metric_group_cols(group_cols: list[str]) -> list[str]:
    return group_cols if group_cols else ["__scope"]


def _model_backtesting_auc_config(config: dict[str, Any]) -> tuple[str, int]:
    method = str(config.get("auc_method") or "approximate").strip().lower()
    if method not in _MODEL_BACKTESTING_AUC_METHODS:
        raise RuntimeError("etl_model_backtesting auc_method debe ser 'approximate' o 'exact'.")
    try:
        bins = int(config.get("auc_bins") or _MODEL_BACKTESTING_DEFAULT_AUC_BINS)
    except (TypeError, ValueError) as exc:
        raise RuntimeError("etl_model_backtesting auc_bins debe ser un entero.") from exc
    if not _MODEL_BACKTESTING_MIN_AUC_BINS <= bins <= _MODEL_BACKTESTING_MAX_AUC_BINS:
        raise RuntimeError(
            "etl_model_backtesting auc_bins debe estar entre "
            f"{_MODEL_BACKTESTING_MIN_AUC_BINS} y {_MODEL_BACKTESTING_MAX_AUC_BINS}."
        )
    return method, bins


def _model_backtesting_base_frame(
    frame: Any,
    config: dict[str, Any],
    *,
    score_col: str,
    target_col: str,
    prediction_col: str,
    threshold: float,
    period_col: str,
    segment_cols: list[str],
    score_dtype: Any = None,
) -> Any:
    pl = _polars()
    score_dtype = score_dtype or pl.Float64
    source = frame.lazy() if hasattr(frame, "lazy") else frame
    source_schema = dict(source.collect_schema())
    passthrough_cols = [column for column in [period_col, *segment_cols] if column]
    passthrough_expressions = []
    for column in passthrough_cols:
        expression = pl.col(column)
        if column in segment_cols and source_schema.get(column) == pl.String:
            expression = expression.cast(pl.Categorical)
        passthrough_expressions.append(expression.alias(column))
    expressions = [
        *passthrough_expressions,
        pl.col(score_col).cast(pl.Float64, strict=False).alias("__score_numeric"),
        pl.col(target_col).cast(pl.Float64, strict=False).alias("__target_numeric"),
        pl.lit("global").alias("__scope"),
    ]
    if prediction_col:
        expressions.append(
            pl.col(prediction_col).cast(pl.Float64, strict=False).round(0).cast(pl.Int8, strict=False).alias("__prediction_raw")
        )
    else:
        expressions.append(pl.lit(None, dtype=pl.Int8).alias("__prediction_raw"))
    return (
        source
        .select(expressions)
        .filter(
            pl.col("__score_numeric").is_not_null()
            & pl.col("__score_numeric").is_finite()
            & pl.col("__target_numeric").is_in([0.0, 1.0])
        )
        .with_columns([
            pl.col("__score_numeric").cast(score_dtype).alias("__score"),
            pl.col("__target_numeric").cast(pl.Int8).alias("__target"),
            pl.when(pl.col("__prediction_raw").is_not_null())
            .then((pl.col("__prediction_raw") == 1).cast(pl.Int8))
            .otherwise((pl.col("__score_numeric") >= threshold).cast(pl.Int8))
            .alias("__prediction"),
        ])
        .drop(["__score_numeric", "__target_numeric", "__prediction_raw"])
    )


def _safe_ratio(numerator: float, denominator: float) -> float:
    return numerator / denominator if denominator else 0.0


def _model_backtesting_metrics_from_counts(
    row: dict[str, Any],
    *,
    selected_metrics: set[str],
    auc: Optional[float],
    ks: Optional[float],
) -> dict[str, Any]:
    rows = int(row.get("rows") or 0)
    positives = int(row.get("__positives") or 0)
    negatives = int(row.get("__negatives") or max(0, rows - positives))
    tp = int(row.get("tp") or 0)
    fp = int(row.get("fp") or 0)
    tn = int(row.get("tn") or 0)
    fn = int(row.get("fn") or 0)
    precision = _safe_ratio(tp, tp + fp)
    recall = _safe_ratio(tp, tp + fn)
    f1 = _safe_ratio(2 * precision * recall, precision + recall)
    accuracy = _safe_ratio(tp + tn, rows)
    specificity = _safe_ratio(tn, tn + fp)
    auc_value = None if auc is None else float(auc)
    metrics: dict[str, Any] = {
        "rows": rows,
        "engine": "polars",
        "auc": auc_value,
        "gini": None if auc_value is None else 2 * auc_value - 1,
        "ks": 0.0 if ks is None else float(ks),
        "precision": precision,
        "recall": recall,
        "f1_score": f1,
        "accuracy": accuracy,
        "specificity": specificity,
        "confusion_matrix": {"tp": tp, "fp": fp, "tn": tn, "fn": fn},
        "positive_rate": _safe_ratio(positives, rows),
        "negative_rate": _safe_ratio(negatives, rows),
    }
    if not (selected_metrics & {"auc", "gini"}):
        metrics["auc"] = 0.0
        metrics["gini"] = -1.0
    if "ks" not in selected_metrics:
        metrics["ks"] = 0.0
    return metrics


def _model_backtesting_score_bucket_expression(
    pl: Any,
    *,
    auc_method: str,
    auc_bins: int,
) -> Any:
    if auc_method == "exact":
        return pl.col("__score").cast(pl.Float64).alias("__score_bucket")
    # Scores are probabilities. Clipping protects the bounded histogram from
    # malformed outliers while preserving the ordering of valid probabilities.
    return (
        (
            pl.col("__score")
            .clip(0.0, 1.0)
            * float(auc_bins)
        )
        .floor()
        .clip(0, auc_bins - 1)
        .cast(pl.UInt32)
        .alias("__score_bucket")
    )


def _model_backtesting_metric_cube(
    base: Any,
    *,
    dimension_cols: list[str],
    selected_metrics: set[str],
    auc_method: str,
    auc_bins: int,
) -> Any:
    """Scan the statistical population once and return its smallest useful cube."""

    pl = _polars()
    include_curve = bool(selected_metrics & _MODEL_BACKTESTING_CURVE_METRICS)
    score_bucket = (
        _model_backtesting_score_bucket_expression(
            pl,
            auc_method=auc_method,
            auc_bins=auc_bins,
        )
        if include_curve
        else pl.lit(0, dtype=pl.UInt8).alias("__score_bucket")
    )
    return _collect_streaming(
        base
        .with_columns(score_bucket)
        .group_by([*dimension_cols, "__score_bucket"])
        .agg([
            pl.len().cast(pl.UInt64).alias("rows"),
            (pl.col("__target") == 1).sum().cast(pl.UInt64).alias("__positives"),
            (pl.col("__target") == 0).sum().cast(pl.UInt64).alias("__negatives"),
            (
                (pl.col("__prediction") == 1)
                & (pl.col("__target") == 1)
            ).sum().cast(pl.UInt64).alias("tp"),
            (
                (pl.col("__prediction") == 1)
                & (pl.col("__target") == 0)
            ).sum().cast(pl.UInt64).alias("fp"),
            (
                (pl.col("__prediction") == 0)
                & (pl.col("__target") == 0)
            ).sum().cast(pl.UInt64).alias("tn"),
            (
                (pl.col("__prediction") == 0)
                & (pl.col("__target") == 1)
            ).sum().cast(pl.UInt64).alias("fn"),
        ])
    )


def _model_backtesting_curve_metrics(
    score_counts: Any,
    keys: list[str],
) -> dict[tuple[Any, ...], tuple[Optional[float], Optional[float]]]:
    """Calculate trapezoidal AUC and KS over an already reduced score table."""

    pl = _polars()
    ordered = (
        score_counts.lazy()
        .sort([*keys, "__score_bucket"], descending=[False] * len(keys) + [True])
        .with_columns([
            pl.col("__positives").sum().over(keys).alias("__total_positives"),
            pl.col("__negatives").sum().over(keys).alias("__total_negatives"),
            pl.col("__positives").cum_sum().over(keys).alias("__cum_positives"),
            pl.col("__negatives").cum_sum().over(keys).alias("__cum_negatives"),
        ])
        .with_columns([
            pl.when(
                (pl.col("__total_positives") > 0)
                & (pl.col("__total_negatives") > 0)
            )
            .then(pl.col("__cum_positives") / pl.col("__total_positives"))
            .otherwise(None)
            .alias("__tpr"),
            pl.when(
                (pl.col("__total_positives") > 0)
                & (pl.col("__total_negatives") > 0)
            )
            .then(pl.col("__cum_negatives") / pl.col("__total_negatives"))
            .otherwise(None)
            .alias("__fpr"),
        ])
        .with_columns([
            pl.col("__tpr").shift(1).over(keys).fill_null(0.0).alias("__previous_tpr"),
            pl.col("__fpr").shift(1).over(keys).fill_null(0.0).alias("__previous_fpr"),
        ])
        .with_columns([
            (
                (pl.col("__fpr") - pl.col("__previous_fpr"))
                * (pl.col("__tpr") + pl.col("__previous_tpr"))
                / 2.0
            ).alias("__auc_point"),
            (pl.col("__tpr") - pl.col("__fpr")).abs().alias("__ks_point"),
        ])
    )
    rows = _collect_streaming(
        ordered
        .group_by(keys)
        .agg([
            pl.col("__auc_point").sum().alias("__auc_sum"),
            pl.col("__ks_point").max().alias("__ks"),
            pl.col("__total_positives").first().alias("__total_positives"),
            pl.col("__total_negatives").first().alias("__total_negatives"),
        ])
        .with_columns(
            pl.when(
                (pl.col("__total_positives") > 0)
                & (pl.col("__total_negatives") > 0)
            )
            .then(pl.col("__auc_sum"))
            .otherwise(None)
            .alias("__auc")
        )
    ).to_dicts()
    return {
        _metric_key(row, keys): (
            None if row.get("__auc") is None else float(row["__auc"]),
            None if row.get("__ks") is None else float(row["__ks"]),
        )
        for row in rows
    }


def _model_backtesting_metrics_from_cube(
    cube: Any,
    group_cols: list[str],
    selected_metrics: set[str],
) -> list[dict[str, Any]]:
    """Derive one report grouping from the compact cube, never from raw rows."""

    pl = _polars()
    keys = _metric_group_cols(group_cols)
    score_counts = _collect_streaming(
        cube.lazy()
        .group_by([*keys, "__score_bucket"])
        .agg([
            pl.col(column).sum().alias(column)
            for column in _MODEL_BACKTESTING_CUBE_COUNT_COLUMNS
        ])
    )
    count_rows = _collect_streaming(
        score_counts.lazy()
        .group_by(keys)
        .agg([
            pl.col(column).sum().alias(column)
            for column in _MODEL_BACKTESTING_CUBE_COUNT_COLUMNS
        ])
    ).to_dicts()
    curve_by_key = (
        _model_backtesting_curve_metrics(score_counts, keys)
        if selected_metrics & _MODEL_BACKTESTING_CURVE_METRICS
        else {}
    )
    items: list[dict[str, Any]] = []
    for row in count_rows:
        key = _metric_key(row, keys)
        auc, ks = curve_by_key.get(key, (None, None))
        metrics = _model_backtesting_metrics_from_counts(
            row,
            selected_metrics=selected_metrics,
            auc=auc,
            ks=ks,
        )
        item = {column: row.get(column) for column in group_cols}
        item.update(_filter_model_backtesting_summary(metrics, selected_metrics))
        if selected_metrics & _MODEL_BACKTESTING_CONFUSION_METRICS:
            item["confusion_matrix"] = metrics["confusion_matrix"]
        if group_cols:
            item["group"] = _group_label(item, group_cols)
        items.append({
            key_name: value
            for key_name, value in item.items()
            if key_name != "__scope"
        })
    return items


def _model_backtesting_count_rows(lf: Any, group_cols: list[str]) -> list[dict[str, Any]]:
    pl = _polars()
    keys = _metric_group_cols(group_cols)
    return _collect_streaming(
        lf.group_by(keys).agg([
            pl.len().alias("rows"),
            (pl.col("__target") == 1).sum().alias("__positives"),
            (pl.col("__target") != 1).sum().alias("__negatives"),
            ((pl.col("__prediction") == 1) & (pl.col("__target") == 1)).sum().alias("tp"),
            ((pl.col("__prediction") == 1) & (pl.col("__target") != 1)).sum().alias("fp"),
            ((pl.col("__prediction") != 1) & (pl.col("__target") != 1)).sum().alias("tn"),
            ((pl.col("__prediction") != 1) & (pl.col("__target") == 1)).sum().alias("fn"),
        ])
    ).to_dicts()


def _model_backtesting_auc_by_group(lf: Any, group_cols: list[str]) -> dict[tuple[Any, ...], float]:
    pl = _polars()
    keys = _metric_group_cols(group_cols)
    score_counts = lf.group_by([*keys, "__score"]).agg([
        pl.len().alias("__rows"),
        (pl.col("__target") == 1).sum().alias("__positives"),
        (pl.col("__target") != 1).sum().alias("__negatives"),
    ])
    ranked = (
        score_counts
        .sort([*keys, "__score"])
        .with_columns((pl.col("__rows").cum_sum().over(keys) - pl.col("__rows")).alias("__rows_before"))
        .with_columns(
            (
                (pl.col("__rows_before") + 1 + (pl.col("__rows") - 1) / 2)
                * pl.col("__positives")
            ).alias("__rank_sum_pos")
        )
    )
    rows = _collect_streaming(
        ranked.group_by(keys).agg([
            pl.col("__positives").sum().alias("__positives"),
            pl.col("__negatives").sum().alias("__negatives"),
            pl.col("__rank_sum_pos").sum().alias("__rank_sum_pos"),
        ])
    ).to_dicts()
    values: dict[tuple[Any, ...], float] = {}
    for row in rows:
        positives = int(row.get("__positives") or 0)
        negatives = int(row.get("__negatives") or 0)
        if not positives or not negatives:
            values[_metric_key(row, keys)] = 0.0
            continue
        rank_sum = float(row.get("__rank_sum_pos") or 0.0)
        values[_metric_key(row, keys)] = (rank_sum - positives * (positives + 1) / 2) / (positives * negatives)
    return values


def _model_backtesting_ks_by_group(lf: Any, group_cols: list[str]) -> dict[tuple[Any, ...], float]:
    pl = _polars()
    keys = _metric_group_cols(group_cols)
    score_counts = lf.group_by([*keys, "__score"]).agg([
        (pl.col("__target") == 1).sum().alias("__positives_at_score"),
        (pl.col("__target") != 1).sum().alias("__negatives_at_score"),
    ])
    rows = _collect_streaming(
        score_counts
        .sort([*keys, "__score"], descending=[False] * len(keys) + [True])
        .with_columns([
            pl.col("__positives_at_score").sum().over(keys).alias("__positives"),
            pl.col("__negatives_at_score").sum().over(keys).alias("__negatives"),
            pl.col("__positives_at_score").cum_sum().over(keys).alias("__cum_pos"),
            pl.col("__negatives_at_score").cum_sum().over(keys).alias("__cum_neg"),
        ])
        .with_columns(
            pl.when((pl.col("__positives") > 0) & (pl.col("__negatives") > 0))
            .then((pl.col("__cum_pos") / pl.col("__positives") - pl.col("__cum_neg") / pl.col("__negatives")).abs())
            .otherwise(0.0)
            .alias("__ks_point")
        )
        .group_by(keys)
        .agg(pl.col("__ks_point").max().alias("ks"))
    ).to_dicts()
    return {_metric_key(row, keys): float(row.get("ks") or 0.0) for row in rows}


def _model_backtesting_metrics_by_group(
    lf: Any,
    group_cols: list[str],
    threshold: float,
    selected_metrics: set[str],
) -> list[dict[str, Any]]:
    keys = _metric_group_cols(group_cols)
    count_rows = _model_backtesting_count_rows(lf, group_cols)
    auc_by_key = _model_backtesting_auc_by_group(lf, group_cols) if selected_metrics & {"auc", "gini"} else {}
    ks_by_key = _model_backtesting_ks_by_group(lf, group_cols) if "ks" in selected_metrics else {}
    items: list[dict[str, Any]] = []
    for row in count_rows:
        key = _metric_key(row, keys)
        metrics = _model_backtesting_metrics_from_counts(
            row,
            selected_metrics=selected_metrics,
            auc=auc_by_key.get(key),
            ks=ks_by_key.get(key),
        )
        item = {column: row.get(column) for column in group_cols}
        item.update(_filter_model_backtesting_summary(metrics, selected_metrics))
        if selected_metrics & _MODEL_BACKTESTING_CONFUSION_METRICS:
            item["confusion_matrix"] = metrics["confusion_matrix"]
        if group_cols:
            item["group"] = _group_label(item, group_cols)
        return_item = {key_name: value for key_name, value in item.items() if key_name != "__scope"}
        items.append(return_item)
    return items


def _segment_breakdown_group_label(segment_column: str, value: Any) -> str:
    return f"{segment_column}={'' if value is None else value}"


def _segment_path_label(values: dict[str, Any], columns: list[str]) -> str:
    return " · ".join(
        f"{column}={'' if values.get(column) is None else values.get(column)}"
        for column in columns
    )


def _annotate_segment_breakdown_item(item: dict[str, Any], segment_column: str) -> dict[str, Any]:
    value = item.get(segment_column)
    annotated = dict(item)
    annotated["segment_column"] = segment_column
    annotated["segment_value"] = value
    annotated["group"] = _segment_breakdown_group_label(segment_column, value)
    return annotated


def _annotate_segment_cascade_item(item: dict[str, Any], prefix_cols: list[str]) -> dict[str, Any]:
    segment_column = prefix_cols[-1]
    value = item.get(segment_column)
    parent_cols = prefix_cols[:-1]
    annotated = dict(item)
    annotated["segment_level"] = len(prefix_cols)
    annotated["segment_column"] = segment_column
    annotated["segment_value"] = value
    annotated["parent_group"] = _segment_path_label(item, parent_cols) if parent_cols else ""
    annotated["group"] = _segment_path_label(item, prefix_cols)
    return annotated


def _model_backtesting_segment_breakdown_metrics(
    lf: Any,
    segment_cols: list[str],
    threshold: float,
    selected_metrics: set[str],
) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for segment_col in segment_cols:
        items.extend(
            _annotate_segment_breakdown_item(item, segment_col)
            for item in _model_backtesting_metrics_by_group(lf, [segment_col], threshold, selected_metrics)
        )
    return items


def _model_backtesting_segment_cascade_metrics(
    lf: Any,
    segment_cols: list[str],
    threshold: float,
    selected_metrics: set[str],
) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for index in range(len(segment_cols)):
        prefix_cols = segment_cols[: index + 1]
        items.extend(
            _annotate_segment_cascade_item(item, prefix_cols)
            for item in _model_backtesting_metrics_by_group(lf, prefix_cols, threshold, selected_metrics)
        )
    return items


def _model_backtesting_period_segment_breakdown_metrics(
    lf: Any,
    period_col: str,
    segment_cols: list[str],
    threshold: float,
    selected_metrics: set[str],
) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for segment_col in segment_cols:
        for item in _model_backtesting_metrics_by_group(lf, [period_col, segment_col], threshold, selected_metrics):
            annotated = _annotate_segment_breakdown_item(item, segment_col)
            period_value = item.get(period_col)
            if period_col != "period":
                annotated.pop(period_col, None)
            annotated["period"] = period_value
            items.append(annotated)
    return items


def _model_backtesting_period_segment_cascade_metrics(
    lf: Any,
    period_col: str,
    segment_cols: list[str],
    threshold: float,
    selected_metrics: set[str],
) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for index in range(len(segment_cols)):
        prefix_cols = segment_cols[: index + 1]
        group_cols = [period_col, *prefix_cols]
        for item in _model_backtesting_metrics_by_group(lf, group_cols, threshold, selected_metrics):
            annotated = _annotate_segment_cascade_item(item, prefix_cols)
            period_value = item.get(period_col)
            if period_col != "period":
                annotated.pop(period_col, None)
            annotated["period"] = period_value
            items.append(annotated)
    return items


def _model_backtesting_engine(config: dict[str, Any]) -> str:
    raw = str(
        config.get("engine")
        or config.get("backtesting_engine")
        or config.get("metrics_engine")
        or "polars"
    ).strip().lower().replace("_", "-")
    if raw in {"polars", "fast", "native"}:
        return "polars"
    if raw in {"sklearn", "scikit", "scikit-learn", "scikit_learn"}:
        return "sklearn"
    raise RuntimeError("etl_model_backtesting engine debe ser 'polars' o 'sklearn'.")


def _model_backtesting(frame: Any, config: dict[str, Any]) -> dict[str, Any]:
    engine = _model_backtesting_engine(config)
    if engine == "sklearn":
        return _model_backtesting_sklearn(frame, config)
    return _model_backtesting_polars(frame, config)


def _model_backtesting_polars(frame: Any, config: dict[str, Any]) -> dict[str, Any]:
    pl = _polars()
    target = str(config.get("y_true_column") or config.get("target_column") or config.get("target") or "target")
    score = str(
        config.get("y_proba_column")
        or config.get("score_column")
        or config.get("proba_column")
        or config.get("score")
        or "score"
    )
    prediction = str(
        config.get("y_pred_column")
        or config.get("prediction_column")
        or config.get("pred_column")
        or config.get("prediction")
        or ""
    )
    threshold = float(config.get("threshold") or 0.5)
    period_col = str(config.get("period_column") or "")
    available_columns = _frame_columns(frame)
    segment_cols = _model_backtesting_segment_columns(config, available_columns)
    selected_metrics = _model_backtesting_selected_metrics(config)
    auc_method, auc_bins = _model_backtesting_auc_config(config)
    if period_col:
        segment_cols = [column for column in segment_cols if column != period_col]
    required_columns = [score, target] + ([prediction] if prediction else [])
    missing = [column for column in required_columns if column not in available_columns]
    if missing:
        raise RuntimeError(f"etl_model_backtesting no encuentra columna(s): {', '.join(missing)}")
    period_col = period_col if period_col in available_columns else ""
    base = _model_backtesting_base_frame(
        frame,
        config,
        score_col=score,
        target_col=target,
        prediction_col=prediction,
        threshold=threshold,
        period_col=period_col,
        segment_cols=segment_cols,
        score_dtype=pl.Float64 if auc_method == "exact" else pl.Float32,
    )
    cube_started_at = time.perf_counter()
    dimension_cols = ["__scope", *([period_col] if period_col else []), *segment_cols]
    cube = _model_backtesting_metric_cube(
        base,
        dimension_cols=dimension_cols,
        selected_metrics=selected_metrics,
        auc_method=auc_method,
        auc_bins=auc_bins,
    )
    cube_seconds = time.perf_counter() - cube_started_at
    metrics_cache: dict[tuple[str, ...], list[dict[str, Any]]] = {}

    def metrics_for(group_cols: list[str]) -> list[dict[str, Any]]:
        key = tuple(group_cols)
        if key not in metrics_cache:
            metrics_cache[key] = _model_backtesting_metrics_from_cube(
                cube,
                group_cols,
                selected_metrics,
            )
        return [dict(item) for item in metrics_cache[key]]

    summary_items = metrics_for([])
    if not summary_items or int(summary_items[0].get("rows") or 0) <= 0:
        raise RuntimeError("etl_model_backtesting no encontró filas válidas con y_true/y_proba.")
    summary = summary_items[0]
    confusion_matrix = summary.pop("confusion_matrix", None)
    out = {"summary": _filter_model_backtesting_summary(summary, selected_metrics)}
    if confusion_matrix is not None and selected_metrics & _MODEL_BACKTESTING_CONFUSION_METRICS:
        out["confusion_matrix"] = confusion_matrix
    out["period_column"] = period_col
    out["segment_columns"] = segment_cols
    out["auc_method"] = auc_method
    out["auc_bins"] = auc_bins if auc_method == "approximate" else None
    out["calculation"] = {
        "strategy": "single_pass_metric_cube",
        "source_passes": 1,
        "cube_rows": int(cube.height),
        "cube_seconds": round(cube_seconds, 6),
    }
    if period_col:
        period_items = metrics_for([period_col])
        for item in period_items:
            period_value = item.get(period_col)
            # Report consumers must not need to know the configured source
            # column. ``period`` is the stable contract; the original column is
            # retained for traceability and backwards-compatible table output.
            item["period"] = period_value
            item["group"] = "" if period_value is None else str(period_value)
        out["metrics_by_period"] = period_items
    if segment_cols:
        segment_cascade: list[dict[str, Any]] = []
        for index in range(len(segment_cols)):
            prefix_cols = segment_cols[: index + 1]
            segment_cascade.extend(
                _annotate_segment_cascade_item(item, prefix_cols)
                for item in metrics_for(prefix_cols)
            )
        out["metrics_by_segment_cascade"] = segment_cascade
        segment_breakdown: list[dict[str, Any]] = []
        for segment_col in segment_cols:
            segment_breakdown.extend(
                _annotate_segment_breakdown_item(item, segment_col)
                for item in metrics_for([segment_col])
            )
        out["metrics_by_segment_breakdown"] = segment_breakdown
        out["metrics_by_segment"] = metrics_for(segment_cols)
    if period_col and segment_cols:
        period_segment_cascade: list[dict[str, Any]] = []
        for index in range(len(segment_cols)):
            prefix_cols = segment_cols[: index + 1]
            for item in metrics_for([period_col, *prefix_cols]):
                annotated = _annotate_segment_cascade_item(item, prefix_cols)
                period_value = item.get(period_col)
                if period_col != "period":
                    annotated.pop(period_col, None)
                annotated["period"] = period_value
                period_segment_cascade.append(annotated)
        out["metrics_by_period_segment_cascade"] = period_segment_cascade

        period_segment_breakdown: list[dict[str, Any]] = []
        for segment_col in segment_cols:
            for item in metrics_for([period_col, segment_col]):
                annotated = _annotate_segment_breakdown_item(item, segment_col)
                period_value = item.get(period_col)
                if period_col != "period":
                    annotated.pop(period_col, None)
                annotated["period"] = period_value
                period_segment_breakdown.append(annotated)
        out["metrics_by_period_segment_breakdown"] = period_segment_breakdown

        raw_items = metrics_for([period_col, *segment_cols])
        period_segment_items = []
        for item in raw_items:
            segment_values = {column: item.get(column) for column in segment_cols}
            period_segment_items.append({
                "group": _group_label(segment_values, segment_cols),
                "period": item.get(period_col),
                **segment_values,
                **{
                    key: value
                    for key, value in item.items()
                    if key not in {period_col, *segment_cols, "group"}
                },
            })
        out["metrics_by_period_segment"] = period_segment_items
    return out


def _model_backtesting_eager_frame(frame: Any) -> Any:
    if hasattr(frame, "collect"):
        return _collect_streaming(frame)
    return frame


def _binary_metrics_sklearn_frame(df: Any, threshold: float) -> dict[str, Any]:
    try:
        from sklearn.metrics import (  # type: ignore
            accuracy_score,
            confusion_matrix,
            f1_score,
            precision_score,
            recall_score,
            roc_auc_score,
        )
    except ImportError as exc:
        raise RuntimeError("etl_model_backtesting engine='sklearn' requiere scikit-learn instalado.") from exc

    y_true = df["__target"].to_numpy()
    y_score = df["__score"].to_numpy()
    y_pred = df["__prediction"].to_numpy() if "__prediction" in df.columns else (y_score >= threshold).astype(int)
    positives = int((y_true == 1).sum())
    negatives = int(len(y_true) - positives)
    tn, fp, fn, tp = [int(value) for value in confusion_matrix(y_true, y_pred, labels=[0, 1]).ravel()]
    try:
        auc = float(roc_auc_score(y_true, y_score))
    except ValueError:
        auc = 0.0
    return {
        "rows": int(len(y_true)),
        "engine": "sklearn",
        "auc": auc,
        "gini": 2 * auc - 1,
        "ks": _ks_arrays(y_score, y_true),
        "precision": float(precision_score(y_true, y_pred, zero_division=0)),
        "recall": float(recall_score(y_true, y_pred, zero_division=0)),
        "f1_score": float(f1_score(y_true, y_pred, zero_division=0)),
        "accuracy": float(accuracy_score(y_true, y_pred)),
        "specificity": _safe_ratio(tn, tn + fp),
        "confusion_matrix": {"tp": tp, "fp": fp, "tn": tn, "fn": fn},
        "positive_rate": _safe_ratio(positives, len(y_true)),
        "negative_rate": _safe_ratio(negatives, len(y_true)),
    }


def _group_metrics_sklearn_frame(
    df: Any,
    group_cols: list[str],
    threshold: float,
    selected_metrics: set[str],
) -> list[dict[str, Any]]:
    items = []
    for group_values in _group_values(df, group_cols):
        subset = _group_filter(df, group_values)
        metrics = _binary_metrics_sklearn_frame(subset, threshold)
        confusion_matrix = metrics.pop("confusion_matrix")
        item = {
            "group": _group_label(group_values, group_cols),
            **group_values,
            **_filter_model_backtesting_summary(metrics, selected_metrics),
        }
        if selected_metrics & _MODEL_BACKTESTING_CONFUSION_METRICS:
            item["confusion_matrix"] = confusion_matrix
        items.append(item)
    return items


def _period_segment_metrics_sklearn_frame(
    df: Any,
    period_col: str,
    segment_cols: list[str],
    threshold: float,
    selected_metrics: set[str],
) -> list[dict[str, Any]]:
    items = []
    group_cols = [period_col, *segment_cols]
    for group_values in _group_values(df, group_cols):
        subset = _group_filter(df, group_values)
        metrics = _binary_metrics_sklearn_frame(subset, threshold)
        confusion_matrix = metrics.pop("confusion_matrix")
        segment_values = {column: group_values.get(column) for column in segment_cols}
        item = {
            "group": _group_label(segment_values, segment_cols),
            "period": group_values.get(period_col),
            **segment_values,
            **_filter_model_backtesting_summary(metrics, selected_metrics),
        }
        if selected_metrics & _MODEL_BACKTESTING_CONFUSION_METRICS:
            item["confusion_matrix"] = confusion_matrix
        items.append(item)
    return items


def _segment_breakdown_metrics_sklearn_frame(
    df: Any,
    segment_cols: list[str],
    threshold: float,
    selected_metrics: set[str],
) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for segment_col in segment_cols:
        items.extend(
            _annotate_segment_breakdown_item(item, segment_col)
            for item in _group_metrics_sklearn_frame(df, [segment_col], threshold, selected_metrics)
        )
    return items


def _segment_cascade_metrics_sklearn_frame(
    df: Any,
    segment_cols: list[str],
    threshold: float,
    selected_metrics: set[str],
) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for index in range(len(segment_cols)):
        prefix_cols = segment_cols[: index + 1]
        items.extend(
            _annotate_segment_cascade_item(item, prefix_cols)
            for item in _group_metrics_sklearn_frame(df, prefix_cols, threshold, selected_metrics)
        )
    return items


def _period_segment_breakdown_metrics_sklearn_frame(
    df: Any,
    period_col: str,
    segment_cols: list[str],
    threshold: float,
    selected_metrics: set[str],
) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for segment_col in segment_cols:
        for item in _group_metrics_sklearn_frame(df, [period_col, segment_col], threshold, selected_metrics):
            annotated = _annotate_segment_breakdown_item(item, segment_col)
            period_value = item.get(period_col)
            if period_col != "period":
                annotated.pop(period_col, None)
            annotated["period"] = period_value
            items.append(annotated)
    return items


def _period_segment_cascade_metrics_sklearn_frame(
    df: Any,
    period_col: str,
    segment_cols: list[str],
    threshold: float,
    selected_metrics: set[str],
) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for index in range(len(segment_cols)):
        prefix_cols = segment_cols[: index + 1]
        for item in _group_metrics_sklearn_frame(df, [period_col, *prefix_cols], threshold, selected_metrics):
            annotated = _annotate_segment_cascade_item(item, prefix_cols)
            period_value = item.get(period_col)
            if period_col != "period":
                annotated.pop(period_col, None)
            annotated["period"] = period_value
            items.append(annotated)
    return items


def _model_backtesting_sklearn(frame: Any, config: dict[str, Any]) -> dict[str, Any]:
    target = str(config.get("y_true_column") or config.get("target_column") or config.get("target") or "target")
    score = str(
        config.get("y_proba_column")
        or config.get("score_column")
        or config.get("proba_column")
        or config.get("score")
        or "score"
    )
    prediction = str(
        config.get("y_pred_column")
        or config.get("prediction_column")
        or config.get("pred_column")
        or config.get("prediction")
        or ""
    )
    threshold = float(config.get("threshold") or 0.5)
    period_col = str(config.get("period_column") or "")
    available_columns = _frame_columns(frame)
    segment_cols = _model_backtesting_segment_columns(config, available_columns)
    selected_metrics = _model_backtesting_selected_metrics(config)
    if period_col:
        segment_cols = [column for column in segment_cols if column != period_col]
    required_columns = [score, target] + ([prediction] if prediction else [])
    missing = [column for column in required_columns if column not in available_columns]
    if missing:
        raise RuntimeError(f"etl_model_backtesting no encuentra columna(s): {', '.join(missing)}")
    period_col = period_col if period_col in available_columns else ""
    base = _model_backtesting_base_frame(
        frame,
        config,
        score_col=score,
        target_col=target,
        prediction_col=prediction,
        threshold=threshold,
        period_col=period_col,
        segment_cols=segment_cols,
    )
    # Backtesting must preserve the statistical population. Sampling here can
    # alter discrimination, calibration, segment and period metrics.
    df = _collect_streaming(base)
    if df.height <= 0:
        raise RuntimeError("etl_model_backtesting no encontró filas válidas con y_true/y_proba.")
    metrics = _binary_metrics_sklearn_frame(df, threshold)
    confusion_matrix = metrics.pop("confusion_matrix")
    out = {"summary": _filter_model_backtesting_summary(metrics, selected_metrics)}
    if selected_metrics & _MODEL_BACKTESTING_CONFUSION_METRICS:
        out["confusion_matrix"] = confusion_matrix
    out["period_column"] = period_col
    out["segment_columns"] = segment_cols
    out["auc_method"] = "exact"
    out["auc_bins"] = None
    if period_col:
        period_items = _group_metrics_sklearn_frame(
            df,
            [period_col],
            threshold,
            selected_metrics,
        )
        for item in period_items:
            period_value = item.get(period_col)
            item["period"] = period_value
            item["group"] = "" if period_value is None else str(period_value)
        out["metrics_by_period"] = period_items
    if segment_cols:
        out["metrics_by_segment_cascade"] = _segment_cascade_metrics_sklearn_frame(
            df,
            segment_cols,
            threshold,
            selected_metrics,
        )
        out["metrics_by_segment_breakdown"] = _segment_breakdown_metrics_sklearn_frame(
            df,
            segment_cols,
            threshold,
            selected_metrics,
        )
        out["metrics_by_segment"] = _group_metrics_sklearn_frame(
            df,
            segment_cols,
            threshold,
            selected_metrics,
        )
    if period_col and segment_cols:
        out["metrics_by_period_segment_cascade"] = _period_segment_cascade_metrics_sklearn_frame(
            df,
            period_col,
            segment_cols,
            threshold,
            selected_metrics,
        )
        out["metrics_by_period_segment_breakdown"] = _period_segment_breakdown_metrics_sklearn_frame(
            df,
            period_col,
            segment_cols,
            threshold,
            selected_metrics,
        )
        out["metrics_by_period_segment"] = _period_segment_metrics_sklearn_frame(
            df,
            period_col,
            segment_cols,
            threshold,
            selected_metrics,
        )
    return out


def _model_backtesting_segment_columns(config: dict[str, Any], available_columns: Iterable[str]) -> list[str]:
    available = set(available_columns)
    raw_columns: list[Any] = []
    if isinstance(config.get("segment_columns"), list):
        raw_columns.extend(config.get("segment_columns") or [])
    raw_columns.extend([
        config.get("segment_column"),
        config.get("segment"),
        config.get("group_column"),
    ])
    columns: list[str] = []
    seen: set[str] = set()
    for raw in raw_columns:
        column = str(raw or "").strip()
        if not column or column in seen or column not in available:
            continue
        seen.add(column)
        columns.append(column)
        if len(columns) >= 3:
            break
    return columns


def _model_backtesting_rows(df: Any, score_col: str, target_col: str, prediction_col: str = "") -> list[tuple[float, int, Optional[int]]]:
    columns = [score_col, target_col] + ([prediction_col] if prediction_col else [])
    missing = [column for column in columns if column not in df.columns]
    if missing:
        raise RuntimeError(f"etl_model_backtesting no encuentra columna(s): {', '.join(missing)}")
    rows: list[tuple[float, int, Optional[int]]] = []
    for row in df.select(columns).drop_nulls(subset=[score_col, target_col]).to_dicts():
        score = _parse_number_value(row.get(score_col))
        target = _parse_number_value(row.get(target_col))
        prediction = _parse_number_value(row.get(prediction_col)) if prediction_col else None
        if score is None or target is None:
            continue
        rows.append((float(score), int(round(target)), None if prediction is None else int(round(prediction))))
    if not rows:
        raise RuntimeError("etl_model_backtesting no encontró filas válidas con y_true/y_proba.")
    return rows


def _binary_metrics(
    rows: list[tuple[float, int, Optional[int]]],
    threshold: float,
    *,
    require_sklearn: bool = False,
) -> dict[str, Any]:
    positives = sum(1 for _, y, _ in rows if y == 1)
    negatives = len(rows) - positives
    y_score = [score for score, _, _ in rows]
    y_true = [target for _, target, _ in rows]
    y_pred = [prediction if prediction is not None else int(score >= threshold) for score, _, prediction in rows]
    engine = "dagflow"
    try:
        from sklearn.metrics import (  # type: ignore
            accuracy_score,
            confusion_matrix,
            f1_score,
            precision_score,
            recall_score,
            roc_auc_score,
        )

        tn, fp, fn, tp = [int(value) for value in confusion_matrix(y_true, y_pred, labels=[0, 1]).ravel()]
        precision = float(precision_score(y_true, y_pred, zero_division=0))
        recall = float(recall_score(y_true, y_pred, zero_division=0))
        f1 = float(f1_score(y_true, y_pred, zero_division=0))
        accuracy = float(accuracy_score(y_true, y_pred))
        try:
            auc = float(roc_auc_score(y_true, y_score))
        except ValueError:
            auc = 0.0
        engine = "sklearn"
    except ImportError as exc:
        if require_sklearn:
            raise RuntimeError("etl_model_backtesting engine='sklearn' requiere scikit-learn instalado.") from exc
        tp = sum(1 for prediction, y in zip(y_pred, y_true) if prediction == 1 and y == 1)
        fp = sum(1 for prediction, y in zip(y_pred, y_true) if prediction == 1 and y == 0)
        tn = sum(1 for prediction, y in zip(y_pred, y_true) if prediction == 0 and y == 0)
        fn = sum(1 for prediction, y in zip(y_pred, y_true) if prediction == 0 and y == 1)
        precision = tp / max(1, tp + fp)
        recall = tp / max(1, tp + fn)
        f1 = 2 * precision * recall / max(1e-12, precision + recall)
        accuracy = (tp + tn) / max(1, len(rows))
        auc = _auc(rows)
    return {
        "rows": len(rows),
        "engine": engine,
        "auc": auc,
        "gini": 2 * auc - 1,
        "ks": _ks(rows),
        "precision": precision,
        "recall": recall,
        "f1_score": f1,
        "accuracy": accuracy,
        "specificity": _safe_ratio(tn, tn + fp),
        "confusion_matrix": {"tp": tp, "fp": fp, "tn": tn, "fn": fn},
        "positive_rate": positives / max(1, len(rows)),
        "negative_rate": negatives / max(1, len(rows)),
    }


def _auc(rows: list[tuple[float, int, Optional[int]]]) -> float:
    score_counts: dict[float, dict[str, int]] = {}
    for score, target, _ in rows:
        counts = score_counts.setdefault(float(score), {"rows": 0, "positives": 0})
        counts["rows"] += 1
        counts["positives"] += int(target == 1)
    pos = sum(counts["positives"] for counts in score_counts.values())
    neg = len(rows) - pos
    if not pos or not neg:
        return 0.0
    rank_sum = 0.0
    rows_before = 0
    for score in sorted(score_counts):
        counts = score_counts[score]
        average_rank = rows_before + 1 + (counts["rows"] - 1) / 2
        rank_sum += average_rank * counts["positives"]
        rows_before += counts["rows"]
    return (rank_sum - pos * (pos + 1) / 2) / (pos * neg)


def _ks(rows: list[tuple[float, int, Optional[int]]]) -> float:
    score_counts: dict[float, dict[str, int]] = {}
    for score, target, _ in rows:
        counts = score_counts.setdefault(float(score), {"positives": 0, "negatives": 0})
        if target == 1:
            counts["positives"] += 1
        else:
            counts["negatives"] += 1
    pos = sum(counts["positives"] for counts in score_counts.values())
    neg = sum(counts["negatives"] for counts in score_counts.values())
    if not pos or not neg:
        return 0.0
    cum_pos = cum_neg = 0
    best = 0.0
    for score in sorted(score_counts, reverse=True):
        counts = score_counts[score]
        cum_pos += counts["positives"]
        cum_neg += counts["negatives"]
        best = max(best, abs(cum_pos / pos - cum_neg / neg))
    return best


def _ks_arrays(y_score: Any, y_true: Any) -> float:
    score_counts: dict[float, dict[str, int]] = {}
    for score, target in zip(y_score, y_true):
        counts = score_counts.setdefault(float(score), {"positives": 0, "negatives": 0})
        if int(round(float(target))) == 1:
            counts["positives"] += 1
        else:
            counts["negatives"] += 1
    pos = sum(counts["positives"] for counts in score_counts.values())
    neg = sum(counts["negatives"] for counts in score_counts.values())
    if not pos or not neg:
        return 0.0
    cum_pos = cum_neg = 0
    best = 0.0
    for score in sorted(score_counts, reverse=True):
        counts = score_counts[score]
        cum_pos += counts["positives"]
        cum_neg += counts["negatives"]
        best = max(best, abs(cum_pos / pos - cum_neg / neg))
    return best


def _group_values(df: Any, group_cols: list[str]) -> list[dict[str, Any]]:
    if not group_cols:
        return []
    return df.select(group_cols).unique().to_dicts()


def _group_filter(df: Any, values: dict[str, Any]) -> Any:
    import polars as pl

    condition = None
    for column, value in values.items():
        part = pl.col(column).is_null() if value is None else pl.col(column) == value
        condition = part if condition is None else condition & part
    return df.filter(condition) if condition is not None else df


def _group_label(values: dict[str, Any], group_cols: list[str]) -> str:
    if len(group_cols) == 1:
        return "" if values.get(group_cols[0]) is None else str(values.get(group_cols[0]))
    return " · ".join(
        f"{column}={'' if values.get(column) is None else values.get(column)}"
        for column in group_cols
    )


def _group_metrics(
    df: Any,
    group_cols: list[str],
    score_col: str,
    target_col: str,
    prediction_col: str,
    threshold: float,
    selected_metrics: set[str],
    *,
    require_sklearn: bool = False,
) -> list[dict[str, Any]]:
    items = []
    for group_values in _group_values(df, group_cols):
        subset = _group_filter(df, group_values)
        metrics = _binary_metrics(
            _model_backtesting_rows(subset, score_col, target_col, prediction_col),
            threshold,
            require_sklearn=require_sklearn,
        )
        confusion_matrix = metrics.pop("confusion_matrix")
        item = {
            "group": _group_label(group_values, group_cols),
            **group_values,
            **_filter_model_backtesting_summary(metrics, selected_metrics),
        }
        if selected_metrics & _MODEL_BACKTESTING_CONFUSION_METRICS:
            item["confusion_matrix"] = confusion_matrix
        items.append(item)
    return items


def _period_segment_metrics(
    df: Any,
    period_col: str,
    segment_cols: list[str],
    score_col: str,
    target_col: str,
    prediction_col: str,
    threshold: float,
    selected_metrics: set[str],
    *,
    require_sklearn: bool = False,
) -> list[dict[str, Any]]:
    items = []
    group_cols = [period_col, *segment_cols]
    for group_values in _group_values(df, group_cols):
        subset = _group_filter(df, group_values)
        metrics = _binary_metrics(
            _model_backtesting_rows(subset, score_col, target_col, prediction_col),
            threshold,
            require_sklearn=require_sklearn,
        )
        confusion_matrix = metrics.pop("confusion_matrix")
        segment_values = {column: group_values.get(column) for column in segment_cols}
        item = {
            "group": _group_label(segment_values, segment_cols),
            "period": group_values.get(period_col),
            **segment_values,
            **_filter_model_backtesting_summary(metrics, selected_metrics),
        }
        if selected_metrics & _MODEL_BACKTESTING_CONFUSION_METRICS:
            item["confusion_matrix"] = confusion_matrix
        items.append(item)
    return items


def _read_excel_lazy(pl: Any, config: dict[str, Any]) -> Any:
    from openpyxl import load_workbook

    path = _required_path(config, "path")
    sheet_name = config.get("sheet_name") or config.get("sheet")
    if Path(path).suffix.casefold() == ".xls":
        return read_polars_excel(pl, path, sheet_name=sheet_name).lazy()
    wb = load_workbook(path, read_only=True, data_only=True)
    ws = wb[sheet_name] if sheet_name else wb[wb.sheetnames[0]]
    rows = list(ws.iter_rows(values_only=True))
    if not rows:
        return pl.DataFrame().lazy()
    header = [str(item) if item is not None else f"column_{idx + 1}" for idx, item in enumerate(rows[0])]
    data = [dict(zip(header, row)) for row in rows[1:]]
    return pl.DataFrame(data).lazy()


def _write_excel(df: Any, output_path: str, *, sheet_name: str = "data") -> None:
    if hasattr(df, "write_excel") and df.height <= 1_048_575:
        try:
            safe_sheet = "".join(ch for ch in (sheet_name or "data") if ch not in r'[]:*?/\\')[:31] or "data"
            df.write_excel(output_path, worksheet=safe_sheet, autofilter=True, autofit=True)
            return
        except Exception:
            pass

    from openpyxl import Workbook

    safe_sheet = "".join(ch for ch in (sheet_name or "data") if ch not in r'[]:*?/\\')[:31] or "data"
    wb = Workbook(write_only=True)
    max_excel_rows = 1_048_576
    rows_per_sheet = max_excel_rows - 1
    ws = None
    written_in_sheet = 0
    sheet_index = 1
    for row_index, row in enumerate(df.iter_rows()):
        if ws is None or written_in_sheet >= rows_per_sheet:
            title = safe_sheet if sheet_index == 1 else f"{safe_sheet[:27]}_{sheet_index}"
            ws = wb.create_sheet(title=title[:31])
            ws.append(df.columns)
            written_in_sheet = 0
            sheet_index += 1
        ws.append(list(row))
        written_in_sheet += 1
    if ws is None:
        ws = wb.create_sheet(title=safe_sheet)
        ws.append(df.columns)
    wb.save(output_path)
