"""Execution adapter for Data Quality LZ, isolated from ETL quality."""
from __future__ import annotations

import json
import hashlib
import time
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from sqlalchemy import select

from ..models.data_quality_profile import DataQualityProfile
from ..models.integration_connection import IntegrationConnection, IntegrationProvider
from ..services import data_quality_lz as quality
from ..services import data_quality_periods as periods
from ..services import odbc_runner
from ..services.report_presentation import localized_rows, write_csv
from ..services.runtime_locks import acquire_runtime_lock, release_runtime_lock


class QualityCancelled(Exception):
    pass


class QualityProgress:
    """Count completed configured controls, not queries started or columns scanned."""

    def __init__(self, ctx, total: int, table_total: int):
        self.ctx = ctx
        self.total = total
        self.completed = 0
        self.table_index = 0
        self.table_total = table_total
        self.table_name = ""
        self.checks_completed = 0
        self.checks_total = 0
        self.period_index = 0
        self.period_total = 0
        self.period_label = ""
        self.emit()

    def emit(self):
        payload = {
            "completed": self.completed, "total": self.total,
            "table_index": self.table_index, "table_total": self.table_total,
            "table_name": self.table_name,
            "checks_completed": self.checks_completed, "checks_total": self.checks_total,
            "period_index": self.period_index, "period_total": self.period_total,
            "period_label": self.period_label,
        }
        self.ctx.log("stdout", "::dagflow:xcom " + json.dumps({"key": "quality_progress", "value": payload}, separators=(",", ":")))

    def begin_table(self, index: int, name: str, checks_total: int, period_total: int):
        self.table_index = index
        self.table_name = name
        self.checks_completed = 0
        self.checks_total = checks_total
        self.period_index = 0
        self.period_total = period_total
        self.period_label = ""
        self.emit()

    def begin_period(self, index: int, label: str):
        self.period_index = index
        self.period_label = label
        self.checks_completed = 0
        self.emit()

    def finish(self, count: int):
        self.completed = min(self.total, self.completed + count)
        self.checks_completed = min(self.checks_total, self.checks_completed + count)
        self.emit()


