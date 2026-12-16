"""Optional, typed source preparation for Mimic. No row literals in the learned plan."""
from __future__ import annotations

from collections import defaultdict
from itertools import product
import json
import re
import unicodedata

import polars as pl

from .mimic_combine import _point_in_time
from .mimic_synthesis import _check, _name
from .mimic_transform_ops import _select


_INVALID = "Revisa las operaciones y las columnas de preparación de Mimic."
_FIELDS = {
    "headers": {"mapping"},
    "date": {"column", "format"},
    "clean": {"column", "trim", "case"},
    "deduplicate": {"key", "order", "keep"},
}
_KEYS = {"id", "codigo", "cod", "clave", "key", "sku", "nit", "documento", "cliente", "cuenta",
         "code", "account", "client", "customer", "identificador", "referencia", "producto", "product"}
_FORMATS = {}
for _sep, _time, _layout in product(("/", ".", "-"), ("", " %H:%M", " %H:%M:%S"),
                                    ("dmy", "mdy", "ymd")):
    _pattern = _sep.join("%Y" if x == "y" else "%" + x for x in _layout) + _time
    _digits = re.escape(_sep).join("[0-9]{4}" if x == "y" else "[0-9]{1,2}" for x in _layout)
    _FORMATS[_pattern] = "^" + _digits + ("" if not _time else " [0-9]{2}:[0-5][0-9]" +
                                        (":[0-5][0-9]" if _time.endswith("%S") else "")) + "$"


def _canonical(name):
    text = re.sub(r"(?<=[a-z])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])", " ", name)
    text = "".join(c for c in unicodedata.normalize("NFKD", text.casefold()) if not unicodedata.combining(c))
    return re.sub(r"[\s_./-]+", " ", text).strip()


def _schema(frame):
    return {name: str(dtype) for name, dtype in frame.schema.items()}


def _require(ok, message=_INVALID):
    if not ok:
        raise ValueError(message)


def _date(values, fmt):
    _require(values.dtype == pl.String and fmt in _FORMATS)
    message = "Una fecha no cumple el formato aprobado. Revisa el orden del día, mes y año."
    _require(values.str.contains(_FORMATS[fmt]).all(), message)
    dtype = pl.Datetime("us") if " " in fmt else pl.Date
    parsed = values.str.strptime(dtype, fmt, strict=False, exact=True)
    _require(parsed.null_count() == values.null_count() and not (parsed.dt.year() < 1).any(), message)
    return parsed


def _step(frame, step):
    op = step["op"]
    if op == "headers":
        mapping = step["mapping"]
        _require(isinstance(mapping, dict) and 0 < len(mapping) <= frame.width)
        canonical = [_canonical(c) for c in frame.columns]
        for old, new in mapping.items():
            _require(old in frame.columns and _name(new) and old != new and
                     _canonical(old) and _canonical(old) == _canonical(new) and canonical.count(_canonical(old)) == 1)
        _require(len({mapping.get(c, c) for c in frame.columns}) == frame.width,
                 "La homologación produciría nombres de columna repetidos.")
        return frame.rename(mapping)
    if op == "deduplicate":
        key, order = step["key"], step["order"]
        _require(step["source"] > 0 and key in frame.columns and order in frame.columns and key != order)
        _require(frame[order].dtype in (pl.Date, pl.Datetime))
        values = frame[key]
        _require(values.dtype.is_integer() or values.dtype == pl.String)
        if values.dtype == pl.String:
            _require(not (values.str.strip_chars() == "").any(), "Hay claves de referencia vacías.")
        # The same deterministic tie and null checks used by the single-table learner.
        return _select(frame, {"kind": "select_row", "key": key, "order": order,
                               "keep": step["keep"], "outputs": []})
    name = step["column"]
    _require(name in frame.columns and frame[name].dtype == pl.String)
    values = frame[name]
    if op == "date":
        return frame.with_columns(_date(values, step["format"]))
    case = step["case"]
    _require(type(step["trim"]) is bool and case in (None, "upper", "lower") and (step["trim"] or case))
    if step["trim"]:
        values = values.str.strip_chars()
    if case:
        values = values.str.to_uppercase() if case == "upper" else values.str.to_lowercase()
    _require(not (values == "").any(), "La normalización produjo una clave vacía.")
    return frame.with_columns(values)


