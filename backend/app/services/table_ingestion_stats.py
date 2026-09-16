"""Safe consolidation helpers for Impala ``SHOW TABLE STATS`` results."""
from __future__ import annotations

import html
import re
import unicodedata
from calendar import monthrange
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Iterable, Mapping

from .schedule_conditions import (
    normalize_stats_date,
    stats_value_from_row,
    validate_stats_expression,
    validate_stats_table,
)


MAX_TABLES = 500
_STATS_ROW_HEADERS = {"rows", "numrows", "numberofrows", "rowcount"}
_STATS_METADATA_HEADERS = _STATS_ROW_HEADERS | {
    "files",
    "numfiles",
    "size",
    "bytescached",
    "cachereplication",
    "format",
    "incrementalstats",
    "location",
}
_DATE_PART_ALIASES = {
    "year": {"year", "yyyy", "anio", "ano"},
    "month": {"month", "mon", "mm", "mes"},
    "day": {"day", "dd", "dia"},
}
_DATE_COLUMN_NAMES = {
    "date",
    "dt",
    "fecha",
    "ingestiondate",
    "dateingestion",
    "fechaingestion",
    "ingestionfecha",
    "partitiondate",
    "partitionfecha",
}
_FILTER_COLUMNS = {
    "table",
    "last_ingestion",
    "freshness_status",
    "lag_days",
    "partition_count",
    "partition_columns",
    "date_granularity",
    "stats_row_count",
    "error",
}
_FILTER_OPERATORS = {
    "==",
    "!=",
    "contains",
    "not_contains",
    "starts_with",
    "ends_with",
    ">",
    ">=",
    "<",
    "<=",
    "is_empty",
    "is_not_empty",
}


def normalize_table_list(value: Any) -> list[str]:
    if isinstance(value, (list, tuple, set)):
        raw_items = value
    else:
        raw_items = re.split(r"[\n,;]+", str(value or ""))
    tables = list(dict.fromkeys(str(item or "").strip() for item in raw_items if str(item or "").strip()))
    if len(tables) > MAX_TABLES:
        raise ValueError(f"La consulta admite máximo {MAX_TABLES} tablas por nodo.")
    for table in tables:
        validate_stats_table(table, "La tabla")
    return tables


def _header_key(value: Any) -> str:
    ascii_value = unicodedata.normalize("NFKD", str(value or "")).encode("ascii", "ignore").decode("ascii")
    return re.sub(r"[^a-z0-9]", "", ascii_value.lower())


def _header_tokens(value: Any) -> tuple[str, ...]:
    ascii_value = unicodedata.normalize("NFKD", str(value or "")).encode("ascii", "ignore").decode("ascii")
    return tuple(part for part in re.split(r"[^a-z0-9]+", ascii_value.lower()) if part)


def partition_columns_before_rows(columns: Iterable[Any]) -> list[str]:
    """Return only physical partition columns from ``SHOW TABLE STATS``.

    Impala places every partition column before ``#Rows``. Everything at and
    after that sentinel is table metadata and must never participate in date
    inference, even if a later metadata field happens to look date-like.
    """
    materialized = [str(column) for column in columns]
    for index, column in enumerate(materialized):
        if _header_key(column) in _STATS_ROW_HEADERS:
            return materialized[:index]
    # Defensive fallback for drivers that rename or omit #Rows but preserve a
    # later standard metadata header such as #Files or Size.
    for index, column in enumerate(materialized):
        if _header_key(column) in _STATS_METADATA_HEADERS:
            return materialized[:index]
    return []


def _date_part_for_column(column: str) -> str | None:
    tokens = _header_tokens(column)
    matches = {
        part
        for part, aliases in _DATE_PART_ALIASES.items()
        if any(token in aliases for token in tokens)
    }
    return next(iter(matches)) if len(matches) == 1 else None


def _date_column_priority(column: str) -> tuple[int, str]:
    tokens = _header_tokens(column)
    if "ingestion" in tokens or "ingesta" in tokens:
        return 0, column
    if "partition" in tokens or "particion" in tokens:
        return 1, column
    return 2, column


def _component_int(value: Any) -> int | None:
    text = str(value or "").strip()
    if not text or text.lower() in {"none", "null", "nan", "-1"}:
        return None
    try:
        number = float(text)
    except (TypeError, ValueError):
        return None
    return int(number) if number.is_integer() else None


