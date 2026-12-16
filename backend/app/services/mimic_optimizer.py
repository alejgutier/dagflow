"""Bounded execution planning for private, already discovered Mimic chains.

Planning never rewrites a frozen rule. The compact strategy drops columns
between operations, preserving their order and all checked expressions.
"""
from __future__ import annotations

from dataclasses import dataclass
from statistics import median
from time import perf_counter

import polars as pl

from . import mimic_chain_ops as ops, mimic_studio as studio, mimic_transform as terminal
from .mimic_synthesis import _check, compare_frames


_ERRORS = (ValueError, ArithmeticError, pl.exceptions.PolarsError)
_NAMES = {"eager": "Directa", "lazy": "Por lotes", "compact": "Columnas por etapa"}


def _terminal_columns(final):
    if final["kind"] == "pivot":
        return {final[k] for k in ("column", "index", "values")}
    body = final.get("recipe", final)
    if body.get("deduplicate"):
        return None
    needed = {k for term in body["outputs"] for k in ops.inputs(term)}
    needed.update(body.get("group_by", []))
    if body.get("filter"):
        needed.add(body["filter"]["column"])
    if final["kind"] == "select_row":
        needed.update((final["key"], final["order"]))
    return needed


def _requirements(stages, final):
    """Walk backwards. None means every column contributes to the next step."""
    live = _terminal_columns(final)
    required = [live]
    for step in reversed(stages):
        kind = step["kind"]
        if kind == "aggregate":
            # Grouping starts a new schema. Even unused measures are evaluated
            # to preserve type checks, overflow detection and key semantics.
            live = set(step["keys"]) | {m["column"] for m in step["measures"]}
        elif live is None or kind == "distinct":
            live = None
        elif kind == "filter":
            live = live | {step["rule"]["column"]}
        elif kind == "select":
            live = live | {step["key"], step["order"]}
        elif kind == "clean":
            live = live | {step["column"]}
        elif kind in ("feature", "calculate"):
            term = step.get("term", step)
            live = (live - {term["output"]}) | ops.inputs(term)
        else:
            live = None
        required.append(live)
    return required[::-1]


@dataclass
class _Profile:
    peak_bytes: int = 0
    cells: int = 0
    narrow_stage: bool = False
    narrow_final: bool = False
    lazy_final: bool = False

    def record(self, frame, result):
        # Logical sizes of neighboring tables. Shared buffers can be counted
        # twice and working buffers inside Polars aren't visible here.
        self.peak_bytes = max(self.peak_bytes, frame.estimated_size() + result.estimated_size())
        self.cells += frame.width * frame.height


class _UseDirect(Exception):
    """Dropping columns could hide a limit or a name collision."""


def _execute(frames, recipe, strategy, profile=None):
    if "chain" not in recipe or strategy not in _NAMES:
        raise ValueError("Elige una estrategia válida para la receta encadenada.")
    compact = strategy == "compact"
    frame = studio.combine(frames, recipe, "eager" if compact else strategy)
    stages, final = recipe["chain"]["stages"], recipe["transform"]
    needs = _requirements(stages, final)
    if profile is not None:
        profile.peak_bytes = frame.estimated_size()
    omitted, omitted_bytes = set(), 0
    for index, stage in enumerate(stages, 1):
        required = needs[index - 1]
        if required and len(required) < frame.width:
            if profile is not None:
                profile.narrow_stage = True
            if compact:
                for name in frame.columns:
                    if name not in required:
                        omitted.add(name)
                        omitted_bytes += frame[name].estimated_size()
                frame = frame.select([k for k in frame.columns if k in required])
        try:
            out = ops.apply_stage(frame, stage)
        except (KeyError, TypeError, ArithmeticError, pl.exceptions.PolarsError) as exc:
            raise ValueError(f"Revisa los tipos y los valores de la etapa {index} de Mimic.") from exc
        except ValueError as exc:
            raise ValueError(f"Etapa {index}. {exc}") from exc
        if stage["kind"] == "aggregate":
            omitted.clear()
            omitted_bytes = 0
        if omitted and (omitted.intersection(out.columns) or out.width + len(omitted) > 96
                        or out.estimated_size() + omitted_bytes > 256 << 20):
            # Estimates for removed fields are conservative after a filter.
            # Recheck the original constraints on the full tables if needed.
            raise _UseDirect()
        if profile is not None:
            profile.record(frame, out)
        frame = out
        del out  # A later projection must be able to release unused buffers.
    if profile is not None and strategy == "eager":
        profile.narrow_final = bool(needs[-1] and len(needs[-1]) < frame.width)
        profile.lazy_final = profile.narrow_final and final["kind"] == "basic"
    if strategy == "lazy":
        frame = studio._project(frame, final)
    elif compact and needs[-1] and len(needs[-1]) < frame.width:
        frame = frame.select([k for k in frame.columns if k in needs[-1]])
    output = terminal.apply_recipe(frame, final, period_orders=ops.period_orders(stages))
    _check(output)
    if profile is not None:
        profile.record(frame, output)
    return output, frame.estimated_size() + output.estimated_size()


