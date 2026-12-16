"""Bounded, reviewable repairs for one ambiguous right-hand Nexo lookup.

Only a selected rule id may be replayed. Rules are recomputed from a
validated path and the actual frames. No row, row index, key value or
sample enters a proposal. Each candidate has to pass the real Nexo lookup,
including the downstream joins, before it can be offered or materialized.
"""
from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal, Inexact, localcontext
from hashlib import sha256
import json
import math
import re

import polars as pl

from . import nexo_engine as engine
from .paradox_scenarios import _days


_STALE = "La reparación ya no se puede reproducir. Revisa otra vez la relación."
_LIMIT = 2  # At most two measures, two time columns and three structural repairs.
_DATE = re.compile(r"(^|_)(fecha|dia|date|day|vigencia|actualizacion|effective|asof|as_of|known|"
                   r"modificacion|actualizado|updated|modified|ts|timestamp|disponible|available)(_|$)")
_NOT_MEASURE = re.compile(r"(^|_)(id|uid|codigo|cod|key|documento|nit|identificador|"
                          r"cta|cuenta|telefono|zip|postal|target|objetivo|etiqueta|label|flag|"
                          r"year|ano|mes|month|semana|week|hora|hour|periodo|period)(_|$)")
_MEASURE = re.compile(r"(^|_)(monto|importe|saldo|cantidad|valor|ventas|unidades|total|"
                      r"precio|ingreso|amount|balance|units|sales|price|cost|costo|qty|revenue)(_|$)")
_ERRORS = (ValueError, TypeError, ArithmeticError, pl.exceptions.PolarsError)


def _name(frame, proposed):
    name = proposed[:230]
    while name in frame.columns:
        name += "_"
    return name


def _constant(field, members, heads):
    """Require agreement including nulls. Preserve binary float distinctions."""
    values = field.gather(members)
    expected = field.gather(heads)
    if not values.equals(expected):
        return False
    if field.dtype.is_float():
        return values.to_numpy().tobytes() == expected.to_numpy().tobytes()
    return True


class _Groups:
    """Partition on original keys and the engine's inclusive Bogotá day.

    Null/blank keys and rows with no availability day are not joinable.
    They stay separate even from each other, so no missing id can become
    an artificial group. Nonparticipating rows count toward the input size.
    """

    def __init__(self, frame, keys, date):
        self.frame = frame
        self.keys = keys
        self.date = date
        self.days = _days(frame[date]) if date is not None else None
        parts = [engine._canonical(frame[c]).alias(f"k{i}") for i,c in enumerate(keys)]
        if self.days is not None:
            parts.append(self.days.alias("day"))
        group_keys = pl.DataFrame(parts)
        invalid = group_keys.select(pl.any_horizontal(pl.all().is_null())).to_series()
        self.ignored = int(invalid.sum())
        data = group_keys.with_row_index("_row").with_columns(
            pl.when(invalid).then(pl.col("_row")).alias("_isolated"))
        group = data.group_by([*group_keys.columns, "_isolated"], maintain_order=True).agg(pl.col("_row"))["_row"]
        self.first = group.list.first()
        self.lengths = group.list.len()
        self.members = group.explode()
        heads = self.first.repeat_by(self.lengths).explode()
        # Compare all group members with a representative, never a sample.
        self.changing = {v.name for v in frame if v.name not in keys and not _constant(v,self.members,heads)}
        self.common = [c for c in frame.columns if c not in self.changing or c == date]
        self.grain = keys + ([date] if date is not None else [])
        self.normalized = date in self.changing

    def projection(self):
        # A representative is safe only for columns proven identical in a group.
        output = self.frame.select(self.common)[self.first]
        if self.normalized:
            output = output.with_columns(self.days.gather(self.first).cast(pl.Date).alias(self.date))
        return output

    def partitions(self, field):
        values = field.gather(self.members).to_list()
        start = 0
        for size in self.lengths:
            end = start + size
            yield values[start:end]
            start = end


def _measure_names(groups, protected):
    from .nexo_semantics import entity_name

    candidates = []
    for i,(name,dtype) in enumerate(groups.frame.schema.items()):
        slug = engine._slug(name)
        if (name in groups.grain or name in protected or not dtype.is_numeric()
                or _NOT_MEASURE.search(slug) or _DATE.search(slug)
                or (engine._identifier(slug) or entity_name(name)) and not _MEASURE.search(slug)):
            continue
        col = groups.frame[name]
        if col.null_count() == len(col) or (dtype.is_float() and not col.is_finite().all()):
            continue
        candidates.append((not bool(_MEASURE.search(slug)), name not in groups.changing, i, name))
    return [row[-1] for row in sorted(candidates)[:_LIMIT]]


