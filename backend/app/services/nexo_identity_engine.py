"""Private, deterministic entity resolution on two in-memory publications.

This is a linkage hypothesis, not a calibrated classifier. Each candidate's
Bayes factor is the product of fixed likelihood ratios for independent signal
groups. The prior is split among mutually exclusive candidates, with a separate
no-link hypothesis. No record is returned for an abstention. Work is bounded
by inverted lists, a per-row cap and a total comparison budget.

The engine never discloses normalized fields, candidate positions, identifiers
or signatures in the report. Offsets are nullable internal execution data.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date
import math
import re
import unicodedata

import polars as pl

from .nexo_engine import _inputs, _valid_name
from .paradox_scenarios import _days


MODEL_VERSION = "nexo-fs-1"
_MAX_BLOCK = 128
_PAIR_BUDGET = 500_000
_STATES = ("matched", "ambiguous", "conflict", "insufficient", "unmatched", "overflow")
_LEVELS = ("exact", "similar", "different", "missing", "conflict")
# log2 likelihood ratios. These are explicit assumptions, not estimates
# fitted to the data being linked. Missing or correlated votes weigh zero.
_WEIGHTS = {
    "document": {"exact": 12, "conflict": -12},
    "email": {"exact": 9, "different": -2},
    "phone": {"exact": 8, "different": -2},
    "date": {"exact": 4, "different": -3},
    "name": {"exact": 4, "similar": 2, "different": -2},
    "address": {"exact": 3, "similar": 1, "different": -1},
    "exact": {"exact": 3, "different": -1},
}
_STRONG = frozenset({"document", "email", "phone"})
_INVALID = "Revisa las columnas y tipos de las comparaciones de identidad."
_ABSENT = frozenset({"", "n/a", "na", "n.d.", "n/d", "null", "none", "unknown", "sin dato", "sin datos",
                     "no aplica", "desconocido", "no disponible", "no registra", "s/n", "sin informacion",
                     "sin información", "s/d", "sin documento", "no registrado", "no informado", "nan"})
_WORDS = re.compile(r"[^\W_]+", re.UNICODE)
_EMAIL = re.compile(r"[^@\s]+@[^@\s]+")
_PHONE = re.compile(r"\+?[\d\s()\-\.]+")
_SEPARATORS = re.compile(r"[\s()\-\.]+")
_ALIAS = re.compile(r"\W+|_+")
_STREET = {"cra": "carrera", "cr": "carrera", "kr": "carrera", "cl": "calle", "cll": "calle",
           "av": "avenida", "apto": "apartamento"}
_EPOCH = date(1970, 1, 1).toordinal()


def _require(ok, message=_INVALID):
    if not ok:
        raise ValueError(message)


def _number(spec, name, default, lo, hi):
    value = spec.get(name, default)
    _require(type(value) in (int, float) and lo <= value <= hi,
             "Revisa el umbral, la separación mínima y la probabilidad previa.")
    return float(value)


def _configuration(frames, config, dates):
    _require(isinstance(frames, (list, tuple)) and len(frames) == 2 and isinstance(config, dict))
    names, _, days = _inputs(frames, dates)
    _require((names[0] is None) == (names[1] is None),
             "Elige ambas fechas, corte en la base y disponibilidad en el maestro.")
    comparisons = config.get("comparisons")
    _require(isinstance(comparisons, list) and 2 <= len(comparisons) <= 6,
             "Selecciona de dos a seis comparaciones independientes.")
    kinds = []
    columns = [[], []]
    raw_dates = [[], []]
    seen = [set(), set()]
    for i, rule in enumerate(comparisons):
        _require(isinstance(rule, dict) and isinstance(rule.get("kind"), str) and rule["kind"] in _WEIGHTS)
        kind = rule["kind"]
        kinds.append(kind)
        for side, field in enumerate(("left", "right")):
            col = rule.get(field)
            _require(_valid_name(col) and col not in seen[side] and col != names[side]
                     and col in frames[side].columns,
                     "Usa columnas distintas entre sí y separadas del corte y la disponibilidad.")
            seen[side].add(col)
            values = frames[side][col]
            dtype = values.dtype
            if dtype.base_type() in (pl.String, pl.Enum, pl.Categorical):
                values = values.cast(pl.String)
                _require((values.str.len_bytes().max() or 0) <= 256,
                         "Cada valor de comparación admite hasta 256 bytes.")
            elif dtype != pl.Null:
                if kind == "date":
                    _require(dtype.base_type() in (pl.Date, pl.Datetime))
                else:
                    _require(kind in ("document", "phone", "exact") and dtype.is_integer())
                    values = values.cast(pl.String)
            if kind == "date":
                # Keep the original spelling for alias detection. An ISO
                # timestamp may change day when converted to Bogotá time.
                if values.dtype == pl.String:
                    raw_dates[side].append(values.alias(f"d{i}"))
                values = _days(values)
            columns[side].append(values.alias(f"f{i}"))
    params = (_number(config, "threshold", .98, .95, .9999),
              _number(config, "margin", .10, .05, .50), _number(config, "prior", .50, .05, .95))
    sources = [pl.DataFrame(c + d) for c, d in zip(columns, raw_dates)]
    return kinds, sources, [None if d is None else d.to_list() for d in days], params


def _words(text):
    return _WORDS.findall("".join(ch for ch in unicodedata.normalize("NFKD", text.casefold())
                                  if not unicodedata.combining(ch)))


def _normalize(value, kind):
    if value is None:
        return None
    if kind == "date":
        _require(1 <= _EPOCH + value <= date.max.toordinal(), "Fecha de comparación fuera de rango.")
        return date.fromordinal(_EPOCH + value).isoformat()
    text = unicodedata.normalize("NFC", value.strip())
    if text.casefold() in _ABSENT:
        return None
    if kind in ("document", "exact"):
        compact = _ALIAS.sub("", text.casefold())
        if not compact.strip("0") or compact in {"na", "nd", "sn", "sindato", "sininformacion"}:
            return None
    if kind == "exact":
        return text
    if kind == "email":
        return text.casefold() if _EMAIL.fullmatch(text) else None
    if kind == "phone":
        if not _PHONE.fullmatch(text):
            return None
        digits = _SEPARATORS.sub("", text.lstrip("+"))
        return digits if 7 <= len(digits) <= 15 and len(set(digits)) > 1 else None
    if kind == "document":
        # No numeric cast, suffix matching or dropping zeros. Only remove
        # grouping punctuation when it is clearly a thousands separator.
        if re.fullmatch(r"[0-9]{1,3}(?:\.[0-9]{3})+", text):
            text = text.replace(".", "")
        return text.upper()
    tokens = _words(text)
    if not tokens or not any(c.isalpha() for c in text) or len(tokens) > 24:
        return None
    if kind == "name":
        return " ".join(sorted(tokens))
    return " ".join(_STREET.get(t, t) for t in tokens)


def _signature(value):
    # Only an independence guard. It never establishes a match. A document
    # and its copy typed as 'exact' must not provide two independent votes.
    compact = _ALIAS.sub("", value.casefold())
    if compact.isdecimal():
        return compact.lstrip("0") or "0"
    return "".join(sorted(_STREET.get(t, t) for t in _words(value)))


def _components(kinds, fields, raw_dates):
    """An index per dependence group, based on either kind or alias.

    Merge correlated kinds (e.g. first and family names) and aliases even
    across kinds. Repeated literal comparisons count as a single signal.
    A transitive alias joins the entire component.
    """
    groups = list(range(len(kinds)))
    seen = {}
    for i, (kind, value) in enumerate(zip(kinds, fields)):
        if value is None:
            continue
        keys = [("value", _signature(value)), ("kind", kind)]
        if kind == "date":
            keys.extend(("value", _signature(t)) for t in raw_dates if t)
        for key in keys:
            other = seen.setdefault(key, i)
            a, b = groups[i], groups[other]
            if a != b:
                groups = [b if g == a else g for g in groups]
    return groups


def _one_edit(a, b):
    """One substitution, adjacent swap, insertion or deletion on a word."""
    if min(len(a), len(b)) < 3 or max(len(a), len(b)) < 4 or abs(len(a) - len(b)) > 1:
        return False
    if len(a) > len(b):
        a, b = b, a
    i = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), len(a))
    if len(a) != len(b):
        return a[i:] == b[i + 1:]
    return a[i + 1:] == b[i + 1:] or (i + 1 < len(a) and a[i:i + 2] == b[i:i + 2][::-1] and a[i + 2:] == b[i + 2:])


def _similar(left, right, kind):
    if kind == "name":
        # Substitution/removal of an entire surname does not qualify.
        x, y = left.split(), right.split()
        if len(x) != len(y):
            return False
        remaining = []
        for part in x:
            if part in y:
                y.remove(part)
            else:
                remaining.append(part)
        return len(remaining) == len(y) == 1 and _one_edit(remaining[0], y[0])
    if kind == "address":
        # Never treat a different house or apartment number as a typo.
        return (re.findall(r"\d+", left) == re.findall(r"\d+", right)
                and _one_edit(left, right))
    return False


def _level(x, y, kind):
    if x is None or y is None:
        return "missing"
    if x == y:
        return "exact"
    if kind == "document":
        return "conflict"
    return "similar" if _similar(x, y, kind) else "different"


def _combine(groups, right_groups):
    joint = groups.copy()
    for i, group in enumerate(right_groups):
        if group != i and joint[group] != joint[i]:
            a, b = joint[i], joint[group]
            joint = [b if g == a else g for g in joint]
    return joint


def _evaluate(kinds, left, right, groups, right_groups):
    levels = [_level(x, y, k) for x, y, k in zip(left, right, kinds)]
    joint = _combine(groups, right_groups)
    selected = {}
    for i, (kind, level) in enumerate(zip(kinds, levels)):
        if level == "missing":
            continue
        weight = _WEIGHTS[kind][level]
        previous = selected.get(joint[i])
        # A contradiction within a group cannot be overridden by its copy.
        if (previous is None or (weight < 0 and (previous[1] > 0 or weight < previous[1]))
                or (weight > previous[1] > 0)):
            selected[joint[i]] = (i, weight)
    votes = [0] * len(kinds)
    for i, weight in selected.values():
        votes[i] = weight
    contradicted = "conflict" in levels
    ratio = 0.0 if contradicted else 2.0 ** sum(votes)
    supported = sum(weight > 0 for weight in votes) >= 2 and any(
        level == "exact" and weight > 0 for level, weight in zip(levels, votes))
    return ratio, levels, votes, supported, contradicted


def _prefix(positions, released, day):
    """Number of master rows available on or before this base row's cutoff."""
    if released is None:
        return len(positions)
    lo, hi = 0, len(positions)
    while lo < hi:
        mid = (lo + hi) // 2
        if released[positions[mid]] <= day:
            lo = mid + 1
        else:
            hi = mid
    return lo


