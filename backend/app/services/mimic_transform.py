"""Bounded, exact hypothesis search for private Mimic 2 transformations.

Examples contain input and expected frames only. A separate holdout must not
enter this API. Signatures prune candidates, never serve as evidence of a match.
"""
from __future__ import annotations

from collections import defaultdict
from itertools import permutations, product
import re

import polars as pl

from . import mimic_synthesis as basic
from .mimic_transform_ops import (
    DATES, FAILURES, PLAIN, RANKS, WINDOWS, _select, apply_recipe, describe, expression,
    order_expression, tags_for, temporal,
)


_SKIP = (*FAILURES, ValueError)
_ORDER = re.compile(r"(^|_)(fecha|date|timestamp|time|hora|periodo|corte|mes|anio|year|seq|secuencia|orden|order|version|t)($|_)")
_LIMIT = 8
_ADVANCED = frozenset((*DATES, *WINDOWS, *RANKS, "condition", "bins", "discount", "chain",
                       "latest", "earliest", "pivot"))


def _matches(actual, expected):
    if actual.shape != expected.shape:
        return False
    if actual.schema == expected.schema and actual.equals(expected):
        return True
    return basic.compare_frames(actual, expected)["exact"]


def _profile(series):
    # Failures to distinguish signatures cost a replay. No false positives
    # can survive the exact comparison of complete row multisets below.
    return hash(basic._signature(basic._values(series)))


class _Pool:
    def __init__(self, examples, intent, period_orders=()):
        self.examples = examples
        self.period_orders = period_orders
        self.intent = frozenset(intent)
        self.items = []
        self.truncated = False
        self.attempts = self.cells = 0

    def room(self):
        if self.attempts >= 128 or self.cells >= 12_000_000 or len(self.items) >= 24:
            self.truncated = True
            return False
        return True

    def attempt(self, recipe):
        if not self.room() or any(item["recipe"] == recipe for item in self.items):
            return
        self.attempts += 1
        for source, expected in self.examples:
            self.cells += source.height * expected.width
            try:
                if not _matches(apply_recipe(source, recipe, period_orders=self.period_orders), expected):
                    return
            except _SKIP:
                return
        self.items.append(describe(recipe))

    def result(self):
        items = sorted(self.items, key=lambda item: -len(self.intent.intersection(item["tags"])))
        selected = items[:_LIMIT]
        witness = None
        if len(selected) > 1:
            kinds = {c["recipe"]["kind"] for c in selected}
            if kinds == {"basic"}:
                witness = basic._witness([{"recipe": c["recipe"]["recipe"]} for c in selected])
            elif kinds == {"select_row"}:
                rules = [c["recipe"] for c in selected]
                if len({r["keep"] for r in rules}) > 1:
                    witness = {"question": "Para una misma clave hay un registro de enero y otro de marzo del mismo año. "
                                           "¿Cuál conservarías?",
                               "answers": ["Marzo" if r["keep"] == "latest" else "Enero" for r in rules]}
        return {"candidates": selected, "truncated": self.truncated or len(items) > _LIMIT, "witness": witness}


def _base(pool):
    triples = [(source, None, target) for source, target in pool.examples]
    if triples[0][2].width > 32:
        # Revision 1 limits outputs to 32. Larger projections are handled by
        # the typed transform path, never by truncating a frame or its schema.
        pool.truncated = True
        return
    search = basic._search(triples)
    pool.truncated |= search.truncated or len(search.candidates) > _LIMIT
    for item in search.candidates[:_LIMIT]:
        pool.attempt({"kind": "basic", "recipe": item["recipe"]})


def _ordered_fields(frame):
    dates, numeric = [], []
    for s in frame:
        if s.null_count() == frame.height:
            continue
        if s.dtype in (pl.Date, pl.Datetime):
            dates.append(s.name)
        elif s.dtype == pl.String:
            try:
                # Reject arbitrary text, even if a sample resembles dates.
                frame.select(temporal(frame, s.name))
                dates.append(s.name)
            except _SKIP:
                continue
        elif s.dtype.is_numeric() and _ORDER.search(s.name.casefold()):
            numeric.append(s.name)
    return dates, dates + numeric


