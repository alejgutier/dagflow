"""Bounded, local program synthesis from pairs of published tables.

Search uses per-column multisets to discard bad hypotheses cheaply. A candidate
is returned only after replaying the complete recipe on every training pair
and comparing whole rows with multiplicity. No user strings are evaluated.
"""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass, field
from itertools import combinations, combinations_with_replacement, product
import math
import operator

import polars as pl


_UNARY = ("copy", "trim", "upper", "lower", "fill_zero")
_BINARY = {"add": operator.add, "subtract": operator.sub, "multiply": operator.mul, "divide": operator.truediv}
_GROUP = ("sum", "mean", "min", "max", "count", "first", "last", "count_rows")
_LIMIT = 8
_INVALID = "Revisa las columnas, los tipos y las reglas de Mimic."
_ERRORS = (pl.exceptions.PolarsError, ArithmeticError, TypeError, KeyError, IndexError)


def _name(value):
    # pl.col("*") and pl.col("^...$") expand into multiple expressions.
    return (isinstance(value, str) and bool(value.strip()) and len(value) <= 255 and value != "*" and
            not (value.startswith("^") and value.endswith("$")) and "\x00" not in value)


def _check(frame, *, learning=False):
    if (not isinstance(frame, pl.DataFrame) or not frame.width or frame.width > (32 if learning else 96)
            or frame.height > (5000 if learning else 500_000) or (learning and not frame.height)):
        raise ValueError("Revisa el tamaño de las tablas. Los ejemplos deben contener datos.")
    for name, dtype in frame.schema.items():
        if not _name(name) or not (dtype.is_numeric() or dtype.is_temporal() or
                                   dtype in (pl.Boolean, pl.Null, pl.String, pl.Categorical, pl.Enum)):
            raise ValueError("Usa columnas escalares con nombres literales de hasta 255 caracteres.")
    floats = [s for s in frame if s.dtype.is_float()]
    if any(not s.is_finite().all() for s in floats):
        raise ValueError("Mimic requiere números finitos o nulos.")


def _compatible(a, b):
    # Booleans must not compare equal to 0/1. Integer widths may differ.
    strings = (pl.String, pl.Categorical, pl.Enum)
    return (a == b or pl.Null in (a, b) or (a.is_numeric() and b.is_numeric())
            or (a in strings and b in strings))


def _values(series):
    # Python datetime loses nanosecond precision. Temporal units and zones are
    # checked by _compatible before comparing the underlying integer values.
    return (series.to_physical() if series.dtype.is_temporal() else series).to_list()


def _rows(frame, names):
    return Counter(zip(*(_values(frame[name]) for name in names)))


def compare_frames(actual, expected):
    """Exact bag comparison. No samples, input literals or row fingerprints leave the function."""
    matched = 0
    compatible = set(actual.columns) == set(expected.columns) and all(
        _compatible(actual[k].dtype, expected[k].dtype) for k in expected.columns)
    if compatible:
        left = _rows(actual, expected.columns)
        right = _rows(expected, expected.columns)
        matched = sum((left & right).values())
    return {"matched": matched, "missing": expected.height - matched, "extra": actual.height - matched,
            "exact": compatible and matched == actual.height == expected.height}


def _literal(value):
    return (value is None or type(value) in (int, bool) or
            (type(value) is str and len(value) <= 160) or (type(value) is float and math.isfinite(value)))


def _join(primary, lookup, join):
    if not join:
        if lookup is not None or join is not None:
            raise ValueError(_INVALID)
        return primary
    if (not isinstance(join, dict) or set(join) != {"left", "right", "how"} or
            lookup is None or join["left"] not in primary.columns or join["right"] not in lookup.columns or
            join["how"] not in ("left", "inner")):
        raise ValueError(_INVALID)
    right = lookup[join["right"]]
    if right.null_count() or right.n_unique() != lookup.height:
        raise ValueError("La clave del catálogo de consulta debe ser única y no tener nulos.")
    return primary.join(lookup, left_on=join["left"], right_on=join["right"], how=join["how"],
                        coalesce=True, suffix="_right", validate="m:1", maintain_order="left")


