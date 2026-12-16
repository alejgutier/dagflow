"""Counterexamples for exact, private Mimic candidates.

Replay whole recipes, including their preparation, joins and intermediate
operations. Only invented tables can yield displayed values. Probes that
touch the teaching data expose counts, never a cell, a literal or a header.
"""
from __future__ import annotations

from collections import Counter
from datetime import date, datetime
from itertools import islice

import polars as pl

from .mimic_synthesis import _rows, compare_frames


_SKIP = (ValueError, ArithmeticError, TypeError, pl.exceptions.PolarsError)
_MAX_REPLAYS = 96


def _terms(rule):
    """Inspect operators, skipping schemas and user-supplied string values."""
    final = rule["transform"]
    body = final.get("recipe", final)
    if body.get("filter"):
        yield body["filter"]
    for stage in rule.get("chain", {}).get("stages", []):
        yield stage.get("term", stage.get("rule", stage))
        yield from stage.get("measures", [])
    yield final
    yield from body.get("outputs", [])


def _literal(value):
    if value is None:
        return "nulo"
    if isinstance(value, bool):
        return "verdadero" if value else "falso"
    if isinstance(value, str):
        return f"«{value}»"
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def _fabricated(source, terms):
    # Fixed limits also keep each question small enough to read in the drawer.
    if source.width > 5 or any("labels" in t or "value" in t for t in terms):
        return
    keys = Counter(t[k] for t in terms for k in ("key", "partition") if t.get(k))
    orders = {t["order"] for t in terms if t.get("order")}
    dates = {t["column"] for t in terms if t.get("op") in ("period", "year", "month", "day", "weekday", "quarter")}
    for t in terms:
        keys.update(t.get("keys", []))
        keys.update(t.get("recipe", {}).get("group_by", []))
    groups = set(keys)
    # Counterexamples for projections, aggregates, chronology and counts.
    layouts = [(1, False, groups), (4, False, groups), (4, True, groups)]
    # Vary the other possible keys. Six positions let chronological first
    # and last differ from physical first and last and from min and max.
    if keys and (orders or len(keys) > 1):
        layouts.append((6, False, {keys.most_common(1)[0][0]}))
    for rows, missing, fixed in layouts:
        data = {}
        for i, (name, dtype) in enumerate(source.schema.items()):
            series = []
            for j in range(rows):
                r = 0 if name in fixed and name not in orders else j
                day = (4, 2, 3, 6, 1, 5)[r] if name in orders else r+1
                n = (day if name in orders else (5, 11, 2, 9, 7, 4)[r]) + i * 3
                if dtype == pl.Null or (missing and r > i % 3 and name not in orders):
                    value = None
                elif dtype.is_numeric():
                    value = n
                elif dtype == pl.Boolean:
                    value = bool(n % 2)
                elif dtype == pl.Date:
                    value = date(2027, 1, day)
                elif dtype == pl.Datetime and dtype.time_zone is None:
                    value = datetime(2027, 1, day)
                elif dtype == pl.String:
                    value = f"2027-01-0{day}" if name in orders or name in dates else f" Ab{n} "
                else:
                    return
                series.append(value)
            data[name] = series
        try:
            frame = pl.DataFrame(data, schema=source.schema)
            values = ["(" + ", ".join(_literal(v) for v in row) + ")" for row in frame.rows()]
        except _SKIP:
            continue
        unit = "la fila" if rows == 1 else "las filas"
        yield [frame], f"Ejemplo ficticio con las columnas en el orden original. Usamos {unit} " + ", ".join(values) + "."


def _changed(frames, terms_by_rule):
    """Each probe changes exactly one input of the first teaching pair."""
    for i in range(1, len(frames)):
        yield i, frames[i].head(0), f"La fuente {i+1} llega vacía."
    main = frames[0]
    if main.height < 5000:
        yield 0, pl.concat([main, main.head(1)]), "Repetimos la primera fila de la fuente 1 al final."
    else:
        yield 0, pl.concat([main.head(-1), main.head(1)]), "Reemplazamos la última fila de la fuente 1 por la primera."
    if main.height > 1:
        yield 0, main.reverse(), "Invertimos el orden de las filas de la fuente 1."

    # Distinguish inclusive/exclusive boundaries without copying the cut or
    # learned labels into the question. Refer to them by position in the rule.
    tested = set()
    for number, terms in enumerate(terms_by_rule, 1):
        for term in terms:
            name = term.get("column")
            if name not in main.columns:
                continue
            for index, cut in enumerate(term.get("cuts", []), 1):
                if (name, cut) in tested:
                    continue
                tested.add((name, cut))
                try:
                    series = pl.Series(name, [cut], dtype=main.schema[name])
                    if series.item() != cut:
                        continue
                    changed = main.with_columns(pl.lit(series.item(), dtype=series.dtype).alias(name))
                except _SKIP:
                    continue
                col = main.columns.index(name) + 1
                yield 0, changed, (f"En la fuente 1 igualamos toda la columna {col} "
                                   f"al corte {index} de la regla {number}.")

    # Test likely discriminators before the other columns of a wide table.
    relevant = [{t.get(k) for t in terms for k in ("column","right","third","order","partition","key")}
                for terms in terms_by_rule]
    filters = {t["column"] for terms in terms_by_rule for t in terms if "value" in t and "column" in t}
    fields = [(i, j, name) for i, f in enumerate(frames) for j, name in enumerate(f.columns)]
    fields.sort(key=lambda x: (x[2] not in filters, len({x[2] in r for r in relevant}) == 1,
                               not any(x[2] in r for r in relevant)))
    for i, j, name in fields:
        series = frames[i][name]
        if series.null_count() < len(series):
            changed = frames[i].with_columns(pl.lit(None, dtype=series.dtype).alias(name))
            yield i, changed, f"En la fuente {i+1} dejamos toda la columna {j+1} en nulo."
        if series.dtype.is_numeric():
            changed = frames[i].with_columns(pl.lit(0, dtype=series.dtype).alias(name))
            yield i, changed, f"En la fuente {i+1} ponemos toda la columna {j+1} en cero."