def _keys(source, target):
    seen = {s.name: set(basic._values(s)) for s in source if not s.null_count() and s.n_unique() == target.height}
    for item in target:
        if item.null_count() or item.n_unique() != target.height:
            continue
        values = set(basic._values(item))
        for name in sorted(seen, key=lambda key: (key != item.name, key)):
            if values == seen[name] and basic._compatible(source[name].dtype, item.dtype):
                yield name, item.name


def _reductions(pool, orders):
    source, target = pool.examples[0]
    attempts = 0
    for key, output in _keys(source, target):
        for order in orders:
            if key == order:
                continue
            for keep in ("latest", "earliest"):
                if not pool.room():
                    return
                attempts += 1
                if attempts > 32:
                    pool.truncated = True
                    return
                recipe = {"kind": "select_row", "key": key, "order": order, "keep": keep, "outputs": []}
                try:
                    rows = _select(source, recipe)
                except _SKIP:
                    continue
                # The key is unique, so align the rows before inferring renames.
                rows = rows.sort(key)
                target_rows = target.sort(output)
                aligned = defaultdict(list)
                for s in rows:
                    aligned[hash(tuple(basic._values(s)))].append(s.name)
                choices = []
                for field in target_rows:
                    options = [name for name in aligned[hash(tuple(basic._values(field)))]
                               if basic._compatible(rows[name].dtype, field.dtype)]
                    if field.name == output:
                        options = [key]
                    options.sort(key=lambda name: (name != field.name, name))
                    if len(options) > 4:
                        pool.truncated = True
                    choices.append([{"column": name, "output": field.name} for name in options[:4]])
                for outputs in product(*choices):
                    if not pool.room():
                        return
                    pool.attempt({**recipe, "outputs": list(outputs)})


def _pivots(pool):
    source, target = pool.examples[0]
    if target.width < 3:
        return
    # Inspect each potential axis once. Many identical or renamed keys
    # should not trigger repeated full-column scans for each combination.
    axes = {}
    for column in source.columns:
        dtype = source[column].dtype
        if dtype not in (pl.String, pl.Categorical, pl.Enum) and not dtype.is_integer():
            continue
        categories = set()
        for frame, _ in pool.examples:
            if frame[column].null_count() or frame[column].n_unique() >= target.width:
                break
            categories.update(frame[column].cast(pl.String).unique().to_list())
            if not categories.issubset(target.columns):
                break
        else:
            if len(categories) == target.width - 1:
                axes[column] = categories
    if not axes:
        return
    for key, output in _keys(source, target):
        names = [name for name in target.columns if name != output]
        for column, categories in axes.items():
            if column == key or categories != set(names):
                continue
            unique, gaps = True, False
            for frame, _ in pool.examples:
                n = frame.n_unique([key, column])
                unique &= n == frame.height
                gaps |= n < frame[key].n_unique() * len(names)
            for item in source:
                if item.name in (key, column):
                    continue
                modes = ["unique"] if unique else ["sum", "mean", "max", "min"]
                for mode in modes:
                    if mode in ("sum", "mean") and not item.dtype.is_numeric():
                        continue
                    for fill in ([False, True] if gaps and item.dtype.is_numeric() else [False]):
                        if not pool.room():
                            return
                        pool.attempt({"kind": "pivot", "index": key, "index_output": output, "column": column,
                                      "values": item.name, "categories": names, "aggregate": mode, "fill_zero": fill})