def _filter(frame, rule):
    if rule is None:
        return frame
    if (not isinstance(rule, dict) or set(rule) != {"column", "value"} or rule["column"] not in frame.columns
            or not _literal(rule["value"])):
        raise ValueError(_INVALID)
    col, value = pl.col(rule["column"]), rule["value"]
    return frame.filter(col.is_null() if value is None else col == pl.lit(value))


def _expression(term, schema, *, checked=False):
    op, name = term["op"], term["column"]
    if name not in schema or not _name(name):
        raise ValueError(_INVALID)
    col = pl.col(name)
    if op == "copy":
        return col
    if op == "trim":
        return col.str.strip_chars()
    if op == "upper":
        return col.str.to_uppercase()
    if op == "lower":
        return col.str.to_lowercase()
    if op == "fill_zero":
        return col.fill_null(0)
    if op == "count_rows":
        return pl.len()
    if op in _GROUP:
        if checked and op == "sum" and schema[name].is_integer():
            dtype = schema[name]
            if dtype == pl.Int128:
                raise ValueError(_INVALID)
            result_type = pl.Int64 if dtype in (pl.Int8, pl.UInt8, pl.Int16, pl.UInt16) else dtype
            return col.cast(pl.Int128).sum().cast(result_type, strict=True)
        return getattr(col, op)()
    if op not in _BINARY or not _name(term.get("right")) or term["right"] not in schema:
        raise ValueError(_INVALID)
    other = term["right"]
    rhs = pl.col(other)
    if op == "divide":
        return pl.when(rhs != 0).then(col / rhs).otherwise(None)
    expr = _BINARY[op](col, rhs)
    if checked and schema[name].is_integer() and schema[other].is_integer():
        # Widen before operating so Polars cannot silently wrap on a new batch.
        if pl.Int128 in (schema[name], schema[other]):
            raise ValueError(_INVALID)
        target = pl.LazyFrame(schema=schema).select(expr).collect_schema()[name]
        if target.is_integer():
            return _BINARY[op](col.cast(pl.Int128), rhs.cast(pl.Int128)).cast(target, strict=True)
    return expr


def _temporary(names, count):
    prefix = "_mimic_"
    while any(n.startswith(prefix) for n in names):
        prefix += "_"
    return [prefix + str(i) for i in range(count)]


def _apply(primary, lookup, recipe):
    if not isinstance(recipe, dict) or set(recipe) != {"join", "filter", "deduplicate", "group_by", "outputs"}:
        raise ValueError(_INVALID)
    if type(recipe["deduplicate"]) is not bool:
        raise ValueError(_INVALID)
    frame = _filter(_join(primary, lookup, recipe["join"]), recipe["filter"])
    if recipe["deduplicate"]:
        frame = frame.unique(maintain_order=True)
    keys, outputs = recipe["group_by"], recipe["outputs"]
    if (not isinstance(keys, list) or len(keys) > 2 or any(k not in frame.columns for k in keys)
            or len(set(keys)) != len(keys) or not isinstance(outputs, list) or not 1 <= len(outputs) <= 32):
        raise ValueError(_INVALID)
    temps = _temporary(frame.columns, len(outputs))
    schema, expressions, projection = frame.schema, [], []
    for out, temp in zip(outputs, temps):
        if not isinstance(out, dict) or not _name(out.get("output")):
            raise ValueError(_INVALID)
        op = out.get("op")
        required = {"op", "column", "output"} | ({"right"} if op in _BINARY else set())
        if set(out) != required:
            raise ValueError(_INVALID)
        if keys:
            if op == "copy" and out["column"] in keys:
                projection.append(pl.col(out["column"]).alias(out["output"]))
                continue
            if op not in _GROUP:
                raise ValueError(_INVALID)
            projection.append(pl.col(temp).alias(out["output"]))
        elif op not in _UNARY and op not in _BINARY:
            raise ValueError(_INVALID)
        expressions.append(_expression(out, schema, checked=True).alias(temp if keys else out["output"]))
    if not keys:
        return frame.select(expressions)
    grouped = frame.group_by(keys, maintain_order=True).agg(expressions)
    return grouped.select(projection)