def _run(frames, steps):
    result = list(frames)
    previous = [-1] * len(result)
    seen = set()
    for step in steps:
        op, index = step["op"], step["source"]
        _require(op in _FIELDS and set(step) == _FIELDS[op] | {"source", "op"})
        _require(type(index) is int and 0 <= index < len(frames))
        stage = {"headers": 0, "date": 1, "clean": 1, "deduplicate": 2}[op]
        mark = (index, stage, step.get("column"))
        _require(stage >= previous[index] and mark not in seen)
        previous[index] = stage
        seen.add(mark)
        result[index] = _step(result[index], step)
    return result


def apply_recipe(frames, recipe):
    """Apply only the approved operations. Never infer a new date format at runtime."""
    _require(isinstance(recipe, dict) and set(recipe) == {"schemas", "steps"})
    schemas, steps = recipe["schemas"], recipe["steps"]
    _require(isinstance(frames, (tuple, list)) and isinstance(schemas, list) and 1 <= len(frames) == len(schemas) <= 4)
    _require(isinstance(steps, list) and 1 <= len(steps) <= 4 * 34)
    try:
        aligned = []
        for frame, schema in zip(frames, schemas):
            _check(frame)
            _require(_schema(frame) == schema, "Cambió el esquema de una fuente. Revisa los nombres y los tipos.")
            _require(frame.estimated_size() <= 256 << 20, "Una fuente supera los 256 MiB.")
            aligned.append(frame.select(list(schema)))
        _require(sum(f.estimated_size() for f in aligned) <= 384 << 20, "Las fuentes superan los 384 MiB.")
        result = _run(aligned, steps)
        for frame in result:
            _require(frame.estimated_size() <= 256 << 20, "Una fuente preparada supera los 256 MiB.")
        return result
    except (KeyError, TypeError, OverflowError, pl.exceptions.PolarsError):
        raise ValueError(_INVALID) from None


def _headers(first, expected):
    # Require a unique spelling per table. Do not conflate two different
    # business fields just because removing separators made them look alike.
    preferred, ambiguous = {}, set()
    for frame in [expected, *first]:
        seen = set()
        for name in frame.columns:
            key = _canonical(name)
            if key in seen or not key:
                ambiguous.add(key)
            seen.add(key)
            preferred.setdefault(key, name)
    steps = []
    for i, frame in enumerate(first):
        mapping = {name: preferred[k] for name in frame.columns
                   if (k := _canonical(name)) not in ambiguous and preferred[k] != name}
        if mapping:
            steps.append({"source": i, "op": "headers", "mapping": mapping})
    return steps


def _format(series):
    # A non-ISO day/month order requires an actual witness (e.g. 23/04).
    # A batch of 01/02 and 03/04 is not evidence for either convention.
    sample = next(iter(series.drop_nulls().head(1)), None)
    if not sample or len(sample) > 19 or not sample[0].isdigit():
        return None
    matches = []
    for fmt, regex in _FORMATS.items():
        if re.fullmatch(regex, sample):
            try:
                _date(series, fmt)
            except ValueError:
                continue
            matches.append(fmt)
    return matches[0] if len(matches) == 1 else None


