"""Calendar ranges compiled into verified partition predicates, never raw SQL."""
from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any, Mapping
from zoneinfo import ZoneInfo

MAX_PERIODS = 60
MAX_RANGE_QUERIES = 2000
MAX_RANGE_RESULTS = 250000
PRECISION = {"year": 4, "month": 6, "day": 8}


def range_mode(config: Mapping[str, Any]) -> bool:
    return config.get("period_mode", "pair") == "range"


def shift(value: date, grain: str, offset: int) -> date:
    if grain == "day":
        return value + timedelta(days=offset)
    if grain == "year":
        return date(value.year + offset, 1, 1)
    absolute = value.year * 12 + value.month - 1 + offset
    return date(absolute // 12, absolute % 12 + 1, 1)


def calendar_periods(config: Mapping[str, Any], *, today: date | None = None) -> list[str]:
    if config.get("period_mode", "pair") not in ("pair", "range"):
        raise ValueError("Selecciona comparación de dos cortes o evolución por período.")
    if not range_mode(config):
        return []
    spec = config.get("period_range", {})
    if not isinstance(spec, dict):
        raise ValueError("Configura el rango de períodos.")
    grain = spec.get("grain", "month")
    if grain not in ("year", "month", "day"):
        raise ValueError("Agrupa por día, mes o año.")
    selection = spec.get("selection", "recent")
    today = today or datetime.now(ZoneInfo("America/Bogota")).date()
    try:
        if selection == "recent":
            raw_count = spec.get("count", 6)
            count = int(str(raw_count))
            if not 1 <= count <= MAX_PERIODS:
                raise ValueError()
            end = shift(today, grain, -1)
            start = shift(end, grain, 1 - count)
        elif selection == "fixed":
            def parse(value):
                import re
                raw = str(value or "")
                pattern = {"year": r"\d{4}", "month": r"\d{4}-\d{2}", "day": r"\d{4}-\d{2}-\d{2}"}[grain]
                if not re.fullmatch(pattern, raw):
                    raise ValueError()
                return date.fromisoformat(raw + ("-01-01" if grain == "year" else "-01" if grain == "month" else ""))
            start, end = parse(spec.get("start")), parse(spec.get("end"))
        else:
            raise ValueError()
        if start > end or start.year < 1000 or end > today:
            raise ValueError()
        labels = []
        cursor = start
        while cursor <= end and len(labels) <= MAX_PERIODS:
            labels.append(cursor.strftime("%Y%m%d")[:PRECISION[grain]])
            if cursor == end:
                break
            cursor = shift(cursor, grain, 1)
        if not 1 <= len(labels) <= MAX_PERIODS:
            raise ValueError()
        return labels
    except (ValueError, TypeError, OverflowError):
        raise ValueError(f"Elige un rango válido de 1 a {MAX_PERIODS} períodos, sin fechas futuras y con Desde anterior o igual a Hasta.") from None


def partition_scopes(config, stats_rows, stats_columns, schema, *, requested=None):
    # Import at call time to keep the compiler and calendar validation independent.
    from . import data_quality_lz as q

    requested = calendar_periods(config) if requested is None else requested
    grain = config.get("period_range", {}).get("grain", "month")
    length = PRECISION[grain]
    native = q.automatic_periods(stats_rows, stats_columns, limit=None)
    if not native or any(len(scope["label"]) < length for scope in native):
        raise ValueError("No se reconocieron particiones de fecha compatibles con la frecuencia elegida. No se leerán registros sin ese filtro.")
    partitions = q.partition_columns_before_rows(stats_columns)
    part_names = {name.lower(): name for name in partitions}
    year = next((part_names[n] for n in ("ingestion_year", "year") if n in part_names), None)
    selected = set(requested)
    grouped: dict[str, dict[str, set[str]]] = {}
    for scope in native:
        label = scope["label"][:length]
        if label not in selected:
            continue
        columns = grouped.setdefault(label, {})
        for f in scope["filters"]:
            if year:
                part = f["column"].lower().removeprefix("ingestion_")
                if (grain == "year" and part != "year") or (grain == "month" and part == "day"):
                    continue
            columns.setdefault(f["column"], set()).update(str(v) for v in (f["value"] if isinstance(f["value"], list) else [f["value"]]))
    result = []
    for label in requested:
        filters = []
        for column, values in grouped.get(label, {}).items():
            # Bind typed literals later through scope_sql. Component partitions
            # need only a few values. Single date partitions use an ordered range
            # only with uniform ISO/compact dates, preserving partition pruning.
            if year or len(values) <= 100:
                ordered = sorted(values)
                filters.append({"column": column, "op": "=" if len(ordered) == 1 else "in", "value": ordered[0] if len(ordered) == 1 else ordered})
            else:
                import re
                if not (all(re.fullmatch(r"\d{8}", v) for v in values) or all(re.fullmatch(r"\d{4}-\d{2}-\d{2}", v) for v in values)):
                    raise ValueError("La partición de fecha mezcla formatos; reduce el rango o normaliza sus fechas.")
                filters.extend([{"column": column, "op": ">=", "value": min(values)}, {"column": column, "op": "<=", "value": max(values)}])
            if column.lower() not in schema:
                raise ValueError(f"Partición ausente en el esquema: {column}.")
        result.append({"label": label, "filters": filters, "missing": not filters})
    return result