def _aggregate(groups, measure, mean):
    """Deterministic sums in input order. All-null groups remain null.

    Integer accumulation uses arbitrary precision. Decimal results must be
    exactly representable with at most 38 digits. Floating inputs use fsum,
    never a parallel partial reduction depending on worker scheduling.
    """
    source = groups.frame[measure]
    exact_mean = (mean and source.dtype.is_integer() and
                  max(abs(source.min()),abs(source.max())) >= 2**52)
    decimal = source.dtype.is_decimal() or exact_mean
    values = []
    with localcontext() as context:
        context.prec = 90
        context.traps[Inexact] = True
        for members in groups.partitions(source):
            present = [v for v in members if v is not None]
            if not present:
                values.append(None)
                continue
            total = math.fsum(present) if source.dtype.is_float() else sum(present)
            if decimal and mean:
                value = Decimal(total) / len(present)
            elif mean:
                value = total / len(present)
            else:
                value = total
            if isinstance(value,float) and not math.isfinite(value):
                return None
            values.append(value)
    if decimal:
        non_null = [v for v in values if v is not None]
        scale = max(0 if exact_mean else source.dtype.scale, max(-v.as_tuple().exponent for v in non_null))
        if scale > 38 or any(v and v.adjusted() + 1 + scale > 38 for v in non_null):
            return None
        dtype = pl.Decimal(38,scale)
    elif mean or source.dtype.is_float():
        dtype = pl.Float64
    else:
        if any(v is not None and not -(2**63) <= v < 2**63 for v in values):
            if any(v is not None and abs(v) >= 10**38 for v in values):
                return None
            dtype = pl.Decimal(38,0)
            values = [Decimal(v) if v is not None else None for v in values]
        else:
            dtype = pl.Int64
    return pl.Series(values,dtype=dtype)


def _timestamp(column):
    """Use the real instant when supplied. Avoid mixing zoned and local strings."""
    days = _days(column)
    if column.dtype == pl.Date or column.dtype.base_type() == pl.Datetime:
        return days, column.to_physical()
    if column.dtype != pl.String:
        return None
    text = column.str.strip_chars().str.replace("T"," ")
    with_zone = text.str.contains(r"([Zz]|[+-]\d{2}:?\d{2})$").fill_null(False)
    if with_zone.any():
        if not with_zone.all():
            return None
        ticks = text.str.to_datetime("%+",time_zone="UTC",time_unit="ns",strict=False)
    else:
        ts = pl.col("ts")
        ticks = pl.DataFrame({"ts":text}).select(pl.coalesce(
            *(ts.str.to_datetime(fmt, time_unit="ns", strict=False)
              for fmt in ("%Y-%m-%d %H:%M:%S%.f","%Y-%m-%d %H:%M","%Y-%m-%d")))).to_series()
    return days, ticks.to_physical()


def _latest(groups, name):
    stamp = _timestamp(groups.frame[name])
    if stamp is None:
        return None
    days, ticks = stamp
    if groups.date and (days > groups.days).any():
        return None
    selected = []
    position = 0
    for values in groups.partitions(ticks):
        if len(values) > 1:
            if None in values:
                return None
            latest = max(values)
            if values.count(latest) != 1:
                return None
            index = values.index(latest)
        else:
            index = 0
        selected.append(groups.members[position+index])
        position += len(values)
    return groups.frame[pl.Series(selected,dtype=pl.UInt32)]


@dataclass
class _Candidate:
    kind: str
    frame: pl.DataFrame
    title: str
    description: str
    warnings: list[str]
    measure: str | None = None
    order_by: str | None = None
    result_column: str | None = None