def _dates(batches, targets, tags):
    steps = []
    for i, frame in enumerate(batches[0]):
        for name, dtype in frame.schema.items():
            if dtype != pl.String:
                continue
            fmt = _format(pl.concat([b[i][name] for b in batches]))
            if not fmt:
                continue
            # Leave native ISO support to the regular transform unless the
            # composition itself needs typed dates or the example asks for one.
            if ("date" not in tags and fmt.startswith("%Y-") and len(batches[0]) == 1 and
                    targets[0].schema.get(name) not in (pl.Date, pl.Datetime)):
                continue
            if (not tags.intersection({"latest", "earliest", "temporal"}) and
                    all(t.schema.get(name) == pl.String and t[name].equals(b[i][name])
                        for b, t in zip(batches, targets))):
                continue
            steps.append({"source": i, "op": "date", "column": name, "format": fmt})
    return steps


def _values(batches, source, name):
    # Scoped by example so unrelated files cannot supply each other's matching keys.
    return {(i, value) for i, batch in enumerate(batches) for value in batch[source][name]
            if value is not None and (not isinstance(value, str) or len(value) <= 256)}


def _fold(values, case, trim):
    if trim:
        values = {(i, v.strip()) for i, v in values}
    if case:
        values = {(i, v.upper() if case == "upper" else v.lower()) for i, v in values}
    return values


def _looks_like_key(name):
    return bool(set(_canonical(name).split()) & _KEYS)


def _cleanings(batches, targets, tags, stack):
    """Find the least invasive rule increasing overlap or matching a target key."""
    groups = defaultdict(list)
    for i, frame in enumerate(batches[0]):
        for name, dtype in frame.schema.items():
            if dtype == pl.String:
                groups[name].append((i, name))
    # A unique identifier on each side can be named differently, e.g. SKU vs code.
    singles = [cols[0] for name, cols in groups.items() if len(cols) == 1 and _looks_like_key(name)]
    if not stack and len(singles) >= 2 and len({i for i, _ in singles}) == len(singles):
        for _, name in singles:
            del groups[name]
        groups[singles[0][1]] = singles
    best, alternate = [], []
    for name, columns in groups.items():
        has_target = all(t.schema.get(name) == pl.String for t in targets)
        if len(columns) < 2 and not has_target:
            continue
        if stack and not has_target:
            continue
        if stack and not _looks_like_key(name) and not tags.intersection({"trim", "upper", "lower"}):
            continue
        # Skip already uniform fields before constructing any Python sets.
        # Evaluate every example, including the last rows of the last batch.
        series = pl.concat([b[i][c] for i, c in columns for b in batches])
        trim_needed = not series.equals(series.str.strip_chars())
        evidence = pl.concat([series, *(t[name] for t in targets)]) if has_target else series
        mixed = not evidence.equals(evidence.str.to_lowercase()) and not evidence.equals(evidence.str.to_uppercase())
        if not trim_needed and not mixed:
            continue
        originals = [_values(batches, *col) for col in columns]
        expected = _values([[t] for t in targets], 0, name) if has_target else set()

        def coverage(values):
            union = set().union(*values)
            matches = 0 if stack else sum(len(x & y) for i, x in enumerate(values) for y in values[:i])
            return matches, len(union & expected)

        initial = coverage(originals)
        options = []
        cases = (None, "upper", "lower") if mixed else (None,)
        for trim, case in product((False, True) if trim_needed else (False,), cases):
            if not trim and not case:
                continue
            values = [_fold(v, case, trim) for v in originals]
            overlap, hits = coverage(values)
            if overlap < initial[0] or (overlap == initial[0] and hits <= initial[1]):
                continue
            # Use one convention on both sides. A clean reference in the training
            # batch may be the one that arrives with spaces in the next batch.
            if case and all(_fold(before, None, trim) == after for before, after in zip(originals, values)):
                continue
            steps = [{"source": i, "op": "clean", "column": field, "trim": trim, "case": case}
                     for i, field in columns]
            priority = (int(case in tags) + int(trim and "trim" in tags), hits, overlap,
                        -int(bool(case)) - int(trim), -sum(a != b for a, b in zip(values, originals)),
                        -int(values[0] != originals[0]))
            options.append((priority, steps))
        if options:
            options.sort(key=lambda x: x[0], reverse=True)
            best.extend(options[0][1])
            tied = [plan for score, plan in options[1:] if score[:4] == options[0][0][:4]]
            alternate.extend(tied[0] if tied else options[0][1])
    return [best, alternate] if alternate != best else [best]


