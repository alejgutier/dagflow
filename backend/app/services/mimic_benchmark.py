"""Reproducible synthetic out-of-sample evaluation for Mimic 2.

Each case gets a fresh training pair and a disjoint holdout from a separate
seed. Python reference calculations below are independent of the learner.
There are no user inputs, database connections, uploaded files or preferences.
"""
from __future__ import annotations

from datetime import date, timedelta
from random import Random
from time import perf_counter

import polars as pl

from .mimic_studio import discover, execute
from .mimic_synthesis import compare_frames


def _pair(family, seed):
    rng = Random(seed)
    n = rng.randint(6, 10)
    codes = [f"p{seed}-{i}" for i in range(n)]
    values = rng.sample(range(17, 990), n)
    amounts = rng.sample(range(2, 16), n)
    day = date(2020 + seed % 8, 1, 1)

    if family == "multiply":
        source = pl.DataFrame({"sku": codes, "unidades": amounts, "precio": values})
        return [source], pl.DataFrame({"sku": codes, "importe": [x * y for x, y in zip(amounts, values)]})
    if family == "discount":
        rates = [rng.choice((0, 25, 50, 75)) for _ in values]
        source = pl.DataFrame({"cantidad": amounts, "precio": values, "rebaja": rates})
        return [source], pl.DataFrame({"final": [a * b * (100 - r) / 100 for a, b, r in zip(amounts, values, rates)]})
    if family == "text":
        source = pl.DataFrame({"origen": [f"  {key}   " for key in codes],
                               "prefijo": [f"a{x}b" for x in values]})
        return [source], pl.DataFrame({"clave": codes, "serie": [f"A{x}B" for x in values]})
    if family == "dates":
        days = [day + timedelta(days=x) for x in values]
        return [pl.DataFrame({"fecha": days})], pl.DataFrame({
            "año": [d.year for d in days], "mes": [d.month for d in days], "dia": [d.day for d in days]})
    if family == "stack":
        # Four independently ordered input tables, including repeated records.
        records = list(zip(codes, values)) + [(codes[0], values[0])]
        parts = [records[i::4] for i in range(4)]
        frames = [pl.DataFrame(part, schema=["sku", "cantidad"], orient="row") for part in parts]
        frames[1] = frames[1].select("cantidad", "sku")
        return frames, pl.DataFrame(records, schema=["sku", "cantidad"], orient="row")
    if family == "chain":
        # An unmatched key in each link distinguishes left from inner joins.
        areas = [f"z{seed}-{i}" for i in range(n)]
        regions = [f"r{seed}-{i}" for i in range(n)]
        frames = [
            pl.DataFrame({"pedido": values, "sku": codes}),
            pl.DataFrame({"sku": codes[:-1], "zona": areas[:-1]}),
            pl.DataFrame({"zona": areas[:-2], "region": regions[:-2]}),
            pl.DataFrame({"region": regions[:-3], "categoria": amounts[:-3]}),
        ]
        return frames, pl.DataFrame({"pedido": values, "categoria": amounts[:-3] + [None] * 3})
    if family == "asof":
        # Include a future update, exact boundary matches and absent history.
        rows = [(key, day + timedelta(days=d), amount + d) for key, amount in zip(codes, values)
                for d in (2, 5, 12)]
        rng.shuffle(rows)
        cutoffs = [rng.choice((1, 2, 3, 5, 9)) for _ in codes]
        cutoffs[:3] = [1, 2, 8]
        frames = [pl.DataFrame({"cuenta": codes, "corte": [day + timedelta(days=d) for d in cutoffs]}),
                  pl.DataFrame(rows, schema=["cuenta", "disponible", "valor"], orient="row")]
        target = [None if d < 2 else x + (2 if d < 5 else 5) for d, x in zip(cutoffs, values)]
        return frames, pl.DataFrame({"cuenta": codes, "valor": target})
    if family in ("running", "lag", "latest"):
        rows, answers = [], []
        for key in codes[:3]:
            total = 0
            previous = None
            for order in range(n):
                value = rng.randint(20, 350)
                rows.append((key, order, value))
                total += value
                if family == "running":
                    answers.append((key, order, total))
                elif family == "lag":
                    answers.append((key, order, previous))
                elif order == n - 1:
                    answers.append((key, value))
                previous = value
        rng.shuffle(rows)
        columns = ["equipo", "resultado"] if family == "latest" else ["equipo", "orden", "resultado"]
        return [pl.DataFrame(rows, schema=["equipo", "orden", "x"], orient="row")], pl.DataFrame(
            answers, schema=columns, orient="row")
    if family == "pivot":
        records = [(key, channel, x) for key, a, b in zip(codes, values, amounts)
                   for channel, x in (("web", a), ("local", b), ("web", b))]
        rng.shuffle(records)
        return [pl.DataFrame(records, schema=["sku", "canal", "unidades"], orient="row")], pl.DataFrame({
            "sku": codes, "web": [a + b for a, b in zip(values, amounts)], "local": amounts})
    if family in ("sum", "ambiguous"):
        # On even training seeds, the ambiguous family cannot distinguish sum,
        # last or max. The odd holdout would separate them but must remain sealed.
        if family == "ambiguous" and seed % 2 == 0:
            amounts = [0] * n
        rows = [(key, x) for key, a, b in zip(codes, amounts, values) for x in (a, b)]
        return [pl.DataFrame(rows, schema=["grupo", "valor"], orient="row")], pl.DataFrame({
            "grupo": codes, "total": [a + b for a, b in zip(amounts, values)]})
    if family == "impossible":
        return [pl.DataFrame({"sku": codes})], pl.DataFrame({"sku": codes + [codes[0]]})
    raise ValueError("Familia sintética desconocida.")