def _variants(groups, protected, cutoff):
    original = groups.frame
    if not groups.changing:
        yield _Candidate("deduplicate",original[groups.first],
                         "Quitar copias idénticas",
                         "Conserva una fila por grupo solo cuando coinciden todas sus columnas.",
                         ["Confirma que las copias son duplicados y no eventos distintos con valores iguales."])
    date_fields = [c for c,dtype in original.schema.items() if c not in groups.grain and (
        dtype.base_type() in (pl.Date,pl.Datetime) or dtype == pl.String and _DATE.search(engine._slug(c)))]
    if cutoff and not groups.date and date_fields:
        # A global latest or aggregation could import future values into early
        # cutoffs. Require an explicit availability column for such histories.
        return
    for date in (([groups.date] if groups.date else []) + date_fields)[:_LIMIT]:
        try:
            latest = _latest(groups,date)
        except _ERRORS:
            continue
        if latest is not None:
            yield _Candidate("latest",latest,f"Último registro por {date}",
                             "Elige la fecha máxima de cada grupo. Cada máximo es único.",
                             ["Se descartan registros anteriores del mismo grupo. Verifica el significado de la fecha."],
                             order_by=date)
    common = groups.projection()
    if groups.changing and set(groups.common) - set(groups.grain):
        yield _Candidate("consensus",common,"Conservar los atributos coincidentes",
                         "Mantiene las llaves y las columnas que coinciden en cada grupo, incluidos los nulos.",
                         ["Los atributos con discrepancias se excluyen de toda la tabla."])
    count = _name(original,"nexo_count")
    yield _Candidate("count",common.with_columns(groups.lengths.alias(count)),
                     "Contar filas",f"Añade el número de filas de cada grupo en {count}.",
                     ["Cuenta todas las filas del grupo, incluidas las copias y los registros con medidas nulas."],
                     result_column=count)
    for measure in _measure_names(groups,protected):
        for kind, label in (("sum","Sumar"),("mean","Promediar")):
            try:
                result = _aggregate(groups,measure,kind=="mean")
            except _ERRORS:
                continue
            if result is None:
                continue
            name = _name(original,f"nexo_{kind}_{measure}")
            warnings = ["Se omiten valores nulos. Un grupo sin valores queda nulo. Se incluyen copias repetidas."]
            if result.dtype == pl.Float64:
                warnings.append("El resultado usa precisión de punto flotante de 64 bits.")
            if kind == "sum":
                warnings.append("Comprueba que los importes se puedan sumar dentro del grupo.")
            yield _Candidate(kind,common.with_columns(result.alias(name)),f"{label} {measure}",
                             f"Calcula {'la suma' if kind == 'sum' else 'el promedio'} por grupo en {name}.",
                             warnings,measure=measure,result_column=name)



def _option(groups, candidate, path, index):
    frame = candidate.frame
    changed_day = groups.normalized and candidate.kind not in ("latest","deduplicate")
    rule = {"kind":candidate.kind, "table":index, "group_by":groups.grain,
            "measure":candidate.measure, "order_by":candidate.order_by,
            "result_column":candidate.result_column, "normalized_day":changed_day,
            "columns":frame.columns, "lost_columns":[c for c in groups.frame.columns if c not in frame.columns]}
    # Bind the recipe, not the lot. Reuse is allowed when names, semantics,
    # projection and output types remain identical, even if the counts change.
    evidence = ["nexo-repair-1", path["id"], rule, [str(dtype) for dtype in frame.dtypes]]
    key = sha256(json.dumps(evidence,ensure_ascii=False,sort_keys=True).encode()).hexdigest()[:24]
    warnings = list(candidate.warnings)
    if rule["lost_columns"]:
        count = len(rule["lost_columns"])
        warnings.append("Se excluye una columna. Revísala antes de fijar la versión." if count == 1 else
                        f"Se excluyen {count} columnas. Revisa la lista antes de fijar la versión.")
    if groups.ignored:
        warnings.append("Una fila sin llave o fecha válida queda fuera del cruce." if groups.ignored == 1 else
                        f"Se conservan aparte {groups.ignored} filas sin llave o fecha válida. No participan en el cruce.")
    if changed_day:
        warnings.append("La disponibilidad se expresa como día de Bogotá. Se pierde la hora original.")
    if not groups.date:
        warnings.append("Se supone que la tabla es estática. Comprueba la disponibilidad de los datos.")
    grouping = " y día de disponibilidad en Bogotá" if groups.date else ""
    return {**rule, "id":key, "title":candidate.title,
            "description":f"{candidate.description} Agrupa por llave{grouping}.",
            "warnings":warnings, "before_rows":groups.frame.height, "after_rows":frame.height}


def _verified(frames, route, dates, selected=None):
    path = engine.remeasure(frames,route,dates=dates)
    steps = path["steps"]
    bad = [i for i,step in enumerate(steps) if step["right_duplicates"]]
    if len(bad) != 1 or not steps[bad[0]]["evaluated"]:
        return
    pos = bad[0]
    edge = steps[pos]
    index = edge["right"]
    dates = dates if dates is not None else [None] * len(frames)
    protected = set(steps[pos+1]["left_on"]) if pos+1 < len(steps) else set()
    groups = _Groups(frames[index],edge["right_on"],dates[index])
    for candidate in _variants(groups,protected,dates[0]):
        if candidate.frame.width > 64 or candidate.frame.estimated_size() > 64 << 20:
            continue
        option = _option(groups,candidate,path,index)
        if selected is not None and option["id"] != selected:
            continue
        updated = list(frames)
        updated[index] = candidate.frame
        try:
            verified = engine.remeasure(updated,path,dates=dates)
            if not verified["safe"] or verified["steps"][pos]["matched"] != edge["matched"]:
                continue
            output = engine.apply(updated,verified,dates=dates)
            if (output.estimated_size() > 128 << 20 or output.height != frames[0].height
                    or not output.select(frames[0].columns).equals(frames[0])):
                continue
            del output
        except _ERRORS:
            continue
        option.update(matched=verified["matched"],coverage=verified["coverage"])
        yield option, updated, verified


