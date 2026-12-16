"""Semantic 5. Reviewable recipes on top of point-in-time Dagflow histories."""
from __future__ import annotations

from collections import defaultdict
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .semantic_advisor import _brief, _metadata, _periods, _plain, _ref, _terms, exclusion_for_question
from .semantic_dataset import _key
from .semantic_embeddings import _NEGATED, _PRIVATE
from .semantic_impala import _quoted
from .semantic_objectives import is_outcome


class DerivedFeature(BaseModel):
    """Operands are exact output names of native histories. No expression language."""
    model_config = ConfigDict(extra="forbid", strict=True)
    operation: Literal["ratio", "difference", "relative_change", "mean"]
    left: str = Field(min_length=1, max_length=255)
    right: str = Field(min_length=1, max_length=255)
    output: str = Field(min_length=1, max_length=255)

    @model_validator(mode="after")
    def distinct_names(self):
        if len({_key(name) for name in (self.left, self.right, self.output)}) != 3:
            raise ValueError("Elige dos variables diferentes y un nombre de salida nuevo.")
        return self

    def formula(self):
        left, right = self.left, self.right
        return {
            "ratio": f"{left} / {right}",
            "difference": f"{left} − {right}",
            "relative_change": f"({left} − {right}) / abs({right})",
            "mean": f"({left} + {right}) / 2",
        }[self.operation]


def validate_derived(plan):
    if not plan.derived:
        return
    obs = plan.observations
    controls = {_key(x) for x in (obs.entity_column, obs.cutoff_column, obs.observed_through_column, obs.target_column)}
    native = {f.output: f.column for h in plan.histories for f in h.features}
    for h in plan.histories:
        controls.update((_key(h.entity_column), _key(h.available_at_column)))
    if len(native) + len(plan.derived) > 64:
        raise ValueError("El límite de 64 variables incluye los cálculos derivados y sus entradas.")
    used = controls | {_key(name) for name in native}
    for item in plan.derived:
        for name in (item.left, item.right):
            if name not in native or _key(name) in controls or _key(native[name]) in controls:
                raise ValueError("Un cálculo solo puede usar salidas de historiales del plan. Revisa sus entradas.")
            if (set(_plain(native[name]).split()) & _PRIVATE or is_outcome(native[name], {})
                    or exclusion_for_question(native[name], {}, obs.target_column, plan.question)):
                raise ValueError("La entrada de un cálculo parece un identificador, una fecha de control o una etiqueta.")
        if _key(item.output) in used:
            raise ValueError(f"El nombre «{item.output}» está reservado o repetido.")
        used.add(_key(item.output))


def _calculate(pl, item, left, right):
    # A missing input always stays missing. Never divide by zero and then impute.
    if item.operation == "difference":
        return left - right
    if item.operation == "mean":
        return left * 0.5 + right * 0.5
    denominator = pl.when(right != 0).then(right)
    if item.operation == "ratio":
        return left / denominator
    return (left - right) / denominator.abs()


