"""Local, deterministic modeling suggestions. Inputs are schemas and annotations only.

Names and explicit roles link an entity to its labeled observations and histories.
A small bilingual vocabulary links objectives to plausible families of predictors.
These links suggest hypotheses, never measured importance or verified availability.
Ambiguous roles, horizons, and equally plausible requests require user review.
"""
from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass
import re
import unicodedata


def _plain(text: str) -> str:
    value = re.sub(r"([a-z])([A-Z])", r"\1 \2", text).casefold()
    value = "".join(c for c in unicodedata.normalize("NFKD", value) if not unicodedata.combining(c))
    return " ".join(re.findall(r"[a-z0-9]+", value))


_ENTITIES = {
    "cliente": "cliente clientes client clients customer customers",
    "usuario": "usuario usuarios user users",
    "producto": "producto productos product products sku",
    "cuenta": "cuenta cuentas account accounts",
    "tienda": "tienda tiendas store stores",
    "empresa": "empresa empresas company companies",
    "crédito": "credito creditos prestamo prestamos loan loans",
    "contrato": "contrato contratos contract contracts",
    "póliza": "poliza polizas policy policies",
}
_TOPICS = {
    "Cancelación": "baja bajas cancelar cancelo cancela cancelan cancelaran cancelacion cancelaciones abandono abandonan "
                   "abandonar abandonaran desercion fuga churn churned churns leave cancel cancellation attrition unsubscribe",
    "Incumplimiento": "default defaulted impago impagos incumplir incumpliran incumplimiento mora morosidad delinquency delinquent",
    "Ventas": "venta ventas vender vendere venderemos venderan vendidos sale sales sell revenue facturacion",
    "Demanda": "demanda demand demandados",
    "Fraude": "fraude fraudes fraud fraudulenta fraudulentas fraudulento fraudulentos fraudulent",
}
_EVENTS = {
    "Cancelación": re.compile(
        r"\b(?:se (?:van a ir|iran|ira|retiraran)|(?:deja(?:n|r|ra|ran)? de|no) (?:usar|comprar|renovar|renovaran)|"
        r"stop (?:using|buying)|will not renew)\b"),
    "Incumplimiento": re.compile(r"\b(?:(?:deja(?:n|r|ra|ran)? de|no) (?:pagar|pagaran)|miss (?:a )?payment)\b"),
    "Fraude": re.compile(r"\b(?:(?:compras?|transaccion(?:es)?) no autorizadas?|unauthorized transactions?)\b"),
}
_SIGNALS = {
    "actividad": "uso usos usage actividad activity sesiones sessions accesos logins",
    "antigüedad": "antiguedad tenure permanencia",
    "inactividad": "inactividad inactivity recencia recency",
    "reclamos": "quejas queja reclamos reclamo complaints complaint pqr",
    "saldo": "saldo saldos balance balances",
    "deuda": "deuda deudas endeudamiento debt debts indebtedness",
    "pagos": "pago pagos payment payments abonos",
    "ingresos": "ingreso ingresos income salario salary",
    "utilización": "utilizacion utilization",
    "transacciones": "transaccion transacciones transaction transactions trx",
    "compras": "compra compras purchase purchases",
    "monto": "monto montos amount importe valor",
    "precio": "precio precios price prices",
    "inventario": "inventario stock inventory existencias",
    "promoción": "promocion promociones descuento descuentos discount discounts promotion promotions",
    "cantidad": "cantidad unidades units quantity",
    "mensual": "mensual monthly",
    "diario": "diario diaria daily",
}
_RELATED = {
    "Cancelación": {"actividad", "antigüedad", "inactividad", "reclamos", "compras", "transacciones"},
    "Incumplimiento": {"deuda", "ingresos", "pagos", "saldo", "utilización", "antigüedad"},
    "Ventas": {"precio", "inventario", "promoción", "compras"},
    "Demanda": {"precio", "inventario", "promoción", "compras"},
    "Fraude": {"monto", "transacciones", "actividad", "inactividad"},
}
_OPERATORS = {
    "mean": "media promedio promedios medio average avg mean",
    "sum": "acumulado suma sumatoria total sum",
    "min": "minimo minima min minimum",
    "max": "maximo maxima max maximum",
    "count": "conteo recuento numero count",
}
_WORDS = {word: name for group in (_ENTITIES, _TOPICS, _SIGNALS, _OPERATORS)
          for name, words in group.items() for word in words.split()}