def execute_range(ctx, config, table, schema, stats_rows, stats_columns, fetch, budget, labels, progress=None):
    scopes = periods.partition_scopes(config, stats_rows, stats_columns, schema, requested=labels)
    name = table["name"]
    partitions = quality.partition_columns_before_rows(stats_columns)
    estimated_results = len(scopes) * sum(1 if rule["metric"] == "row_count" else len(set(rule["columns"])) for rule in table["rules"])
    if budget["results"] + estimated_results > periods.MAX_RANGE_RESULTS:
        raise ValueError("El rango supera 250.000 resultados por ejecución. Reduce períodos, tablas o controles.")
    metrics, rules = quality.metrics_for_table(table, schema)
    # Compile every scope before the first SELECT: missing/unsafe partitions
    # must never silently expand a historical read to the full table.
    plans = [(scope, None if scope["missing"] else quality.scope_sql(name, scope, schema, partitions)) for scope in scopes]
    queries = sum(len(list(quality.query_batches(name, where, metrics, int(config.get("batch_size", 25))))) for _, where in plans if where)
    evaluations = len(scopes) * len(rules)
    if budget["queries"] + queries > periods.MAX_RANGE_QUERIES or budget["results"] + evaluations > periods.MAX_RANGE_RESULTS:
        raise ValueError("El rango supera el límite de 2.000 consultas o 250.000 resultados por ejecución. Reduce períodos, tablas o controles.")
    budget["queries"] += queries
    budget["results"] += evaluations
    ctx.log("system", f"[Data Quality LZ] {name}: evolución {scopes[0]['label']}–{scopes[-1]['label']}, {len(scopes)} períodos, {queries} consultas agregadas con filtros de partición.")
    rows, previous, previous_scope = [], None, None
    for index, (scope, where) in enumerate(plans):
        if ctx.cancel_event.is_set():
            raise QualityCancelled()
        if progress is not None:
            progress.begin_period(index + 1, scope["label"])
        common = {"table": name, "column": "—", "control": "Cobertura del período", "current_period": scope["label"],
                  "reference_period": previous_scope["label"] if previous_scope else None, "analysis_mode": "range", "action": "fail"}
        current = None
        try:
            if where is None:
                rows.append({**common, "status": "unavailable", "detail": "Sin partición detectada para este período. No se sustituye por otro corte."})
            else:
                current = quality.collect_profile(name, where, metrics, int(config.get("batch_size", 25)), fetch,
                    lambda message: ctx.log("system", f"[Data Quality LZ] {scope['label']}: {message}"))
                comparison = {**table, "current": scope, "reference": previous_scope}
                evaluated = quality.evaluate(comparison, rules, current, previous)
                for row in evaluated:
                    row["analysis_mode"] = "range"
                    row["reference_period"] = previous_scope["label"] if previous_scope else None
                    if index == 0 and row["detail"] == "Sin referencia comparable.":
                        row.update(status="observed", detail="Primer período del rango: línea base, sin comparación previa.")
                    elif previous_scope and previous is None and row["detail"] == "Sin referencia comparable.":
                        row["detail"] = "El período inmediatamente anterior no tiene métricas válidas. No se compara con un corte más antiguo."
                rows.extend(evaluated)
                if progress is not None:
                    progress.finish(len(table["rules"]))
        except QualityCancelled:
            raise
        except Exception as exc:
            current = None
            ctx.db.rollback()
            ctx.log("stderr", f"[Data Quality LZ] {name} · {scope['label']}: {exc}")
            rows.append({**common, "status": "error", "detail": str(exc)})
        # Keep only two aggregate profiles in memory. Every range period is read
        # fresh exactly once, regardless of persisted baseline reuse settings.
        previous, previous_scope = current, scope
    return rows


