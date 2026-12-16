"""Evidence-guided intermediate operators for Mimic 2.

Only cheap column profiles and bounded samples enter proposal ranking. A proposed
step cannot by itself certify a transformation. The search verifies the entire
chain on every example before returning any result.
"""
from __future__ import annotations

from itertools import combinations
import re
import unicodedata

import polars as pl

from . import mimic_synthesis as basic
from . import mimic_transform_ops as ops


_LIMIT = 10
_SAMPLE = 160
_AGGS = ("sum", "mean", "min", "max", "count", "count_rows")
_PARTS = {"period": {"periodo", "period", "mensual", "yyyymm", "aaaamm"},
          "year": {"ano", "anio", "year"}, "month": {"mes", "month"},
          "day": {"dia", "day"}, "quarter": {"trimestre", "quarter"}, "weekday": {"weekday"}}
_CUES = {"sum": {"sum", "suma", "importe", "total"}, "mean": {"media", "promedio", "mean", "avg"},
         "min": {"min", "minimo", "menor"}, "max": {"max", "maximo", "mayor"},
         "count_rows": {"n", "conteo", "count", "cantidad", "registros", "frecuencia"},
         "lag": {"anterior", "previo", "previous", "lag", "diferencia", "delta", "variacion", "cambio"},
         "lead": {"siguiente", "proximo", "lead", "next"}, "running_sum": {"acumulado", "acumulada", "acum", "cumulative"},
         "running_mean": {"movil", "promedio", "media", "mean"}, "rank": {"rank", "ranking", "rango", "posicion", "top"}}
_ORDER = {"fecha", "date", "time", "timestamp", "hora", "periodo", "corte", "orden", "secuencia", "seq",
          "order", "version", "t", "mes", "month", "year", "anio", "ano"}
_IDS = {"cliente", "customer", "id", "identificador", "key", "clave", "codigo", "equipo", "grupo", "sku",
        "producto", "tienda", "region", "persona", "cuenta", "group", "entidad"}
_GENERATED = {"lag", "lead", "rank", "running", "anterior", "siguiente", "acumulado", "rango"}
_ERROR = "Revisa los campos de la operación intermedia de Mimic."


def _words(name):
    return set(re.findall("[a-z0-9]+", unicodedata.normalize("NFKD", name.casefold())
                          .encode("ascii", "ignore").decode()))


def outputs(recipe):
    """Derived measures or feature only. Grouping keys are carried through."""
    if recipe["kind"] == "aggregate":
        return [measure["output"] for measure in recipe["measures"]]
    return [recipe["term"]["output"]]


def _valid(condition):
    if not condition:
        raise ValueError(_ERROR)


def _aggregator(recipe):
    _valid(set(recipe) == {"kind", "keys", "measures"})
    keys, measures = recipe["keys"], recipe["measures"]
    _valid(isinstance(keys, list) and 1 <= len(keys) <= 2 and all(map(basic._name, keys)))
    _valid(len(set(keys)) == len(keys) and isinstance(measures, list) and 1 <= len(measures) <= 4)
    for m in measures:
        _valid(isinstance(m, dict) and set(m) == {"op", "column", "output"} and m["op"] in _AGGS)
        _valid(basic._name(m["column"]) and basic._name(m["output"]))
    _valid(len(set(keys + outputs(recipe))) == len(keys) + len(measures))
    key_terms = [{"op": "copy", "column": key, "output": key} for key in keys]
    return {"kind": "basic", "recipe": {"join": None, "filter": None, "deduplicate": False,
                                         "group_by": keys, "outputs": key_terms + measures}}