_IGNORE = set("a al de del en la los el las con para por un una sus su durante of the by for in per over during from".split())
_ID = set("id idx identificador identificacion cedula nit dni documento uuid key llave clave customerid".split())
_PRIVATE = set("email correo telefono celular phone address direccion nombres nombre name apellido apellidos ssn".split())
_FUTURE = set(("futuro futura futuros futuras future proximo proxima proximos proximas next posterior posteriores "
               "despues after subsequent target targets objetivo etiqueta label outcome resultado observado observacion "
               "leakage prediccion prediction").split())
_ROLES = {
    "cutoff": {"corte", "fecha corte", "fecha de corte", "cutoff", "cutoff date", "cutoff at", "as of", "as of date"},
    "observed_through": {"observado", "observado hasta", "observacion final", "fin observacion", "fin de observacion",
                         "fecha fin observacion", "observed through", "observed until", "label end", "label observed through"},
    "available_at": {"disponible", "fecha disponibilidad", "fecha de disponibilidad", "disponible desde",
                     "available at", "available since", "availability date", "published at", "fecha publicacion"},
}
_LABEL = {"target", "etiqueta", "label", "objetivo", "outcome", "resultado"}
_TIME = re.compile(r"\b(\d+)\s*(dias?|days?|d|semanas?|weeks?)\b")
_REQUEST = re.compile(
    r"\b(?:(?:variables(?: deseadas)?|features|predictores)(?=\s*:)|usando|utilizando|incluyendo|considerando|con base en|"
    r"a partir de|teniendo en cuenta|quiero (?:usar|incluir)|(?<!stop )using|including|based on|with(?! (?:a )?horizon)|"
    r"con(?! (?:un )?(?:horizonte|riesgo|probabilidad)))\b\s*:?\s*", re.I,
)


def _terms(plain: str) -> set[str]:
    return {_WORDS.get(word, word) for word in plain.split() if word not in _IGNORE}


def _topics(plain: str) -> set[str]:
    return (_terms(plain) & _TOPICS.keys()) | {name for name, pattern in _EVENTS.items() if pattern.search(plain)}


def _periods(plain: str):
    for match in _TIME.finditer(plain):
        amount = int(match[1][:6]) * (7 if match[2].startswith(("semana", "week")) else 1)
        before, after = plain[:match.start()].strip(), plain[match.end():].strip()
        past = re.search(r"\b(ultimos?|ultimas?|pasados?|anteriores?|previos?|last|previous|past|trailing)$", before)
        past = past or re.match(r"(anteriores|previos|pasados|atras|ago)\b", after)
        future = re.search(r"\b(proxim[ao]s?|siguientes?|next|within|horizonte|horizon)$", before)
        future = future or re.match(r"(siguientes|futuros|ahead|later)\b", after)
        yield amount, ("past" if past else "future" if future else "unspecified")


def _role(column: str, meta: dict) -> str:
    if meta.get("role"):
        return meta["role"]
    name = _plain(column)
    for role, names in _ROLES.items():
        if name in names:
            return role
    words = set(name.split())
    if name == "y" or words & _LABEL:
        return "target"
    if words & _ID or _WORDS.get(name) in _ENTITIES:
        return "entity"
    return ""


def target_horizon_matches(column: str, meta: dict, horizon: int) -> bool:
    """An explicit horizon encoded in a published label must survive manual edits too."""
    return all(days == horizon for name in [column, *meta.get("aliases", [])] for days, _ in _periods(_plain(name)))


def exclusion_reason(column: str, metadata: dict, target: str) -> str:
    """Conservative guard shared by the advisor and manual selection. Empty means eligible for review."""
    role = _role(column, metadata)
    if role == "exclude":
        return "Excluida en el catálogo."
    if role not in ("", "feature"):
        return "Es una clave, una etiqueta o una fecha de control."
    name, label = _plain(column), _plain(target)
    if not name or "*" in column or len(column) > 255 or (column.startswith("^") and column.endswith("$")):
        return "Nombre de columna no admitido."
    target_topics = _terms(label) & _TOPICS.keys()
    for text in [name, *map(_plain, metadata.get("aliases") or [])]:
        words = set(text.split())
        if words & (_ID | _PRIVATE) or text in {"e mail", "fecha nacimiento"} or _WORDS.get(text) in _ENTITIES:
            return "Posible identificador o dato personal."
        if text == label or (target_topics and target_topics & _topics(text)) or words & _FUTURE:
            return "Posible fuga de la etiqueta o información posterior al corte."
        if any(text in names for names in _ROLES.values()):
            return "Es una fecha de control."
    description = _plain(metadata.get("description") or "")
    desc = set(description.split())
    if desc & _FUTURE or (target_topics and _topics(description) & target_topics):
        return "La descripción indica una etiqueta o información posterior al corte."
    if desc & _PRIVATE:
        return "La descripción indica un posible dato personal."
    return ""


