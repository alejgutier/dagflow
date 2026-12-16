"""Bounded, local source composition for Mimic 2.

The first source defines the grain of a join. Every later source must supply
a unique lookup key (or a unique key and availability time). Expected rows
only rank the search; no example values are written to a composition recipe.
"""
from __future__ import annotations

from itertools import product
import re
from typing import NamedTuple
import unicodedata

import polars as pl

from .mimic_synthesis import _check


_LIMIT = 8
_MAX_PAIRS = 32
_MAX_TREES = 4
_BAD = "Revisa las fuentes, las claves y la operación de combinación de Mimic."
_KEY = {"id", "key", "codigo", "cod", "code", "identificador", "documento", "nit", "sku", "clave"}
_CUTOFF = {"corte", "cutoff", "observacion", "snapshot", "asof", "decision", "pedido", "venta"}
_AVAILABLE = {"disponibilidad", "disponible", "available", "effective", "efectiva", "vigencia",
              "desde", "inicio", "valid", "conocido", "publicacion", "actualizacion"}


def _tokens(name):
    text = re.sub(r"([a-z])([A-Z])", r"\1 \2", name)
    plain = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()
    return set(re.findall(r"[a-z0-9]+", plain))


def _schema(frame):
    return {k: str(v) for k, v in frame.schema.items()}


def _key(dtype):
    return dtype.is_integer() or dtype in (pl.String, pl.Categorical, pl.Enum)


def _time(dtype):
    return dtype in (pl.Date, pl.Datetime)


def _point_in_time(left, right):
    # When the reference explicitly names its availability, a unique sample
    # key does not establish that a direct join is valid at every cutoff.
    return (any(_time(dtype) for dtype in left.schema.values()) and any(
        _time(dtype) and _tokens(name) & _AVAILABLE for name, dtype in right.schema.items()))


def _time_columns(frame, tokens):
    dates = {k: t for k, t in frame.schema.items() if _time(t)}
    explicit = {k: t for k, t in dates.items() if _tokens(k) & tokens}
    # An incompatible publication/cutoff type cannot be repaired by silently
    # comparing a different date, e.g. when an event predates its publication.
    return explicit or dates


def _incomplete(series):
    if series.null_count():
        return True
    return (series.dtype in (pl.String, pl.Categorical, pl.Enum)
            and (series.cast(pl.String).str.strip_chars() == "").any())


def _aliases(names, incoming, right):
    """Keep original left names. Allocate collision-free names for incoming payload."""
    used = set(names) | set(incoming)
    mapping = {}
    for name in incoming:
        if name == right:
            continue
        alias = name
        if alias in names:
            index = 1
            alias = name + "_right"
            while alias in used:
                index += 1
                alias = f"{name}_right_{index}"
            if len(alias) > 255:
                raise ValueError("Acorta los nombres de columnas repetidas entre fuentes.")
        mapping[name] = alias
        used.add(alias)
    return mapping


def _materialize(frame):
    return frame.collect(engine="streaming") if isinstance(frame, pl.LazyFrame) else frame


