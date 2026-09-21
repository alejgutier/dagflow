"""Read-only, bounded Impala profiles. No raw rows, subqueries, CTEs or PSI.

SQL performs only aggregation over one explicitly scoped table. Comparisons
operate on the small profiles in Python, never on the underlying records.
"""
from __future__ import annotations

import hashlib
import html
import json
import math
import re
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any, Callable, Mapping

from .table_ingestion_stats import partition_columns_before_rows

VERSION = 1
MAX_TABLES = 100
MAX_COLUMNS = 10000
MAX_EXPRESSIONS = 120
MAX_QUERY_BYTES = 65536
IDENTIFIER = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
NUMERIC = re.compile(r"^(tinyint|smallint|int|integer|bigint|float|double|real|decimal|numeric)\b", re.I)
METRICS = {
    "row_count": "Cantidad de registros", "null_pct": "Nulos (%)",
    "mean": "Promedio", "stddev": "Desviación estándar", "min": "Mínimo", "max": "Máximo",
    "zero_pct": "Ceros (%)", "negative_pct": "Negativos (%)",
    "range_pct": "Fuera de rango (%)", "category_pct": "Categorías seleccionadas (%)",
    "ndv": "Valores distintos (aproximado)",
}
NUMERIC_METRICS = {"mean", "stddev", "min", "max", "zero_pct", "negative_pct", "range_pct"}
SIMPLE_METRICS = {"row_count", "null_pct", "mean", "stddev", "min", "max", "zero_pct", "negative_pct", "ndv"}
SIMPLE_DEFAULTS = {"change_limit": 10, "null_limit": 2, "zero_limit": 2, "negative_limit": 0}
MODES = {"value_max", "change_pct", "change_pp", "change_abs"}
STATUS_LABELS = {
    "ok": "Cumple", "warning": "Advertencia", "failed": "Incumple",
    "unavailable": "Sin comparación", "error": "Error de consulta", "observed": "Informativo",
}
RESULT_COLUMNS = [
    "table", "column", "control", "current_period", "reference_period", "current_value",
    "reference_value", "change", "comparison", "limit", "status", "action",
    "current_rows", "reference_rows", "reference_reused", "detail",
]


def identifier(value: Any) -> str:
    value = str(value or "").strip()
    if len(value) > 128 or not IDENTIFIER.fullmatch(value):
        raise ValueError(f"Identificador no válido: {value!r}. Usa nombres de columnas, no expresiones SQL.")
    return value


def table_identifier(value: Any) -> str:
    parts = str(value or "").strip().split(".")
    if len(parts) != 2:
        raise ValueError("Cada tabla debe indicarse como esquema.tabla.")
    return ".".join(identifier(part) for part in parts)


def sql_table_identifier(value: Any) -> str:
    return ".".join(f"`{part}`" for part in table_identifier(value).split("."))


def protected_table(table: str) -> bool:
    schema = table_identifier(table).split(".")[0].lower()
    return schema.startswith("resultados") or schema.startswith("s_")


def number(value: Any, label: str, *, minimum: float | None = None) -> float:
    try:
        parsed = float(value) if not isinstance(value, bool) else float("nan")
    except (TypeError, ValueError):
        parsed = float("nan")
    if not math.isfinite(parsed) or (minimum is not None and parsed < minimum):
        raise ValueError(f"{label}: ingresa un número válido" + (f" mayor o igual a {minimum:g}." if minimum is not None else "."))
    return parsed