def exclusion_for_question(column: str, metadata: dict, target: str, question: str) -> str:
    """Cover opaque labels such as 'y' when the question identifies a unique business outcome."""
    reason = exclusion_reason(column, metadata, target)
    if not reason:
        topics = _topics(_plain(_REQUEST.split(question, maxsplit=1)[0]))
        if len(topics) == 1:
            return exclusion_reason(column, metadata, next(iter(topics)))
    return reason


def _ref(source: dict) -> dict:
    return {key: source[key] for key in ("execution_id", "node_key")}


def _metadata(source, col):
    return source.get("metadata", {}).get(col, {})


def entity_key(name: str) -> str:
    """Bilingual aliases apply to known entities only, never to custom business domains."""
    normalized = _WORDS.get(_plain(name))
    if normalized in _ENTITIES:
        return normalized
    return " ".join(unicodedata.normalize("NFKC", name).casefold().split())


def _entity(source, key):
    declared = _metadata(source, key).get("entity")
    if declared:
        return entity_key(declared)
    return entity_key(" ".join(word for word in _plain(key).split() if word not in _ID))


def _roles(source: dict, topic: str, entity: str, horizon) -> dict:
    candidates = defaultdict(list)
    declared = defaultdict(list)
    contextual_targets = []
    for col, dtype in source["schema"].items():
        meta = _metadata(source, col)
        role = _role(col, meta)
        if meta.get("role"):
            declared[role].append(col)
        if role == "entity":
            if not dtype.startswith(("Int", "UInt", "String")) or (entity and entity != _entity(source, col)):
                continue
        elif role in _ROLES:
            if not dtype.startswith(("Date", "String")):
                continue
        elif role in ("", "target"):
            if not dtype.startswith(("Int", "UInt", "String", "Float", "Decimal", "Boolean")):
                continue
            plain = _plain(col)
            topics = _terms(" ".join([plain, *map(_plain, meta.get("aliases", []))])) & _TOPICS.keys()
            if topic and topics and topic not in topics:
                continue
            if horizon and not target_horizon_matches(col, meta, horizon):
                continue
            # A topical word in e.g. score_churn or fecha_cancelacion is not a label declaration.
            if topic in topics and (role == "target" or _terms(_TIME.sub("", plain)) == {topic}):
                contextual_targets.append(col)
            if role != "target":
                continue
        else:
            continue
        candidates[role].append(col)
    for role, names in declared.items():
        candidates[role] = [col for col in names if col in candidates[role]]
    if not candidates["target"] and not declared["target"]:
        candidates["target"] = contextual_targets
    elif len(candidates["target"]) > 1:
        relevant = set(candidates["target"]) & set(contextual_targets)
        if len(relevant) == 1:
            candidates["target"] = list(relevant)
    return {role + "_column": cols[0] for role, cols in candidates.items() if len(cols) == 1}


def _brief(question: str, questions: list[str]):
    head, *parts = _REQUEST.split(question.strip(), maxsplit=1)
    tail = parts[0] if parts else ""
    tail = re.sub(r"^(?:(?:las|estas|the) )?(?:variables|features|predictores)\b\s*:?\s*", "", tail, flags=re.I)
    topics, entities = _topics(_plain(head)), _terms(_plain(head)) & _ENTITIES.keys()
    topic = next(iter(topics)) if len(topics) == 1 else ""
    entity = next(iter(entities)) if len(entities) == 1 else ""
    if len(topics) > 1:
        questions.append("¿Cuál de los resultados mencionados es la etiqueta que quieres predecir?")
    if len(entities) > 1:
        questions.append("¿Qué entidad representa cada fila de entrenamiento?")
    ambiguous = len(topics) > 1 or len(entities) > 1
    horizons = {days for days, when in _periods(_plain(head)) if when != "past"}
    horizons.update(days for days, when in _periods(_plain(tail)) if when == "future")
    if re.search(r"\b\d+\s+(?:o|y|or|and|a|to)\s+\d+\s*(dias?|days?|d|semanas?|weeks?)\b", _plain(head)):
        horizons.clear()
    horizon = next(iter(horizons)) if len(horizons) == 1 else None
    if not horizon or horizon > 3650:
        questions.append("Confirma un único horizonte de predicción de 1 a 3650 días.")
        horizon = None
    items = re.split(r"[,;\n]|\s+(?:y|e|and)\s+", re.split(r"[.?!]", tail)[0], flags=re.I)
    requested = list(dict.fromkeys(item.strip() for item in items if item.strip()))
    return head.strip(" .¿?"), topic, entity, horizon, requested, ambiguous