def _join(base, reference, step, lazy):
    left, right, how = step["left"], step["right"], step["how"]
    cutoff, available = step["cutoff"], step["available"]
    if (how not in ("left", "inner", "asof") or left not in base.schema or right not in reference.schema
            or not _key(base.schema[left]) or base.schema[left] != reference.schema[right]):
        raise ValueError(_BAD)
    if _incomplete(reference[right]):
        raise ValueError("La clave de referencia contiene nulos o cadenas vacías.")
    aliases = _aliases(base.columns, reference.columns, right)
    if base.width + len(aliases) > 96:
        raise ValueError("La combinación supera las 96 columnas.")
    ref = reference.rename({a: b for a, b in aliases.items() if a != b})
    lhs, rhs = (base.lazy(), ref.lazy()) if lazy else (base, ref)
    if how == "asof":
        if (cutoff not in _time_columns(base, _CUTOFF) or available not in _time_columns(reference, _AVAILABLE)
                or base.schema[cutoff] != reference.schema[available]):
            raise ValueError("El corte y la disponibilidad deben ser fechas compatibles.")
        if _incomplete(base[left]) or base[cutoff].null_count() or reference[available].null_count():
            raise ValueError("Completa la clave, el corte y la fecha de disponibilidad del cruce temporal.")
        if reference.n_unique([right, available]) != reference.height:
            raise ValueError("Hay más de un registro para la misma clave y fecha de disponibilidad.")
        ordinal = "_mimic_orden"
        while ordinal in base.schema or ordinal in ref.schema:
            ordinal += "_"
        date = aliases[available]
        combined = (lhs.with_row_index(ordinal).sort(cutoff)
                    .join_asof(rhs.sort(date), left_on=cutoff, right_on=date,
                               by_left=left, by_right=right, strategy="backward",
                               allow_exact_matches=True, check_sortedness=False)
                    .sort(ordinal).drop(ordinal))
    else:
        if cutoff is not None or available is not None:
            raise ValueError(_BAD)
        if _point_in_time(base, reference):
            raise ValueError("La referencia declara disponibilidad. Usa un cruce temporal por clave y corte.")
        if reference[right].n_unique() != reference.height:
            raise ValueError("La clave de referencia debe ser única. El cruce multiplicaría las filas.")
        combined = lhs.join(rhs, left_on=left, right_on=right, how=how,
                            coalesce=True, validate="m:1", maintain_order="left")
    result = _materialize(combined)
    if result.height > base.height or (how != "inner" and result.height != base.height):
        raise ValueError("El cruce cambió la granularidad de la tabla principal.")
    return result


def _dimensions(frame, learning):
    if frame.width > (64 if learning else 96) or frame.height > (20_000 if learning else 500_000):
        raise ValueError("La combinación supera el límite de filas o columnas de Mimic.")
    if frame.estimated_size() > 256 << 20:
        raise ValueError("La combinación supera los 256 MB.")


def _stack_fits(frames, learning):
    return (sum(f.height for f in frames) <= (20_000 if learning else 500_000)
            and sum(f.estimated_size() for f in frames) <= 256 << 20)


def _combine(frames, kind, joins, lazy, learning):
    if kind == "single" and len(frames) == 1 and not joins:
        return frames[0].clone()
    if len(frames) < 2:
        raise ValueError(_BAD)
    if kind == "stack" and not joins:
        if any(f.schema != frames[0].schema for f in frames[1:]):
            raise ValueError("Para apilar se necesitan las mismas columnas y tipos en todas las fuentes.")
        if not _stack_fits(frames, learning):
            raise ValueError("Las fuentes apiladas superan el límite de Mimic.")
        result = _materialize(pl.concat([f.lazy() if lazy else f for f in frames], how="vertical"))
        _dimensions(result, learning)
        return result
    if kind != "join" or len(joins) != len(frames) - 1:
        raise ValueError(_BAD)
    remaining = set(range(1, len(frames)))
    result = frames[0]
    for step in joins:
        if (not isinstance(step, dict) or set(step) != {"source", "left", "right", "how", "cutoff", "available"}
                or type(step["source"]) is not int or step["source"] not in remaining):
            raise ValueError(_BAD)
        remaining.remove(step["source"])
        result = _join(result, frames[step["source"]], step, lazy)
        _dimensions(result, learning)
    return result


def _align(frames, schemas, *, learning=False):
    if (not isinstance(frames, (list, tuple)) or not 1 <= len(frames) <= 4
            or not isinstance(schemas, list) or len(frames) != len(schemas)):
        raise ValueError("Usa entre una y cuatro fuentes en el orden aprobado.")
    aligned = []
    for frame, schema in zip(frames, schemas):
        _check(frame, learning=learning)
        _dimensions(frame, learning)
        if _schema(frame) != schema:
            raise ValueError("Cambió el esquema de una fuente. Revisa las columnas y los tipos.")
        aligned.append(frame.select(list(schema)) if frame.columns != list(schema) else frame)
    return aligned