def _keys(batches, i):
    first = batches[0]
    ranked = []
    peers = [(j, col, dtype) for j, frame in enumerate(first) if j != i for col, dtype in frame.schema.items()]
    for key, dtype in first[i].schema.items():
        if not (dtype.is_integer() or dtype == pl.String):
            continue
        if not any(b[i][key].n_unique() < b[i].height for b in batches):
            continue
        candidates = [(j, c) for j, c, t in peers if t == dtype and
                      (c == key or (_looks_like_key(key) and _looks_like_key(c)))]
        candidates.sort(key=lambda pair: (pair[1] != key, pair[0]))
        values = _values(batches, i, key)
        for j, c in candidates[:4]:
            common = values & _values(batches, j, c)
            if common:
                ranked.append((int(c == key) + int(_looks_like_key(key)), len(common), key))
                break
    return [name for _, _, name in sorted(ranked, reverse=True)]


def _reductions(batches, tags):
    if "temporal" in tags or "stack" in tags:
        return [], False
    choices, clipped = [], False
    for i, frame in enumerate(batches[0][1:], 1):
        dates = [name for name, t in frame.schema.items() if t in (pl.Date, pl.Datetime)]
        if not dates or _point_in_time(batches[0][0], frame):
            # Global deduplication could erase the only version visible at a
            # past cutoff. Leave the complete history to the as-of join.
            continue
        keys = _keys(batches, i)
        if not keys:
            continue
        clipped |= len(dates) * len(keys) > 4
        choices.append([{"source": i, "op": "deduplicate", "key": k, "order": d}
                        for k, d in list(product(keys, dates))[:4]])
    if not choices:
        return [], clipped
    modes = [k for k in ("latest", "earliest") if k in tags] or ["latest", "earliest"]
    alternatives = list(product(*choices))
    # Also consider a mixed rule for multiple independent references.
    policies = sorted(product(modes, repeat=len(choices)), key=lambda p: len(set(p)))
    plans = [[dict(step, keep=mode) for step, mode in zip(steps, policy)]
             for steps in alternatives[:4] for policy in policies]
    return plans[:8], clipped or len(alternatives) > 4 or len(plans) > 8


def _describe(steps):
    messages, tags = [], []
    for step in steps:
        source, op = step["source"] + 1, step["op"]
        if op == "headers":
            tags.append(op)
            changes = ", ".join(f"«{old}» → «{new}»" for old, new in step["mapping"].items())
            text = f"Homologar encabezados de la fuente {source}. {changes}."
        elif op == "date":
            tags.append(op)
            pattern = step["format"]
            for token, label in (("%Y", "AAAA"), ("%m", "MM"), ("%d", "DD"),
                                 ("%H", "hh"), ("%M", "mm"), ("%S", "ss")):
                pattern = pattern.replace(token, label)
            text = f"Interpretar «{step['column']}» de la fuente {source} con el formato {pattern}."
        elif op == "clean":
            actions = []
            if step["trim"]:
                tags.append("trim")
                actions.append("quitar espacios de los extremos")
            if step["case"]:
                tags.append(step["case"])
                actions.append("convertir a mayúsculas" if step["case"] == "upper" else "convertir a minúsculas")
            text = f"En «{step['column']}» de la fuente {source}, " + " y ".join(actions) + "."
        else:
            tags.extend([op, step["keep"]])
            which = "más reciente" if step["keep"] == "latest" else "más antiguo"
            text = (f"Conservar el registro {which} por «{step['key']}» de la fuente {source} según "
                    f"«{step['order']}». Detener si hay empates.")
        messages.append(text)
    return messages, list(dict.fromkeys(tags))


