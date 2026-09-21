"""Execution adapter for Data Quality LZ, isolated from ETL quality."""
from __future__ import annotations

import csv
import hashlib
import time
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from sqlalchemy import select

from ..models.data_quality_profile import DataQualityProfile
from ..models.integration_connection import IntegrationConnection, IntegrationProvider
from ..services import data_quality_lz as quality
from ..services import odbc_runner
from ..services.runtime_locks import acquire_runtime_lock, release_runtime_lock


class QualityCancelled(Exception):
    pass


def execute(ctx, node) -> int:
    from .executors import (
        CANCELLED_RETURN_CODE, _emit_xcom, _odbc_rows_to_dataframe,
        dataframe_cache_output_path, materialize_dataframe_cache,
    )

    config = dict(node.config or {})
    quality.validate_config(config)
    conn = ctx.db.get(IntegrationConnection, int(config["connection_id"]))
    if not conn or not conn.is_active or conn.provider != IntegrationProvider.IMPALA_ODBC:
        raise ValueError("Selecciona una conexión Impala ODBC activa.")
    dsn = str((conn.config or {}).get("dsn") or "").strip()
    if not dsn:
        raise ValueError("La conexión Impala ODBC no tiene DSN configurado.")

    def fetch(sql):
        if ctx.cancel_event.is_set():
            raise QualityCancelled()
        ctx.log("system", f"[Data Quality LZ] SQL: {sql}")
        timeout = int(config.get("query_timeout_seconds", 300))
        dsn_key = hashlib.sha256(dsn.strip().lower().encode()).hexdigest()
        lock_key = None
        deadline = time.monotonic() + timeout
        waiting_logged = False
        while lock_key is None:
            if ctx.cancel_event.is_set():
                raise QualityCancelled()
            for slot in range(2):
                candidate = f"quality_lz:{dsn_key}:{slot}"
                acquired, _ = acquire_runtime_lock(
                    ctx.db, lock_key=candidate, owner_type="data_quality_lz",
                    execution_id=ctx.execution_id, node_key=node.node_key, ttl_seconds=timeout + 120,
                )
                if acquired:
                    lock_key = candidate
                    break
            if lock_key is None:
                if not waiting_logged:
                    ctx.log("system", "[Data Quality LZ] Esperando capacidad: máximo dos consultas de calidad por DSN.")
                    waiting_logged = True
                if time.monotonic() >= deadline:
                    raise RuntimeError("Se agotó el tiempo esperando capacidad de la conexión Impala.")
                time.sleep(0.25)
        try:
            result = odbc_runner.fetch_rows(
                dsn, sql, timeout_seconds=timeout,
                execution_id=ctx.execution_id, node_key=node.node_key, cancel_event=ctx.cancel_event,
            )
        finally:
            release_runtime_lock(ctx.db, lock_key=lock_key, execution_id=ctx.execution_id, node_key=node.node_key)
        if ctx.cancel_event.is_set() or result.exit_code == CANCELLED_RETURN_CODE:
            raise QualityCancelled()
        if not result.ok:
            raise RuntimeError(result.message or "La consulta de Impala falló.")
        return result

    rows = []
    tables = [{"name": name} for name in quality.simple_table_names(config)] if quality.simple_mode(config) else config["tables"]
    for index, table in enumerate(tables, 1):
        name = quality.table_identifier(table["name"])
        sql_name = quality.sql_table_identifier(name)
        ctx.log("system", f"[Data Quality LZ] Tabla {index}/{len(tables)}: {name}")
        try:
            schema = quality.describe_columns(fetch(f"DESCRIBE {sql_name}").rows)
            # Do not rely on client-supplied metadata to enforce partition policy.
            stats_rows, stats_columns = [], []
            try:
                stats = fetch(f"SHOW TABLE STATS {sql_name}")
                stats_rows, stats_columns = stats.rows, stats.columns
                partitions = quality.partition_columns_before_rows(stats_columns)
            except RuntimeError:
                if quality.protected_table(name):
                    raise ValueError(f"{name}: no fue posible verificar las particiones. No se leerán sus registros.")
                partitions = []
                if quality.simple_mode(config):
                    raise ValueError(f"{name}: no se pudo verificar el periodo. Reintenta o usa Personalizado.")
            if quality.simple_mode(config):
                table = quality.resolve_simple_table(config, name, schema, stats_rows, stats_columns)
                ctx.log("system", f"[Data Quality LZ] {name}: actual {table['current']['label']}; referencia {(table.get('reference') or {}).get('label', 'no requerida')}.")
            scopes = {key: quality.scope_sql(name, table[key], schema, partitions)
                      for key in ("current", "reference") if table.get(key) is not None}
            if "reference" in scopes and scopes["reference"] == scopes["current"]:
                raise ValueError("Los filtros actual y de referencia son idénticos. Selecciona dos cortes diferentes.")
            metrics, rules = quality.metrics_for_table(table, schema)
            profiles, reused = {}, False
            # Baseline first; persisted current profiles can become next run's baseline.
            for scope_name in ("reference", "current"):
                if scope_name not in scopes:
                    continue
                identity = quality.profile_identity(conn.id, name, scopes[scope_name], schema, metrics, connection_scope=dsn.strip().casefold())
                cached = None
                if scope_name == "reference" and config.get("reuse_reference") is True:
                    cached = ctx.db.scalar(select(DataQualityProfile).where(
                        DataQualityProfile.workflow_id == ctx.workflow_id,
                        DataQualityProfile.node_key == node.node_key,
                        DataQualityProfile.identity == identity,
                    ).order_by(DataQualityProfile.id.desc()).limit(1))
                if cached is not None:
                    profiles[scope_name] = cached.profile
                    reused = True
                    ctx.log("system", f"[Data Quality LZ] Referencia inmutable reutilizada de ejecución #{cached.execution_id}, {cached.created_at.isoformat()} UTC.")
                    continue
                profile = quality.collect_profile(
                    name, scopes[scope_name], metrics, int(config.get("batch_size", 25)), fetch,
                    lambda message: ctx.log("system", f"[Data Quality LZ] {scope_name}: {message}"),
                )
                profiles[scope_name] = profile
                ctx.db.add(DataQualityProfile(
                    workflow_id=ctx.workflow_id, execution_id=ctx.execution_id, node_key=node.node_key,
                    identity=identity, table_name=name,
                    period_label=str(table[scope_name].get("label") or scope_name)[:255], profile=profile,
                ))
                ctx.db.commit()
            rows.extend(quality.evaluate(table, rules, profiles["current"], profiles.get("reference"), reused=reused))
        except QualityCancelled:
            return CANCELLED_RETURN_CODE
        except Exception as exc:
            ctx.db.rollback()
            message = str(exc)
            ctx.log("stderr", f"[Data Quality LZ] {name}: {message}")
            rows.append({"table": name, "column": "—", "control": "Evaluación de tabla", "status": "error", "action": "fail", "detail": message})

    if ctx.cancel_event.is_set():
        return CANCELLED_RETURN_CODE
    frame = _odbc_rows_to_dataframe(quality.RESULT_COLUMNS, rows)
    exit_code = materialize_dataframe_cache(ctx, node, frame, config, source_label="Data Quality LZ")
    if exit_code:
        return exit_code
    output_path = dataframe_cache_output_path(ctx, node, config)
    html_path, csv_path = str(Path(output_path).with_suffix(".html")), str(Path(output_path).with_suffix(".csv"))
    generated_at = datetime.now(ZoneInfo("America/Bogota")).isoformat()
    Path(html_path).write_text(quality.report_document(rows, generated_at), encoding="utf-8")
    with open(csv_path, "w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=quality.RESULT_COLUMNS)
        writer.writeheader()
        # Neutralize formula injection when the report is opened in a spreadsheet.
        for row in rows:
            writer.writerow({k: ("'" + v if isinstance(v, str) and v.startswith(("=", "+", "-", "@")) else v) for k, v in row.items()})
    counts = {status: sum(row.get("status") == status for row in rows) for status in quality.STATUS_LABELS}
    attention = [row for row in rows if row.get("status") in {"failed", "warning", "unavailable", "error"}]
    email_rows = attention if config.get("email_only_issues", True) else rows
    summary = " · ".join(f"{quality.STATUS_LABELS[status]}: {count}" for status, count in counts.items() if count)
    _emit_xcom(ctx, "html_path", html_path)
    _emit_xcom(ctx, "csv_path", csv_path)
    _emit_xcom(ctx, "quality_summary", counts)
    _emit_xcom(ctx, "html_table", f"<p>{summary}</p>" + quality.report_table(email_rows, limit=200))
    _emit_xcom(ctx, "text_table", summary + "\n" + "\n".join(f"{r['table']} · {r.get('column', '—')} · {r['control']}: {quality.STATUS_LABELS[r['status']]}" for r in email_rows[:200]))
    _emit_xcom(ctx, "quality_passed", not (counts["failed"] or counts["error"] or counts["unavailable"]))
    ctx.log("stdout", f"[Data Quality LZ] {summary}. Reporte completo: {html_path}")
    # Preserve reports even when a critical rule fails, so failure emails have evidence.
    return 1 if counts["failed"] or counts["error"] or (counts["unavailable"] and config.get("fail_on_incomplete", True)) else 0