def apply_recipe(primary, lookup, recipe):
    """Replay only the typed operations generated by infer, never SQL or Python."""
    _check(primary)
    if lookup is not None:
        _check(lookup)
    try:
        result = _apply(primary, lookup, recipe)
    except _ERRORS:
        raise ValueError(_INVALID) from None
    _check(result)
    return result


def _join_rules(examples, search):
    primary, lookup, expected = examples[0]
    if lookup is None:
        yield None
        return
    keys = []
    left = {s.name: set(_values(s)) for s in primary}
    for right in lookup:
        if right.null_count() or right.n_unique() != lookup.height:
            continue
        values = set(_values(right))
        for name in sorted(left):
            if primary[name].dtype != right.dtype or not (left[name] & values):
                continue
            keys.append((name != right.name, -len(left[name] & values), name, right.name))
    if len(keys) > 8:
        search.truncated = True
    for _, _, name, other in sorted(keys)[:8]:
        for how in ("left", "inner"):
            yield {"left": name, "right": other, "how": how}


def _filters(frame, target, search):
    yield None
    if frame.height < target.height:
        return
    rules = []
    for series in frame:
        if series.dtype.is_temporal():
            continue
        counts = Counter(series.to_list())
        for value, n in counts.items():
            if (_literal(value) and n >= target.height and n < frame.height):
                rules.append((n != target.height, len(counts), series.name, repr(value), value))
    if len(rules) > 16:
        search.truncated = True
    for _, _, name, _, value in sorted(rules)[:16]:
        yield {"column": name, "value": value}


def _key_sets(frame, target, search):
    """Find one- or two-field keys, permitting different names in the example output."""
    sources = {s.name: set(_values(s)) for s in frame}
    by_column = {}
    for series in target:
        values = set(_values(series))
        keys = [name for name, current in sources.items()
                if current == values and _compatible(frame[name].dtype, series.dtype)]
        keys.sort(key=lambda name: (name != series.name, name))
        if len(keys) > 6:
            search.truncated = True
        if len(values) == target.height:
            for name in keys[:6]:
                yield {series.name: name}
        elif keys and len(values) > 1:
            by_column[series.name] = keys[:6], len(values)
    for a, b in combinations(by_column, 2):
        if by_column[a][1] * by_column[b][1] < target.height:
            continue
        if not search.check_pair():
            return
        pairs = set(zip(_values(target[a]), _values(target[b])))
        if len(pairs) != target.height:
            continue
        for x, y in product(by_column[a][0], by_column[b][0]):
            if not search.check_pair():
                return
            if x != y and set(zip(_values(frame[x]), _values(frame[y]))) == pairs:
                yield {a: x, b: y}


def _changing(examples):
    """Do not miss a rule that first changes a value in a later example."""
    changing = set()
    for primary, lookup, _ in examples:
        for frame in (primary, lookup):
            if frame is None:
                continue
            for series in frame:
                name = series.name + ("_right" if frame is lookup and series.name in primary.columns else "")
                if series.dtype == pl.String:
                    for op, func in (("trim", series.str.strip_chars), ("upper", series.str.to_uppercase),
                                     ("lower", series.str.to_lowercase)):
                        if not series.equals(func()):
                            changing.add((name, op))
                if series.dtype.is_numeric() and series.null_count():
                    changing.add((name, "fill_zero"))
    return changing