class _Master:
    """Multi-pass blocking. Every admissible pair must have at least one
    exact normalized signal. Thus the union of these inverted lists includes
    every admissible alternative, even when another field contains a typo.
    """

    def __init__(self, kinds, frame, released, cutoffs):
        self.index = [{} for _ in kinds]
        self.records = [None] * frame.height
        self.released = released
        last_day = max((d for d in (cutoffs or ()) if d is not None), default=None)
        ordinary = list(range(len(kinds)))
        for slot, row in enumerate(frame.iter_rows()):
            if released is not None and (last_day is None or released[slot] is None or released[slot] > last_day):
                continue
            values = tuple(_normalize(v, k) for v, k in zip(row, kinds))
            groups = _components(kinds, values, row[len(kinds):])
            self.records[slot] = (values, ordinary if groups == ordinary else groups)
            for index, value in zip(self.index, values):
                if value is None:
                    continue
                prior = index.get(value)
                if prior is None:
                    index[value] = slot
                elif isinstance(prior, int):
                    index[value] = [prior, slot]
                else:
                    prior.append(slot)
        if released is not None:
            for index in self.index:
                for slots in index.values():
                    if isinstance(slots, list):
                        slots.sort(key=released.__getitem__)

    def candidates(self, fields, cap, day):
        matches = set()
        for index, value in zip(self.index, fields):
            lookup = index.get(value)
            if lookup is None:
                continue
            if isinstance(lookup, int):
                if self.released is None or self.released[lookup] <= day:
                    matches.add(lookup)
            else:
                count = _prefix(lookup, self.released, day)
                if count > cap:
                    return None
                matches.update(lookup[:count])
            if len(matches) > cap:
                return None
        return sorted(matches)


