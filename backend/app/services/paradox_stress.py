"""Deterministic, private stress sweeps for one frozen Paradox scenario.

Only rows already visible at the cutoff may be perturbed. Levels are doses
relative to the same clean input, never compounded. Outcomes need not be
monotone, so a crossing is an observation on a grid, not a fitted threshold.
"""
from __future__ import annotations

import numpy as np
import polars as pl

from .paradox_scenarios import metrics, numeric, simulate, violations


_PCT = (0, 1, 2, 5, 10, 15, 20, 25, 30, 40, 50, 60, 75, 90, 100)
_DAYS = (0, 1, 2, 3, 5, 7, 10, 14, 21, 30, 45, 60, 90, 120, 180, 270, 365)
_VOLUME = (1, 2, 3, 5, 10, 20, 50, 100)
_LIMITS = {"nulls": (0, 100), "drift": (0, 100), "delay": (0, 365), "volume": (1, 100)}
_INVALID = "La rejilla de regresión de Paradox no corresponde a este ensayo."
_RESOLUTION = ("Se informa el primer incumplimiento observado. Entre dos niveles probados "
               "puede haber otros cambios.")


def _order(frame, config):
    """Stable nested samples. Never let the target select the affected rows."""
    valid = np.flatnonzero(numeric(frame[config["value"]]).is_not_null().to_numpy())
    if not len(valid):
        return valid
    features = pl.DataFrame([s for s in frame if s.name != config.get("target")])
    priorities = features.hash_rows(seed=0x50415241).to_numpy()[valid]
    return valid[np.argsort(priorities, kind="stable")]


def _perturb(frame, name, selected, kind):
    values = frame[name]
    # Remap positions instead of changing values in-place. This preserves
    # Decimal precision and never converts Int128 measures through NumPy.
    positions = np.arange(frame.height, dtype=np.uint32)
    if kind == "nulls":
        indices = pl.Series(positions).scatter(selected, None)
    else:
        # Reverse the ranks of the selected values. Preserve their multiset,
        # existing nulls, the unselected population, dates and target labels.
        subset = pl.DataFrame({"value": numeric(values.gather(selected)), "slot": selected})
        by_value = subset.sort("value", maintain_order=True)["slot"].to_numpy()
        positions[by_value] = by_value[::-1]
        indices = pl.Series(positions)
    return frame.with_columns(values.gather(indices))


