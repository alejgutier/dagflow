"""Pure Nexo discovery and replay over approved, in-memory publications.

The first frame defines the grain and row order. Sketches shortlist candidates,
but every reported match is evaluated over the entire publication. Neither
sketches, key values nor row indices leave this module in a report. Multiplicity
is measured with counts, not a Cartesian expansion. At replay time all keys
and cardinalities are checked again against the actual input frames.

Dates denote inclusive Bogotá calendar days. All hops use the original base
cutoff, even when a static table lies in the middle. Uniqueness is required
over the right key (plus the availability day when temporal). A route is a
simple path, adding all columns at each hop as t{one_based_table}__{column}.
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from hashlib import sha256
from itertools import combinations
import json
import re
import unicodedata

import polars as pl

from .paradox_scenarios import _days


_SKETCH = 128
_MAX_ROUTES = 80
_MAX_HOPS = 9
_MAX_KEY_BYTES = 512
_MAX_OUTPUT_BYTES = 128 << 20
_INVALID = "El camino elegido ya no corresponde a estas publicaciones. Repite el análisis."
_NO_MATCH = "La llave no tiene coincidencias utilizables en este corte."
_ID = re.compile(r"(^|_)(id|uid|key|cod|codigo|llave|identificador|identificacion|documento|nit|sku|rut|uuid|dni|cedula|correo|email|cuenta|cliente|customer|user|usuario|producto|product)(_|$)")
_MEASURE = re.compile(r"(^|_)(target|label|flag|etiqueta|objetivo|monto|saldo|importe|total|precio|valor|amount|pago|score|puntaje|qty|cantidad|pesos?|fecha|date|hora|mes|year|ano)(_|$)")


# Free-text labels can accidentally cover entire domains of short codes.
# They are never identity evidence unless a user deliberately selects them.
_DESCRIPTIVE = re.compile(
    r"(^|_)(nombres?|apellidos?|name|firstname|lastname|surname|descripcion|description|"
    r"comentarios?|comments?|observaciones|notas?|notes?|direccion|address|razon_social)(_|$)"
)


def _slug(name):
    words = re.sub(r"([a-z])([A-Z])", r"\1_\2", name)
    plain = "".join(x for x in unicodedata.normalize("NFKD", words.casefold())
                    if not unicodedata.combining(x))
    return re.sub(r"[^a-z0-9]+", "_", plain).strip("_")


def _identifier(name):
    return bool(_ID.search(name) or name.endswith("_pk") or name.endswith("_fk"))


def _require(condition, error=_INVALID):
    if not condition:
        raise ValueError(error)


def _valid_name(name):
    return (isinstance(name, str) and bool(name.strip()) and len(name) <= 255
            and "\x00" not in name and name != "*" and not (name.startswith("^") and name.endswith("$")))


def _key_type(dtype):
    return dtype.is_integer() or dtype.base_type() in (pl.String, pl.Enum, pl.Categorical, pl.Null)


def _canonical(column):
    # Integer-to-text is injective. Text-to-integer would collapse e.g. 001
    # into 1. Non-blank text is deliberately compared byte for byte.
    result = column.cast(pl.String)
    if not column.dtype.is_integer():
        result = result.set(result.str.contains(r"^\s*$").fill_null(False), None)
    return result


def _check_keys(frame, names, date):
    _require(isinstance(names, (list, tuple)) and len(names) <= 3
             and all(_valid_name(c) and c in frame.columns and c != date for c in names)
             and len(set(names)) == len(names),
             "Elige hasta tres columnas de llave distintas de la fecha en cada tabla.")
    _require(all(_key_type(frame.schema[c]) for c in names),
             "Las llaves deben ser enteros o texto. Evita decimales, fechas y valores lógicos.")
    for name in names:
        field = frame[name]
        if not field.dtype.is_integer():
            _require((field.cast(pl.String).str.len_bytes().max() or 0) <= _MAX_KEY_BYTES,
                     "Cada valor de una llave de texto admite hasta 512 bytes.")


def _inputs(frames, dates, keys=None, *, used=None):
    _require(isinstance(frames, (list, tuple)) and 2 <= len(frames) <= 10,
             "Elige de dos a diez publicaciones.")
    n = len(frames)
    dates = [None] * n if dates is None else dates
    keys = [[] for _ in frames] if keys is None else keys
    _require(isinstance(dates, (list, tuple)) and len(dates) == n and
             isinstance(keys, (list, tuple)) and len(keys) == n,
             "Indica las fechas y llaves de cada publicación en el mismo orden.")
    _require(dates[0] is not None or all(d is None for d in dates),
             "Indica una fecha de corte en la tabla base para usar fechas de disponibilidad.")
    days = []
    for i, (frame, date, names) in enumerate(zip(frames, dates, keys)):
        if used is not None and i not in used:
            days.append(None)
            continue
        _require(isinstance(frame, pl.DataFrame) and 1 <= frame.height <= 100_000
                 and 1 <= frame.width <= 64 and frame.estimated_size() <= 64 << 20,
                 "Cada publicación admite de 1 a 100.000 filas, hasta 64 columnas y 64 MiB.")
        _require(all(_valid_name(name) and not dtype.is_nested() and dtype not in (pl.Binary, pl.Object)
                     for name, dtype in frame.schema.items()),
                 "Usa columnas escalares con nombres explícitos y sin comodines.")
        _require(date is None or (_valid_name(date) and date in frame.columns),
                 "Revisa las fechas de corte y disponibilidad de las publicaciones.")
        _check_keys(frame, names, date)
        days.append(None if date is None else _days(frame[date]))
    return list(dates), keys, days


@dataclass(frozen=True)
class _Profile:
    name: str
    slug: str
    identifier: bool
    distinct: int
    valid: int
    sketch: frozenset
    ceiling: int


def _profile(series):
    distinct = series.drop_nulls().unique()
    # Hash samples rank candidates only. A collision can never establish a match.
    smallest = frozenset(distinct.hash(seed=9413).bottom_k(_SKETCH).to_list())
    upper = max(smallest) if len(distinct) > _SKETCH else 2**64 - 1
    slug = _slug(series.name)
    return _Profile(series.name, slug, _identifier(slug), len(distinct),
                    len(series) - series.null_count(), smallest, upper)


def _propose(a, b):
    # Compare bottom-k sketches over their shared hash range, so that a
    # small dimension fully contained in a large table is not penalized.
    cap = min(a.ceiling, b.ceiling)
    overlap = len(a.sketch & b.sketch)
    if not a.distinct or not b.distinct or (not overlap and max(a.distinct,b.distinct) <= _SKETCH):
        return 0.0
    size = min(sum(v <= cap for v in s.sketch) for s in (a, b))
    same = a.slug == b.slug
    uniqueness = max(a.distinct / a.valid, b.distinct / b.valid)
    # A small publication may share no sampled hashes with a much larger
    # dimension even when every key exists. Keep a lower-priority candidate
    # for a full check instead of disqualifying that relationship.
    support = overlap / size if size else 0.0
    return (0.57 * support + 0.19 * uniqueness + 0.14 * same +
            0.05 * (a.identifier + b.identifier))


def _candidates(left, right, keys_l, keys_r):
    """Two lists of ordered explicit keys override discovery for their pair."""
    if keys_l and keys_r:
        return [(tuple(keys_l), tuple(keys_r))] if len(keys_l) == len(keys_r) else []
    scored = sorted(((score, a.name, b.name) for a in left.values() for b in right.values()
                     if (score := _propose(a, b))), key=lambda item: (-item[0], item[1], item[2]))
    if not scored:
        return []
    size = len(keys_l or keys_r)
    proposals = []
    if size <= 1:
        proposals.extend((score, (a,), (b,)) for score, a, b in scored)
    # For inferred composites require the smaller subsets to exhibit
    # repetition. A redundant unique id with an unrelated matching measure
    # is not useful evidence of a finer grain.
    for width in ((size,) if size > 1 else (2, 3) if not size else ()):
        options = scored
        if size > 1:
            # Keep the best few alignments of each component of a forced key.
            options = [item for key in (keys_l or keys_r)
                       for item in [t for t in scored if t[1 if keys_l else 2] == key][:4]]
        else:
            options = [t for t in scored if left[t[1]].valid > left[t[1]].distinct
                       or right[t[2]].valid > right[t[2]].distinct][:8]
        for group in combinations(options, width):
            if len({g[1] for g in group}) != width or len({g[2] for g in group}) != width:
                continue
            if keys_l:
                group = sorted(group, key=lambda t: keys_l.index(t[1]))
            elif keys_r:
                group = sorted(group, key=lambda t: keys_r.index(t[2]))
            else:
                group = sorted(group, key=lambda t: t[1])
            proposals.append((sum(t[0] for t in group)/width,
                              tuple(t[1] for t in group), tuple(t[2] for t in group)))
    # Give each explored key width a chance before filling the remaining slots.
    proposals.sort(key=lambda p: (-p[0], p[1], p[2]))
    selected = []
    for width in (1, 2, 3):
        item = next((p for p in proposals if len(p[1]) == width), None)
        if item:
            selected.append(item)
    covered = set(selected)
    selected.extend(p for p in proposals if p not in covered)
    return [(a, b) for _, a, b in selected]


@dataclass
class _Link:
    edge: dict
    offsets: pl.Series


def _lookup(left, right, cutoff, available):
    """Index at most one right row per key and measure all true multiplicities.

    The nullable result is a vector the length of the left table, even for an
    unsafe many-to-many join. This bounds work for e.g. 100k × 100k equal ids.
    """
    names = left.columns
    right = right.with_row_index("_slot")
    if available is not None:
        right = right.with_columns(available.alias("_available"))
    right = right.drop_nulls()
    group = [*names, "_available"] if available is not None else names
    index = right.group_by(group).agg(pl.col("_slot").first(), pl.len().alias("_count"))
    duplicates = right.height - index.height
    if available is not None and cutoff is not None:
        ordered = left.with_row_index("_pos").with_columns(cutoff.alias("_cutoff")).sort("_cutoff")
        # Input is sorted by day across every key. A missing cutoff never
        # acquires a right row. A duplicate at any day blocks the whole edge.
        matched = ordered.join_asof(index.sort("_available"), left_on="_cutoff", right_on="_available",
                                    by=names, strategy="backward", check_sortedness=False).sort("_pos")
    else:
        if available is not None:
            # Static bridge before a dated table: only key coverage can be
            # stated for the pair. Routed coverage is measured anew below.
            index = index.group_by(names).agg(pl.col("_slot").first(), pl.col("_count").max())
        matched = left.join(index, on=names, how="left", maintain_order="left")
    extra = int(matched["_count"].cast(pl.Int64).sum()) - (left.height - matched["_slot"].null_count())
    return matched["_slot"], right.height, duplicates, extra


class _Analysis:
    def __init__(self, frames, dates, keys=None, *, used=None):
        self.frames = frames
        self.dates, self.keys, self.days = _inputs(frames, dates, keys, used=used)
        self.cache = {}
        self.pruned = False
        self.low_information = False

    def _column(self, i, name):
        key = (i, name)
        if key not in self.cache:
            if len(self.cache) >= 12:
                self.cache.pop(next(iter(self.cache)))
            self.cache[key] = _canonical(self.frames[i][name])
        return self.cache[key]

    def _project(self, i, names, source=None):
        columns = []
        for pos, name in enumerate(names):
            field = self._column(i, name)
            if source is not None:
                field = field.gather(source)
            columns.append(field.alias(f"k{pos}"))
        return pl.DataFrame(columns)

    def _profiles(self, i, limit):
        frame = self.frames[i]
        if self.keys[i]:
            names = self.keys[i]
        else:
            names = [name for name, dtype in frame.schema.items()
                     if name != self.dates[i] and _key_type(dtype) and not _MEASURE.search(_slug(name))
                     and not _DESCRIPTIVE.search(_slug(name))]
            names.sort(key=lambda k: (not _identifier(_slug(k)), frame.columns.index(k)))
            if len(names) > limit:
                self.pruned = True
                names = names[:limit]
        profiles = {}
        for name in names:
            series = self._column(i, name)
            if not self.keys[i] and (series.str.len_bytes().max() or 0) > _MAX_KEY_BYTES:
                self.pruned = True
                continue
            info = _profile(series)
            if self.keys[i] or info.distinct > 1 or ((_identifier(info.slug) or frame.height == 1) and info.distinct):
                profiles[name] = info
        return profiles

    def measure(self, i, j, left_on, right_on, prior=None, cached=None):
        left = self._project(i, left_on, prior)
        cutoff = self.days[0] if i == 0 or prior is not None else None
        available = self.days[j]
        if cached is not None and available is None and not cached.edge["right_duplicates"]:
            # A static unique lookup is a function. Composing the nullable
            # indices gives exactly the same result as a second left join.
            offsets = cached.offsets.gather(prior)
            right_nulls = cached.edge["right_nulls"]
            missing_dates = dr = extra = 0
        else:
            right = self._project(j, right_on)
            offsets, valid_right, dr, extra = _lookup(left, right, cutoff, available)
            complete = right.drop_nulls().height if available is not None else valid_right
            right_nulls = right.height - complete
            missing_dates = complete - valid_right
        valid = left.drop_nulls()
        distinct = valid.n_unique()
        dl = valid.height - distinct
        matched = left.height - offsets.null_count()
        coverage = matched / left.height
        common_names = sum(_slug(a) == _slug(b) for a,b in zip(left_on, right_on)) / len(left_on)
        ids = sum(_identifier(_slug(x)) for x in (*left_on, *right_on)) / (2 * len(left_on))
        weak = (distinct <= 1 or (distinct <= 2 and not ids) or
                any(_MEASURE.search(_slug(name)) for name in (*left_on, *right_on)))
        self.low_information |= weak
        # Score is a review order, never an inferred probability of identity.
        # Prefer high coverage, unique right keys and informative identifiers.
        score = (0.68 * coverage + 0.13 * (dr == 0) + 0.10 * common_names +
                 0.09 * ids - 0.04 * (len(left_on)-1) - 0.15 * weak)
        reason = None
        if dr:
            reason = ("Hay varias filas para la misma llave y día de disponibilidad. Resuelve los empates."
                      if available is not None else
                      "La llave de destino se repite. Agrega por llave o prueba una llave compuesta.")
        elif not matched:
            reason = _NO_MATCH
        edge = {"left":i, "right":j, "left_on":list(left_on), "right_on":list(right_on),
                "cardinality":("N:M" if dr else "N:1") if dl else ("1:N" if dr else "1:1"),
                "left_nulls":left.height - valid.height, "right_nulls":right_nulls,
                "right_missing_dates":missing_dates,
                "left_duplicates":dl, "right_duplicates":dr,
                "matched":matched, "coverage":coverage, "expanded":extra, "joined_rows":left.height + extra,
                "safe":reason is None, "reason":reason, "temporal":available is not None,
                "potential":available is not None and cutoff is None, "evaluated":True,
                "score":round(min(1.0, max(0.0,score)), 6)}
        return _Link(edge, offsets)

    def follow(self, link, prior):
        if prior is None:
            return link
        edge = link.edge
        return self.measure(edge["left"], edge["right"], edge["left_on"], edge["right_on"], prior,link)

    def candidates(self):
        n = len(self.frames)
        total = sum(frame.height for frame in self.frames)
        # Bound sketches, full pair scans and row vectors separately.
        profiles = [self._profiles(i, min(32, 8_000_000 // total)) for i in range(n)]
        budget = min(6, max(3, 3_000_000 // (total * (n-1))))
        links = []
        for i, j in combinations(range(n), 2):
            a, b = self.keys[i], self.keys[j]
            pairs = _candidates(profiles[i], profiles[j], a, b)
            if len(pairs) > budget:
                self.pruned = True
            for x, y in pairs[:budget]:
                direct = self.measure(i,j,x,y)
                if direct.edge["matched"] or (a and b) or direct.edge["temporal"]:
                    links.append(direct)
                if i != 0:
                    reverse = self.measure(j,i,y,x)
                    if reverse.edge["matched"] or (a and b) or reverse.edge["temporal"]:
                        links.append(reverse)
        return links


def _path_id(steps, dates):
    definition = [dates[0], [[edge["left"], edge["right"], edge["left_on"], edge["right_on"],
                              dates[edge["right"]]] for edge in steps]]
    return sha256(json.dumps(definition, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()[:24]


def _alias(idx, name):
    return f"t{idx+1}__{name}"


def _path_order(path):
    return (not path["safe"], -path["score"], -path["coverage"], len(path["steps"]), path["id"])


def _path(analysis, steps, offsets):
    base = analysis.frames[0]
    matched = base.height - offsets.null_count()
    coverage = matched / base.height
    reasons = list(dict.fromkeys(s["reason"] for s in steps if s["reason"]))
    if not matched and _NO_MATCH not in reasons:
        reasons.append(_NO_MATCH)
    aliases = [_alias(s["right"], c) for s in steps for c in analysis.frames[s["right"]].columns]
    if set(aliases).intersection(base.columns):
        reasons.append("La tabla base contiene un nombre reservado para columnas del destino.")
    if any(len(alias) > 255 for alias in aliases):
        reasons.append("Acorta los nombres del destino para que con el prefijo quepan en 255 caracteres.")
    quality = sum(s["score"] for s in steps) / len(steps)
    score = max(0.0, 0.50 * coverage + 0.50 * quality - 0.035 * (len(steps)-1))
    return {"id":_path_id(steps,analysis.dates), "steps":steps, "target":steps[-1]["right"],
            "matched":matched, "coverage":coverage, "score":round(score, 6),
            "safe":not reasons, "reasons":reasons}


def _routes(analysis, links):
    """Breadth-first search with a small beam per destination and no cycles."""
    adjacent = defaultdict(list)
    for link in links:
        adjacent[link.edge["left"]].append(link)
    for choices in adjacent.values():
        choices.sort(key=lambda x:(not x.edge["safe"], -x.edge["score"]))
    frontier = [([], None)]
    paths = []
    # Cap intermediate vectors and as-of lookups for densely connected graphs.
    cap = min(280, max(84, 12_000_000 // analysis.frames[0].height))
    for _ in range(_MAX_HOPS):
        next_level = defaultdict(list)
        for steps, prior in frontier:
            visited = {0, *(s["right"] for s in steps)}
            last = steps[-1]["right"] if steps else 0
            for link in adjacent[last]:
                if link.edge["right"] in visited:
                    continue
                if len(paths) >= cap:
                    analysis.pruned = True
                    break
                hop = analysis.follow(link, prior)
                row = _path(analysis, [*steps,hop.edge], hop.offsets)
                paths.append(row)
                if row["safe"]:
                    next_level[row["target"]].append((row,hop.offsets))
        frontier = []
        for options in next_level.values():
            options.sort(key=lambda pair:_path_order(pair[0]))
            if len(options) > 3:
                analysis.pruned = True
            frontier.extend((row["steps"], pos) for row, pos in options[:3])
        if not frontier:
            break
    if len(paths) > _MAX_ROUTES:
        analysis.pruned = True
    ranked = sorted(paths, key=_path_order)
    # Surface at least one path for each reachable destination on dense graphs.
    winners = {}
    for row in ranked:
        winners.setdefault(row["target"],row)
    chosen = {p["id"] for p in winners.values()}
    for row in ranked:
        if len(chosen) == _MAX_ROUTES:
            break
        chosen.add(row["id"])
    return [r for r in ranked if r["id"] in chosen]


def discover(frames, *, dates=None, keys=None):
    """Profile directed edges and rank non-cyclic paths from frame 0.

    Explicit keys are positional (up to three columns). Empty lists enable
    discovery per table. Left coverage and duplicates exclude null or blank
    keys. 'expanded' counts excess rows of the left join. For dated destinations
    on intermediate edges 'potential' marks key-only coverage. Their actual
    path coverage always uses the original base day.
    """
    analysis = _Analysis(frames, dates, keys)
    links = analysis.candidates()
    routes = _routes(analysis, links)
    notes = ["La primera tabla fija la granularidad. Una ruta segura conserva sus filas y su orden. "
             "Comprueba que las llaves representan la misma entidad antes de aprobar el cruce.",
             "La puntuación ordena propuestas por cobertura, unicidad y nombres. Las coincidencias se verifican "
             "en todas las filas. Se excluyen llaves nulas o en blanco y se conservan los ceros iniciales."]
    if any(_DESCRIPTIVE.search(_slug(col)) for frame in frames for col in frame.columns):
        notes.append("Nombres y textos descriptivos requieren selección manual. Verifica la identidad "
                     "con un identificador independiente antes de usar esos campos.")
    if analysis.dates[0]:
        notes.append("Se usa la última disponibilidad hasta el día de cada fila base en hora Bogotá. "
                     "Los empates de llave y día bloquean la ruta. Los pasos intermedios con fecha muestran "
                     "cobertura potencial por llave. La ruta completa se vuelve a medir con el corte de la base.")
    if any(not d for d in analysis.dates[1:]):
        notes.append("Toda tabla sin fecha de disponibilidad se considera estática. Revisa el riesgo de datos futuros.")
    if analysis.pruned:
        notes.append("Se limitó la búsqueda de columnas, combinaciones o caminos por tamaño. "
                     "Especifica las llaves o reduce las fuentes para enfocar la búsqueda.")
    if analysis.low_information:
        notes.append("Algunas llaves tienen pocos valores distintos o parecen medidas. Una cobertura alta "
                     "puede ser accidental. Revisa la identidad de la entidad antes de elegirlas.")
    if not any(route["safe"] for route in routes):
        notes.append("No hay rutas seguras con coincidencias. Revisa llaves, tipos, fechas y duplicados del destino.")
    else:
        first = {}
        for route in routes:
            if not route["safe"]:
                continue
            other = first.setdefault(route["target"],route)
            if route is not other and other["score"] - route["score"] <= 0.04:
                notes.append("Hay rutas alternativas con puntuaciones muy próximas. Contrasta las llaves y "
                             "las tablas intermedias antes de seleccionar una.")
                break
    return {"edges":[link.edge for link in links], "routes":routes, "notes":notes}


def _materialize(frame, offsets, i, budget):
    # Check repeated payload sizes before gathering. One dimension value may
    # be matched by every row of the base, including very long strings.
    width = len(offsets)
    fields = []
    for field in frame:
        if field.dtype.base_type() in (pl.String, pl.Categorical, pl.Enum):
            size = field.cast(pl.String).str.len_bytes().gather(offsets).cast(pl.UInt64).sum()
            budget -= size + (width+7)//8
            _require(budget >= 0, "La salida supera 128 MiB. Reduce las columnas o las filas de la base.")
        result = field.gather(offsets)
        if field.dtype.base_type() not in (pl.String, pl.Categorical, pl.Enum):
            budget -= result.estimated_size()
        _require(budget >= 0, "La salida supera 128 MiB. Reduce las columnas o las filas de la base.")
        fields.append(result.alias(_alias(i,field.name)))
    return fields, budget


def _verify(frames, route, dates, *, diagnostic=False):
    _require(isinstance(frames, (list,tuple)) and isinstance(route, dict)
             and (diagnostic or route.get("safe",True) is True) and isinstance(route.get("steps"),list)
             and 1 <= len(route["steps"]) <= _MAX_HOPS)
    last, used = 0, {0}
    for step in route["steps"]:
        _require(isinstance(step,dict) and type(step.get("left")) is int and step["left"] == last
                 and type(step.get("right")) is int and 0 < step["right"] < len(frames)
                 and step["right"] not in used and (diagnostic or step.get("safe",True) is True))
        last = step["right"]
        used.add(last)
    _require(type(route.get("target",last)) is int and route.get("target",last) == last)
    analysis = _Analysis(frames,dates,used=used)
    prior, steps, targets, blocked = None, [], [], False
    for step in route["steps"]:
        i,j = step["left"],step["right"]
        x,y = step.get("left_on"),step.get("right_on")
        _check_keys(frames[i],x,analysis.dates[i])
        _check_keys(frames[j],y,analysis.dates[j])
        _require(x and len(x) == len(y))
        link = analysis.measure(i,j,x,y,prior)
        _require(step.get("temporal",link.edge["temporal"]) is link.edge["temporal"])
        if blocked:
            link.edge.update(evaluated=False,safe=False,reason="No evaluado por un paso anterior bloqueado.")
        steps.append(link.edge)
        prior = link.offsets
        current = _path(analysis,steps,prior)
        if not current["safe"]:
            if not diagnostic:
                raise ValueError(" ".join(current["reasons"]))
            # Carry no row assignments past an ambiguous or missing bridge.
            prior = pl.repeat(None, frames[0].height, dtype=pl.UInt32, eager=True)
            blocked = True
        targets.append((j,prior))
    _require("id" not in route or route["id"] == _path_id(steps,analysis.dates))
    return current, targets


def remeasure(frames, route, *, dates=None):
    """Recheck the exact chosen keys on new data, including a blocked result."""
    return _verify(frames,route,dates,diagnostic=True)[0]


def offsets(frames, route, *, dates=None):
    """Internal diagnostic. Nullable target row positions, never for the API."""
    _, targets = _verify(frames,route,dates)
    return targets[-1][1]


def apply(frames, route, *, dates=None, right_columns=None):
    """Verify a reviewed route on the actual data, then materialize it.

    Frames unrelated to this specific path can be empty placeholders. Even
    if a caller passes old metrics or marks a duplicate key as safe, no rows
    are materialized until the full path has been checked again.
    """
    _, targets = _verify(frames,route,dates)
    base = frames[0]
    if right_columns is not None:
        _require(len(targets) == 1 and targets[0][0] == 1 and 0 < len(right_columns) <= 64
                 and len(set(right_columns)) == len(right_columns)
                 and all(_valid_name(name) and name in frames[1].columns for name in right_columns),
                 "Selecciona columnas disponibles de la segunda fuente.")
    selected = [frames[j] if right_columns is None else frames[j].select([pl.col(name) for name in right_columns])
                for j, _ in targets]
    _require(base.height * (base.width + sum(table.width for table in selected)) <= 12_000_000,
             "La salida supera doce millones de celdas. Selecciona menos columnas.")
    budget = _MAX_OUTPUT_BYTES - base.estimated_size()
    result = []
    for table, (j, positions) in zip(selected, targets):
        fields, budget = _materialize(table,positions,j,budget)
        result.extend(fields)
    return base.hstack(result)
