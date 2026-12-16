"""Pure, bounded as-of simulations for Paradox.

Cutoffs are inclusive Bogotá calendar days. One observation is one row. AUC
measures the supplied score against a binary label, never a fitted model.
No raw records, local paths or execution times enter recommendation decisions.
"""
from __future__ import annotations

from datetime import date, timedelta
from decimal import localcontext
import math
import re
from time import perf_counter

import polars as pl

from ..config import APP_TIME_ZONE

_MAX_ROWS = 100_000
_METHODS = ("keep", "median", "zero", "drop")
_EPOCH = date(1970, 1, 1)
_TIME_ERROR = "Usa fechas válidas, marcas de tiempo o texto ISO con zona opcional."
_BAD_SCORE = "Usa valores numéricos finitos o nulos en la columna de análisis."
_BAD_LABEL = "La etiqueta debe ser binaria (0, 1 o nulo)."
_WIDTHS = {
    pl.Int8: 1, pl.UInt8: 1, pl.Int16: 2, pl.UInt16: 2,
    pl.Int32: 4, pl.UInt32: 4, pl.Float32: 4, pl.Date: 4,
    pl.Int64: 8, pl.UInt64: 8, pl.Float64: 8, pl.Datetime: 8, pl.Duration: 8, pl.Time: 8,
    pl.Int128: 16, pl.Decimal: 16, pl.Categorical: 4, pl.Enum: 4,
}


def _require(condition, message):
    if not condition:
        raise ValueError(message)


def _integer(n, low, high):
    return type(n) is int and low <= n <= high


def _day(text):
    try:
        value = date.fromisoformat(text)
        if value.isoformat() == text:
            return value
    except (ValueError, TypeError):
        pass
    raise ValueError("El corte debe ser una fecha válida en formato AAAA-MM-DD.")


def _days(col):
    """Convert directly to calendar days, preserving nanoseconds at midnight."""
    try:
        if col.dtype in (pl.Date, pl.Null):
            return col.cast(pl.Int32)
        if col.dtype.base_type() == pl.Datetime:
            if col.dtype.time_zone:
                col = col.dt.convert_time_zone(APP_TIME_ZONE)
            return col.dt.date().cast(pl.Int32)
        _require(col.dtype == pl.String, _TIME_ERROR)
        # Parse local clock values directly. Offset-bearing strings are
        # instants and have to cross the local day boundary before truncation.
        x = col.str.strip_chars().replace("", None)
        # Daily publications account for most replays. Avoid evaluating
        # multiple time zone parsers for each stress probe on those tables.
        if (x.str.len_bytes() == 10).all():
            days = x.str.to_date("%Y-%m-%d", strict=False)
            if days.null_count() == x.null_count() and days.dt.year().is_between(1678, 2261).all():
                return days.cast(pl.Int32)
        text = pl.col("ts").str.replace("T", " ").str.replace(
            r"^(\d{4}-\d{2}-\d{2} \d{2}:\d{2})([Zz]|[+-]\d{2}:?\d{2})$", "${1}:00${2}")
        parsed = pl.coalesce(
            text.str.to_datetime("%+", time_unit="ns", time_zone="UTC", strict=False)
                .dt.convert_time_zone(APP_TIME_ZONE).dt.date(),
            *(text.str.to_datetime(fmt, time_unit="ns", strict=False).dt.date()
              for fmt in ("%Y-%m-%d %H:%M:%S%.f", "%Y-%m-%d %H:%M", "%Y-%m-%d")),
        )
        result = pl.DataFrame({"ts": x}).select(parsed.alias("day"))["day"]
        # A nanosecond timestamp can wrap to another century. Reject rather
        # than treating that as a legitimate shift between adjacent years.
        year = x.str.slice(0, 4).cast(pl.Int32, strict=False)
        invalid = (result.is_null() | year.is_null() | ((result.dt.year() - year).abs() > 1)
                   | x.str.contains(r"\.\d{10}|:60(?:[.Zz+-]|$)"))
        _require(not (x.is_not_null() & invalid).any(), _TIME_ERROR)
        return result.cast(pl.Int32)
    except (pl.exceptions.PolarsError, OverflowError, TypeError):
        raise ValueError(_TIME_ERROR) from None