# Each entry is a family of independent input batches, not a new algorithm.
_FAMILIES = (
    ("multiply", "Importe por producto", "", 20),
    ("text", "Limpieza de texto", "", 20),
    ("dates", "Calendario", "", 20),
    ("sum", "Totales por grupo", "", 20),
    ("stack", "Cuatro archivos mensuales", "Apilar", 20),
    ("chain", "Cruce de cuatro fuentes", "Conserva las filas sin coincidencia", 5),
    ("asof", "Vigencia temporal", "Cruce temporal", 12),
    ("discount", "Descuento sobre el importe", "Descuento", 12),
    ("latest", "Última versión", "Último registro", 12),
    ("running", "Acumulado por equipo", "Suma acumulada", 12),
    ("lag", "Valor anterior por equipo", "Valor anterior", 12),
    ("pivot", "Pivote por canal", "Pivote", 12),
    ("ambiguous", "Control ambiguo", "", 16),
    ("impossible", "Control sin solución", "", 16),
)


def _challenge(family, seed, instruction):
    public, choices = discover([_pair(family, seed)], instruction=instruction)
    if public["truncated"] or len(choices) != 1:
        return "abstained"
    chosen = next(iter(choices.values()))["recipe"]
    frames, expected = _pair(family, seed + 1)
    observed = execute(frames, chosen)
    return "exact" if compare_frames(observed, expected)["exact"] else "wrong"


def benchmark():
    """Score every case; errors count as failures rather than being skipped."""
    start = perf_counter()
    groups = []
    for index, (family, name, instruction, cases) in enumerate(_FAMILIES):
        group = {"name": name, "cases": cases, "guided": bool(instruction),
                 "control": family in ("ambiguous", "impossible"),
                 "exact": 0, "abstained": 0, "wrong": 0, "errors": 0}
        for i in range(cases):
            try:
                outcome = _challenge(family, (index + 1) * 1000 + 2 * i, instruction)
            except (ValueError, pl.exceptions.PolarsError, ArithmeticError, TypeError, RuntimeError, LookupError):
                group["errors"] += 1
                outcome = "wrong"
            group[outcome] += 1
        groups.append(group)
    counts = {key: sum(group[key] for group in groups) for key in ("cases", "exact", "abstained", "wrong", "errors")}
    return {**counts, "solved": counts["exact"] + counts["wrong"],
            "ms": round((perf_counter() - start) * 1000, 2), "groups": groups}
