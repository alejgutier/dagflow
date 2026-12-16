"""Typed replay of private Mimic 2 recipes. No dynamic code or user SQL."""
from __future__ import annotations

import json

import polars as pl

from . import mimic_synthesis as basic


DATES = {"year": "año", "quarter": "trimestre", "month": "mes", "day": "día", "weekday": "día de la semana (lunes = 1)"}
WINDOWS = {"running_sum": "suma acumulada", "running_mean": "media acumulada",
           "lag": "valor anterior", "lead": "valor siguiente"}
RANKS = ("rank", "rank_desc")
PLAIN = (*basic._UNARY, *basic._BINARY)
ERROR = "Revisa las columnas, tipos y operaciones de la transformación de Mimic."
FAILURES = (*basic._ERRORS, AttributeError, OverflowError)


def _require(condition, message=ERROR):
    if not condition:
        raise ValueError(message)


def _fields(obj, *names):
    _require(isinstance(obj, dict) and set(obj) == set(names))


def _column(frame, name):
    _require(basic._name(name) and name in frame.columns)
    return pl.col(name)


def _literal(value):
    # Use JSON for the authorized review instead of interpolating control characters.
    return json.dumps(value, ensure_ascii=False, allow_nan=False)


def temporal(frame, name):
    col = _column(frame, name)
    s = frame[name]
    if s.dtype in (pl.Date, pl.Datetime):
        return col
    if s.dtype == pl.String:
        if s.str.contains(r"^\d{4}-\d\d-\d\d$").all():
            return col.str.to_date("%Y-%m-%d", strict=True)
        if s.str.contains(r"^\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d{1,9})?$").all():
            return col.str.replace("T", " ").str.to_datetime("%Y-%m-%d %H:%M:%S%.f", time_unit="ns", strict=True)
    raise ValueError("Usa fechas, marcas temporales o texto ISO uniforme.")


def order_expression(frame, key, order, *, ties=False, period_orders=()):
    col = _column(frame, order)
    if order in period_orders:
        _require(frame[order].dtype == pl.String and frame[order].str.contains(r"^\d{4}-(0[1-9]|1[0-2])$").all())
        # Fixed-width ISO year-month keys have chronological lexical order.
    elif not frame[order].dtype.is_numeric():
        col = temporal(frame, order)
    fields = [col] if key is None else [_column(frame, key), col]
    check = frame.select(fields)
    _require(not any(check.null_count().row(0)), "La clave y la columna de orden no pueden tener nulos.")
    if not ties:
        _require(check.n_unique() == frame.height, "Hay empates en el orden. Elige una columna que identifique cada posición.")
    return col


def _chain(frame, term, checked):
    name, other = term["column"], term["right"]
    _column(frame, name)
    right = _column(frame, other)
    _require(frame[name].dtype.is_numeric() and frame[other].dtype.is_numeric())
    if term["op"] == "discount":
        _fields(term, "op", "column", "right", "rate", "scale", "output")
        rate, scale = term["rate"], term["scale"]
        value = _column(frame, rate)
        _require(type(scale) is int and scale in (1, 100) and frame[rate].dtype.is_numeric())
        if checked:
            _require(frame[rate].is_between(0, scale).all(), "El descuento está fuera de la escala aprendida.")
        base = pl.col(name) if other == name else basic._expression(
            {"op": "multiply", "column": name, "right": other}, frame.schema, checked=checked)
        return base * (1 - value / scale)
    _fields(term, "op", "column", "first", "right", "second", "third", "output")
    first, second, third = term["first"], term["second"], term["third"]
    _require(first in basic._BINARY and second in basic._BINARY)
    right = _column(frame, third)
    _require(frame[third].dtype.is_numeric())
    left = basic._expression({"op": first, "column": name, "right": other}, frame.schema, checked=checked)
    if second == "divide":
        return pl.when(right != 0).then(left / right).otherwise(None)
    expr = basic._BINARY[second](left, right)
    if checked and frame[third].dtype.is_integer():
        output_type = frame.lazy().select(expr).collect_schema().dtypes()[0]
        if output_type.is_integer():
            _require(output_type != pl.Int128)
            expr = basic._BINARY[second](left.cast(pl.Int128), right.cast(pl.Int128)).cast(output_type, strict=True)
    return expr


def _condition(frame, term, checked):
    _fields(term, "op", "column", "labels", "cuts", "inclusive", "output")
    col = _column(frame, term["column"])
    series = frame[term["column"]]
    cuts, labels, inclusive = term["cuts"], term["labels"], term["inclusive"]
    _require(series.dtype.is_numeric() and isinstance(cuts, list) and isinstance(labels, list))
    _require(1 <= len(cuts) <= 4 and len(labels) == len(cuts) + 1 and type(inclusive) is bool)
    _require(all(type(c) in (int, float) and basic._literal(c) for c in cuts) and cuts == sorted(set(cuts)))
    _require(all(basic._literal(label) and label is not None for label in labels))
    if checked:
        _require(not series.null_count(), "La regla de tramos no aprendió una categoría para nulos.")
    result = pl.lit(labels[-1])
    for cut, value in reversed(list(zip(cuts, labels))):
        result = pl.when(col <= cut if inclusive else col < cut).then(pl.lit(value)).otherwise(result)
    return result