def _abstain(state, reason):
    return {"state": state, "probability": None, "runner_up": None, "separation": None,
            "signals": [], "reason": reason}, None, 0


def _decide(kinds, fields, master, day, params, cap, raw_dates):
    if master.released is not None and day is None:
        return _abstain("insufficient", "Falta el día de corte de esta fila.")
    groups = _components(kinds, fields, raw_dates)
    if len({g for g, x in zip(groups, fields) if x is not None}) < 2:
        return _abstain("insufficient", "Hay menos de dos señales independientes utilizables en la base.")
    candidates = master.candidates(fields, cap, day)
    if candidates is None:
        return _abstain("overflow", "El bloque supera el límite. Se omite la fila sin elegir un subconjunto.")
    if not candidates:
        return _abstain("unmatched", "No hay candidatos disponibles con una señal normalizada coincidente.")

    threshold, margin, prior = params
    claims = defaultdict(set)
    scores = []
    for pos in candidates:
        values, right_groups = master.records[pos]
        score = _evaluate(kinds, fields, values, groups, right_groups)
        scores.append((*score, pos))
        for i, (kind, level) in enumerate(zip(kinds, score[1])):
            if kind in _STRONG and level == "exact":
                claims[i].add(pos)
    # The deterministic secondary ordering is used only for explanations.
    # Ties must abstain. No result is selected by arrival order.
    scores.sort(key=lambda s: (s[0], s[3], s[1], s[2]), reverse=True)
    ratio, levels, votes, supported, contradiction, slot = scores[0]
    runner = scores[1][0] if len(scores) > 1 else None
    # Equivalent to priors P(null)=1-prior, P(i)=prior/n for each eligible
    # candidate, after division by prior/n. Null has unit likelihood ratio.
    null_weight = (1.0 - prior) * len(scores) / prior
    total = null_weight + math.fsum(s[0] for s in scores)
    probability = ratio / total
    runner_up = runner / total if runner is not None else None
    separation = None
    if runner is not None:
        # A margin evaluated only after normalization would be vacuous:
        # P(best) >= .95 already implies P(second) <= .05. Compare each
        # alternative's posterior against the null in isolation instead.
        separation = ratio / (ratio + null_weight) - runner / (runner + null_weight)
    # A strong, observed identifier cannot be outvoted by a candidate
    # missing that identifier, even with several matching weak signals.
    if contradiction or any(slot not in owners for owners in claims.values()):
        state = "conflict"
        reason = ("El documento contradice el del candidato." if contradiction else
                  "Un identificador fuerte apunta a otro registro disponible.")
    elif not supported:
        state = "insufficient"
        reason = "No hay dos señales positivas independientes con al menos una coincidencia exacta."
        probability = runner_up = separation = None
    elif separation is not None and separation < margin:
        state = "ambiguous"
        reason = "Hay empate o separación insuficiente entre los dos mejores candidatos."
    elif probability < threshold:
        state = "ambiguous" if len(candidates) > 1 and runner else "unmatched"
        reason = "La probabilidad conjunta no alcanza el umbral solicitado."
    else:
        state = "matched"
        reason = "La evidencia independiente supera los controles y distingue una sola pareja."
    signals = [{"index": i, "level": level, "weight": votes[i]} for i, level in enumerate(levels)]
    return ({"state": state, "probability": probability, "runner_up": runner_up, "separation": separation,
             "signals": signals, "reason": reason}, slot if state == "matched" else None, len(scores))