class _Columns:
    def __init__(self, pool):
        self.pool = pool
        self.source, self.target = pool.examples[0]
        self.terms = {c: [] for c in self.target.columns}
        self.signatures = defaultdict(list)
        self.budget = 6_000_000
        for field in self.target:
            self.signatures[_profile(field)].append(field.name)

    def consider(self, series, term):
        for name in self.signatures.get(_profile(series), []):
            if not basic._compatible(series.dtype, self.target[name].dtype):
                continue
            if len(self.terms[name]) >= 24:
                self.pool.truncated = True
                continue
            self.terms[name].append({**term, "output": name})

    def calculate(self, terms, order=None):
        if not terms:
            return
        available = max(0, self.budget // self.source.height)
        if available < len(terms):
            self.pool.truncated = True
            terms = terms[:available]
        self.budget -= len(terms) * self.source.height
        if not terms:
            return
        try:
            items = [expression(self.source, {**term, "output": "x"}, checked=False, order=order).alias(str(i))
                     for i, term in enumerate(terms)]
            result = self.source.select(items)
        except _SKIP:
            if len(terms) > 1:
                # An unsupported type must not erase unrelated candidates.
                mid = len(terms)//2
                self.calculate(terms[:mid], order)
                self.calculate(terms[mid:], order)
            return
        for term, series in zip(terms, result):
            self.consider(series, term)

    def combine(self):
        options = []
        for name, possibilities in self.terms.items():
            if not possibilities:
                return
            def priority(item):
                return (not (item["op"] == "copy" and item["column"] == name),
                        not self.pool.intent.intersection(tags_for(item)),
                        item["op"] != "copy", item["column"] != name)
            values = sorted(possibilities, key=priority)
            # Unchanged named columns are the anchors that associate context
            # with each row. Keep their meaning stable across hypotheses.
            if values[0]["op"] == "copy" and values[0]["column"] == name:
                values = values[:1]
            options.append(values)
        for index, outputs in enumerate(product(*options)):
            if index >= 128 or not self.pool.room():
                self.pool.truncated = True
                return
            if self.target.width <= 32 and all(item["op"] in PLAIN for item in outputs):
                continue
            self.pool.attempt({"kind": "transform", "outputs": list(outputs)})


def _windows(grid, orders):
    frame = grid.source
    requested = grid.pool.intent.intersection((*RANKS, *WINDOWS))
    if frame.width <= 10:
        requested = frozenset()
    partitions = [s.name for s in frame if not s.null_count() and 1 < s.n_unique() < frame.height
                  and s.name not in orders and not s.dtype.is_float()]
    partitions.sort(key=lambda k: (k not in grid.target.columns, frame[k].dtype != pl.String,
                                    not k.casefold().endswith(("id", "key", "cliente"))))
    if len(partitions) > 5 or len(orders) > 4:
        grid.pool.truncated = True
    fields = [s.name for s in frame if s.dtype.is_numeric() and s.name not in orders]
    rankings = list(dict.fromkeys(orders + fields))
    if len(rankings) > 10:
        grid.pool.truncated = True
    partition_keys = [*partitions[:5], None]
    for key in partition_keys:
        if requested and not requested.intersection(WINDOWS):
            break
        for order_name in orders[:4]:
            if key == order_name:
                continue
            try:
                order = order_expression(frame, key, order_name, period_orders=grid.pool.period_orders)
            except _SKIP:
                continue
            terms = []
            for item in frame:
                if item.name in (key, order_name) or item.dtype == pl.Null:
                    continue
                for op in WINDOWS:
                    if requested and op not in requested:
                        continue
                    if op.startswith("running_") and not item.dtype.is_numeric():
                        continue
                    terms.append({"op": op, "partition": key, "column": item.name, "order": order_name})
            terms.sort(key=lambda term: term["op"] not in grid.pool.intent)
            grid.calculate(terms, order)
    if requested and not requested.intersection(RANKS):
        return
    for key in partition_keys:
        for field in rankings[:10]:
            if key == field:
                continue
            try:
                order = order_expression(frame, key, field, ties=True, period_orders=grid.pool.period_orders)
            except _SKIP:
                continue
            grid.calculate([{"op": op, "partition": key, "column": field, "order": field} for op in RANKS], order)


def _aligned(pool, output):
    """Align immutable anchors before inferring bins. Row positions are not labels."""
    tables = []
    for source, target in pool.examples:
        anchors = [name for name in source.columns if name in target.columns and name != output
                   and basic._compatible(source[name].dtype, target[name].dtype)
                   and _profile(source[name]) == _profile(target[name])]
        if not anchors:
            return
        keys = list(zip(*(basic._values(target[c]) for c in anchors)))
        labels = dict(zip(keys, basic._values(target[output])))
        if len(labels) != len(keys):
            return
        inputs = list(zip(*(basic._values(source[c]) for c in anchors)))
        if len(set(inputs)) != len(inputs) or any(key not in labels for key in inputs):
            return
        tables.append((source, [labels[k] for k in inputs]))
    return tables


def _conditions(grid):
    # At least two *distinct* inputs per segment. Never store a dictionary
    # of examples, constant labels, missing-value fallbacks or raw identifiers.
    possible = [s for s in grid.target if s.dtype in (pl.String, pl.Boolean) or s.dtype.is_integer()]
    limit = 0
    for output in possible:
        if output.null_count() or output.n_unique() > 5:
            continue
        if any(t["op"] == "copy" and t["column"] == output.name for t in grid.terms[output.name]):
            continue
        if limit >= 6:
            grid.pool.truncated = True
            break
        limit += 1
        tables = _aligned(grid.pool, output.name)
        if not tables:
            continue
        labels = {y for _, values in tables for y in values}
        if not 2 <= len(labels) <= 5 or any(not basic._literal(y) or y is None for y in labels):
            continue
        if output.dtype.is_integer() and not labels.issubset({0, 1}):
            continue
        for s in grid.source:
            if not s.dtype.is_numeric() or s.null_count():
                continue
            pairs = {}
            valid = True
            for frame, values in tables:
                for x, y in zip(frame[s.name].to_list(), values):
                    if type(x) not in (float, int) or pairs.setdefault(x, y) != y:
                        valid = False
                        break
                if not valid:
                    break
            if not valid or len(pairs) < 2 * len(labels):
                continue
            segments = []
            for x in sorted(pairs):
                if not segments or pairs[x] != segments[-1][0]:
                    segments.append((pairs[x], [x]))
                else:
                    segments[-1][1].append(x)
                if len(segments) > len(labels):
                    break
            if len(segments) != len(labels) or any(len(xs) < 2 for _, xs in segments):
                continue
            lower = [xs[-1] for _, xs in segments[:-1]]
            upper = [xs[0] for _, xs in segments[1:]]
            # Use observed edges, not invented midpoints. On a discrete domain
            # adjacent endpoints define the same rule.
            for inclusive, cuts in [(False, upper), (True, lower)]:
                if inclusive and s.dtype.is_integer() and all(b == a+1 for a, b in zip(lower, upper)):
                    continue
                grid.terms[output.name].append({
                    "op": "condition" if len(labels) == 2 else "bins", "column": s.name,
                    "cuts": cuts, "labels": [v for v, _ in segments], "inclusive": inclusive, "output": output.name,
                })


def _chains(fields):
    for a, b in permutations(fields, 2):
        for scale in (1, 100):
            yield {"op": "discount", "column": a, "right": a, "rate": b, "scale": scale}
    for a, b, c in permutations(fields, 3):
        if a < b:
            for scale in (1, 100):
                yield {"op": "discount", "column": a, "right": b, "rate": c, "scale": scale}
        for first, second in (("multiply", "subtract"), ("multiply", "add"), ("multiply", "divide"),
                              ("subtract", "multiply"), ("add", "multiply"), ("add", "divide"),
                              ("subtract", "divide"), ("add", "subtract"), ("subtract", "subtract"),
                              ("multiply", "multiply"), ("add", "add")):
            if first in ("add", "multiply") and a > b:
                continue
            if first == second and b > c:
                continue
            yield {"op": "chain", "column": a, "first": first, "right": b, "second": second, "third": c}


def _arithmetic(grid):
    frame = grid.source
    numbers = [s for s in grid.target if s.dtype.is_numeric()]
    if not numbers:
        return
    fields = [s.name for s in frame if s.dtype.is_numeric()]
    if len(fields) < 2:
        return
    # Only a fixed number of quantitative fields participate in three-way
    # arithmetic. Use a few rows for negative pruning, then replay all rows.
    fields.sort(key=lambda name: (bool(_ORDER.search(name.casefold())), name.casefold().endswith("_id")))
    if len(fields) > 10:
        grid.pool.truncated = True
    terms = []
    for a, b in permutations(fields[:16], 2):
        for op in basic._BINARY:
            if op in ("add", "multiply") and a > b:
                continue
            terms.append({"op": op, "column": a, "right": b})
    terms.extend(_chains(fields[:10]))
    desired = set()
    for s in numbers:
        desired.update(basic._values(s))
    terms.sort(key=lambda item: not grid.pool.intent.intersection(tags_for(item)))
    sample = frame.head(8)
    allowed = []
    for i in range(0, len(terms), 96):
        batch = terms[i:i+96]
        try:
            exprs = [expression(sample, {**term, "output": "x"}, checked=False).alias(str(j))
                     for j, term in enumerate(batch)]
            candidates = sample.select(exprs)
        except _SKIP:
            grid.pool.truncated = True
            continue
        for term, series in zip(batch, candidates):
            if all(v in desired for v in series.to_list()):
                allowed.append(term)
        if len(allowed) > 512:
            grid.pool.truncated = True
            break
    for i in range(0, len(allowed), 64):
        grid.calculate(allowed[i:i+64])


def _projections(pool, dates, orders):
    grid = _Columns(pool)
    for column in grid.source:
        grid.consider(column, {"column": column.name, "op": "copy"})
    if grid.source.width > 10 and all(
            any(t["op"] == "copy" and t["column"] == name for t in terms)
            for name, terms in grid.terms.items()):
        grid.combine()
        return
    for date in dates:
        grid.calculate([{"op": op, "column": date} for op in DATES])
    changes = basic._changing([(s, None, t) for s, t in pool.examples])
    grid.calculate([{"op": op, "column": c} for c, op in sorted(changes)])
    advanced = pool.intent.intersection(_ADVANCED)
    if not advanced or advanced.intersection({"condition", "bins"}) or grid.source.width <= 10:
        _conditions(grid)
    if pool.intent.intersection({"multiply", "discount", "add", "subtract", "divide", "chain"}):
        _arithmetic(grid)
        _windows(grid, orders)
    else:
        _windows(grid, orders)
        # A window/date operation can already explain every output. Leave
        # arithmetic exploration for unresolved or explicitly requested fields.
        if (not advanced or grid.source.width <= 10 or
                not all(grid.terms.values()) or pool.intent.intersection({"sum", "mean"})):
            _arithmetic(grid)
    grid.combine()


def infer(examples, *, intent_tags=frozenset(), period_orders=()):
    """Return exact hypotheses. Intent breaks ties, never relaxes the evidence."""
    if not 1 <= len(examples) <= 4:
        raise ValueError("Mimic necesita de uno a cuatro ejemplos de aprendizaje.")
    for source, target in examples:
        for table in (source, target):
            basic._check(table)
            if not 1 <= table.height <= 20_000 or table.width > 64:
                raise ValueError("Usa hasta 20.000 filas y 64 columnas por tabla de aprendizaje.")
        if set(source.columns) != set(examples[0][0].columns) or set(target.columns) != set(examples[0][1].columns):
            raise ValueError("Los ejemplos deben usar los mismos nombres de columnas.")
        if source.height < target.height:
            return {"candidates": [], "truncated": False, "witness": None}
    ordered = sorted(examples, key=lambda pair: (pair[0].height-pair[1].height, pair[0].height), reverse=True)
    pool = _Pool(ordered, intent_tags, period_orders)
    source, target = ordered[0]
    try:
        same_rows = source.height == target.height
        if same_rows and set(target.columns).issubset(source.columns):
            outputs = [{"op": "copy", "column": name, "output": name} for name in target.columns]
            if target.width <= 32:
                pool.attempt({"kind": "basic", "recipe": {"join": None, "filter": None,
                              "deduplicate": False, "group_by": [], "outputs": outputs}})
            else:
                pool.attempt({"kind": "transform", "outputs": outputs})
            if pool.items and source.width > 10 and not pool.intent.difference({"copy", "join", "stack", "temporal", "left", "inner"}):
                return pool.result()
        dates, orders = _ordered_fields(source)
        if same_rows:
            orders = [k for k in period_orders if k in source.columns] + orders
            _projections(pool, dates, orders)
        else:
            if "pivot" in pool.intent:
                _pivots(pool)
                _reductions(pool, orders)
            else:
                _reductions(pool, orders)
                _pivots(pool)
        # A revision 1 recipe cannot satisfy an explicit window, threshold,
        # date or pivot request. Avoid repeating its pairwise arithmetic
        # search on large sources when such a request is already resolved.
        advanced = pool.intent.intersection(_ADVANCED)
        if (not advanced or source.width <= 10 or
                not any(advanced.issubset(item["tags"]) for item in pool.items)):
            _base(pool)
        return pool.result()
    except FAILURES:
        raise ValueError("No se pudo verificar la transformación. Revisa las columnas y sus tipos.") from None