def validate_config(config: Mapping[str, Any]) -> None:
    if not config.get("connection_id"):
        raise ValueError("Selecciona una conexión Impala ODBC.")
    batch_size = number(config.get("batch_size", 25), "Columnas por bloque", minimum=1)
    timeout = number(config.get("query_timeout_seconds", 300), "Timeout", minimum=1)
    if batch_size > 50 or not batch_size.is_integer() or timeout > 86400 or not timeout.is_integer():
        raise ValueError("Usa 1–50 columnas por bloque y 1–86400 segundos de timeout.")
    if simple_mode(config):
        tables = simple_table_names(config)
        if not 1 <= len(tables) <= MAX_TABLES:
            raise ValueError(f"Escribe entre 1 y {MAX_TABLES} tablas.")
        for name in tables:
            table_identifier(name)
        checks = config.get("simple_checks", ["row_count", "null_pct"])
        if not isinstance(checks, list) or not checks or any(not isinstance(check, str) or check not in SIMPLE_METRICS for check in checks):
            raise ValueError("Marca al menos un control válido para revisar.")
        for key, default in SIMPLE_DEFAULTS.items():
            number(config.get(f"simple_{key}", default), "Umbral", minimum=0)
        if config.get("simple_action", "warn") not in {"warn", "fail", "report"}:
            raise ValueError("Acción de calidad no válida.")
        return
    tables = config.get("tables")
    if not isinstance(tables, list) or not 1 <= len(tables) <= MAX_TABLES:
        raise ValueError(f"Agrega entre 1 y {MAX_TABLES} tablas.")
    for table in tables:
        if not isinstance(table, dict):
            raise ValueError("La configuración de cada tabla debe incluir periodos y controles.")
        name = table_identifier(table.get("name"))
        for scope_name in ("current", "reference"):
            scope = table.get(scope_name)
            if scope_name == "reference" and scope is None:
                continue
            if not isinstance(scope, dict):
                raise ValueError(f"{name}: configura el periodo {scope_name}.")
            filters = scope.get("filters", [])
            if not isinstance(filters, list) or len(filters) > 40:
                raise ValueError(f"{name}: lista de filtros no válida (máximo 40).")
            if protected_table(name) and not filters:
                raise ValueError(f"{name}: ambos periodos requieren un filtro de partición.")
            for item in filters:
                if not isinstance(item, dict):
                    raise ValueError("Filtro no válido.")
                identifier(item.get("column"))
                if item.get("op", "=") not in {"=", ">=", "<=", ">", "<", "in"}:
                    raise ValueError("Operador de filtro no permitido.")
                value = item.get("value")
                values = value if isinstance(value, list) else [value]
                if not values or len(values) > 100 or any(v is None or str(v).strip() == "" for v in values):
                    raise ValueError(f"{name}: completa los valores de los filtros.")
        rules = table.get("rules")
        if not isinstance(rules, list) or not 1 <= len(rules) <= 100:
            raise ValueError(f"{name}: agrega entre 1 y 100 controles.")
        for rule in rules:
            if not isinstance(rule, dict) or rule.get("metric") not in METRICS:
                raise ValueError(f"{name}: control desconocido; este nodo no admite PSI.")
            metric = rule["metric"]
            columns = rule.get("columns", [])
            if metric != "row_count":
                if not isinstance(columns, list) or not 1 <= len(columns) <= MAX_COLUMNS:
                    raise ValueError(f"{name}: selecciona columnas para {METRICS[metric]}.")
                for column in columns:
                    identifier(column)
            mode = rule.get("mode", "change_pct")
            if mode not in MODES or rule.get("action", "warn") not in {"warn", "fail", "report"}:
                raise ValueError(f"{name}: modo o acción del control no válido.")
            if rule.get("direction", "both") not in {"both", "increase", "decrease"}:
                raise ValueError("Dirección de cambio no válida.")
            if mode == "change_pp" and not metric.endswith("_pct"):
                raise ValueError("Los puntos porcentuales solo aplican a porcentajes.")
            if mode != "value_max" and table.get("reference") is None:
                raise ValueError(f"{name}: este control necesita un periodo de referencia.")
            if rule.get("action", "warn") != "report":
                number(rule.get("limit"), "Umbral", minimum=0)
            if rule.get("absolute_tolerance") not in (None, ""):
                number(rule["absolute_tolerance"], "Tolerancia absoluta", minimum=0)
            if metric == "range_pct":
                lo, hi = number(rule.get("range_min"), "Límite inferior"), number(rule.get("range_max"), "Límite superior")
                if lo > hi:
                    raise ValueError("El límite inferior no puede superar al superior.")
            if metric == "category_pct":
                values = rule.get("values")
                if not isinstance(values, list) or not 1 <= len(values) <= 30 or any(v is None for v in values):
                    raise ValueError("Selecciona entre 1 y 30 valores de categoría.")