def _notes(temporal, cap):
    notes = [
        "Modelo de razones de verosimilitud fijas, inspirado en Fellegi–Sunter. Los pesos son supuestos "
        "sin calibración empresarial. Valida con casos conocidos antes de usar las asignaciones.",
        "Se divide la probabilidad previa entre los candidatos del bloque y se conserva una alternativa sin "
        "pareja. La estimación depende de esos candidatos y de la independencia de las señales.",
        "Cada peso suma log₂ de la razón de verosimilitud. Una señal ausente o repetida pesa cero. "
        "Un documento distinto veta al candidato. También se aparta la fila si otro registro es quien coincide "
        "en documento, correo o teléfono y el candidato elegido no lo hace.",
        "Se exigen al menos dos señales positivas independientes y una coincidencia exacta normalizada. "
        "Se revisan todos los candidatos con alguna coincidencia exacta, aunque haya errores en otro campo.",
        "El margen compara a los dos mejores frente a la opción sin pareja por separado, antes de normalizar "
        "la competencia. La probabilidad final incluye a todos los candidatos.",
        f"Se admiten hasta {cap} candidatos por fila en este lote. Si se supera el límite se omite el bloque completo. "
        "Varias filas de la base pueden apuntar al mismo registro del maestro.",
    ]
    if temporal:
        notes.append("Solo compiten registros disponibles hasta el día de corte de cada fila en hora Bogotá. "
                     "La ausencia de una fecha impide usar ese registro.")
    else:
        notes.append("El maestro se considera estático. Si cambia en el tiempo, configura ambas fechas.")
    return notes