def expression(frame, term, *, checked=True, order=None):
    op = term["op"]
    _require(basic._name(term["output"]))
    col = _column(frame, term["column"])
    if op in PLAIN:
        _fields(term, "op", "column", "output", *(["right"] if op in basic._BINARY else []))
        if op in basic._BINARY:
            _column(frame, term["right"])
        return basic._expression(term, frame.schema, checked=checked)
    if op in DATES:
        _fields(term, "op", "column", "output")
        return getattr(temporal(frame, term["column"]).dt, op)()
    if op in ("condition", "bins"):
        return _condition(frame, term, checked)
    if op in ("chain", "discount"):
        return _chain(frame, term, checked)
    _require(op in (*WINDOWS, *RANKS))
    _fields(term, "op", "column", "partition", "order", "output")
    key, source = term["partition"], term["order"]
    group = pl.lit(1) if key is None else _column(frame, key)
    if order is None:
        order = order_expression(frame, key, source, ties=op in RANKS)
    if op in RANKS:
        _require(term["column"] == source)
        return order.rank(method="dense", descending=op == "rank_desc").over(group)
    if op in ("lag", "lead"):
        result = col.shift(1 if op == "lag" else -1)
    else:
        dtype = frame[term["column"]].dtype
        _require(dtype.is_numeric() and dtype != pl.Int128)
        if op == "running_mean":
            result = col.cast(pl.Float64).cum_sum() / col.cum_count()
        elif dtype.is_integer():
            result = col.cast(pl.Int128).cum_sum().cast(pl.Int64, strict=True)
        else:
            result = col.cum_sum()
    return result.over(group, order_by=order)


def _select(frame, recipe):
    _fields(recipe, "kind", "key", "order", "keep", "outputs")
    key, order, keep = recipe["key"], recipe["order"], recipe["keep"]
    _require(keep in ("latest", "earliest") and key is not None)
    order_by = order_expression(frame, key, order)
    selected = frame.sort(order_by, descending=keep == "latest").unique(subset=[key], keep="first", maintain_order=True)
    return selected


def _pivot(frame, recipe):
    _fields(recipe, "kind", "index", "index_output", "column", "values", "categories", "aggregate", "fill_zero")
    index, col, field = recipe["index"], recipe["column"], recipe["values"]
    _require(len({index, col, field}) == 3)
    key, category, values = (_column(frame, name) for name in (index, col, field))
    names, op = recipe["categories"], recipe["aggregate"]
    _require(isinstance(names, list) and 2 <= len(names) <= 63 and all(map(basic._name, names)))
    _require(basic._name(recipe["index_output"]) and len(set(names + [recipe["index_output"]])) == len(names)+1)
    _require(type(recipe["fill_zero"]) is bool and op in ("unique", "sum", "mean", "max", "min"))
    _require(not frame[col].null_count() and not frame[index].null_count(), "La tabla dinámica requiere claves sin nulos.")
    _require(frame[col].cast(pl.String).is_in(names).all(), "Hay categorías nuevas. Vuelve a validar las columnas de salida.")
    if op == "unique":
        _require(frame.n_unique([index, col]) == frame.height, "Hay varias filas para una celda sin agregación.")
    aliases = basic._temporary(frame.columns, len(names))
    aggregates = []
    for alias, name in zip(aliases, names):
        mask = category.cast(pl.String) == pl.lit(name)
        subset = values.filter(mask)
        if op == "unique":
            value = subset.first()
        elif op == "sum":
            dtype = frame[field].dtype
            _require(dtype.is_numeric() and dtype != pl.Int128)
            total = subset.cast(pl.Int128).sum().cast(pl.Int64, strict=True) if dtype.is_integer() else subset.sum()
            value = pl.when(mask.any()).then(total).otherwise(None)
        else:
            value = getattr(subset, op)()
        if recipe["fill_zero"]:
            _require(frame[field].dtype.is_numeric())
            value = pl.when(mask.any()).then(value).otherwise(0)
        aggregates.append(value.alias(alias))
    result = frame.group_by(index, maintain_order=True).agg(aggregates)
    return result.select(key.alias(recipe["index_output"]), *[pl.col(a).alias(n) for a, n in zip(aliases, names)])