@dataclass(frozen=True)
class _Request:
    text: str
    words: set[str]
    operation: str
    days: int | None

    @classmethod
    def parse(cls, text: str):
        phrase = _plain(text)
        periods = list(_periods(phrase))
        days = {value for value, when in periods if when != "future"}
        cleaned = re.sub(r"\b(ultimos?|ultimas?|anteriores|pasados|previos|last|previous|past|trailing)\b", "", _TIME.sub("", phrase))
        terms = _terms(cleaned)
        ops = terms & _OPERATORS.keys()
        if len(days) > 1 or len(ops) > 1:
            return cls(text, set(), "latest", None)
        return cls(text, terms - ops, next(iter(ops), "latest"), next(iter(days), None))

    def match(self, names, numeric):
        """Prefer exact precomputed names, then synonyms and finally descriptions or valid computations."""
        if not self.words:
            return None
        best = None
        raw = names[0][1]
        for source, field in names:
            if not self.words <= field.words or (self.days and field.days and self.days != field.days):
                continue
            if self.operation == field.operation and self.days == field.days:
                op = "latest"
            elif (self.operation != "latest" and field.operation == raw.operation == "latest"
                  and not field.days and not raw.days
                  and self.days and 1 <= self.days <= 3650 and (numeric or self.operation == "count")):
                op = self.operation
            else:
                continue
            score = (op == "latest", _plain(field.text) == _plain(self.text), self.words == field.words,
                     source != "descripción")
            if not best or score > best[0]:
                best = (score, source, op)
        return best