def apply_recipe(frames, recipe, *, strategy="eager"):
    """Recheck the exact contract, including right-side uniqueness, on each batch."""
    if (strategy not in ("eager", "lazy") or not isinstance(recipe, dict)
            or set(recipe) != {"kind", "schemas", "joins"} or not isinstance(recipe["joins"], list)):
        raise ValueError(_BAD)
    try:
        frames = _align(frames, recipe["schemas"])
        if recipe["kind"] == "stack":
            if any(schema != recipe["schemas"][0] for schema in recipe["schemas"][1:]):
                raise ValueError("Para apilar se necesitan las mismas columnas y tipos en todas las fuentes.")
            frames = [f.select(frames[0].columns) for f in frames]
        return _combine(frames, recipe["kind"], recipe["joins"], strategy == "lazy", False)
    except (pl.exceptions.PolarsError, TypeError, KeyError, OverflowError):
        raise ValueError(_BAD) from None


class _Link(NamedTuple):
    score: float
    parent: int
    source: int
    left: str
    right: str
    cutoff: str
    available: str


def _dates(left, right):
    choices = []
    incoming = _time_columns(right, _AVAILABLE)
    for cutoff, dtype in _time_columns(left, _CUTOFF).items():
        for available, other in incoming.items():
            if dtype != other:
                continue
            value = int(bool(_tokens(cutoff) & _CUTOFF)) + int(bool(_tokens(available) & _AVAILABLE))
            choices.append((value, cutoff, available))
    return sorted(choices, key=lambda item: (-item[0], item[1:]))


def _key_pairs(left, right):
    columns = [(k, t, _tokens(k)) for k, t in left.schema.items() if _key(t)]
    pairs = []
    for b, t in right.schema.items():
        if not _key(t) or _incomplete(right[b]):
            continue
        bt = _tokens(b)
        for a, dtype, at in columns:
            if dtype != t:
                continue
            score = 8 * (a.casefold() == b.casefold()) + 3 * bool((at & bt) - _KEY)
            score += 2 * bool(at & _KEY) + 2 * bool(bt & _KEY)
            pairs.append((score, a, b))
    return sorted(pairs, key=lambda item: (-item[0], item[1:]))


def _links(first, source):
    """Rank potential relations by structural and value evidence, before expanding joins."""
    target = first[source]
    options = []
    partial = False
    valid_dates = {}
    for parent, base in enumerate(first):
        if parent == source:
            continue
        dates = _dates(base, target)
        temporal = _point_in_time(base, target)
        pairs = _key_pairs(base, target)
        partial |= len(pairs) > _MAX_PAIRS
        for score, left, right in pairs[:_MAX_PAIRS]:
            ls, rs = set(base[left].drop_nulls().to_list()), set(target[right].to_list())
            shared = ls & rs
            if not shared:
                continue
            coverage = len(shared) / len(ls)
            if not score and (coverage < .5 or len(shared) < 2):
                continue
            strength = score + 5 * coverage + min(len(shared), 4) / 4
            unique = len(rs) == target.height
            if unique and not temporal:
                options.append(_Link(strength, parent, source, left, right, "", ""))
            if dates and (not unique or dates[0][0]):
                partial |= len(dates) > 3
                for weight, cutoff, available in dates[:3]:
                    if weight != dates[0][0]:
                        continue
                    if (right, available) not in valid_dates:
                        valid_dates[right, available] = target.n_unique([right, available]) == target.height
                    if valid_dates[right, available]:
                        options.append(_Link(strength + weight * 2, parent, source, left, right, cutoff, available))
    options.sort(key=lambda edge: (-edge.score, edge[1:]))
    return options[:_LIMIT], partial or len(options) > _LIMIT


def _order(tree, frames):
    """One topological traversal per rooted tree, regardless of independent branch permutations."""
    names = set(frames[0].columns)
    aliases = {0: {name: name for name in names}}
    ordered = []
    while len(ordered) < len(tree):
        edge = next((e for e in tree if e.parent in aliases and e.source not in aliases), None)
        if not edge or edge.left not in aliases[edge.parent]:
            return None
        mapping = aliases[edge.parent]
        ordered.append({"source": edge.source, "left": mapping[edge.left], "right": edge.right,
                        "cutoff": mapping.get(edge.cutoff), "available": edge.available or None})
        incoming = _aliases(names, frames[edge.source].columns, edge.right)
        names.update(incoming.values())
        aliases[edge.source] = incoming
    return ordered