def propose(frames, route, dates=None):
    """Return at most nine aggregate-only alternatives, each fully replayed."""
    try:
        return [option for option, _, _ in _verified(frames,route,dates)]
    except _ERRORS:
        raise ValueError("No se pudo verificar la relación. Revisa sus llaves, fechas y columnas.") from None


def replay(frames, route, dates, option_id):
    """Rebuild the selected rule on fresh data and return its verified path."""
    if isinstance(option_id,str) and re.fullmatch(r"[a-f0-9]{24}",option_id):
        try:
            result = next(_verified(frames,route,dates,option_id),None)
            if result is not None:
                return result
        except _ERRORS:
            pass
    raise ValueError(_STALE)



_INTENTS = {
    "sum": r"sum|sums|summed|suma|sumar|sumando|sumados?|sumadas?|sumatoria|totalizar|totalizado",
    "mean": r"media|promedio|promediar|promediando|average|averaged|mean|avg",
    "count": (r"contar|cuantos|cuantas|conteo|recuento|count|counting|number of|how many|"
              r"(?:numero|cantidad|total) de (?:eventos|registros|compras|filas|movimientos|transacciones|pagos|pedidos)|"
              r"(?:total|count) (?:events|transactions|rows|records|orders|payments)"),
    "latest": (r"ultimos?|ultimas?|mas reciente|mas recientes|mas nuevo|mas nueva|"
               r"ultimo registro|latest|newest|most recent|last"),
    "deduplicate": (r"deduplicar|desduplicar|dedup|deduplicate|deduplication|"
                    r"(?:eliminar?|retirar?|quitar?|borrar?|drop|remove)(?: los| las| exact)? "
                    r"(?:duplicados|copias|duplicates)|copias identicas|duplicados exactos|exact duplicates"),
    "consensus": (r"consenso|consensus|coincidentes|invariantes|atributos comunes|common attributes|"
                  r"constant (?:values|columns)|columnas constantes|valores coincidentes"),
}
_ALIASES = (
    set("monto montos importe importes amount amounts valor valores money dinero".split()),
    set("unidades cantidad quantities quantity units qty".split()),
    set("precios precio prices price".split()), set("costo costes costos coste cost costs".split()),
    set("ingreso ingresos revenue income".split()), set("ventas venta sales sale".split()),
    set("saldo saldos balance balances".split()),
)


def rank(options, intent):
    """Promote one unambiguous match only. Do not modify or approve any rule."""
    ordered = list(options)
    text = engine._slug(intent or "").replace("_"," ")
    if not ordered or not text:
        return ordered, []
    kinds = [kind for kind,pattern in _INTENTS.items() if re.search(r"\b(?:"+pattern+r")\b",text)]
    if not kinds and re.search(r"\b(?:total|totales)\b",text):
        kinds = ["sum"]
    if not kinds:
        return ordered, []
    if len(kinds) != 1 or re.search(r"\b(?:no|nunca|evita|evitar|not|never|avoid|without|sin|o|or|versus)\b",text):
        return ordered, ["El objetivo tiene varias interpretaciones. Compara las reglas antes de elegir."]
    kind = kinds[0]
    candidates = [(i,option) for i,option in enumerate(ordered) if option["kind"] == kind]
    if not candidates:
        return ordered, ["Ninguna reparación verificada satisface la operación solicitada."]
    if kind in ("sum","mean","latest"):
        tokens = set(text.split())
        families = [group for group in _ALIASES if group & tokens] if kind != "latest" else []
        if len(families) > 1:
            return ordered, ["Se mencionan varias medidas. Elige qué columna debe transformarse."]
        fields = [(i,set(engine._slug(o.get("measure") or o.get("order_by") or "").split("_")))
                  for i,o in candidates]
        named = [i for i,words in fields if words <= tokens]
        if not named and families:
            named = [i for i,words in fields if words & families[0]]
        if named or families:
            candidates = [entry for entry in candidates if entry[0] in named]
        elif kind != "latest":
            # Never replace an explicitly requested but absent column with
            # the only available numeric measure. An unqualified "sum by
            # customer" can still rank the sole eligible measure.
            tail = re.split(r"\b(?:"+_INTENTS[kind]+r"|total|totales)\b",text,maxsplit=1)[-1]
            wanted = re.split(r"\b(?:por|by|per|para|for|over|across)\b",tail,maxsplit=1)[0]
            if set(wanted.split()) - {"de","del","la","los","las","el","un","una","of","the","all","each"}:
                candidates = []
    if len(candidates) != 1:
        return ordered, ["No hay una única columna compatible con la intención. Revisa las alternativas."]
    i, chosen = candidates[0]
    ordered.insert(0,ordered.pop(i))
    return ordered, [f"Por tu objetivo se muestra primero «{chosen['title']}». Confirma la regla y revisa las pérdidas."]