def run(frames, recipe):
    """Replay the approved compact strategy without running a benchmark."""
    try:
        return _execute(frames, recipe, "compact")
    except _UseDirect:
        pass
    except (KeyError, TypeError, IndexError, AttributeError):
        raise ValueError("Revisa las columnas de la receta encadenada.") from None
    # Leave the exception scope before replaying so it doesn't retain tables.
    return studio._run(frames, recipe, "eager")


def _same(a, b):
    return a.columns == b.columns and a.schema == b.schema and a.equals(b)


def _verified(recipe, strategy, evidence):
    for batch, expected in evidence:
        result = studio.execute(batch, recipe, strategy)
        if not compare_frames(result, expected)["exact"]:
            return False
        if not _same(result, studio.execute(batch, recipe, "eager")):
            return False
    return True


def _recommend(options):
    # Keep a stable preference for the simpler plan on near ties. No volatile
    # timings participate in admission, fingerprints, or the order of plans.
    winner = options[0]
    for item in options[1:]:
        cost = (item["peak_bytes"], item["cells"], item["bytes"])
        best = (winner["peak_bytes"], winner["cells"], winner["bytes"])
        faster = item["ms"] + max(0.25, 0.15 * winner["ms"]) < winner["ms"]
        if cost < best or (cost == best and faster):
            winner = item
    winner["recommended"] = True


def _measure(frames, recipe, strategy, profile, trials, reference):
    started = perf_counter()
    result, size = _execute(frames, recipe, strategy, profile)
    times = [(perf_counter() - started) * 1000]
    if reference is not None and not _same(reference, result):
        return None
    # Small lookup inputs can expand to large tables after a join.
    if profile.peak_bytes > 8 << 20 or profile.cells > 1_000_000:
        trials = 1
    for _ in range(1, trials):
        started = perf_counter()
        repeated = studio.execute(frames, recipe, strategy)
        times.append((perf_counter() - started) * 1000)
        if not _same(result, repeated):
            return None
        del repeated
    name = "Proyección temprana" if strategy == "lazy" and len(frames) == 1 else _NAMES[strategy]
    return result, {"id":strategy, "name":name, "ms":round(median(times), 3), "bytes":size,
                    "recommended":False, "trials":trials, "peak_bytes":profile.peak_bytes, "cells":profile.cells}


def evaluate(frames, candidate, evidence=()):
    """Compare complete ordered outputs and report bounded local measurements."""
    recipe = candidate["recipe"]
    volume = sum(f.estimated_size() for f in frames)
    cells = sum(f.width * f.height for f in frames)
    # Budget by input size, never elapsed time. A slow machine must see the
    # same strategy choices between validation and approval.
    trials = 3 if volume <= 4 << 20 and cells <= 120_000 else 1
    evidence = tuple(evidence)
    baseline = _Profile()
    direct = _measure(frames, recipe, "eager", baseline, trials, None)
    if direct is None:
        raise ValueError("La ejecución directa produjo resultados diferentes. Revisa el orden de la regla.")
    reference, first = direct
    options = [first]
    for strategy in ("lazy", "compact"):
        if volume > 128 << 20 or cells > 12_000_000 or baseline.peak_bytes > 256 << 20:
            break
        if strategy == "lazy" and len(frames) == 1 and not baseline.lazy_final:
            continue
        if strategy == "compact" and not (baseline.narrow_stage or (
                baseline.narrow_final and (len(frames) > 1 or not baseline.lazy_final))):
            continue
        try:
            measured = _measure(frames, recipe, strategy, _Profile(), first["trials"], reference)
            if measured is None:
                continue
            stats = measured[1]
            del measured
            if _verified(recipe, strategy, evidence):
                options.append(stats)
        except (*_ERRORS, _UseDirect):
            continue
    for item in options:
        item["steps"] = len(candidate["steps"])
    _recommend(options)
    return reference, options