def apply_features(frame, plan):
    """Return lazy output and aggregate-only diagnostics. No new joins or temporal lookups."""
    import polars as pl

    if not plan.derived:
        return frame, []
    validate_derived(plan)
    schema = frame.collect_schema()
    reserved = {_key(name) for name in schema}
    operands, expressions, metrics = {}, [], [pl.len().alias("rows")]
    for item in plan.derived:
        if _key(item.output) in reserved:
            raise ValueError(f"La columna «{item.output}» ya existe.")
        for name in (item.left, item.right):
            if name in operands:
                continue
            dtype = schema.get(name)
            if dtype is None or not (dtype.is_numeric() or dtype == pl.String):
                raise ValueError(f"«{name}» debe ser una variable numérica del historial.")
            column = pl.col(name)
            value = column.str.strip_chars() if dtype == pl.String else column
            operands[name] = value.cast(pl.Float64, strict=False)
            invalid = column.is_not_null() & ~operands[name].is_finite().fill_null(False)
            metrics.append(invalid.any().alias(f"invalid_{len(operands)}"))
            if dtype.is_integer():
                restored = operands[name].cast(dtype, strict=False)
                metrics.append(restored.ne_missing(column).any().alias(f"rounded_{len(operands)}"))
        expressions.append(_calculate(pl, item, operands[item.left], operands[item.right]).alias(item.output))

    result = frame.with_columns(expressions)
    target = plan.observations.target_column
    for i, item in enumerate(plan.derived):
        value = pl.col(item.output)
        metrics.extend([value.count().alias(f"count_{i}"), value.drop_nulls().n_unique().alias(f"distinct_{i}"),
                        value.is_finite().all().alias(f"finite_{i}")])
        if item.operation in ("ratio", "relative_change"):
            metrics.append((operands[item.right] == 0).sum().alias(f"zero_{i}"))
        if schema[target].is_numeric() or schema[target] == pl.Boolean:
            metrics.append(value.eq_missing(pl.col(target).cast(pl.Float64)).all().alias(f"copy_{i}"))

    stats = result.select(metrics).collect().row(0, named=True)
    approximate = set()
    for i, name in enumerate(operands, 1):
        if stats[f"invalid_{i}"]:
            raise ValueError(f"«{name}» contiene datos no numéricos o no finitos. Revisa el tipo de origen.")
        if schema[name].is_decimal() or stats.get(f"rounded_{i}"):
            approximate.add(name)
    rows, reports = stats["rows"], []
    for i, item in enumerate(plan.derived):
        if not stats[f"finite_{i}"]:
            raise ValueError(f"«{item.output}» genera valores no finitos. Ajusta la escala de las entradas.")
        count, distinct, zero = stats[f"count_{i}"], stats[f"distinct_{i}"], stats.get(f"zero_{i}", 0)
        warnings = []
        if zero:
            warnings.append(f"Denominador cero en {zero} observaciones. Se conservan como nulas.")
        if count < rows:
            warnings.append(f"Faltan valores en {rows - count} de {rows} observaciones.")
        if distinct == 1:
            warnings.append("La variable es constante entre los valores disponibles.")
        if {item.left, item.right} & approximate:
            warnings.append("El cálculo usa Float64. Verifica la precisión de los decimales o enteros grandes.")
        if rows and stats.get(f"copy_{i}"):
            warnings.append("Coincide con la etiqueta en todas las filas. Revisa una posible fuga.")
        reports.append({"output": item.output, "formula": item.formula(), "non_null": count, "nulls": rows - count,
                        "distinct": distinct, "constant": distinct == 1, "coverage": count / rows if rows else 0.0,
                        "warnings": warnings})
    return result, reports


def _identity(item):
    return item["execution_id"], item["node_key"]


def _windows(requests):
    # A forecasting horizon is distinct from a lookback. Only read periods
    # attached to requested variables, never the future horizon in the question.
    days = sorted({n for item in requests for n, when in _periods(_plain(item))
                   if when != "future" and 1 <= n <= 3650})
    if not days:
        return 30, 90
    if len(days) == 1:
        return (days[0], 90) if days[0] < 90 else (30, days[0])
    return days[0], days[-1]


def _candidates(question, source, route, selected, requested, target):
    """Use only metadata, explicit requests and columns grounded by the graph."""
    known = set(route["variables"]) | set(selected)
    for column, dtype in source["schema"].items():
        if column in (route["entity_column"], route["available_at_column"]) or (not requested and column not in known):
            continue
        meta = _metadata(source, column)
        names = [column, *meta.get("aliases", [])]
        terms = [_terms(_plain(name)) for name in names]
        if column not in known and not any(t and t <= requested for t in terms):
            continue
        if (is_outcome(column, meta) or exclusion_for_question(column, meta, target, question)
                or any(set(_plain(name).split()) & _PRIVATE for name in [*names, meta.get("description", "")])):
            continue
        numeric = dtype.startswith(("Int", "UInt", "Decimal", "Float"))
        # Published Query LZ outputs can be text even for DECIMAL. The history
        # builder validates every nonempty value before a numeric aggregation.
        check_text = dtype == "String" and bool(source.get("query_lz")) and not source.get("impala")
        if numeric or dtype in ("String", "Boolean"):
            yield {"column": column, "numeric": numeric or check_text, "check_text": check_text,
                   "route": route, "terms": terms,
                   "rank": selected.get(column, 100)}