def simple_mode(config: Mapping[str, Any]) -> bool:
    return config.get("configuration_mode") == "simple" or (
        not config.get("configuration_mode") and not config.get("tables")
    )


def simple_table_names(config: Mapping[str, Any]) -> list[str]:
    raw = config.get("simple_tables")
    names = re.split(r"[\n,;]+", raw) if isinstance(raw, str) else [str(t.get("name", "")) for t in config.get("tables", []) if isinstance(t, dict)]
    return list(dict.fromkeys(name.strip().lower() for name in names if name.strip()))


def automatic_periods(rows: list[dict[str, Any]], columns: list[str]) -> list[dict[str, Any]]:
    """Last two distinct dates actually present in verified partition metadata.

    Do not downgrade invalid/missing month/day values to a broader year/month.
    Metadata presence does not certify a completed business load.
    """
    if not _has_stats_rows_header(columns):
        return []
    partitions = partition_columns_before_rows(columns)
    by_name = {name.lower(): name for name in partitions}
    parts = {part: next((by_name[name] for name in (f"ingestion_{part}", part) if name in by_name), None)
             for part in ("year", "month", "day")}
    if parts["day"] and not parts["month"]:
        return []
    date_column = next((name for name in partitions if re.sub(r"[^a-z]", "", name.lower()) in
                        {"fecha", "date", "dt", "fechaingestion", "ingestiondate", "partitiondate", "fechacorte"}), None)
    selected = [parts[p] for p in ("year", "month", "day") if parts[p]] if parts["year"] else ([date_column] if date_column else [])
    if not selected:
        return []
    dates: dict[str, dict[str, set[str]]] = {}
    for row in rows:
        if any(str(row.get(column, "")).strip().lower() in {"total", "#total"} for column in partitions):
            continue
        raw = {column: str(row.get(column, "")).strip() for column in selected}
        try:
            if parts["year"]:
                values = {part: int(Decimal(raw[column])) for part, column in parts.items() if column}
                if any(Decimal(raw[column]) != values[part] for part, column in parts.items() if column):
                    continue
                if values["year"] < 1000:
                    continue
                date(values["year"], values.get("month", 1), values.get("day", 1))
                label = f"{values['year']:04d}" + (f"{values['month']:02d}" if "month" in values else "") + (f"{values['day']:02d}" if "day" in values else "")
            else:
                value = raw[date_column]
                if re.fullmatch(r"\d{4}(\d{2})?(\d{2})?", value):
                    date(int(value[:4]), int(value[4:6]) if len(value) >= 6 else 1, int(value[6:8]) if len(value) == 8 else 1)
                    label = value
                else:
                    label = date.fromisoformat(value).strftime("%Y%m%d")
            values_by_column = dates.setdefault(label, {column: set() for column in selected})
            for column in selected:
                values_by_column[column].add(raw[column])
        except (ValueError, InvalidOperation, OverflowError):
            continue
    # Mixed precision cannot define two comparable periods reliably.
    if len({len(label) for label in dates}) > 1:
        return []
    return [{"label": label, "filters": [
        {"column": column, "op": "=" if len(values) == 1 else "in",
         "value": next(iter(values)) if len(values) == 1 else sorted(values)}
        for column, values in dates[label].items()
    ]} for label in sorted(dates, reverse=True)[:2]]


def _has_stats_rows_header(columns: list[str]) -> bool:
    return any(re.sub(r"[^a-z0-9]", "", str(column).lower()) in {"rows", "numrows", "numberofrows", "rowcount"} for column in columns)