def _support(frames, target, steps):
    # Score the reference chosen per key, not just the global set of values.
    # The subsequent join and final exact replay are still required.
    score = 0
    for step in steps:
        if step["op"] != "deduplicate":
            continue
        frame, key = frames[step["source"]], step["key"]
        fields = [k for k in frame.columns if k in target.columns and k != key and
                  frame.schema[k] == target.schema[k]]
        if not fields:
            continue
        if key in target.columns and frame.schema[key] == target.schema[key]:
            fields.insert(0, key)
        chosen = set(frame.select(fields).hash_rows(seed=41))
        score += sum(h in chosen for h in target.select(fields).hash_rows(seed=41))
    return score


def propose(examples, *, intent_tags=frozenset()):
    """Rank a bounded set of changes. The caller verifies final outputs exactly."""
    _require(isinstance(examples, (tuple, list)) and 1 <= len(examples) <= 4)
    _require(all(isinstance(pair, (tuple, list)) and len(pair) == 2 for pair in examples))
    batches, targets = zip(*examples)
    first = batches[0]
    _require(isinstance(first, (tuple, list)) and 1 <= len(first) <= 4)
    for frames, target in examples:
        _require(isinstance(frames, (tuple, list)) and len(frames) == len(first))
        for frame in [*frames, target]:
            _check(frame, learning=True)
            _require(frame.estimated_size() <= 16 << 20, "El ejemplo supera los 16 MiB.")
    schemas = [_schema(f) for f in first]
    _require(all([_schema(f) for f in frames] == schemas for frames in batches),
             "Usa las mismas columnas y tipos por posición de fuente en todos los ejemplos.")
    headers = _headers(first, targets[0])
    aligned = [_run(frames, headers) for frames in batches]
    dates = _dates(aligned, targets, intent_tags)
    typed = [_run(frames, dates) for frames in aligned]
    stack = ("stack" in intent_tags or (len(first) > 1 and
             all(set(f.columns) == set(typed[0][0].columns) for f in typed[0]) and
             any(t.height > b[0].height for b, t in zip(typed, targets))))
    cleans = _cleanings(typed, targets, intent_tags, stack)
    ranked, truncated = {}, False

    def add(steps, priority):
        if not steps:
            return
        key = json.dumps(steps, sort_keys=True)
        if key in ranked:
            return
        try:
            prepared = [_run(frames, steps) for frames in batches]
        except (ValueError, pl.exceptions.PolarsError):
            return
        messages, tags = _describe(steps)
        exact, supported = 0, 0
        for frames, target in zip(prepared, targets):
            supported += _support(frames, target, steps)
            for frame in frames:
                common = set(frame.columns) & set(target.columns)
                exact += sum(frame[k].equals(target[k]) for k in common)
        score = (len(intent_tags.intersection(tags)), supported, exact, priority, -len(steps))
        ranked[key] = (score, {"recipe": {"schemas": schemas, "steps": steps}, "steps": messages, "tags": tags})

    for index, clean in enumerate(cleans):
        prepared = headers + dates + clean
        add(prepared, 5 - index)
        if not stack and len(first) > 1:
            try:
                ready = [_run(frames, clean) for frames in typed]
                alternatives, clipped = _reductions(ready, intent_tags)
                truncated |= clipped
                for reduction in alternatives:
                    add(prepared + reduction, 8 - index)
            except (ValueError, pl.exceptions.PolarsError):
                pass
        if clean and dates:
            add(headers + clean, 3 - index)
    if dates and cleans[0]:
        add(headers + dates, 2)
    add(headers, 1)
    options = sorted(ranked.values(), key=lambda x: x[0], reverse=True)
    return {"candidates": [item for _, item in options[:6]], "truncated": truncated or len(options) > 6}