def _terms(frame, keys, changing):
    if keys:
        yield {"op": "count_rows", "column": keys[0]}
    numeric = []
    for s in frame:
        if s.name in keys:
            continue
        if keys:
            ops = ["min", "max", "first", "last", "count"]
            if s.dtype.is_numeric():
                ops = ["sum", "mean", *ops]
            elif s.dtype in (pl.Categorical, pl.Enum):
                # Grouped categorical extrema can panic in Polars. Keep the
                # valid positional/count operators and all numeric measures.
                ops = ["first", "last", "count"]
        else:
            ops = ["copy", *(op for op in _UNARY[1:] if (s.name, op) in changing)]
            if s.dtype.is_numeric():
                numeric.append(s.name)
        for op in ops:
            yield {"column": s.name, "op": op}
    for x, y in combinations_with_replacement(numeric, 2):
        yield {"column": x, "op": "multiply", "right": y}
        if x == y:
            continue
        yield {"column": x, "op": "add", "right": y}
        for a, b in ((x, y), (y, x)):
            for op in ("subtract", "divide"):
                yield {"column": a, "op": op, "right": b}


def _features(frame, keys, terms, temps):
    schema = frame.schema
    expressions = [_expression(term, schema).alias(temp) for term, temp in zip(terms, temps)]
    if keys:
        values = frame.group_by(keys, maintain_order=True).agg(expressions)
        return values.select(temps)
    return frame.select(expressions)


def _signature(values):
    return frozenset(Counter(values).items())


def _possible_outputs(frame, target, key_map, search):
    """Compare candidate column bags, then let replay check all correlations."""
    options = {name: [] for name in target.columns}
    for out, name in key_map.items():
        options[out].append({"output": out, "column": name, "op": "copy"})
    signatures = {}
    allowed = set()
    for name in options:
        if name in key_map:
            continue
        values = _values(target[name])
        signatures.setdefault(_signature(values), []).append(name)
        allowed.update(values)
    if not signatures:
        return options
    keys = list(key_map.values())
    terms = list(_terms(frame, keys, search.changing))
    if len(terms) > 3200:
        search.truncated = True
        terms = terms[:3200]
    temps = _temporary(frame.columns, len(terms))
    for start in range(0, len(terms), 128):
        batch = terms[start:start+128]
        if search.expressions + len(batch) > 16_000:
            search.truncated = True
            break
        search.expressions += len(batch)
        names = temps[start:start+128]
        try:
            # Arithmetic pairs grow quadratically. A few rows are sufficient to
            # reject most expressions but are never used to accept a recipe.
            if not keys and frame.height > 16:
                sample = _features(frame.head(12), keys, batch, names)
                batch = [term for term, series in zip(batch, sample) if all(v in allowed for v in _values(series))]
                names = names[:len(batch)]
            if not batch:
                continue
            evaluated = _features(frame, keys, batch, names)
        except _ERRORS:
            search.truncated = True
            continue
        for term, series in zip(batch, evaluated):
            for output in signatures.get(_signature(_values(series)), ()):
                if not _compatible(series.dtype, target[output].dtype):
                    continue
                if len(options[output]) >= 24:
                    search.truncated = True
                    continue
                options[output].append({**term, "output": output})
    for output, candidates in options.items():
        candidates.sort(key=lambda item: item["column"] != output)
    return options


@dataclass
class _Search:
    examples: list
    changing: set
    candidates: list = field(default_factory=list)
    truncated: bool = False
    plans: int = 0
    structures: int = 0
    branches: int = 0
    pair_checks: int = 0
    expressions: int = 0
    replay_cells: int = 0

    def check_pair(self):
        self.pair_checks += 1
        if self.pair_checks > 512:
            self.truncated = True
            return False
        return True

    def full(self):
        # Fixed work budgets make the resulting proposal portable across
        # processes and machines, independent of clock speed or load.
        if (self.plans >= 256 or self.structures >= 64 or self.branches > 48 or
                self.replay_cells >= 8_000_000 or len(self.candidates) > _LIMIT):
            self.truncated = True
            return True
        return False

    def evaluate(self, frame, structure, key_map):
        if self.full():
            return
        self.structures += 1
        expected = self.examples[0][2]
        options = _possible_outputs(frame, expected, key_map, self)
        for outputs in product(*options.values()):
            if self.full():
                return
            self.plans += 1
            recipe = {**structure, "group_by": list(key_map.values()), "outputs": list(outputs)}
            for primary, lookup, target in self.examples:
                try:
                    self.replay_cells += primary.height * target.width
                    actual = _apply(primary, lookup, recipe)
                    if not compare_frames(actual, target)["exact"]:
                        break
                except (*_ERRORS, ValueError):
                    break
            else:
                self.candidates.append({"recipe": recipe, "steps": _steps(recipe)})