def resolve_simple_table(config: Mapping[str, Any], name: str, schema: dict[str, str], stats_rows: list[dict[str, Any]], stats_columns: list[str]) -> dict[str, Any]:
    if not _has_stats_rows_header(stats_columns):
        raise ValueError(f"{name}: no se pudieron verificar las particiones. Reintenta o usa Personalizado; no se leyeron los registros.")
    partitions = partition_columns_before_rows(stats_columns)
    partition_set = {column.lower() for column in partitions}
    periods = automatic_periods(stats_rows, stats_columns)
    checks = list(dict.fromkeys(config.get("simple_checks", ["row_count", "null_pct"])))
    compare = any(not metric.endswith("_pct") for metric in checks)
    if not periods:
        if partitions or protected_table(name) or compare:
            raise ValueError(f"{name}: no se identificaron fechas para comparar. Usa Personalizado para elegir los periodos; no se leyó toda la tabla.")
        periods = [{"label": "Tabla completa", "filters": []}]
    if compare and len(periods) < 2:
        raise ValueError(f"{name}: solo hay un periodo disponible. Desmarca los controles de cambio o elige una referencia en Personalizado.")
    scalar = [column for column, kind in schema.items() if column not in partition_set and not re.match(r"^(array|map|struct)\b", kind)]
    identifiers = re.compile(r"(^|_)(id|codigo|cod|nit|cedula|documento|year|month|day|anio|mes|dia)($|_)", re.I)
    numeric = [column for column in scalar if NUMERIC.match(schema[column]) and not identifiers.search(column)]
    rules = []
    for metric in checks:
        columns = [] if metric == "row_count" else numeric if metric in NUMERIC_METRICS else scalar
        if metric != "row_count" and not columns:
            raise ValueError(f"{name}: no hay columnas compatibles para {METRICS[metric]}. Desmarca ese control o elige columnas en Personalizado.")
        key = {"null_pct": "null_limit", "zero_pct": "zero_limit", "negative_pct": "negative_limit"}.get(metric, "change_limit")
        rules.append({"metric": metric, "columns": columns, "mode": "value_max" if metric.endswith("_pct") else "change_pct",
                      "limit": config.get(f"simple_{key}", SIMPLE_DEFAULTS[key]), "action": config.get("simple_action", "warn"), "direction": "both"})
    table = {"name": name, "current": periods[0], "reference": periods[1] if compare else None, "rules": rules}
    validate_config({"connection_id": config["connection_id"], "configuration_mode": "custom", "tables": [table]})
    return table


def describe_columns(rows: list[dict[str, Any]]) -> dict[str, str]:
    result: dict[str, str] = {}
    for row in rows:
        lowered = {str(k).lower(): v for k, v in row.items()}
        values = list(row.values())
        name = str(lowered.get("name", lowered.get("col_name", lowered.get("column_name", values[0] if values else ""))) or "").strip()
        kind = str(lowered.get("type", lowered.get("data_type", values[1] if len(values) > 1 else "")) or "").strip()
        if name and IDENTIFIER.fullmatch(name) and kind and kind.lower() not in {"type", "data_type"}:
            result[name.lower()] = kind.lower()
    if not result:
        raise ValueError("No se pudieron identificar las columnas y tipos de la tabla.")
    return result


def literal(value: Any, kind: str) -> str:
    """Typed literals only. Values can never introduce SQL syntax."""
    raw = str(value)
    if len(raw) > 1000 or any(ord(c) < 32 for c in raw):
        raise ValueError("Valor demasiado largo o con caracteres de control.")
    if NUMERIC.match(kind):
        raw = raw.strip()
        try:
            parsed = Decimal(raw)
        except InvalidOperation as exc:
            raise ValueError(f"Se esperaba un número para {kind}: {raw!r}.") from exc
        if not parsed.is_finite() or abs(parsed.adjusted()) > 100:
            raise ValueError("Número no válido o fuera de rango.")
        if kind in {"tinyint", "smallint", "int", "integer", "bigint"} and parsed != parsed.to_integral_value():
            raise ValueError("La partición entera requiere un número entero.")
        return format(parsed, "f")
    if kind == "boolean":
        raw = raw.strip()
        if raw.lower() not in {"true", "false", "0", "1"}:
            raise ValueError("El valor booleano debe ser true o false.")
        return "TRUE" if raw.lower() in {"true", "1"} else "FALSE"
    if kind == "date":
        raw = raw.strip()
        date.fromisoformat(raw)
    elif kind == "timestamp":
        raw = raw.strip()
        datetime.fromisoformat(raw)
    elif not re.match(r"^(string|varchar|char)\b", kind):
        raise ValueError(f"Tipo no compatible con filtros: {kind}.")
    # Use Impala's documented backslash escaping, not another SQL dialect's
    # doubled-quote convention. Escape existing backslashes first.
    escaped = raw.replace("\\", "\\\\").replace("'", "\\'")
    return f"'{escaped}'"


