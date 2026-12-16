"""Typed, bounded operators for the optional multi-step search in Mimic 2."""
from __future__ import annotations

from itertools import combinations, permutations
import json

import polars as pl

from . import mimic_synthesis as basic
from .mimic_transform_ops import order_expression

LEGACY_MAX_STAGES = 5
MAX_STAGES = 12
_BOUNDS = "La etapa intermedia supera los límites de Mimic."
_BAD = "Revisa los pasos de la receta encadenada."
_BINARY = {"multiply": ("producto", "×"), "add": ("suma", "+"), "subtract": ("diferencia", "−"), "divide": ("cociente", "÷")}
_CLEAN = {"upper":"Pasar a mayúsculas", "lower":"Pasar a minúsculas",
          "trim":"Quitar espacios exteriores", "fill_zero":"Sustituir nulos por cero en"}


def validate_stage(frame, *, learning=False):
    basic._check(frame)
    if frame.estimated_size() > 256 << 20 or (learning and (frame.width > 64 or frame.height > 20_000)):
        raise ValueError(_BOUNDS)
    return frame


def apply_stage(frame, stage, *, learning=False):
    from . import mimic_intermediate
    if not isinstance(stage, dict):
        raise ValueError(_BAD)
    op = stage.get("kind")
    if op == "distinct" and set(stage) == {"kind"}:
        out = frame.unique(maintain_order=True)
    elif op == "filter" and set(stage) == {"kind", "rule"}:
        out = basic._filter(frame, stage["rule"])
    elif op == "select" and set(stage) == {"kind","key","order","keep"} and stage["keep"] in ("latest","earliest"):
        by = order_expression(frame, stage["key"], stage["order"])
        out = frame.sort(by, descending=stage["keep"] == "latest").unique(
            subset=[stage["key"]], keep="first", maintain_order=True)
    elif op == "clean" and stage.get("op") in _CLEAN and set(stage) == {"kind","op","column"}:
        out = frame.with_columns(basic._expression(stage, frame.schema, checked=True).alias(stage["column"]))
    elif (op == "calculate" and stage.get("op") in _BINARY and
          set(stage) == {"kind","op","column","right","output"}):
        if stage["output"] in frame.columns or not basic._name(stage["output"]):
            raise ValueError(_BAD)
        out = frame.with_columns(basic._expression(stage, frame.schema, checked=True).alias(stage["output"]))
    elif op in ("aggregate","feature"):
        out = mimic_intermediate.apply_recipe(frame, stage)
    else:
        raise ValueError(_BAD)
    return validate_stage(out, learning=learning)


def _validate_chain(chain):
    # Keep the original contract closed. A long program must explicitly opt
    # into v2 and is bounded even when replayed without a discovery session.
    if (not isinstance(chain, dict) or set(chain) != {"version","prepare","stages"} or
            type(chain["version"]) is not int or not isinstance(chain["stages"], list)):
        raise ValueError(_BAD)
    count = len(chain["stages"])
    if count > MAX_STAGES or chain["version"] != (1 if count <= LEGACY_MAX_STAGES else 2):
        raise ValueError(_BAD)


def prepare(frames, chain):
    from . import mimic_prepare
    _validate_chain(chain)
    try:
        return mimic_prepare.apply_recipe(frames, chain["prepare"]) if chain["prepare"] else frames
    except (KeyError, TypeError, ArithmeticError, pl.exceptions.PolarsError):
        raise ValueError("No se pudieron preparar las fuentes. Revisa tipos, fechas y claves.") from None


def replay(frame, chain):
    _validate_chain(chain)
    for index, stage in enumerate(chain["stages"], 1):
        try:
            frame = apply_stage(frame, stage)
        except (KeyError, TypeError, ArithmeticError, pl.exceptions.PolarsError):
            raise ValueError(f"No se pudo ejecutar la etapa {index}. Revisa los tipos y los rangos.") from None
        except ValueError as exc:
            raise ValueError(f"Etapa {index}. {exc}") from exc
    return frame


def period_orders(stages):
    """Only month keys derived by this chain are valid YYYY-MM order fields."""
    return tuple(step["term"]["output"] for step in stages
                 if step["kind"] == "feature" and step["term"]["op"] == "period")


def _item(recipe, title, *tags):
    return {"recipe":recipe, "steps":[title], "tags":list(tags)}


def _cleanup(samples, stages, tags):
    first, target = samples[0]
    prior = {(s["op"], s["column"]) for s in stages if s["kind"] == "clean"}
    for col in first:
        name = col.name
        if col.dtype == pl.String:
            transforms = ["trim","upper","lower"]
        elif col.dtype.is_numeric():
            transforms = ["fill_zero"]
        else:
            continue
        for op in transforms:
            if (op,name) in prior:
                continue
            if op in ("upper","lower") and any(p[1] == name and p[0] in ("upper","lower") for p in prior):
                continue
            if op not in tags and op in ("upper","lower") and not (
                name in target.columns or any(s.dtype == pl.String for s in target)):
                continue
            term = {"kind":"clean","op":op,"column":name}
            if any(not a[name].equals(a.select(basic._expression(term,a.schema)).to_series()) for a,_ in samples):
                yield _item(term, f"{_CLEAN[op]} «{name}».", op)