def apply_recipe(frame, recipe):
    """Replay one frozen step without any access to its example targets."""
    try:
        _valid(isinstance(recipe, dict))
        if recipe["kind"] == "aggregate":
            return ops.apply_recipe(frame, _aggregator(recipe))
        _valid(recipe["kind"] == "feature" and set(recipe) == {"kind", "term"})
        term = recipe["term"]
        _valid(isinstance(term, dict) and basic._name(term["output"]) and term["output"] not in frame.columns)
        _valid(frame.width < 96)
        if term["op"] == "period":
            basic._check(frame)
            _valid(set(term) == {"op", "column", "output"})
            date = ops.temporal(frame, term["column"])
            added = frame.select(date.dt.strftime("%Y-%m").alias(term["output"]))
        else:
            _valid(term["op"] in (*ops.WINDOWS, *ops.RANKS, *ops.DATES, "bins", "condition"))
            added = ops.apply_recipe(frame, {"kind": "transform", "outputs": [term]})
        return frame.hstack(added)
    except (*ops.FAILURES, ValueError):
        raise ValueError(_ERROR) from None


def _describe(recipe):
    if recipe["kind"] == "aggregate":
        description = ops.describe(_aggregator(recipe))
        tags = [tag for tag in description["tags"] if tag != "copy"]
        # The preserved keys are already described in the grouping instruction.
        steps = [description["steps"][0], *description["steps"][1 + len(recipe["keys"]):]]
    else:
        term = recipe["term"]
        if term["op"] == "period":
            tags = ["period", "month"]
            steps = [f"{term['output']} ← período AAAA-MM de «{term['column']}»"]
        else:
            description = ops.describe({"kind": "transform", "outputs": [term]})
            tags, steps = description["tags"], description["steps"]
    return {"recipe": recipe, "steps": steps, "tags": tags}