def scope_sql(table: str, scope: dict[str, Any], schema: dict[str, str], partitions: list[str]) -> str:
    conditions = []
    partition_set = {name.lower() for name in partitions}
    filtered_partitions: set[str] = set()
    for item in scope.get("filters", []):
        column = identifier(item["column"]).lower()
        if column not in schema:
            raise ValueError(f"{table}: no existe la columna de filtro {column}.")
        op = item.get("op", "=")
        values = item["value"] if isinstance(item["value"], list) else [item["value"]]
        if op == "in":
            expression = f"`{column}` IN ({', '.join(literal(v, schema[column]) for v in values)})"
        else:
            if len(values) != 1:
                raise ValueError("Este operador requiere un único valor.")
            expression = f"`{column}` {op} {literal(values[0], schema[column])}"
        conditions.append(expression)
        if column in partition_set:
            filtered_partitions.add(column)
    if protected_table(table) and not filtered_partitions:
        raise ValueError(f"{table}: falta filtrar una partición física verificada en este periodo; no se ejecutó la lectura.")
    return " AND ".join(conditions)


@dataclass(frozen=True)
class Metric:
    key: str
    column: str
    metric: str
    expression: str
    denominator: str


def metrics_for_table(table: dict[str, Any], schema: dict[str, str]) -> tuple[list[Metric], list[tuple[dict[str, Any], Metric]]]:
    unique: dict[str, Metric] = {}
    rules = []
    for rule in table["rules"]:
        metric = rule["metric"]
        for raw_column in ([""] if metric == "row_count" else list(dict.fromkeys(rule["columns"]))):
            column = raw_column.lower()
            kind = schema.get(column, "")
            if column and not kind:
                raise ValueError(f"{table['name']}: no existe la columna {column}.")
            if metric in NUMERIC_METRICS and not NUMERIC.match(kind):
                raise ValueError(f"{column}: {METRICS[metric]} requiere una columna numérica, no {kind}.")
            if column and re.match(r"^(array|map|struct)\b", kind):
                raise ValueError(f"{column}: los tipos complejos no están soportados.")
            q = f"`{column}`"
            denominator = f"COUNT({q})" if column else "COUNT(*)"
            if metric == "row_count":
                expression = "COUNT(*)"
            elif metric == "null_pct":
                expression, denominator = f"COUNT(IF({q} IS NULL, 1, NULL))", "COUNT(*)"
            elif metric in {"mean", "stddev", "min", "max", "ndv"}:
                function = {"mean": "AVG", "stddev": "STDDEV_POP", "min": "MIN", "max": "MAX", "ndv": "NDV"}[metric]
                expression = f"{function}({q})"
            else:
                if metric == "zero_pct":
                    condition = f"{q} = 0"
                elif metric == "negative_pct":
                    condition = f"{q} < 0"
                elif metric == "range_pct":
                    condition = f"{q} < {literal(rule['range_min'], kind)} OR {q} > {literal(rule['range_max'], kind)}"
                else:
                    condition = f"{q} IN ({', '.join(literal(v, kind) for v in rule['values'])})"
                expression = f"COUNT(IF({condition}, 1, NULL))"
            key = hashlib.sha256(f"{column}|{metric}|{expression}|{denominator}".encode()).hexdigest()[:24]
            item = unique.setdefault(key, Metric(key, column, metric, expression, denominator))
            rules.append((rule, item))
    if len({m.column for m in unique.values()}) > MAX_COLUMNS + 1:
        raise ValueError(f"Máximo {MAX_COLUMNS} columnas por tabla.")
    return list(unique.values()), rules