def _normalized_compact_date(value: Any) -> str | None:
    normalized = normalize_stats_date(value)
    if not normalized:
        return None
    digits = re.sub(r"\D", "", normalized)
    if len(digits) not in {4, 6, 8}:
        return None
    try:
        year = int(digits[:4])
        if not 1000 <= year <= 9999:
            return None
        if len(digits) >= 6 and not 1 <= int(digits[4:6]) <= 12:
            return None
        if len(digits) == 8:
            datetime.strptime(digits, "%Y%m%d")
    except ValueError:
        return None
    return digits


def _row_is_total(row: Mapping[str, Any], partition_columns: Iterable[str]) -> bool:
    return any(str(row.get(column) or "").strip().lower() in {"total", "#total"} for column in partition_columns)


def _compact_date_from_parts(row: Mapping[str, Any], date_columns: Mapping[str, str]) -> str | None:
    year_column = date_columns.get("year")
    if not year_column:
        return None
    year = _component_int(row.get(year_column))
    if year is None or not 1000 <= year <= 9999:
        return None
    month_column = date_columns.get("month")
    month = _component_int(row.get(month_column)) if month_column else None
    if month is None or not 1 <= month <= 12:
        return f"{year:04d}"
    day_column = date_columns.get("day")
    day = _component_int(row.get(day_column)) if day_column else None
    if day is None:
        return f"{year:04d}{month:02d}"
    try:
        datetime(year, month, day)
    except ValueError:
        return None
    return f"{year:04d}{month:02d}{day:02d}"


def _compact_date_sort_key(value: str) -> tuple[int, int, int, int]:
    return (
        int(value[:4]),
        int(value[4:6]) if len(value) >= 6 else 0,
        int(value[6:8]) if len(value) >= 8 else 0,
        len(value),
    )


@dataclass(frozen=True)
class IngestionStatsDetection:
    latest_ingestion: str | None
    partition_count: int
    partition_columns: tuple[str, ...]
    date_columns: tuple[str, ...]
    date_granularity: str


def detect_latest_ingestion(
    rows: Iterable[Mapping[str, Any]],
    columns: Iterable[Any],
) -> IngestionStatsDetection:
    materialized_rows = [dict(row) for row in rows]
    partition_columns = partition_columns_before_rows(columns)
    usable_rows = [row for row in materialized_rows if not _row_is_total(row, partition_columns)]

    candidates: dict[str, list[str]] = {"year": [], "month": [], "day": []}
    for column in partition_columns:
        part = _date_part_for_column(column)
        if part:
            candidates[part].append(column)
    selected = {
        part: sorted(part_columns, key=_date_column_priority)[0]
        for part, part_columns in candidates.items()
        if part_columns
    }
    ordered_date_columns = tuple(selected[part] for part in ("year", "month", "day") if part in selected)

    values: set[str] = set()
    if "year" in selected:
        for row in usable_rows:
            compact = _compact_date_from_parts(row, selected)
            if compact:
                values.add(compact)
    else:
        date_like_columns = [column for column in partition_columns if _header_key(column) in _DATE_COLUMN_NAMES]
        if date_like_columns:
            chosen = sorted(date_like_columns, key=_date_column_priority)[0]
            ordered_date_columns = (chosen,)
            for row in usable_rows:
                compact = _normalized_compact_date(row.get(chosen))
                if compact:
                    values.add(compact)

    latest = max(values, key=_compact_date_sort_key) if values else None
    granularity = {4: "year", 6: "month", 8: "day"}.get(len(latest or ""), "unknown")
    return IngestionStatsDetection(
        latest_ingestion=latest,
        partition_count=len(usable_rows),
        partition_columns=tuple(partition_columns),
        date_columns=ordered_date_columns,
        date_granularity=granularity,
    )