def _sample(frame):
    # No full scans on wide production-like examples. Never treat sampled
    # uniqueness as a guarantee. Application rechecks every ordered partition.
    if frame.height > _SAMPLE:
        frame = frame.head(_SAMPLE // 2).vstack(frame.tail(_SAMPLE // 2))
    return {s.name: basic._values(s) for s in frame}


def _has(values, pattern):
    return bool(values) and all(isinstance(v, str) and re.fullmatch(pattern, v) for v in values)


def _fresh(names, name):
    return name if name not in names and basic._name(name) else None


class _Suggestions:
    def __init__(self, examples, intent):
        self.examples = examples
        self.intent = frozenset(intent)
        self.source, self.target = examples[0]
        self.schema = self.source.schema
        self.goal = self.target.schema
        self.samples = [(_sample(s), _sample(t)) for s, t in examples]
        self.input, self.output = self.samples[0]
        self.values = {k: set(v) for k, v in self.input.items()}
        self.expected = {k: set(v) for k, v in self.output.items()}
        self.words = {k: _words(k) for k in [*self.schema, *self.goal]}
        self.new = [k for k in self.goal if k not in self.schema]
        self.cues = set().union(*(self.words[k] for k in self.new))
        self.dates = [k for k, dtype in self.schema.items() if dtype in (pl.Date, pl.Datetime)
                      or (dtype == pl.String and _has(self.values[k] - {None}, r"\d{4}-\d\d-\d\d(?:[ T].*)?"))]
        self.order = [*self.dates, *(k for k, dt in self.schema.items()
                                     if dt.is_numeric() and self.words[k] & _ORDER)]
        self.partial = False
        self.items = []

    def take(self, items, n):
        self.partial |= len(items) > n
        return items[:n]

    def feature(self, priority, name, op, column, **details):
        if not name or name in self.schema or not basic._name(name):
            return
        if self.source.width >= 64:
            self.partial = True
            return
        term = {"op": op, "column": column, "output": name, **details}
        self.items.append((priority, {"kind": "feature", "term": term}))

    def numbers(self, excluded):
        names = [k for k, dtype in self.schema.items() if k not in excluded and dtype.is_numeric()
                 and k not in self.order and not self.words[k] & {"id", "identificador", "codigo"}
                 and not (self.words[k] and self.words[k] <= _IDS) and self.values[k] - {None}]
        # If field naming is opaque, retain numeric inputs without deciding
        # that a field is a key merely because every sample value is distinct.
        return sorted(names, key=lambda k: (not self.words[k].intersection(self.cues),
                                             not self.words[k].intersection(_CUES["sum"]),
                                             k not in self.goal))

    def score_key(self, name):
        return (20 * int(name in self.goal) + 10 * int(bool(self.words[name] & _IDS))
                + 5 * int(self.schema[name] == pl.String) + 5 * int(name in self.order))

    def result(self):
        self.items.sort(key=lambda item: -item[0])
        result = []
        for _, recipe in self.items:
            if any(i["recipe"] == recipe for i in result):
                continue
            if len(result) == _LIMIT:
                self.partial = True
                break
            result.append(_describe(recipe))
        return {"candidates": result, "truncated": self.partial}


def _date_features(pool):
    for column in pool.take(pool.dates, 3):
        for op, hints in _PARTS.items():
            names = [name for name in pool.new if pool.words[name] & hints]
            if op == "weekday":
                names.extend(name for name in pool.new if {"dia", "semana"} <= pool.words[name])
            elif op == "day":
                names = [name for name in names if "semana" not in pool.words[name]]
            if op == "period":
                names = [name for name in pool.new if _has(pool.expected[name] - {None}, r"\d{4}-(?:0[1-9]|1[012])")] + names
                names = [n for n in names if pool.goal[n] == pl.String]
                pivot = sum(bool(re.fullmatch(r"\d{4}-(?:0[1-9]|1[012])", name)) for name in pool.new) >= 2
            else:
                names = [n for n in names if pool.goal[n].is_numeric()]
                pivot = op == "month" and sum(name.isdecimal() and 1 <= int(name) <= 12 for name in pool.new) >= 2
            if not names and not pivot and op not in pool.intent:
                continue
            name = names[0] if names else {"period": "periodo", "month": "mes", "year": "anio"}.get(op, op)
            pool.feature(110 + 15 * int(op in pool.intent), name, op, column)


def _grouping(pool):
    if not any(s.height > t.height for s, t in pool.examples):
        return
    # A column whose observed categories are output headings may be an
    # axis of a downstream pivot, not the final grain of the result.
    axes = {k for k, values in pool.values.items() if 2 <= len(values) <= len(pool.new)
            and None not in values and {str(v) for v in values}.issubset(pool.new)}
    options = [k for k in pool.schema if k in pool.goal or k in axes or k in pool.order or
               pool.words[k] & _IDS or any(v == pool.values[k] for v in pool.expected.values())]
    options.sort(key=lambda k: -(pool.score_key(k) + 20 * int(k in axes)))
    keys = pool.take(options, 6)
    ranked = []
    for size in (1, 2):
        for group in combinations(keys, size):
            pivot = size == 2 and len(axes.intersection(group)) == 1
            if any(k in axes for k in group) and not pivot:
                continue
            if not any(k in pool.goal or pool.score_key(k) >= 10 or
                       any(v == pool.values[k] for v in pool.expected.values()) for k in group):
                continue
            valid, matches, repeated = True, 0, False
            for (source, expected), (sample, _) in zip(pool.examples, pool.samples):
                # For a pivot only the non-axis key must reproduce the final row count.
                ids = list(zip(*(sample[k] for k in group)))
                count = len(set(ids))
                repeated |= count < len(ids)
                grain = len(set(sample[next(k for k in group if k not in axes)])) if pivot else count
                if source.height <= _SAMPLE:
                    if grain != expected.height:
                        valid = False
                        break
                    matches += 1
                elif grain > expected.height:
                    valid = False
                    break
            if not valid or (not repeated and all(s.height <= _SAMPLE for s, _ in pool.examples)):
                continue
            score = 35 + sum(pool.score_key(k) for k in group) + 8 * matches + 15 * int(pivot)
            if size == 2 and any(k in pool.order for k in group):
                score += 18
            ranked.append((score, list(group)))
    for score, group in pool.take(sorted(ranked, key=lambda entry: -entry[0]), 3):
        fields = pool.take(pool.numbers(group), 4)
        measures = {"sum", "mean"}
        for op in ("min", "max", "count_rows"):
            if op in pool.intent or _CUES[op] & pool.cues:
                measures.add(op)
        if not fields or "count" in pool.intent:
            measures.add("count_rows")
        if "count" in pool.intent:
            measures.add("count")
        for op in _AGGS:
            if op not in measures:
                continue
            boost = 30 * int(op in pool.intent or (op == "count_rows" and "count" in pool.intent))
            boost += 12 * int(bool(_CUES.get(op, set()) & pool.cues)) + 8 * int(op == "sum")
            if op == "count_rows":
                name = next((n for n in pool.new if pool.words[n] & _CUES[op]), "conteo")
                if name in group:
                    continue
                sets = [[{"op": op, "column": group[0], "output": name}]]
            else:
                singles = [{"op": op, "column": c, "output": c} for c in fields
                           if op != "count" or any(s[c].null_count() for s, _ in pool.examples)]
                sets = [[m] for m in singles]
                if len(singles) > 1 and (len(pool.goal) > len(group) + 1 or
                                         pool.intent.intersection({"multiply", "divide", "subtract", "chain"})):
                    sets.insert(0, singles)
            for i, terms in enumerate(sets):
                pool.items.append((score + boost - 3 * i, {"kind": "aggregate", "keys": group, "measures": terms}))


def _windows(pool):
    explicit = pool.intent.intersection((*ops.WINDOWS, *ops.RANKS))
    hints = {op for op in (*ops.WINDOWS, "rank") if pool.cues & _CUES[op]}
    if "running_mean" in hints and not (pool.cues & {"acumulado", "acumulada", "acum", "cumulative", "movil"}):
        hints.discard("running_mean")
    if not hints and not explicit:
        # A residual numeric target on a timeline can be a change. Avoid
        # speculative time windows for pure reductions or unrelated strings.
        if (not pool.order or pool.source.height != pool.target.height or
                not any(pool.goal[k].is_numeric() for k in pool.new)):
            return
        hints.add("lag")
    candidates = hints | explicit
    if "rank" in candidates:
        candidates.add("rank_desc")
    partitions = [k for k in pool.schema if k not in pool.order and None not in pool.values[k]
                  and 1 < len(pool.values[k]) < len(pool.input[k]) and
                  (k in pool.goal or pool.words[k] & _IDS or pool.schema[k] == pl.String)]
    partitions.sort(key=lambda k: -pool.score_key(k))
    names = {"lag": "anterior", "lead": "siguiente", "running_sum": "acumulado",
             "running_mean": "promedio_acumulado", "rank": "rango", "rank_desc": "rango_desc"}
    for rank, key in enumerate([*pool.take(partitions, 2), None]):
        numbers = pool.take([c for c in pool.numbers([key]) if not pool.words[c] & _GENERATED], 3)
        for op in (*ops.WINDOWS, *ops.RANKS):
            if op not in candidates:
                continue
            for i, column in enumerate(numbers):
                order_fields = [column] if op in ops.RANKS else pool.take(pool.order, 2)
                for order in order_fields:
                    if not _ordered(pool, key, order, op in ops.RANKS):
                        continue
                    score = 62 - rank * 13 - i * 4 + 33 * int(op in pool.intent)
                    if op == "rank_desc" and "top" in pool.cues:
                        score += 10
                    alias = _fresh(pool.schema, f"{column}_{names[op]}")
                    pool.feature(score, alias, op, column, partition=key, order=order)


def _ordered(pool, key, order, ties):
    for source, _ in pool.samples:
        if None in source[order] or (key is not None and None in source[key]):
            return False
        values = list(zip(source[key], source[order])) if key else source[order]
        if not ties and len(set(values)) != len(values):
            return False
    return True


def _align(pool, output):
    # Do not induce thresholds from arbitrary row order. Every source row
    # needs a unique target label identified by its unchanged anchor values.
    anchors = [k for k in pool.schema if k in pool.goal and k != output and
               all(set(s[k]) == set(t[k]) for s, t in pool.samples)]
    if not anchors:
        return None
    labels = []
    for source, target in pool.samples:
        index = {}
        for row, label in zip(zip(*(target[k] for k in anchors)), target[output]):
            if None in row or index.setdefault(row, label) != label:
                return None
        keys = list(zip(*(source[k] for k in anchors)))
        if set(keys) != index.keys():
            return None
        labels.append([index[k] for k in keys])
    return labels


def _boundaries(pool, name, field, aligned):
    records = {}
    for (source, _), values in zip(pool.samples, aligned):
        for x, y in zip(source[field], values):
            if (type(x) not in (int, float) or not basic._literal(x) or not basic._literal(y) or
                    y is None or records.setdefault(x, y) != y):
                return
    labels = set(records.values())
    if not 2 <= len(labels) <= 5 or (pool.goal[name].is_integer() and not labels.issubset({0, 1})):
        return
    segments = []
    for x in sorted(records):
        if not segments or records[x] != segments[-1][0]:
            segments.append((records[x], [x]))
        else:
            segments[-1][1].append(x)
    if len(segments) != len(labels) or any(len(xs) < 2 for _, xs in segments):
        return
    ordered = [label for label, _ in segments]
    op = "condition" if len(labels) == 2 else "bins"
    # Gaps leave two observed edges. Keep both unless they are equivalent
    # for an integer field. Never infer an unsupported midpoint.
    lower = [xs[-1] for _, xs in segments[:-1]]
    upper = [xs[0] for _, xs in segments[1:]]
    for inclusive, cuts in ((False, upper), (True, lower)):
        if inclusive and pool.schema[field].is_integer() and all(b == a + 1 for a, b in zip(lower, upper)):
            continue
        pool.feature(105, name, op, field, labels=ordered, cuts=cuts, inclusive=inclusive)


def _conditions(pool):
    if any(max(s.height, t.height) > _SAMPLE for s, t in pool.examples):
        # A prefix cannot establish a decision boundary for an entire table.
        if pool.intent & {"bins", "condition"}:
            pool.partial = True
        return
    names = [c for c in pool.new if (pool.goal[c] in (pl.Boolean, pl.String) or pool.goal[c].is_integer())
             and None not in pool.expected[c] and len(pool.expected[c]) <= 5]
    for name in pool.take(names, 3):
        aligned = _align(pool, name)
        if aligned:
            for field in pool.take(pool.numbers([]), 5):
                _boundaries(pool, name, field, aligned)


def propose(examples, *, intent_tags=frozenset()):
    """Return at most ten intermediate suggestions, without executing any."""
    if not 1 <= len(examples) <= 4:
        raise ValueError("Usa entre uno y cuatro ejemplos de aprendizaje.")
    ordered = sorted(examples, key=lambda pair: (pair[0].height - pair[1].height, pair[0].height), reverse=True)
    for source, target in ordered:
        for frame, first in zip((source, target), ordered[0]):
            if (not 1 <= frame.width <= 64 or not 1 <= frame.height <= 20_000 or
                    set(frame.columns) != set(first.columns) or not all(map(basic._name, frame.columns)) or
                    any(dtype.is_nested() or dtype in (pl.Object, pl.Binary) for dtype in frame.dtypes)):
                raise ValueError("Revisa los esquemas, tamaños y tipos de los ejemplos.")
    pool = _Suggestions(ordered, intent_tags)
    _date_features(pool)
    _grouping(pool)
    _windows(pool)
    _conditions(pool)
    return pool.result()