def query_batches(table: str, where: str, metrics: list[Metric], batch_size: int = 25):
    """Bound both columns and expressions; a thousand rules cannot make giant SQL."""
    from ..engine.execution_policy import query_lz_practice_issues, _sql_tokens

    ordered = sorted(metrics, key=lambda m: m.column)
    batch: list[Metric] = []
    columns: set[str] = set()
    size = 0
    for item in ordered + [None]:
        item_size = len((item.expression + item.denominator).encode()) + 50 if item else 0
        overhead = len(where.encode()) + len(table.encode()) + 100
        if overhead + item_size > MAX_QUERY_BYTES:
            raise ValueError("Los filtros o categorías generan una consulta demasiado grande. Reduce sus valores.")
        full = item is None or (len(batch) * 2 + 3 > MAX_EXPRESSIONS) or (size + item_size + overhead > MAX_QUERY_BYTES) or (item.column not in columns and len(columns) >= batch_size)
        if batch and full:
            expressions = ["COUNT(*) AS dq_rows"]
            for i, m in enumerate(batch):
                expressions.extend([f"{m.expression} AS dq_v{i}", f"{m.denominator} AS dq_n{i}"])
            sql = "SELECT\n  " + ",\n  ".join(expressions) + f"\nFROM {sql_table_identifier(table)}"
            if where:
                sql += f"\nWHERE {where}"
            tokens = [t.lower() for t in _sql_tokens(sql)]
            if tokens.count("select") != 1 or any(t in tokens for t in ("with", "case", "join", "union")) or query_lz_practice_issues(sql):
                raise ValueError("El SQL generado no cumple las buenas prácticas de Query LZ.")
            yield sql, batch
            batch, columns, size = [], set(), 0
        if item is not None:
            batch.append(item)
            columns.add(item.column)
            size += item_size


def finite(value: Any) -> float | None:
    try:
        parsed = float(value)
        return parsed if math.isfinite(parsed) else None
    except (TypeError, ValueError):
        return None


def profile_identity(connection_id: int, table: str, where: str, schema: dict[str, str], metrics: list[Metric], *, connection_scope: str = "") -> str:
    payload = [VERSION, connection_id, connection_scope, table.lower(), where, sorted(schema.items()), sorted(m.key for m in metrics)]
    return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()


def collect_profile(table: str, where: str, metrics: list[Metric], batch_size: int, fetch: Callable, progress: Callable) -> dict[str, Any]:
    values: dict[str, Any] = {}
    total: int | None = None
    batches = list(query_batches(table, where, metrics, batch_size))
    for index, (sql, batch) in enumerate(batches, 1):
        progress(f"{table}: bloque {index}/{len(batches)}")
        result = fetch(sql)
        if len(result.rows) != 1:
            raise ValueError("Se esperaba una única fila agregada; no se aceptan registros de detalle.")
        row = {str(k).lower(): v for k, v in result.rows[0].items()}
        parsed_total = finite(row.get("dq_rows"))
        if parsed_total is None or parsed_total < 0:
            raise ValueError("Impala no devolvió un conteo de registros válido.")
        count = int(parsed_total)
        if total is not None and count != total:
            raise ValueError("El volumen cambió entre bloques. Reintenta cuando el corte esté cerrado.")
        total = count
        for i, metric in enumerate(batch):
            if f"dq_v{i}" not in row or f"dq_n{i}" not in row:
                raise ValueError("Respuesta agregada incompleta; no se publicaron métricas parciales.")
            numerator, denominator = finite(row[f"dq_v{i}"]), finite(row[f"dq_n{i}"])
            value = numerator
            if metric.metric.endswith("_pct"):
                value = 100.0 * numerator / denominator if numerator is not None and denominator else None
            elif metric.metric != "row_count" and not denominator:
                value = None
            values[metric.key] = {"value": value, "valid": denominator}
    return {"rows": total or 0, "values": values, "version": VERSION}