def latest_ingestion_from_rows(
    rows: Iterable[Mapping[str, Any]],
    date_expression: str | None = None,
    *,
    columns: Iterable[Any] | None = None,
) -> tuple[str | None, int]:
    """Return latest ingestion, retaining the former expression API for callers.

    New ingestion-state nodes pass SHOW TABLE STATS columns and use automatic
    inference. ``date_expression`` remains only as a compatibility path for
    older internal callers and saved tests.
    """
    materialized = [dict(row) for row in rows]
    if columns is not None or not date_expression:
        detected_columns = list(columns or (materialized[0].keys() if materialized else []))
        detection = detect_latest_ingestion(materialized, detected_columns)
        return detection.latest_ingestion, detection.partition_count
    validate_stats_expression(date_expression)
    values: set[str] = set()
    for raw_row in materialized:
        try:
            normalized = normalize_stats_date(stats_value_from_row(raw_row, date_expression))
        except Exception:
            continue
        if normalized:
            values.add(normalized)
    return (max(values) if values else None, len(values))


def _date_from_compact(value: Any, *, reference: datetime | None = None) -> datetime | None:
    digits = re.sub(r"\D", "", str(value or ""))
    try:
        if len(digits) >= 8:
            return datetime.strptime(digits[:8], "%Y%m%d")
        if len(digits) == 6:
            year, month = int(digits[:4]), int(digits[4:6])
            if reference and reference.year == year and reference.month == month:
                return reference
            return datetime(year, month, monthrange(year, month)[1])
        if len(digits) == 4:
            year = int(digits)
            if reference and reference.year == year:
                return reference
            return datetime(year, 12, 31)
    except ValueError:
        return None
    return None


def freshness_fields(last_ingestion: Any, reference_date: Any, *_legacy_max_lag_days: Any) -> tuple[str, int | None]:
    reference = _date_from_compact(reference_date)
    latest = _date_from_compact(last_ingestion, reference=reference)
    if latest is None or reference is None:
        return "unknown", None
    lag_days = (reference.date() - latest.date()).days
    if lag_days < 0:
        return "ahead", lag_days
    return ("current" if lag_days == 0 else "stale"), lag_days


def normalize_filters(value: Any) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        return []
    normalized: list[dict[str, Any]] = []
    for raw_filter in value:
        if not isinstance(raw_filter, Mapping):
            continue
        column = str(raw_filter.get("column") or "").strip()
        operator = str(raw_filter.get("op") or "==").strip().lower()
        if not column and not str(raw_filter.get("value") or "").strip():
            continue
        if column not in _FILTER_COLUMNS:
            raise ValueError(f"Columna de filtro no permitida: {column}")
        if operator not in _FILTER_OPERATORS:
            raise ValueError(f"Operador de filtro no permitido: {operator}")
        normalized.append({"column": column, "op": operator, "value": raw_filter.get("value")})
    return normalized


def _numeric(value: Any) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _matches_filter(row: Mapping[str, Any], item: Mapping[str, Any]) -> bool:
    actual = row.get(str(item["column"]))
    expected = item.get("value")
    operator = str(item["op"])
    actual_text = "" if actual is None else str(actual)
    expected_text = "" if expected is None else str(expected)
    if operator == "is_empty":
        return actual_text.strip() == ""
    if operator == "is_not_empty":
        return actual_text.strip() != ""
    if operator == "contains":
        return expected_text.lower() in actual_text.lower()
    if operator == "not_contains":
        return expected_text.lower() not in actual_text.lower()
    if operator == "starts_with":
        return actual_text.lower().startswith(expected_text.lower())
    if operator == "ends_with":
        return actual_text.lower().endswith(expected_text.lower())
    if operator in {">", ">=", "<", "<="}:
        left = _numeric(actual)
        right = _numeric(expected)
        if left is None or right is None:
            left, right = actual_text, expected_text
        return {
            ">": left > right,
            ">=": left >= right,
            "<": left < right,
            "<=": left <= right,
        }[operator]
    equal = actual_text.lower() == expected_text.lower()
    return equal if operator == "==" else not equal


def filter_rows(rows: Iterable[Mapping[str, Any]], filters: Any, combine: Any = "and") -> list[dict[str, Any]]:
    normalized = normalize_filters(filters)
    materialized = [dict(row) for row in rows]
    if not normalized:
        return materialized
    use_or = str(combine or "and").strip().lower() == "or"
    return [
        row
        for row in materialized
        if (any if use_or else all)(_matches_filter(row, item) for item in normalized)
    ]