def _source(frame, spec):
    _require(isinstance(frame, pl.DataFrame) and frame.height <= _MAX_ROWS and
             0 < frame.width <= 64 and frame.height * frame.width <= 3_000_000 and
             frame.estimated_size() <= 64 << 20,
             "Usa hasta 100.000 filas, 64 columnas, tres millones de celdas y 64 MiB.")
    for name, dtype in frame.schema.items():
        _require(name.strip() and name != "*" and len(name) <= 255 and "\x00" not in name
                 and not (name.startswith("^") and name.endswith("$")),
                 "Elige columnas con nombres explícitos y sin comodines.")
        _require(dtype.base_type() in _WIDTHS or dtype in (pl.Boolean, pl.Null, pl.String),
                 "Paradox requiere columnas escalares.")
    roles = [spec.get("date"), spec.get("value")]
    roles.extend(spec[k] for k in ("available", "target") if spec.get(k) is not None)
    _require(all(isinstance(c, str) and c in frame.columns for c in roles) and len(roles) == len(set(roles)),
             "Elige columnas distintas para fecha, disponibilidad, valor y etiqueta.")
    event = _days(frame[spec["date"]])
    known = _days(frame[spec["available"]]) if spec.get("available") else event
    return event, known


def _variant(variant, *, stress=False):
    _require(isinstance(variant, dict) and variant.get("impute") in _METHODS and
             _integer(variant.get("days"), 0, 3650) and _integer(variant.get("lag"), 0, 730 if stress else 365),
             "Revisa la ventana, el método de imputación y el retraso del escenario.")


def _visible(event, known, variant, cutoff):
    end = (cutoff - _EPOCH).days
    include = (event <= end) & (known <= end - variant["lag"])
    if variant["days"]:
        include &= event > end - variant["days"]
    return include.fill_null(False)


def _population(frame, spec, variant, event, known, cutoff):
    mask = _visible(event, known, variant, cutoff)
    exclude = variant.get("exclude")
    if exclude is not None:
        error = "Excluye una categoría de texto distinta de las columnas de análisis."
        _require(isinstance(exclude, dict) and set(exclude) == {"column", "value"}, error)
        column, category = exclude["column"], exclude["value"]
        _require(isinstance(column, str) and column in frame.columns and isinstance(category, str)
                 and column not in (spec["date"], spec.get("available"), spec["value"], spec.get("target"))
                 and frame[column].dtype in (pl.String, pl.Categorical, pl.Enum), error)
        mask &= (frame[column].cast(pl.String) != category).fill_null(True)
    return mask


def visible(frame, config, variant, *, cutoff=None):
    """Public mask for reproducing a simulation on independent stress copies."""
    _variant(variant, stress=True)
    event, known = _source(frame, config)
    return _population(frame, config, variant, event, known, _day(config["cutoff"] if cutoff is None else cutoff))


def numeric(series, *, label=False):
    """Read scores consistently for diagnostics and stress without rewriting the source."""
    error = _BAD_LABEL if label else _BAD_SCORE
    if series.dtype == pl.String:
        raw = series.str.strip_chars().replace("", None)
        series = raw.cast(pl.Float64, strict=False)
        if label:
            _require(raw.str.contains(r"^0*[01](?:\.0+)?$").all(), error)
        elif ((series > 2**52) | (series < -(2**52))).any():
            # Do not turn adjacent large integer scores into AUC ties.
            series = raw.cast(pl.Int128, strict=False)
        _require(series.null_count() == raw.null_count(), error)
    if series.dtype in (pl.Boolean, pl.Null):
        series = series.cast(pl.Float64)
    _require(series.dtype.is_numeric(), error)
    if series.dtype.is_float():
        series = series.fill_nan(None)
        _require(series.is_finite().all(), error)
    if label:
        # Comparing Decimal(scale=38) to the integer literal 1 can return
        # null instead of False. Test exact physical units without coercion.
        if series.dtype.is_decimal():
            unit = 10 ** series.dtype.scale
            raw = series.to_physical()
            positive = raw == unit
            _require(((raw == 0) | positive).all(), error)
            return positive.cast(pl.Int8)
        _require(((series == 0) | (series == 1)).all(), error)
    return series


def _median_type(score):
    # A midpoint needs one extra decimal place. Float64 can represent halves
    # exactly through 2**52. Beyond that, retain exact decimal arithmetic.
    if score.dtype.is_float():
        return pl.Float64
    raw = score.to_physical()
    bound = max(abs(raw.min() or 0), abs(raw.max() or 0))
    if score.dtype.is_integer() and bound <= 2**52:
        return pl.Float64
    scale = score.dtype.scale if score.dtype.is_decimal() else 0
    if scale < 38 and bound < 10**37:
        return pl.Decimal(precision=38, scale=scale + 1)
    return None