def execute(ctx, node) -> int:
    from .executors import (
        CANCELLED_RETURN_CODE, _emit_xcom, _odbc_rows_to_dataframe,
        dataframe_cache_output_path, materialize_dataframe_cache,
    )

    config = dict(node.config or {})
    quality.validate_config(config)
    # All tables share the same calendar anchor, even across Bogota midnight.
    range_labels = periods.calendar_periods(config)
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
        started_at = time.monotonic()
        timeout = int(config.get("query_timeout_seconds", 300))
        dsn_key = hashlib.sha256(dsn.strip().lower().encode()).hexdigest()
        lock_key = None
        deadline = time.monotonic() + timeout
        waiting_logged = False
        try:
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
            result = odbc_runner.fetch_rows(
                dsn, sql, timeout_seconds=timeout,
                execution_id=ctx.execution_id, node_key=node.node_key, cancel_event=ctx.cancel_event,
            )
        finally:
            try:
                if lock_key is not None:
                    release_runtime_lock(ctx.db, lock_key=lock_key, execution_id=ctx.execution_id, node_key=node.node_key)
            finally:
                ctx.log("system", f"[Data Quality LZ] SQL duración: {round((time.monotonic() - started_at) * 1000)} ms")
        if ctx.cancel_event.is_set() or result.exit_code == CANCELLED_RETURN_CODE:
            raise QualityCancelled()
        if not result.ok:
            raise RuntimeError(result.message or "La consulta de Impala falló.")
        return result

    rows = []
    range_budget = {"queries": 0, "results": 0}
    tables = [{"name": name} for name in quality.simple_table_names(config)] if quality.simple_mode(config) else config["tables"]
    checks_per_table = (len(set(config.get("simple_checks", ["row_count", "null_pct"]))) if quality.simple_mode(config)
                        else None)
    total_controls = sum((checks_per_table if checks_per_table is not None else len(table["rules"]))
                         * (len(range_labels) if periods.range_mode(config) else 1) for table in tables)
    progress = QualityProgress(ctx, total_controls, len(tables))
    for index, table in enumerate(tables, 1):
        name = quality.table_identifier(table["name"])
        sql_name = quality.sql_table_identifier(name)
        progress.begin_table(index, name, checks_per_table if checks_per_table is not None else len(table["rules"]),
                             len(range_labels) if periods.range_mode(config) else 0)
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
                if not periods.range_mode(config):
                    ctx.log("system", f"[Data Quality LZ] {name}: actual {table['current']['label']}; referencia {(table.get('reference') or {}).get('label', 'no requerida')}.")
            if periods.range_mode(config):
                rows.extend(execute_range(ctx, config, table, schema, stats_rows, stats_columns, fetch, range_budget, range_labels, progress))
                continue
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
            progress.finish(len(table["rules"]))
        except QualityCancelled:
            return CANCELLED_RETURN_CODE
        except Exception as exc:
            ctx.db.rollback()
            message = str(exc)
            ctx.log("stderr", f"[Data Quality LZ] {name}: {message}")
            rows.append({"table": name, "column": "—", "control": "Evaluación de tabla", "status": "error", "action": "fail", "detail": message,
                         "analysis_mode": "range" if periods.range_mode(config) else "pair"})

    if ctx.cancel_event.is_set():
        return CANCELLED_RETURN_CODE
    # The cached dataframe is also the dataset consumed by downstream nodes.
    # Give it the same Spanish schema and values as the Results preview/CSV.
    localized = localized_rows(rows, quality.RESULT_LABELS, quality.VALUE_LABELS)
    frame = _odbc_rows_to_dataframe(list(quality.RESULT_LABELS.values()), localized)
    exit_code = materialize_dataframe_cache(ctx, node, frame, config, source_label="Data Quality LZ")
    if exit_code:
        return exit_code
    output_path = dataframe_cache_output_path(ctx, node, config)
    html_path, csv_path = str(Path(output_path).with_suffix(".html")), str(Path(output_path).with_suffix(".csv"))
    generated_at = datetime.now(ZoneInfo("America/Bogota")).isoformat()
    Path(html_path).write_text(quality.report_document(rows, generated_at), encoding="utf-8")
    write_csv(csv_path, rows, quality.RESULT_LABELS, quality.VALUE_LABELS)
    report_path = str(Path(output_path).with_suffix(".json"))
    Path(report_path).write_text(json.dumps(quality.build_report(rows, generated_at), ensure_ascii=False, allow_nan=False), encoding="utf-8")
    counts = {status: sum(row.get("status") == status for row in rows) for status in quality.STATUS_LABELS}
    attention = [row for row in rows if row.get("status") in {"failed", "warning", "unavailable", "error"}]
    email_rows = attention if config.get("email_only_issues", True) else rows
    summary = " · ".join(f"{quality.STATUS_LABELS[status]}: {count}" for status, count in counts.items() if count)
    _emit_xcom(ctx, "html_path", html_path)
    _emit_xcom(ctx, "report_path", report_path)
    _emit_xcom(ctx, "csv_path", csv_path)
    _emit_xcom(ctx, "quality_summary", counts)
    _emit_xcom(ctx, "html_table", quality.email_report(rows, generated_at, only_issues=bool(config.get("email_only_issues", True))))
    _emit_xcom(ctx, "text_table", summary + "\n" + "\n".join(f"{r['table']} · {r.get('column', '—')} · {r['control']}: {quality.STATUS_LABELS[r['status']]}" for r in email_rows[:200]))
    _emit_xcom(ctx, "quality_passed", not (counts["failed"] or counts["error"] or counts["unavailable"]))
    ctx.log("stdout", f"[Data Quality LZ] {summary}. Informe: {html_path}. Detalle completo: {csv_path}")
    # Preserve reports even when a critical rule fails, so failure emails have evidence.
    return 1 if counts["failed"] or counts["error"] or (counts["unavailable"] and config.get("fail_on_incomplete", True)) else 0