def _search(examples):
    search = _Search(examples, _changing(examples))
    primary, lookup, target = examples[0]
    for join in _join_rules(examples, search):
        if search.full():
            break
        try:
            base = _join(primary, lookup, join)
        except (*_ERRORS, ValueError):
            continue
        if base.height < target.height:
            continue
        for rule in _filters(base, target, search):
            search.branches += 1
            if search.full():
                break
            frame = _filter(base, rule)
            structure = {"join": join, "filter": rule, "deduplicate": False}
            if frame.height == target.height:
                search.evaluate(frame, structure, {})
                continue
            distinct = frame.unique(maintain_order=True)
            if distinct.height == target.height:
                search.evaluate(distinct, {**structure, "deduplicate": True}, {})
            for key_map in _key_sets(frame, target, search):
                if search.full():
                    break
                if len(key_map) == target.width and distinct.height == target.height:
                    continue
                search.evaluate(frame, structure, key_map)
    return search


_LABELS = {"copy": "copiar", "trim": "quitar espacios de los extremos", "upper": "pasar a mayúsculas",
           "lower": "pasar a minúsculas", "fill_zero": "reemplazar nulos por cero",
           "sum": "sumar", "mean": "promediar", "min": "tomar el mínimo de", "max": "tomar el máximo de",
           "count": "contar valores no nulos de", "first": "tomar el primer valor de",
           "last": "tomar el último valor de", "count_rows": "contar filas"}
_SIGNS = {"add": "+", "subtract": "−", "multiply": "×", "divide": "÷"}


def _steps(recipe):
    steps = []
    join = recipe["join"]
    if join:
        scope = ("Solo filas con coincidencia" if join["how"] == "inner" else "Conservar toda la tabla principal")
        steps.append(f"Cruzar «{join['left']}» con la clave única «{join['right']}». {scope}.")
    rule = recipe["filter"]
    if rule:
        steps.append(f"Filtrar «{rule['column']}» por el valor observado en los ejemplos.")
    if recipe["deduplicate"]:
        steps.append("Eliminar filas idénticas conservando la primera aparición.")
    if recipe["group_by"]:
        steps.append("Agrupar por " + ", ".join(recipe["group_by"]) + ".")
    for out in recipe["outputs"]:
        op, source = out["op"], out["column"]
        if op in _SIGNS:
            text = f"«{source}» {_SIGNS[op]} «{out['right']}»"
            if op == "divide":
                text += " (nulo si el divisor es cero)"
        elif op == "count_rows":
            text = _LABELS[op]
        else:
            text = f"{_LABELS[op]} «{source}»"
            if op in ("first", "last"):
                text += " en el orden de entrada"
        steps.append(f"{out['output']} ← {text}")
    return steps