def _resolve(frames, config, dates):
    kinds, (left, right), (cutoffs, released), params = _configuration(frames, config, dates)
    master = _Master(kinds, right, released, cutoffs)
    cap = min(_MAX_BLOCK, _PAIR_BUDGET // left.height)
    counts = dict.fromkeys(_STATES, 0)
    fields = [{"index": i, **dict.fromkeys(_LEVELS, 0)} for i in range(len(kinds))]
    buckets = {key: [] for key in _STATES}
    positions, states, probabilities = [], [], []
    compared = 0
    for row, values in enumerate(left.iter_rows()):
        normalized = tuple(_normalize(v, k) for v, k in zip(values, kinds))
        day = cutoffs[row] if cutoffs is not None else None
        record, slot, work = _decide(kinds, normalized, master, day, params, cap, values[len(kinds):])
        state = record["state"]
        compared += work
        counts[state] += 1
        positions.append(slot)
        states.append(state)
        probabilities.append(record["probability"])
        for item in record["signals"]:
            fields[item["index"]][item["level"]] += 1
        if len(buckets[state]) < 20:
            buckets[state].append({"row": row + 1, **record})
    examples = [items[i] for i in range(20) for items in buckets.values() if i < len(items)][:20]
    summary = {
        "model": MODEL_VERSION, "rows": left.height, "matched": counts["matched"],
        "coverage": counts["matched"] / left.height, "counts": counts, "compared": compared,
        "notes": _notes(cutoffs is not None, cap), "fields": fields, "examples": examples,
        "max_candidates": cap, "weights_log2": {kind: dict(_WEIGHTS[kind]) for kind in dict.fromkeys(kinds)},
    }
    return (summary, pl.Series("position", positions, dtype=pl.UInt32), pl.Series("state", states, dtype=pl.String),
            pl.Series("probability", probabilities, dtype=pl.Float64))


def resolve(frames, config, dates=None):
    """Return disclosure-limited evidence plus private vectors for materialization."""
    try:
        return _resolve(frames, config, dates)
    except (pl.exceptions.PolarsError, TypeError, ArithmeticError, KeyError, IndexError):
        raise ValueError(_INVALID) from None