def _window(item, operation, days):
    name = item["column"]
    return {"column": name, "operation": operation, "window_days": days,
            "output": f"{name}_{operation}_{days}d"}


def _recipe(proposal, inputs, title, reason, operation=None, output=None):
    """Create an additive patch. Reuse matching window outputs even after a rename."""
    current = {_identity(h): h for h in proposal["histories"]}
    reserved = {_key(name) for field, name in proposal["observations"].items() if field.endswith("_column")}
    reserved.update(_key(f["output"]) for h in current.values() for f in h["features"])
    additions, names = {}, []
    added = 0
    for item, feature in inputs:
        route = item["route"]
        ref = _identity(route)
        history = current.get(ref)
        controls = {key: route[key] for key in ("entity_column", "available_at_column")}
        if history and any(history[k] != v for k, v in controls.items()):
            return None
        reserved.update(_key(value) for value in controls.values())
        features = history["features"] if history else []
        same = next((f for f in features if all(f[k] == feature[k]
                     for k in ("column", "operation", "window_days"))), None)
        if same:
            feature = same
        elif len(feature["output"]) > 255 or _key(feature["output"]) in reserved:
            return None
        else:
            reserved.add(_key(feature["output"]))
            added += 1
        patch = additions.setdefault(ref, {**_ref(route), **controls, "features": []})
        patch["features"].append(feature)
        names.append(feature["output"])
    total = sum(len(h["features"]) for h in current.values()) + added + int(bool(operation))
    if len(set(current) | set(additions)) > 8 or total > 64:
        return None
    derived = []
    if operation:
        if len(output) > 255 or _key(output) in reserved:
            return None
        calc = DerivedFeature(operation=operation, left=names[0], right=names[1], output=output)
        derived.append(calc.model_dump())
        formula = f"{output} = {calc.formula()}"
        if any(item["check_text"] for item, _ in inputs):
            reason += " Query LZ publicó texto. Se verificará la conversión de cada valor a Float64."
    elif not added:
        return None
    else:
        feature = inputs[0][1]
        formula = f"{names[0]} = {feature['operation']}({feature['column']}, {feature['window_days']} d)"
    return {"title": title, "reason": reason, "formula": formula,
            "histories": list(additions.values()), "derived": derived}


def _remote_sql(source, route, item, short, long):
    """Single-cutoff preview with two independent fail-closed defaults.

    Names are allowlisted Impala identifiers, never fragments of a question
    or column descriptions. No execution or remote feature IDs are returned.
    """
    info = source["impala"]
    table = f"{_quoted(info['database'])}.{_quoted(info['table'])}"
    key, known = _quoted(route["entity_column"]), _quoted(route["available_at_column"])
    measure = _quoted(item["column"])
    sql = f"""WITH parametros AS (
  SELECT CAST(NULL AS TIMESTAMP) AS corte
), ventanas AS (
  SELECT h.{key} AS entidad, p.corte,
         AVG(CASE WHEN h.{known} > DATE_SUB(p.corte, {short})
                  THEN CAST(h.{measure} AS DOUBLE) END) AS media_{short}d,
         AVG(CAST(h.{measure} AS DOUBLE)) AS media_{long}d
  FROM {table} h CROSS JOIN parametros p
  WHERE 1 = 0
    AND h.{key} IS NOT NULL
    AND h.{known} > DATE_SUB(p.corte, {long})
    AND h.{known} <= p.corte
  GROUP BY h.{key}, p.corte
)
SELECT entidad, corte, media_{short}d, media_{long}d,
       CASE WHEN media_{long}d <> 0
            THEN (media_{short}d - media_{long}d) / ABS(media_{long}d) END AS cambio_relativo
FROM ventanas"""
    return {"database": info["database"], "table": info["table"], "sql": sql,
            "reason": f"Cambio de {measure} para un corte. En Query LZ, confirma la zona horaria, define el corte "
                      "y sustituye 1 = 0 por el filtro autorizado de partición."}