def _reference(report):
    """Replay only a bounded set of server-generated levels, never input cells."""
    if not isinstance(report, list) or not 3 <= len(report) <= 4:
        raise ValueError(_INVALID)
    index = {}
    for series in report:
        if not isinstance(series, dict):
            raise ValueError(_INVALID)
        kind = series.get("kind")
        probes = series.get("probes")
        if (type(kind) is not str or kind not in _LIMITS or kind in index
                or not isinstance(probes, list) or not 1 <= len(probes) <= 24):
            raise ValueError(_INVALID)
        first, maximum = _LIMITS[kind]
        grid = {}
        previous = first - 1
        eligible = None
        for point in probes:
            if not isinstance(point, dict):
                raise ValueError(_INVALID)
            level = point.get("level")
            if (type(level) is not int or level <= previous or level > maximum
                    or type(point.get("passed")) is not bool):
                raise ValueError(_INVALID)
            if kind in ("nulls", "drift"):
                count = point.get("eligible")
                if (type(count) is not int or not 0 <= count <= 100_000
                        or (eligible is not None and eligible != count)
                        or type(point.get("affected")) is not int
                        or point["affected"] != count * level // 100):
                    raise ValueError(_INVALID)
                eligible = count
            grid[level] = point
            previous = level
        if first not in grid:
            raise ValueError(_INVALID)
        index[kind] = grid
    if not {"nulls", "delay", "volume"} <= index.keys():
        raise ValueError(_INVALID)
    return index


def _series(kind, unit, note, levels, evaluate, config, subdivisions):
    points = {}

    def measure(level):
        values = evaluate(level)
        reasons = violations(values, config)
        points[level] = {"level": level, "rows": values["rows"], "null_pct": values["null_pct"],
                         "auc": values["auc"], "bytes": values["bytes"], "passed": not reasons,
                         "reasons": list(reasons)}
        if kind in ("nulls", "drift"):
            points[level].update(eligible=values["eligible"], affected=values["affected"])

    for level in levels:
        measure(level)
    if subdivisions:
        # Probe the first observed bracket evenly. Do not assume binary
        # search is valid for AUC, imputation or time-dependent availability.
        for low, high in zip(levels, levels[1:]):
            if not points[low]["passed"]:
                break
            if points[high]["passed"]:
                continue
            for i in range(1, subdivisions):
                level = low + (high - low) * i // subdivisions
                if level not in points:
                    measure(level)
            break

    probes = [points[k] for k in sorted(points)]
    failed = next((i for i, p in enumerate(probes) if not p["passed"]), None)
    if failed is None:
        failure, previous, reasons = None, probes[-1]["level"], []
    else:
        failure = probes[failed]["level"]
        previous = probes[failed - 1]["level"] if failed else None
        reasons = probes[failed]["reasons"]
        if not failed:
            note += " El control sin perturbación ya incumple los límites."
        elif any(p["passed"] for p in probes[failed+1:]):
            note += " Hay niveles posteriores que vuelven a cumplir los límites."
    return {"kind": kind, "unit": unit, "first_failure": failure, "previous_pass": previous,
            "reasons": reasons, "probes": probes, "note": note + " " + _RESOLUTION}


def stress(frame, config, variant, *, reference=None):
    """Perturb copies of the latest visible data, returning only aggregate evidence.

    If a reference report is supplied, all its probes are repeated at exactly
    their saved levels. New data must not silently select a different grid.
    """
    if not isinstance(frame, pl.DataFrame) or frame.height > 100_000 or frame.estimated_size() > 64 << 20:
        raise ValueError("Las pruebas de Paradox admiten hasta 100.000 filas y 64 MiB.")
    prior = _reference(reference) if reference is not None else {}
    if prior and ("drift" in prior) != bool(config.get("target")):
        raise ValueError(_INVALID)
    large = frame.height > 25_000 or frame.width * frame.height > 250_000 or frame.estimated_size() > 24 << 20
    percentages = (0, 1, 5, 10, 20, 35, 50, 75, 100) if large else _PCT
    delays = (0, 1, 3, 7, 14, 30, 60, 90, 180, 365) if large else _DAYS
    subdivisions = 0 if prior else 4 if large else 8

    visible = simulate(frame, config, {**variant, "impute": "keep"})
    baseline = metrics(simulate(visible, config, variant), config)
    order = _order(visible, config)
    results = []

    def sweep(kind, unit, note, grid, evaluate):
        levels = list(prior[kind]) if prior else grid
        results.append(_series(kind, unit, note, levels, evaluate, config, subdivisions))

    def perturbations(kind):
        # Distinct nominal doses can select the same prefix on small tables.
        cache = {0: baseline}

        def evaluate(level):
            size = len(order) * level // 100
            if size not in cache:
                altered = _perturb(visible, config["value"], order[:size], kind)
                cache[size] = metrics(simulate(altered, config, variant), config)
            return {**cache[size], "affected": size, "eligible": len(order)}

        return evaluate

    dose = (f" Se selecciona el porcentaje indicado de {len(order)} valores presentes, "
            "redondeado hacia abajo, antes de aplicar la regla de nulos. La selección usa las "
            "columnas salvo la etiqueta. Los empates se resuelven en orden de entrada. Al comparar lotes, "
            "una dosis efectiva mayor no se considera regresión.")
    sweep("nulls", "%", "Se introducen nulos en la medida." + dose, percentages, perturbations("nulls"))

    def delay(level):
        if not level:
            return baseline
        options = {**variant, "lag": variant.get("lag", 0) + level}
        return metrics(simulate(visible, config, options), config)

    sweep("delay", "días", "Días adicionales de retraso en la disponibilidad, con el mismo corte.", delays, delay)

    def volume(level):
        # Repetition preserves AUC and proportions. Explicitly a projection,
        # not a timing or a measurement of process RSS/peak allocations.
        return {**baseline, "rows": baseline["rows"] * level, "bytes": baseline["bytes"] * level}

    sweep("volume", "×", "Proyección lineal de filas y bytes de salida al repetir la misma población. "
          "No mide tiempo ni consumo real de RAM.", _VOLUME, volume)
    if config.get("target"):
        sweep("drift", "%", "Se invierte el orden de los valores seleccionados manteniendo las etiquetas."
              + dose, percentages, perturbations("drift"))
    return results


def regression(reference, current):
    """Report each dimension's first newly failing level, comparing like doses only."""
    old, new = _reference(reference), _reference(current)
    if old.keys() != new.keys() or any(old[k].keys() != new[k].keys() for k in old):
        raise ValueError(_INVALID)
    if not new["nulls"][0]["passed"]:
        if old["nulls"][0]["passed"]:
            return [{"kind": "baseline", "level": 0, "reason": "El control dejó de cumplir los límites."}]
        return []
    changes = []
    for kind, points in new.items():
        for level, point in points.items():
            before = old[kind][level]
            if kind in ("nulls", "drift"):
                # Applying floor(21% of 90) affects only 20%, versus 21% of
                # 100. Crossing a 20% null limit at that nominal level can
                # reflect rounding alone. Compare exact integer ratios.
                if not before["eligible"] or (
                        point["affected"] * before["eligible"] > before["affected"] * point["eligible"]):
                    continue
            if before["passed"] and not point["passed"]:
                changes.append({"kind": kind, "level": level,
                                "reason": "Este nivel cumplía los límites en la evaluación original."})
                break
    return changes