def apply_recipe(primary, recipe, *, period_orders=()):
    basic._check(primary)
    try:
        _require(isinstance(recipe, dict))
        kind = recipe["kind"]
        if kind == "basic":
            _fields(recipe, "kind", "recipe")
            return basic.apply_recipe(primary, None, recipe["recipe"])
        if kind == "pivot":
            output = _pivot(primary, recipe)
        else:
            items = recipe["outputs"]
            _require(isinstance(items, list) and 0 < len(items) <= 64)
            if kind == "select_row":
                selected = _select(primary, recipe)
                for item in items:
                    _fields(item, "column", "output")
                    _require(basic._name(item["output"]))
                output = selected.select([_column(selected, o["column"]).alias(o["output"]) for o in items])
            else:
                _require(kind == "transform")
                _fields(recipe, "kind", "outputs")
                checks = {}
                expressions = []
                for term in items:
                    order = None
                    if term["op"] in (*WINDOWS, *RANKS):
                        args = (term["partition"], term["order"], term["op"] in RANKS)
                        if args not in checks:
                            checks[args] = order_expression(primary, args[0], args[1], ties=args[2],
                                                            period_orders=period_orders)
                        order = checks[args]
                    expressions.append(expression(primary, term, order=order).alias(term["output"]))
                output = primary.select(expressions)
        basic._check(output)
        return output
    except FAILURES:
        raise ValueError(ERROR) from None


def tags_for(term):
    op = term["op"]
    if op == "chain":
        return [op, term["first"], term["second"]]
    if op == "discount":
        return [op, "multiply", "subtract", "chain"]
    if op == "bins":
        return [op, "condition"]
    if op == "rank_desc":
        return [op, "rank"]
    return [op]


def _explain(term):
    op, col = term["op"], term["column"]
    if op in PLAIN:
        return basic._steps({"outputs": [term], "group_by": [], "join": None, "filter": None,
                             "deduplicate": False})[0]
    output = f"{term['output']} ← "
    if op in DATES:
        return output + f"{DATES[op]} de «{col}»"
    if op in RANKS or op in WINDOWS:
        partition = "toda la tabla" if term["partition"] is None else f"cada «{term['partition']}»"
        if op in RANKS:
            direction = "ascendente" if op == "rank" else "descendente"
            return output + f"rango denso {direction} de «{col}» en {partition}. Los empates comparten posición."
        return output + f"{WINDOWS[op]} de «{col}» en {partition}, orden ascendente por «{term['order']}», sin empates."
    if op == "chain":
        first, second = (basic._SIGNS[term[t]] for t in ("first", "second"))
        suffix = " (divisor cero produce nulo)" if "÷" in (first, second) else ""
        return output + f"(«{col}» {first} «{term['right']}») {second} «{term['third']}»" + suffix
    if op == "discount":
        amount = f"«{col}»" if term["right"] == col else f"«{col}» × «{term['right']}»"
        return output + f"{amount} × (1 − «{term['rate']}» ÷ {term['scale']})"
    comparison = "≤" if term["inclusive"] else "<"
    rules = [f"si «{col}» {comparison} {_literal(cut)}, {_literal(label)}"
             for cut, label in zip(term["cuts"], term["labels"])]
    return output + "tramos estimados, en orden. " + ". ".join(rules) + ". En otro caso, " + _literal(term["labels"][-1])


def describe(recipe):
    kind = recipe["kind"]
    if kind == "basic":
        inner = recipe["recipe"]
        steps = basic._steps(inner)
        tags = []
        if inner["filter"]:
            rule = inner["filter"]
            steps[0] = f"Conservar filas con «{rule['column']}» igual a {_literal(rule['value'])}."
            tags.append("filter")
        if inner["deduplicate"]:
            tags.append("deduplicate")
        if inner["group_by"]:
            tags.append("group_by")
        tags.extend(t["op"] for t in inner["outputs"])
    elif kind == "select_row":
        tags = [recipe["keep"], "deduplicate"]
        choice = "más reciente" if recipe["keep"] == "latest" else "más antigua"
        steps = [f"Conservar la fila {choice} por «{recipe['key']}» según «{recipe['order']}». "
                 "Rechazar empates y nulos en la clave o el orden."]
        steps.extend(f"{o['output']} ← «{o['column']}»" for o in recipe["outputs"])
    elif kind == "pivot":
        op = recipe["aggregate"]
        mode = {"unique": "una fila por celda, sin duplicados", "sum": "suma", "mean": "media",
                "min": "mínimo", "max": "máximo"}[op]
        tags = ["pivot"] if op == "unique" else ["pivot", op]
        missing = "cero" if recipe["fill_zero"] else "nulo"
        steps = [f"Una fila por «{recipe['index']}» como «{recipe['index_output']}». "
                 f"Convertir «{recipe['column']}» en columnas {', '.join(recipe['categories'])}.",
                 f"Usar «{recipe['values']}» con {mode}. Celda ausente = {missing}. Rechazar categorías nuevas."]
    else:
        steps = [_explain(term) for term in recipe["outputs"]]
        tags = [tag for term in recipe["outputs"] for tag in tags_for(term)]
    return {"recipe": recipe, "tags": list(dict.fromkeys(tags)), "steps": steps}