def advise(question: str, sources: list[dict]) -> dict:
    if not question.strip():
        raise ValueError("Describe qué quieres predecir.")
    questions, missing = [], []
    head, topic, entity, horizon, requested, ambiguous = _brief(question, questions)
    # Never treat a negated list as positive consent to automatically select features.
    negated = bool(re.search(
        r"\b(sin|excepto|excluir|excluye|excluyendo|omite|exclud(?:e|ing)|without|except|do not (?:use|include)|"
        r"don t (?:use|include)|no (?:quiero |debes |se debe |se puede )?(?:usar|incluir|uses|incluyas|utilizar|utilices))\b",
        _plain(question),
    ))
    if negated:
        questions.append("Detecté una exclusión. Confirma manualmente las variables que sí deseas incluir.")
        requested = []
    if len(requested) > 64:
        raise ValueError("Solicita hasta 64 variables por propuesta.")
    requests = [_Request.parse(item) for item in requested]
    mappings = [_roles(source, topic, entity, horizon) for source in sources]
    required = ("entity_column", "cutoff_column", "target_column", "observed_through_column")
    spines = [i for i, roles in enumerate(mappings) if all(k in roles for k in required)]
    observations, dtype, target = None, None, ""
    if len(spines) == 1 and not ambiguous:
        idx = spines[0]
        source, roles = sources[idx], mappings[idx]
        observations = {**_ref(source), **{key: roles[key] for key in required}}
        key, target = roles["entity_column"], roles["target_column"]
        entity = entity or _entity(source, key)
        dtype = source["schema"][key]
    elif len(spines) > 1:
        questions.append("Hay varias bases etiquetadas compatibles. Elige la fuente de observaciones.")
    else:
        questions.append("Confirma una base con entidad, corte, etiqueta y fecha final de observación.")

    blocked, related = [], []
    additional_topic = topic and topic not in _terms(_plain(target))
    matches = defaultdict(list)
    compatible = {}
    for idx, (source, roles) in enumerate(zip(sources, mappings)):
        key = roles.get("entity_column")
        if idx in spines and "available_at_column" not in roles:
            continue
        if (key and "available_at_column" in roles and entity and _entity(source, key) == entity
                and source["schema"][key] == dtype):
            compatible[idx] = {**_ref(source), "entity_column": key, "available_at_column": roles["available_at_column"]}
        for col, col_type in source["schema"].items():
            meta = _metadata(source, col)
            if col in (key, roles.get("available_at_column")):
                continue
            reason = exclusion_reason(col, meta, target)
            if not reason and additional_topic:
                reason = exclusion_reason(col, meta, topic)
            numeric = col_type.startswith(("Int", "UInt", "Float", "Decimal"))
            if not numeric and col_type not in ("String", "Boolean"):
                reason = reason or "Tipo de variable no admitido."
            if reason:
                blocked.append({**_ref(source), "column": col, "reason": reason, "kind": "excluded"})
                continue
            names = [("columna", col), *(("alias", alias) for alias in meta.get("aliases", [])),
                     ("descripción", meta.get("description", ""))]
            fields = [(evidence, _Request.parse(name)) for evidence, name in names if name] if requests else []
            for req in requests:
                match = req.match(fields, numeric or (col_type == "String" and bool(source.get("query_lz") or source.get("table"))))
                if match:
                    score, evidence, op = match
                    # Keep a bounded shortlist per request even for thousands of equal candidates.
                    rank = (idx in compatible, score)
                    options = matches[req.text]
                    if options and rank > options[0][0]:
                        options.clear()
                    if not options or (rank == options[0][0] and len(options) < 8):
                        options.append((rank, idx, col, evidence, op))
            terms = set().union(*(_terms(_plain(name)) for _, name in names if name))
            signals = sorted(terms & _RELATED.get(topic, set()))
            if signals:
                related.append((idx, col, f"Señal de {signals[0]} relacionada con {topic.lower()}."))
    recommendations, proposals, used = [], {}, set()
    controls = {_plain(observations[k]) for k in required} if observations else set()
    reserved = set(controls)
    selected = set()

    def suggest(idx, col, reason, kind, auto, operation="latest", days=None):
        item = {**_ref(sources[idx]), "column": col, "kind": kind, "reason": reason}
        used.add((idx, col))
        recommendations.append(item)
        if idx not in compatible:
            item["reason"] += " Falta confirmar la entidad compatible o la fecha de disponibilidad."
            return
        if not auto:
            return
        output = col if operation == "latest" else f"{col}_{operation}_{days}d"
        if (idx, output) in selected:
            return
        if len(selected) >= 64 or (idx not in proposals and len(proposals) >= 8):
            questions.append("Se alcanzó el límite de 64 variables u 8 historiales. Revisa la selección del plan.")
            return
        if _plain(output) in reserved or _plain(col) in controls or len(output) > 255:
            questions.append(f"Revisa la columna y el nombre de salida de {col}.")
            return
        history = proposals.setdefault(idx, {**compatible[idx], "features": []})
        history["features"].append({"column": col, "output": output, "operation": operation, "window_days": days})
        reserved.add(_plain(output))
        selected.add((idx, output))

    for req in requests:
        winners = matches[req.text]
        if not winners:
            missing.append(req.text)
            continue
        if len(winners) > 1:
            questions.append(f"Hay varias coincidencias para «{req.text}». Elige la columna y su origen.")
        elif winners[0][1] not in compatible:
            questions.append(f"Confirma la clave y la disponibilidad del historial para «{req.text}».")
        for _, idx, col, evidence, op in winners:
            reason = f"Coincide con «{req.text}» por {evidence}."
            if op != "latest":
                reason += f" Se calcula con los últimos {req.days} días de datos disponibles al corte."
                if op != "count" and sources[idx]["schema"][col] == "String":
                    reason += " Query LZ publicó texto. Se verificará la conversión numérica."
            suggest(idx, col, reason, "requested" if op == "latest" else "derived",
                    len(winners) == 1, op, req.days if op != "latest" else None)

    automatic = not requested and not negated
    counts = Counter(_plain(col) for idx, col, _ in related if idx in compatible)
    for idx, col, reason in sorted(related, key=lambda item: item[0] not in compatible):
        if (idx, col) not in used:
            unique = counts[_plain(col)] == 1
            if automatic and not unique and idx in compatible:
                questions.append("Hay variables homónimas en varios historiales. Confirma sus fuentes antes de incluirlas.")
            suggest(idx, col, reason, "related", automatic and unique)
    if not proposals:
        questions.append("Selecciona variables de un historial con la misma entidad y fecha de disponibilidad conocida.")
    return {
        "objective": topic or head, "entity": entity, "horizon_days": horizon, "questions": list(dict.fromkeys(questions)),
        "missing": missing, "observations": observations, "histories": list(proposals.values()),
        "recommendations": recommendations + blocked,
    }