def evaluate(table: dict[str, Any], rules: list[tuple[dict[str, Any], Metric]], current: dict[str, Any], reference: dict[str, Any] | None, *, reused: bool = False) -> list[dict[str, Any]]:
    rows = []
    for rule, metric in rules:
        current_value = current["values"][metric.key]["value"]
        reference_value = reference["values"][metric.key]["value"] if reference else None
        mode, action = rule.get("mode", "change_pct"), rule.get("action", "warn")
        limit = finite(rule.get("limit"))
        detail, change = "", None
        status = "observed" if action == "report" else "ok"
        if current_value is None or (current["rows"] == 0 and metric.metric != "row_count"):
            status, detail = "unavailable", "Sin valores evaluables en el periodo actual."
        elif mode != "value_max" and (reference is None or reference_value is None):
            status, detail = "unavailable", "Sin referencia comparable."
        elif mode == "value_max":
            change = current_value
        elif mode == "change_pct":
            if abs(reference_value) < 1e-12:
                tolerance = finite(rule.get("absolute_tolerance"))
                if tolerance is None:
                    status, detail = "unavailable", "Referencia cero: configura una tolerancia absoluta o usa cambio absoluto."
                else:
                    change, limit, mode = current_value - reference_value, tolerance, "change_abs"
                    detail = "Se aplicó la tolerancia absoluta porque la referencia es cero."
            else:
                change = 100.0 * (current_value - reference_value) / abs(reference_value)
        else:
            change = current_value - reference_value
        if status not in {"unavailable", "observed"} and change is not None and limit is not None:
            direction = rule.get("direction", "both")
            compared = change if mode == "value_max" or direction == "increase" else -change if direction == "decrease" else abs(change)
            if compared > limit:
                status = "failed" if action == "fail" else "warning"
        rows.append({
            "table": table["name"], "column": metric.column or "—", "control": METRICS[metric.metric],
            "current_period": str(table["current"].get("label") or "Actual"),
            "reference_period": str((table.get("reference") or {}).get("label") or "Referencia"),
            "current_value": current_value, "reference_value": reference_value, "change": change,
            "comparison": mode, "limit": limit, "status": status, "action": action,
            "current_rows": current["rows"], "reference_rows": reference["rows"] if reference else None,
            "reference_reused": reused, "detail": detail,
        })
    return rows


def report_table(rows: list[dict[str, Any]], *, limit: int | None = None) -> str:
    labels = [("table", "Tabla"), ("column", "Columna"), ("control", "Control"), ("current_period", "Periodo actual"), ("reference_period", "Periodo referencia"),
              ("reference_value", "Referencia"), ("current_value", "Actual"), ("change", "Cambio / valor evaluado"),
              ("comparison", "Comparación"), ("limit", "Umbral"), ("status", "Resultado"), ("detail", "Detalle")]
    body = []
    for row in rows[:limit] if limit else rows:
        cells = []
        for key, _ in labels:
            value = row.get(key)
            if key == "status":
                value = STATUS_LABELS.get(str(value), value)
            if key == "comparison":
                value = {"value_max": "Máximo permitido", "change_pct": "Cambio (%)", "change_pp": "Cambio (p.p.)", "change_abs": "Cambio absoluto"}.get(str(value), value)
            if isinstance(value, float):
                value = f"{value:,.4f}".rstrip("0").rstrip(".")
            cells.append(f'<td style="padding:8px;border-bottom:1px solid #cbd5e1">{html.escape(str(value if value is not None else "—"))}</td>')
        body.append("<tr>" + "".join(cells) + "</tr>")
    header = "".join(f'<th style="padding:8px;text-align:left;background:#e2e8f0">{label}</th>' for _, label in labels)
    notice = f"<p>Mostrando {limit} de {len(rows)} controles. Consulta el reporte completo.</p>" if limit and len(rows) > limit else ""
    return notice + '<table style="border-collapse:collapse;font:13px Arial,sans-serif;color:#172033"><thead><tr>' + header + "</tr></thead><tbody>" + "".join(body) + "</tbody></table>"


def report_document(rows: list[dict[str, Any]], generated_at: str) -> str:
    counts = {status: sum(r.get("status") == status for r in rows) for status in STATUS_LABELS}
    summary = " · ".join(f"{STATUS_LABELS[status]}: {count}" for status, count in counts.items() if count)
    return '<!doctype html><html lang="es"><meta charset="utf-8"><title>Data Quality LZ</title><body style="font-family:Arial;padding:24px"><h1>Data Quality LZ</h1>' + f"<p>{html.escape(generated_at)}</p><p>{html.escape(summary)}</p><p>Porcentajes de ceros, negativos, rangos y categorías: sobre valores no nulos. Nulidad: sobre todos los registros. NDV es aproximado. Una comparación sin datos nunca equivale a un control aprobado.</p>" + report_table(rows) + "</body></html>"