def _describe(joins):
    tags = ["join"]
    steps = ["Tomar la fuente 1 como tabla principal."]
    for step in joins:
        how = step["how"]
        fields = f"fuente {step['source'] + 1} por «{step['left']}» y «{step['right']}»"
        if how == "asof":
            tags.append("temporal")
            explanation = (f"Consultar la {fields}. Usar el último «{step['available']}» anterior o igual "
                           f"a «{step['cutoff']}», sin incorporar datos futuros.")
        else:
            behavior = "Conservar todas las filas de la izquierda" if how == "left" else "Conservar solo coincidencias"
            explanation = f"Cruzar la {fields} con clave derecha única. {behavior}."
        steps.append(explanation)
        tags.append(how)
    return steps, list(dict.fromkeys(tags))


def _fit(candidate, expected):
    # Downstream rules can rename, filter and aggregate. Similarity is a
    # ranking hint only, never a substitute for exact end-to-end replay.
    if not candidate.height:
        return -100
    if candidate.height != expected.height:
        return -3 if candidate.height < expected.height else 0
    common = set(expected.columns) & set(candidate.columns)
    exact = sum(candidate[col].equals(expected[col]) for col in common)
    return 2 + 5 * exact / expected.width


def propose(examples):
    """Return composition candidates, leaving final output synthesis to the caller."""
    if not isinstance(examples, (list, tuple)) or not 1 <= len(examples) <= 4:
        raise ValueError("Usa entre uno y cuatro ejemplos de combinación.")
    if any(not isinstance(item, (list, tuple)) or len(item) != 2 for item in examples):
        raise ValueError(_BAD)
    first = examples[0][0]
    if not isinstance(first, (list, tuple)) or not 1 <= len(first) <= 4:
        raise ValueError("Usa entre una y cuatro fuentes.")
    for frame in first:
        _check(frame, learning=True)
    schemas = [_schema(f) for f in first]
    batches = []
    for frames, expected in examples:
        _check(expected, learning=True)
        batches.append((_align(frames, schemas, learning=True), expected))
    ranked = []

    def add(score, kind, joins, steps, tags):
        recipe = {"kind": kind, "schemas": schemas, "joins": joins}
        ranked.append((score, {"recipe": recipe, "steps": steps, "tags": tags}))

    if len(first) == 1:
        add(0, "single", [], ["Usar la fuente 1."], ["single"])
        return {"candidates": [ranked[0][1]], "truncated": False}

    stack = all(s == schemas[0] for s in schemas)
    if stack:
        if all(_stack_fits(frames, True) for frames, _ in batches):
            add(100, "stack", [], [f"Apilar las {len(first)} fuentes en el orden indicado y alinear las columnas por nombre. "
                                   "Conservar las filas repetidas."], ["stack"])
        if any(expected.height > frames[0].height for frames, expected in batches):
            return {"candidates": [item for _, item in ranked], "truncated": False}

    sources = [_links(first, i) for i in range(1, len(first))]
    partial = any(clipped for _, clipped in sources)
    trees = []
    for tree in product(*(links for links, _ in sources)):
        try:
            ordered = _order(tree, first)
        except ValueError:
            continue
        if ordered:
            trees.append((sum(edge.score for edge in tree), ordered))
    trees.sort(key=lambda item: -item[0])
    partial |= len(trees) > _MAX_TREES
    for strength, ordered in trees[:_MAX_TREES]:
        choices = [("asof",) if s["available"] else ("left", "inner") for s in ordered]
        for modes in product(*choices):
            joins = [dict(step, how=mode) for step, mode in zip(ordered, modes)]
            try:
                fits = [_fit(_combine(frames, "join", joins, False, True), expected)
                        for frames, expected in batches]
            except (ValueError, pl.exceptions.PolarsError):
                continue
            if -100 in fits:
                continue
            steps, tags = _describe(joins)
            add(strength + sum(fits) / len(fits), "join", joins, steps, tags)
    ranked.sort(key=lambda pair: -pair[0])
    return {"candidates": [item for _, item in ranked[:_LIMIT]], "truncated": partial or len(ranked) > _LIMIT}