def _reductions(samples, stages, tags, *, adaptive=False):
    from .mimic_transform import _ordered_fields
    first, target = samples[0]
    kinds = [s["kind"] for s in stages]
    if all(a.height == b.height for a,b in samples):
        return
    if "distinct" not in kinds and any(a.is_duplicated().any() for a,_ in samples):
        yield _item({"kind":"distinct"}, "Quitar filas idénticas conservando la primera aparición.", "deduplicate")
    if kinds.count("filter") < (4 if adaptive else 2):
        used = {s["rule"]["column"] for s in stages if s["kind"] == "filter"}
        for col in first:
            if col.name in used or col.dtype.is_temporal() or col.n_unique() > 8:
                continue
            if not ("filter" in tags or col.dtype in (pl.String,pl.Boolean,pl.Categorical) or col.n_unique() <= 3):
                continue
            for v in col.unique(maintain_order=True).to_list():
                if not basic._literal(v):
                    continue
                # If the field is also an output key, equality cannot leave multiple distinct keys.
                if col.name in target.columns and target[col.name].n_unique() > 1:
                    continue
                rule = {"column":col.name,"value":v}
                sizes = [basic._filter(a, rule).height for a,_ in samples]
                if (any(n < y.height for n,(_,y) in zip(sizes,samples))
                        or all(n == x.height for n,(x,_) in zip(sizes,samples))):
                    continue
                value = json.dumps(v, ensure_ascii=False, allow_nan=False)
                yield _item({"kind":"filter","rule":rule}, f"Conservar filas con «{col.name}» igual a {value}.", "filter")
    if "select" in kinds:
        return
    orders = _ordered_fields(first)[1][:4]
    for order in orders:
        for col in first:
            if col.name == order or col.null_count() or not target.height <= col.n_unique() < first.height:
                continue
            for mode, label in [("latest","más reciente"),("earliest","más antigua")]:
                if tags.intersection({"latest","earliest"}) and mode not in tags:
                    continue
                yield _item({"kind":"select","key":col.name,"order":order,"keep":mode},
                            f"Conservar la fila {label} por «{col.name}» según «{order}». Rechazar empates.",
                            mode, "deduplicate")


def calculation(frame, op, a, b):
    name, sign = _BINARY[op]
    output = "mimic_" + name
    while output in frame.columns:
        output = "_" + output
    term = {"kind":"calculate","op":op,"column":a,"right":b,"output":output}
    suffix = " Un divisor cero produce nulo." if op == "divide" else ""
    return _item(term, f"Calcular «{output}» = «{a}» {sign} «{b}».{suffix}", op)


def _arithmetic(samples, stages, tags, *, adaptive=False):
    first, target = samples[0]
    previous = [s for s in stages if s["kind"] == "calculate"]
    if len(previous) >= (4 if adaptive else 2) or not any(c.dtype.is_numeric() for c in target):
        return
    fields = [c.name for c in first if c.dtype.is_numeric()]
    fields.sort(key=lambda k: (not k.startswith("mimic_"), k in target.columns, k.lower().endswith("id")))
    for op in sorted(_BINARY, key=lambda op:op not in tags):
        pairs = combinations if op in ("multiply","add") else permutations
        for a,b in pairs(fields[:10], 2):
            if previous and previous[-1]["output"] not in (a,b):
                continue
            yield calculation(first, op, a, b)


def propose(samples, stages, tags, *, adaptive=False):
    from . import mimic_intermediate
    options = []
    truncated = False
    for generator in (_cleanup(samples, stages, tags), _reductions(samples, stages, tags, adaptive=adaptive),
                      _arithmetic(samples, stages, tags, adaptive=adaptive)):
        for i,item in enumerate(generator):
            if i >= 32:
                truncated = True
                break
            options.append(item)
    extra = mimic_intermediate.propose(samples, intent_tags=tags)
    options.extend(extra["candidates"])
    derived = {s["output"] for s in stages if s["kind"] == "calculate"}

    def priority(item):
        consumes_calculation = any(m["column"] in derived for m in item["recipe"].get("measures", []))
        return (-len(tags.intersection(item["tags"])), not consumes_calculation)

    options.sort(key=priority)
    if adaptive:
        # Spend the first few slots on different operations. An attractive
        # aggregation may remove the field needed for an earlier filter.
        seen, first, rest = set(), [], []
        for item in options:
            stage = item["recipe"]
            family = (stage["kind"], stage.get("op"), stage.get("term", {}).get("op"))
            (rest if family in seen else first).append(item)
            seen.add(family)
        options = first + rest
    return options, truncated or extra["truncated"]


def inputs(term):
    return {term[k] for k in ("column","right","third","partition","order","rate")
            if term.get(k) is not None}


def relevant(stages, final):
    """Reject a chain that appears to honor a hint by computing and discarding a field."""
    from . import mimic_intermediate
    if final["kind"] == "pivot":
        needed = {final[k] for k in ("column","index","values")}
    else:
        body = final.get("recipe", final)
        needed = {k for item in body["outputs"] for k in inputs(item)}
        needed.update(body.get("group_by", []))
        if body.get("filter"):
            needed.add(body["filter"]["column"])
        if final["kind"] == "select_row":
            needed.update([final["key"],final["order"]])
    for step in reversed(stages):
        kind = step["kind"]
        if kind == "filter":
            needed.add(step["rule"]["column"])
        elif kind == "select":
            needed.update([step["key"],step["order"]])
        elif kind == "clean" and step["column"] not in needed:
            return False
        elif kind in ("feature","calculate"):
            out = step["output"] if kind=="calculate" else mimic_intermediate.outputs(step)[0]
            if out not in needed:
                return False
            needed.discard(out)
            needed.update(inputs(step.get("term",step)))
        elif kind == "aggregate":
            active = [m for m in step["measures"] if m["output"] in needed]
            if not active:
                return False
            needed = set(step["keys"]) | {m["column"] for m in active}
    return True