def _median(score, missing):
    dtype = _median_type(score)
    _require(dtype is not None, "La mediana exige espacio para un decimal adicional. Reduce la precisión.")
    values = score.cast(dtype)
    if not missing or missing == len(values):
        return values
    if dtype == pl.Float64:
        replacement = values.median()
        if math.isfinite(replacement):
            return values.fill_null(replacement)
    # Polars computes floating midpoints by subtracting extremes, which
    # can overflow for opposite signs. Exact decimals also need their own path.
    ordered = values.drop_nulls().sort()
    with localcontext() as ctx:
        ctx.prec = 40
        midpoint = (ordered[(len(ordered) - 1) // 2] + ordered[len(ordered) // 2]) / 2
    return values.fill_null(midpoint)


def _apply(source, value, method):
    # The target is read only later for diagnostics. Even numeric strings
    # and NaN payloads in the original survive a keep rule unchanged.
    score = numeric(source[value])
    count = score.null_count()
    result = source
    if method == "zero":
        result = source.with_columns(score.fill_null(0))
    elif method == "median":
        result = source.with_columns(_median(score, count))
    elif method == "drop":
        result = source.filter(score.is_not_null())
    return result, source.height - count


def simulate(frame, config, variant, *, cutoff=None):
    """Return one materialized variant, preserving input order and other fields."""
    mask = visible(frame, config, variant, cutoff=cutoff)
    return _apply(frame.filter(mask), config["value"], variant["impute"])[0]


def _auc(scores, labels):
    """Exact Mann-Whitney AUC on complete pairs. Midranks give ties half credit."""
    valid = scores.is_not_null() & labels.is_not_null()
    n = int(valid.sum())
    positive = labels.filter(valid) == 1
    n_pos = int(positive.sum())
    if n_pos == 0 or n_pos == n:
        return None, n
    ranks = scores.filter(valid).rank(method="average")
    pairs = ranks.filter(positive).sum() - n_pos * (n_pos + 1) / 2
    return pairs / (n_pos * (n - n_pos)), n


def _bytes(frame):
    """Logical scalar buffers, independent of physical chunks and process caches."""
    if not frame.height:
        return 0
    bitmap = (frame.height + 7) // 8
    total = 0
    for col in frame:
        if col.dtype == pl.Null:
            continue
        if col.null_count():
            total += bitmap
        if col.dtype == pl.String:
            total += int(col.str.len_bytes().cast(pl.UInt64).sum())
        elif col.dtype == pl.Boolean:
            total += bitmap
        else:
            total += _WIDTHS[col.dtype.base_type()] * frame.height
    return total


def metrics(frame, config):
    """Compute diagnostics on an already materialized table, including empty ones."""
    score = numeric(frame[config["value"]])
    auc, pairs = None, None
    if config.get("target"):
        auc, pairs = _auc(score, numeric(frame[config["target"]], label=True))
    return {"rows": frame.height, "null_pct": 100 * score.null_count() / frame.height if frame.height else 100.0,
            "auc": auc, "auc_rows": pairs, "bytes": _bytes(frame)}


def violations(metrics, config):
    """Use unrounded measurements at the boundary, for both search and stress."""
    reasons = []
    if not metrics["rows"]:
        reasons.append("No hay filas disponibles.")
    elif metrics["rows"] < config["min_rows"]:
        reasons.append("Filas por debajo del mínimo.")
    if metrics["null_pct"] > config["max_null_pct"]:
        reasons.append("Nulos por encima del máximo.")
    if (config.get("target") or config.get("min_auc") is not None) and metrics["auc"] is None:
        reasons.append("El AUC necesita pares válidos de ambas clases.")
    elif config.get("min_auc") is not None and metrics["auc"] < config["min_auc"]:
        reasons.append("AUC por debajo del mínimo.")
    if config.get("max_bytes") is not None and metrics["bytes"] > config["max_bytes"]:
        reasons.append("El tamaño estimado supera el límite.")
    return reasons


def _cutoffs(config):
    _require(_integer(config.get("periods"), 1, 6), "Usa entre uno y seis cortes históricos.")
    end = _day(config["cutoff"])
    try:
        return [end - timedelta(days=30 * i) for i in reversed(range(config["periods"]))]
    except OverflowError:
        raise ValueError("Los cortes solicitados exceden el calendario.") from None


def _options(config, score, frozen_variants):
    frozen = frozen_variants is not None
    manual = frozen_variants if frozen else config.get("scenarios")
    _require(isinstance(manual, list) and 1 <= len(manual) <= (20 if frozen else 12),
             "Revisa el número de escenarios de Paradox.")
    manual_ids = set()
    seen = set()
    for row in manual:
        _variant(row)
        key = row.get("id")
        _require(isinstance(key, str) and re.fullmatch("[a-zA-Z0-9_-]{1,32}", key)
                 and (frozen or not key.lower().startswith("auto_")) and key.lower() not in manual_ids,
                 "Cada escenario debe tener un identificador único.")
        manual_ids.add(key.lower())
        if row.get("exclude") is None:
            seen.add((row["days"], row["impute"], row["lag"]))
    baseline = manual[0]
    _require(baseline["id"] == "original" and baseline.get("exclude") is None and
             baseline["days"] == baseline["lag"] == 0 and baseline["impute"] == "keep",
             "El primer escenario debe conservar el histórico disponible sin cambios.")
    if frozen or not config.get("auto"):
        return manual
    # Explore the window and imputation separately before testing combinations.
    windows = [30, 60, 90, 180, 365]
    proposed = [(d, "keep") for d in windows[:3]]
    if score.null_count():
        methods = ("median", "zero", "drop") if _median_type(score) is not None else ("zero", "drop")
        proposed.extend((0, method) for method in methods)
        proposed.extend(zip((30, 90, 60), methods))
        proposed.extend((d, method) for method in methods for d in windows)
    proposed.extend((d, "keep") for d in windows[3:])
    selected = []
    for d, m in proposed:
        if (d, m, 0) in seen:
            continue
        seen.add((d, m, 0))
        selected.append({"id": f"auto_{d}_{m}_0", "days": d, "impute": m, "lag": 0})
        if len(selected) == 8:
            break
    return [*manual, *selected]


def _stability(points, labelled):
    if any(not p["rows"] or (labelled and p["auc"] is None) for p in points):
        return 0.0

    def span(field):
        values = [p[field] for p in points]
        return max(values) - min(values)

    relative = span("rows") / max(p["rows"] for p in points)
    return 1.0 - max(relative, span("null_pct") / 100, span("auc") if labelled else 0)


def _evaluate(frame, config, variant, event, known, dates):
    start = perf_counter()
    history, failures = [], []
    for cutoff in dates:
        shown = _population(frame, config, variant, event, known, cutoff)
        table, observed = _apply(frame.filter(shown), config["value"], variant["impute"])
        item = metrics(table, config)
        del table
        problems = violations(item, config)
        history.append({"cutoff": cutoff.isoformat(), **item, "observed_rows": observed,
                        "input_rows": int(shown.sum()), "reasons": problems})
        if problems:
            failures.append(f"{cutoff.isoformat()} · " + " ".join(problems))
    last = history[-1]
    report = {
        "variant": dict(variant), "history": history,
        **{k: last[k] for k in ("rows", "null_pct", "auc", "bytes", "auc_rows", "observed_rows", "input_rows")},
        "stability": _stability(history, bool(config.get("target"))),
        "peak_bytes": max(p["bytes"] for p in history),
        "work_cells": sum(p["input_rows"] for p in history) * frame.width,
        "feasible": not failures, "reasons": failures, "pareto": False,
        "ms": round((perf_counter() - start) * 1000, 3)
    }
    return report, shown


def _coverage(original, candidate, included, scores, labels):
    """Compare support by source position, independent of duplicate keys or ties.

    All rules only remove rows or replace missing scores. A valid original
    pair remains unchanged exactly when its source row survives the filters.
    Drop cannot remove an observed pair, and imputation cannot create a
    common pair. Keep this invariant explicit when introducing new rules.
    """
    if included.all():
        common_auc, common = original["auc"], original["auc_rows"]
    else:
        common_auc, common = _auc(scores.filter(included), labels.filter(included))
    removed = original["auc_rows"] - common
    added = candidate["auc_rows"] - common
    composition_only = (removed > 0 and added == 0 and candidate["auc"] is not None and
                        original["auc"] is not None and candidate["auc"] > original["auc"] and
                        candidate["auc"] == common_auc)
    return {"original_pairs": original["auc_rows"], "common_pairs": common, "removed_pairs": removed,
            "added_pairs": added, "common_auc": common_auc, "composition_only": composition_only}


def _objective(scenario):
    # Every coordinate is maximized. Work is a deterministic proxy for
    # processing cost; volatile timings cannot change a saved recommendation.
    points = scenario["history"]
    return (min(p["auc"] if p["auc"] is not None else 0 for p in points),
            -max(p["null_pct"] for p in points), min(p["observed_rows"] for p in points),
            scenario["stability"], min(p["rows"] for p in points),
            -scenario["peak_bytes"], -scenario["work_cells"])


def _recommend(scenarios):
    feasible = [(s, _objective(s)) for s in scenarios if s["feasible"]]
    for row, score in feasible:
        row["pareto"] = not any(other != score and all(a >= b for a, b in zip(other, score))
                                for _, other in feasible)
    if not feasible:
        return None
    # Lexicographic priorities. On a tie preserve the first option, so a
    # duplicate can never replace an equally good original.
    winner, _ = max(feasible, key=lambda item: item[1])
    return winner["variant"]["id"]


def compare(frame, config, *, frozen_variants=None):
    """Evaluate a bounded local grid against all requested historical dates."""
    dates = _cutoffs(config)
    _require(config.get("min_auc") is None or config.get("target"),
             "Elige una etiqueta binaria para exigir un AUC mínimo.")
    event, known = _source(frame, config)
    end = (dates[-1] - _EPOCH).days
    today = ((event <= end) & (known <= end)).fill_null(False)
    quality = {"input_rows": frame.height, "missing_date": event.null_count(),
               "missing_available": known.null_count() if config.get("available") else 0,
               "future_rows": int((event > end).sum()), "late_rows": int(((event <= end) & (known > end)).sum())}
    score = numeric(frame[config["value"]].filter(today))
    variants = _options(config, score, frozen_variants)
    labels = numeric(frame[config["target"]].filter(today), label=True) if config.get("target") else None
    rows = []
    for variant in variants:
        row, shown = _evaluate(frame, config, variant, event, known, dates)
        rows.append(row)
        row["coverage"] = (_coverage(rows[0], row, shown.filter(today), score, labels)
                           if labels is not None else None)
    original = rows[0]
    for row in rows:
        row["delta"] = {
            key: row[key] - original[key] if row[key] is not None and original[key] is not None else None
            for key in ("rows", "null_pct", "auc", "bytes")
        }
    winner = _recommend(rows)
    notes = ["Los cortes incluyen el día indicado en hora Bogotá. La mediana se recalcula con los valores "
             "disponibles en cada corte, después de las exclusiones.",
             "Los bytes estiman el tamaño lógico de la tabla. El tiempo observado incluye todos los cortes y "
             "excluye la lectura y la preparación común."]
    if not config.get("available"):
        notes.append("Sin fecha de disponibilidad se supone que cada fila se conocía el día del evento.")
    if quality["missing_date"] or quality["missing_available"]:
        notes.append(f"Se excluyeron las filas sin fecha válida. Faltan {quality['missing_date']} fechas de evento "
                     f"y {quality['missing_available']} de disponibilidad.")
    if len(dates) == 1:
        notes.append("Un único corte no permite confirmar la estabilidad temporal.")
    if config.get("target"):
        notes.append("El AUC mide el orden del valor frente a la etiqueta en pares completos. "
                     "Las ventanas y exclusiones pueden cambiar la población evaluada.")
        if any(s["coverage"]["added_pairs"] for s in rows):
            notes.append("La imputación incorpora pares con valores estimados. Compara el AUC de los pares "
                         "comunes antes de atribuir una mejora a la transformación.")
        if any(s["coverage"]["composition_only"] for s in rows):
            notes.append("En algunos escenarios el AUC sube solo por retirar pares del análisis. "
                         "Los puntajes observados de las filas comunes se mantienen.")
        if winner:
            selected = next(s for s in rows if s["variant"]["id"] == winner)
            if any(a["auc_rows"] < max(b["auc_rows"], a["rows"])
                   for a, b in zip(selected["history"], original["history"])):
                notes.append("El AUC recomendado usa menos pares que el original o que las filas conservadas "
                             "en algún corte. Comprueba la cobertura antes de interpretar una mejora.")
    if not winner:
        notes.append("Ningún escenario cumple los límites en todos los cortes.")
    else:
        criterion = "un mayor AUC mínimo, " if config.get("target") else ""
        notes.append(f"Entre las opciones viables se priorizan {criterion}menos nulos, más valores observados, "
                     "estabilidad, filas conservadas y menor costo estimado.")
    return {"scenarios": rows, "recommended": winner, "cutoffs": [d.isoformat() for d in dates],
            "notes": notes, "quality": quality}