def _probes(frames, terms_by_rule):
    if len(frames) == 1:
        terms = [t for terms in terms_by_rule for t in terms]
        for inputs, question in _fabricated(frames[0], terms):
            yield inputs, question, "synthetic"
    cells = sum(f.width * f.height for f in frames)
    volume = sum(f.estimated_size() for f in frames)
    limit = 16 if cells <= 12_000 and volume <= 2**21 else 6 if cells <= 120_000 and volume <= 2**24 else 2
    for i, changed, question in islice(_changed(frames, terms_by_rule), limit):
        inputs = list(frames)
        inputs[i] = changed
        yield inputs, "En una copia del primer ejemplo hacemos un cambio. " + question, "perturbation"


def _questions(outputs, target, synthetic):
    """Report only order-insensitive differences. Even rows repeated twice count."""
    yield "¿Cuántas filas debe tener la salida?", [str(out.height) for out in outputs]
    names = target.columns
    if synthetic:
        # Only synthetic inputs and rules with no learned labels reach here.
        for i, name in enumerate(names, 1):
            answers = []
            for out in outputs:
                values = [_literal(v) for v in out[name].sort(nulls_last=True).to_list()]
                answers.append(", ".join(values) or "Sin filas")
            yield f"¿Qué valores debe contener la columna {i} de salida, sin importar el orden?", answers
        return

    # The target is used only for anonymous bag comparisons. No example cell
    # is interpolated into any question, answer, metadata or exception.
    yield "¿Cuántas celdas nulas debe tener la salida?", [str(sum(out.null_count().row(0))) for out in outputs]
    if sum(out.estimated_size() for out in outputs) > 16 << 20 or sum(out.width*out.height for out in outputs) > 600_000:
        return
    original = _rows(target, names)
    bags = [_rows(out, names) for out in outputs]
    matches = [str(sum((original & rows).values())) for rows in bags]
    yield "¿Cuántas filas de salida deben seguir coincidiendo con el resultado original?", matches
    for index in range(1, min(target.height, 8)+1):
        row = next(iter(_rows(target.slice(index - 1, 1), names)))
        yield (f"¿Cuántas veces debe aparecer la fila {index} del resultado original?",
               [str(rows[row]) for rows in bags])
    zeros = [str(sum((s.to_physical() == 0).sum() for s in out if s.dtype.is_numeric())) for out in outputs]
    yield "¿Cuántas celdas numéricas de salida deben quedar en cero?", zeros


def challenge(candidates, example, execute):
    """Find a separating case for already verified candidates, in their display order."""
    frames, target = example
    n = len(candidates)
    if not 2 <= n <= 8 or not 1 <= len(frames) <= 4 or any(f.height > 5000 for f in frames):
        return None
    recipes = [c["recipe"] for c in candidates]
    terms = [list(_terms(recipe)) for recipe in recipes]
    total = n * (n-1) // 2
    best = None
    for inputs, prompt, kind in islice(_probes(frames, terms), _MAX_REPLAYS // n):
        try:
            outputs = [execute(inputs, recipe) for recipe in recipes]
            for question, answers in _questions(outputs, target, kind == "synthetic"):
                tied = sum(k * (k-1) // 2 for k in Counter(answers).values())
                score = total - tied
                if score and (not best or score > best["distinguished_pairs"]):
                    # A different rendering of numerically equal values
                    # (e.g. a decimal and an integer) is not a separation.
                    if kind == "synthetic" and any(
                            answers[i] != answers[j] and compare_frames(outputs[i], outputs[j])["exact"]
                            for i in range(n) for j in range(i)):
                        continue
                    best = {"question": prompt + " " + question, "answers": answers,
                            "verified": True, "kind": kind, "distinguished_pairs": score, "total_pairs": total}
                    if score == total:
                        return best
        except _SKIP:
            # An invalid synthetic date, lookup or type is not a business decision.
            continue
    return best