def rows_as_text_table(rows: Iterable[Mapping[str, Any]]) -> str:
    materialized = list(rows)
    if not materialized:
        return "No hay tablas que cumplan los filtros configurados."
    columns = (
        "table",
        "partition_columns",
        "last_ingestion",
        "date_granularity",
        "freshness_status",
        "lag_days",
        "partition_count",
        "error",
    )
    headers = {
        "table": "Tabla",
        "partition_columns": "Particiones detectadas",
        "last_ingestion": "Última ingestión",
        "date_granularity": "Precisión",
        "freshness_status": "Estado",
        "lag_days": "Días de rezago",
        "partition_count": "Filas de partición",
        "error": "Error",
    }

    def display(column: str, row: Mapping[str, Any]) -> str:
        value = row.get(column)
        if column == "freshness_status":
            value = {
                "current": "Al día",
                "stale": "Rezagada",
                "ahead": "Posterior a referencia",
                "unknown": "Sin fecha",
                "error": "Error",
            }.get(str(value), value)
        elif column == "date_granularity":
            value = {"day": "Día", "month": "Mes", "year": "Año", "unknown": "No detectada"}.get(
                str(value), value
            )
        return "" if value is None else str(value)

    widths = {
        column: min(72, max(len(headers[column]), *(len(display(column, row)) for row in materialized)))
        for column in columns
    }
    line = " | ".join(headers[column].ljust(widths[column]) for column in columns)
    divider = "-+-".join("-" * widths[column] for column in columns)
    body = [
        " | ".join(display(column, row).ljust(widths[column]) for column in columns)
        for row in materialized
    ]
    return "\n".join([line, divider, *body])


def rows_as_html_table(rows: Iterable[Mapping[str, Any]]) -> str:
    materialized = list(rows)
    columns = (
        "table",
        "partition_columns",
        "last_ingestion",
        "date_granularity",
        "freshness_status",
        "lag_days",
        "partition_count",
        "error",
    )
    headers = {
        "table": "Tabla",
        "partition_columns": "Particiones detectadas",
        "last_ingestion": "Última ingestión",
        "date_granularity": "Precisión",
        "freshness_status": "Estado",
        "lag_days": "Días de rezago",
        "partition_count": "Filas de partición",
        "error": "Error",
    }

    def display(column: str, row: Mapping[str, Any]) -> str:
        value = row.get(column)
        if column == "freshness_status":
            value = {
                "current": "Al día",
                "stale": "Rezagada",
                "ahead": "Posterior a referencia",
                "unknown": "Sin fecha",
                "error": "Error",
            }.get(str(value), value)
        elif column == "date_granularity":
            value = {"day": "Día", "month": "Mes", "year": "Año", "unknown": "No detectada"}.get(
                str(value), value
            )
        return "" if value is None else str(value)

    if not materialized:
        return "<p>No hay tablas que cumplan los filtros configurados.</p>"
    head = "".join(f"<th>{html.escape(headers[column])}</th>" for column in columns)
    body = "".join(
        "<tr>" + "".join(f"<td>{html.escape(display(column, row))}</td>" for column in columns) + "</tr>"
        for row in materialized
    )
    return (
        '<table style="border-collapse:collapse;width:100%;font-family:Arial,sans-serif;font-size:13px">'
        f'<thead><tr style="background:#eef2ff">{head}</tr></thead><tbody>{body}</tbody></table>'
    ).replace("<th>", '<th style="border:1px solid #cbd5e1;padding:7px;text-align:left">').replace(
        "<td>", '<td style="border:1px solid #cbd5e1;padding:7px">'
    )


def report_document(rows: Iterable[Mapping[str, Any]], *, generated_at: str, reference_date: str = "") -> str:
    table = rows_as_html_table(rows)
    reference = (
        f"<p>Fecha de referencia: <strong>{html.escape(reference_date)}</strong></p>" if reference_date else ""
    )
    return f"""<!doctype html>
<html lang="es"><head><meta charset="utf-8"><title>Estado de ingestas</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{{font-family:Inter,Arial,sans-serif;margin:24px;color:#172033}}h1{{margin-bottom:4px}}p{{color:#526078}}</style>
</head><body><h1>Estado de ingestas</h1><p>Generado por Dagflow · {html.escape(generated_at)}</p>{reference}{table}</body></html>"""