def suggest_features(question, sources, proposal):
    """Propose bounded, independently applicable recipes. No mutation of the draft."""
    suggestions, sql = [], []
    missing = list(proposal.get("missing", []))
    result = {"suggestions": suggestions, "missing": missing, "sql": sql}
    _, _, _, _, requests, ambiguous = _brief(question, [])
    if ambiguous or _NEGATED.search(_plain(question)):
        return result
    short, long = _windows(requests)
    requested = _terms(_plain(" ".join(requests)))
    routes = {_identity(r): r for r in proposal["graph"]["routes"]}
    obs = proposal.get("observations")
    target = obs["target_column"] if obs else ""
    for source in proposal.get("remote", []):
        route = routes.get(_identity(source))
        if not route or route["state"] != "remote" or len(route["chain"]) != 2 or not source.get("suggested"):
            continue
        schema = source["schema"]
        if (route["entity_column"] not in schema
                or not schema.get(route["available_at_column"], "").startswith("Date")):
            continue
        candidates = _candidates(question, source, route, {}, requested, target)
        metric = next((x for x in candidates if x["numeric"] and x["column"] in source["suggested"]), None)
        if metric:
            sql.append(_remote_sql(source, route, metric, short, long))
    if not obs:
        return result

    selected = {_identity(h): {f["column"]: i for i, f in enumerate(h["features"])}
                for h in proposal["histories"]}
    candidates = []
    for source in sources:
        ref = _identity(source)
        route = routes.get(ref)
        if not route or route["state"] != "direct" or ref[0] <= 0 or source.get("impala"):
            continue
        if (ref == _identity(obs) or (proposal.get("events") and ref == _identity(proposal["events"]))):
            continue
        candidates.extend(_candidates(question, source, route, selected.get(ref, {}), requested, target))

    # A business ratio needs unambiguous measures. A match on part of a
    # compound column name (for example "ingresos_al_portal") is insufficient.
    by_term = defaultdict(list)
    for item in candidates:
        if item["numeric"]:
            for term in {next(iter(t)) for t in item["terms"] if len(t) == 1}:
                by_term[term].append(item)
    pair_requests = [r for r in requests if {"deuda", "ingresos"} <= _terms(_plain(r))]
    left, right = "deuda", "ingresos"
    if pair_requests:
        start = next(w for w in _plain(pair_requests[0]).split() if {left, right} & _terms(w))
        if right in _terms(start):
            left, right = right, left
    if len(by_term[left]) == len(by_term[right]) == 1:
        numerator, denominator = by_term[left][0], by_term[right][0]
        if numerator is not denominator:
            ratio = _recipe(proposal, [(x, _window(x, "mean", short)) for x in (numerator, denominator)],
                            f"{left.capitalize()} sobre {right}", f"Compara medias de {short} días. Confirma moneda, "
                            "periodicidad y granularidad de ambas medidas.", "ratio", f"{left}_sobre_{right}_{short}d")
            if ratio:
                suggestions.append(ratio)
    elif pair_requests:
        for term in (left, right):
            if not by_term[term] and term not in missing:
                missing.append(term)
    for item in sorted(candidates, key=lambda x: x["rank"]):
        name = item["column"]
        if item["numeric"]:
            trend = _recipe(proposal, [(item, _window(item, "mean", d)) for d in (short, long)],
                            f"Cambio relativo de {name}", f"Compara la media de los últimos {short} días con "
                            f"los últimos {long} días. Ambas ventanas terminan en el corte y se solapan.",
                            "relative_change", f"{name}_cambio_{short}_{long}d")
            if trend:
                suggestions.append(trend)
            spread = _recipe(proposal, [(item, _window(item, op, long)) for op in ("max", "min")],
                             f"Amplitud de {name}", f"Resta el mínimo al máximo observado en los últimos {long} días "
                             "hasta el corte.", "difference", f"{name}_amplitud_{long}d")
            if spread:
                suggestions.append(spread)
        count = _recipe(proposal, [(item, _window(item, "count", long))], f"Frecuencia de registros de {name}",
                        f"Cuenta observaciones con valor durante los últimos {long} días hasta el corte. "
                        "Un historial sin filas queda nulo.")
        if count:
            suggestions.append(count)
        if len(suggestions) >= 12:
            del suggestions[12:]
            break
    return result