def _witness(candidates):
    """Use invented values to separate hypotheses without reproducing private rows."""
    if len(candidates) < 2:
        return None
    recipes = [item["recipe"] for item in candidates]
    joins = [r["join"] for r in recipes]
    if all(joins) and len({j["how"] for j in joins}) > 1:
        return {"question": "Si una clave nueva no aparece en la tabla de consulta, ¿qué debe hacer el cruce?",
                "answers": ["Conservar la fila" if j["how"] == "left" else "Excluir la fila" for j in joins]}
    for outputs in zip(*(r["outputs"] for r in recipes)):
        ops = {o["op"] for o in outputs}
        if ops <= {"count", "count_rows"}:
            columns = list(dict.fromkeys(o["column"] for o in outputs if o["op"] == "count"))
            if len(columns) > 1:
                size = len(columns) + 1
                counts = {name: i for i, name in enumerate(columns, 1)}
                premise = ", ".join(f"«{name}» tiene {i}" for name, i in counts.items())
                return {"question": f"En un grupo de {size} filas, {premise} valores no nulos. "
                                    f"¿Cuánto debe valer «{outputs[0]['output']}»?",
                        "answers": [str(size if o["op"] == "count_rows" else counts[o["column"]]) for o in outputs]}
        if ops == {"copy"} and len({o["column"] for o in outputs}) > 1:
            return {"question": f"Si las columnas de origen dejan de coincidir, ¿cuál debe aportar «{outputs[0]['output']}»?",
                    "answers": [o["column"] for o in outputs]}
        if ops <= set(_BINARY) and len({(o["op"], o["column"], o["right"]) for o in outputs}) > 1:
            fields = list(dict.fromkeys(field for o in outputs for field in [o["column"], o["right"]]))
            if len(fields) <= 5:
                values = dict(zip(fields, (12, 3, 5, 17, 7)))
                premise = ", ".join(f"«{key}» vale {v}" for key, v in values.items())
                frame = pl.DataFrame({key: [v] for key, v in values.items()})
                answers = [str(frame.select(_expression(term, frame.schema)).item()) for term in outputs]
                if len(set(answers)) > 1:
                    return {"question": f"Si {premise}, ¿cuánto debe valer «{outputs[0]['output']}»?",
                            "answers": answers}
            continue
        if len(ops) < 2:
            continue
        arguments = {o["column"] for o in outputs if o["op"] != "count_rows"}
        if len(arguments) != 1:
            continue
        column, target = next(iter(arguments)), outputs[0]["output"]
        if ops <= set(_GROUP):
            data = [5, 11, None, 2, 9]
            question = f"En un grupo, «{column}» contiene 5, 11, nulo, 2 y 9 en ese orden. ¿Cuánto debe valer «{target}»?"
        elif ops <= {"copy", "trim", "upper", "lower"}:
            data = ["  Abc  "]
            question = f"Si «{column}» contiene «  Abc  » con espacios a ambos lados, ¿cómo debe quedar «{target}»?"
        else:
            continue
        frame = pl.DataFrame({column: data})
        answers = []
        for term in outputs:
            value = frame.height if term["op"] == "count_rows" else frame.select(_expression(term, frame.schema)).item()
            answers.append(f"«{value}»" if isinstance(value, str) else str(value))
        if len(set(answers)) > 1:
            return {"question": question, "answers": answers}
    return None


def infer(examples):
    """Learn only from 1–4 training pairs. A holdout must stay outside this API."""
    if not 1 <= len(examples) <= 4:
        raise ValueError("Usa entre uno y cuatro ejemplos para aprender.")
    schemas = None
    for primary, lookup, expected in examples:
        _check(primary, learning=True)
        _check(expected, learning=True)
        if lookup is not None:
            _check(lookup, learning=True)
        current = (set(primary.columns), None if lookup is None else set(lookup.columns), set(expected.columns))
        if schemas is not None and schemas != current:
            raise ValueError("Los ejemplos deben usar los mismos nombres de columnas y fuentes.")
        schemas = current
    # A reduction of the row count gives stronger evidence of filtering,
    # grouping or deduplication than an example with one row per entity.
    ordered = sorted(examples, key=lambda e: (e[0].height - e[2].height, e[0].height), reverse=True)
    try:
        search = _search(ordered)
        candidates = search.candidates[:_LIMIT]
        return {"candidates": candidates, "truncated": search.truncated, "witness": _witness(candidates)}
    except _ERRORS:
        raise ValueError(_INVALID) from None
