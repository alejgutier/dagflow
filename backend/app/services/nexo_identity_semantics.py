"""Semantic contract for opt-in Nexo identity resolution.

This checks the purpose of the selected fields, never their values. The score
describes field compatibility only. It is not a match probability. Callers
must compare the previous fingerprint on replay, including after revocation.
"""
from __future__ import annotations

from dataclasses import replace
import re

from sqlalchemy import select

from ..models.workflow import Workflow
from . import nexo_semantics as meaning
from .development_nodes import NEXO_REVISION, active_development_nodes
from .semantic_advisor import _FUTURE, _plain, _role
from .semantic_objectives import is_outcome
from .semantic_plans import _digest


# The predictor exclusions in Semantic deliberately exclude contact data.
# Here those are explicit comparison methods. Credentials and future outcomes
# remain prohibited, including in the columns requested for projection.
_SECRETS = {"password", "passwd", "contrasena", "secret", "secreto", "token", "pin", "cvv", "cvc"}
_MEASURES = set(("salary salaries wage wages salario salarios sueldo sueldos renta ingresos income saldo balance "
                 "monto amount importe precio price ventas sales total promedio score puntaje edad age").split())
_KINDS = {
    "name": "nombre nombres apellido apellidos nom name names fullname firstname lastname surname forename",
    "email": "correo correos mail email emails correoelectronico",
    "phone": "tel telefono telefonos celular celulares movil mobile phone telephone cellphone whatsapp fono",
    "document": ("documento documentos doc identificacion identificadorpersonal cedula cc dni nit pasaporte passport "
                 "document identification ssn rut rfc"),
    "date": "fecha date nacimiento nac birth birthdate dob birthday fechanacimiento",
    "address": "direccion domicilio direccionpostal address street calle residencia residence",
    "key": "id key identifier identificador llave clave fk pk uuid codigo cod code",
    "city": "ciudad city municipio municipality",
    "country": "pais country",
}
_LABELS = {"name": "nombre", "email": "correo", "phone": "teléfono", "document": "documento",
           "date": "fecha", "address": "dirección", "exact": "igualdad exacta"}
_EVIDENCE = {
    "name": "Los nombres son comparables. Puede haber homónimos.",
    "email": "Los correos son comparables. Una dirección puede ser compartida.",
    "phone": "Los teléfonos son comparables. Un número puede cambiar de titular.",
    "document": "Ambos campos describen documentos. Un desacuerdo contradice la identidad.",
    "date": "Las fechas son comparables. Por sí solas no identifican a una persona.",
    "address": "Las direcciones son comparables. Puede haber varios residentes.",
    "exact": "Los atributos admiten igualdad literal. Esto no prueba la identidad.",
}
_BIRTH = {"nacimiento", "nac", "birth", "birthdate", "dob", "birthday", "fechanacimiento"}
_EVENT = {"alta", "ingreso", "registro", "apertura", "actualizacion", "registration",
          "enrollment", "joined", "signup", "updated", "expiracion", "vencimiento", "expiry"}
_CONTROLS = {"cutoff", "available_at", "observed_through", "event_at", "event_type"}
_FUTURE_TEXT = _FUTURE - {"observacion", "observado"}
_EXCLUDED = "El campo está excluido por Semantic o por el objetivo solicitado."


def _words(text):
    return set(_plain(re.sub(r"([A-Z])([A-Z][a-z])", r"\1 \2", text)).split())


def _kinds(text):
    words = _words(text)
    kinds = meaning._labels(words, _KINDS)
    if "email" in kinds:  # email_address, dirección de correo
        kinds.discard("address")
    if {"razon", "social"} <= words:
        kinds.add("name")
    if kinds - {"key"}:
        kinds.discard("key")
    return kinds


def _excluded_kinds(exclusions):
    """Translate category exclusions without widening a role-specific exclusion."""
    excluded = set()
    for item in exclusions:
        words = _words(item) - {"usar", "utilizar", "uses", "utilices", "incluir", "incluyas", "use",
                               "include", "por", "el", "la", "los", "las", "the", "de", "campo"}
        for kind in ("phone", "email", "address", "document", "name"):
            tokens = set(_KINDS[kind].split())
            if words & tokens and words <= tokens | {"electronico", "electronicos"}:
                excluded.add(kind)
    return excluded


def _forbidden(field, records, purpose, exclusions):
    """Restrictions shared by comparison, projection and temporal columns."""
    if "exclude" in field.technical or meaning._omitted(field, purpose[3]) or _attributes(field) & exclusions:
        return _EXCLUDED
    if field.technical & {"target", "observed_through"}:
        return "Semantic reserva el campo como objetivo o final de observación."
    texts = [*sorted(field.aliases), *(note.get("description", "") for _, note in records)]
    for text in texts:
        words = _words(text)
        if words & _SECRETS or {"api", "key"} <= words or {"clave", "privada"} <= words:
            return "No se admiten credenciales ni secretos."
        if words & _FUTURE_TEXT or _role(text, {}) == "target" or is_outcome(text, {}):
            return "El campo sugiere un objetivo o información posterior al corte."
    return None


def _attributes(field):
    # Declarations describe the entity, not necessarily this attribute.
    # A dictionary alias can clarify an otherwise opaque technical column.
    declared = {_plain(x) for x in field.declared}
    names = (field.aliases - declared) | {field.name}
    kinds = set().union(*(_kinds(x) for x in names))
    if len(kinds) > 1 and "key" in kinds:
        kinds.remove("key")
    return kinds


def _format(dtype, kind):
    base = str(dtype).split("(", 1)[0].lower()
    if base in {"string", "str", "utf8", "null"}:
        return True
    if kind != "control" and base in {"categorical", "enum"}:
        return True
    if kind in {"date", "control"}:
        return base in {"date", "datetime"}
    return kind in {"exact", "phone", "document"} and bool(re.fullmatch(r"u?int(?:8|16|32|64|128)", base))


def _comparison(a, b, kind, purpose):
    """Return a compatibility score, confidence in the meaning, and explanation."""
    first, second = _attributes(a), _attributes(b)
    if any(field.technical & _CONTROLS for field in (a, b)):
        return 0., False, "Semantic reserva una columna como control temporal o de evento."
    for field, kinds in ((a, first), (b, second)):
        for text in sorted(field.aliases):
            words = _words(text)
            if words & _MEASURES or _role(text, {}) in _CONTROLS:
                return 0., False, "Las medidas y los controles temporales no identifican una entidad."
            if kinds == {"document"} and words & {"tipo", "type"}:
                return 0., False, "El tipo de documento no identifica a una persona."
        if "feature" in field.technical and not kinds & {"name", "phone", "email", "address", "date", "document"}:
            return 0., False, "Semantic declara un atributo sin función de identificación reconocida."
    # Feature annotations may describe contact data or a birth date. Unlike
    # the deterministic join they do not have to be unique entity keys.
    status, score, blocked, why = meaning._pair(
        replace(a, technical=a.technical - {"feature"}), replace(b, technical=b.technical - {"feature"}), purpose)
    if blocked or status == "conflict":
        return 0., False, why
    if any(len(x) > 1 for x in (first, second)):
        return 0., False, "Hay señales contradictorias sobre el tipo de dato. Revisa los alias."
    known = first | second
    if len(known) > 1 and known != {"key", "document"}:
        return 0., False, "Los campos representan atributos distintos aunque sus valores coincidan."
    if known & {"country", "city"}:
        return 0., False, "El país o la ciudad no sirven como señal independiente de identidad."
    if "document" in known and kind == "exact":
        return 0., False, "Elige Documento para impedir que un número distinto se trate como una diferencia menor."
    if kind != "exact" and known - ({"document", "key"} if kind == "document" else {kind}):
        return 0., False, "La comparación elegida no corresponde al significado de las columnas."
    if known == {"date"}:
        dates = set().union(*(_words(x) for x in a.aliases | b.aliases))
        if dates & _BIRTH and dates & _EVENT:
            return 0., False, "El nacimiento y la fecha de un evento tienen significados distintos."
    if a.roles or b.roles or (a.domains | b.domains) == meaning._BRIDGE:
        return score, status == "aligned", why
    if not first or not second or known == {"key", "document"}:
        return min(score, .58), False, "No se puede confirmar el tipo de ambos atributos. Revisa la correspondencia."
    if known == {"key"}:
        return score, status == "aligned", why
    return .88, True, _EVIDENCE[kind]


def _temporal(field, side, dtype):
    expected = "cutoff" if side == 0 else "available_at"
    roles = (field.technical - {""}) | ({_role(x, {}) for x in field.aliases} & _CONTROLS)
    words = set().union(*(_words(x) for x in field.aliases))
    if (roles - {expected} or words & (_BIRTH | _MEASURES) or _attributes(field) - {"date"}
            or not _format(dtype, "control")):
        return "La fecha elegida es incompatible con el corte o la disponibilidad."
    return None


def _verdict(evidence, fingerprint, revisions, score=0., aligned=False):
    return {"status": "conflict" if not score else "aligned" if aligned else "uncertain",
            "score": round(score, 4), "blocked": not score, "evidence": evidence,
            "revisions": sorted(revisions), "fingerprint": fingerprint}


def assess(db, owner, identities, config, dates=None, intent=""):
    """Assess a validated two-source configuration without sampling either table."""
    dates = dates or [None, None]
    intent = intent.strip()
    comparisons, outputs = config["comparisons"], config["output_columns"]
    invalid = _digest(["nexo-identidad-1", "invalid"])
    if (len(identities) != 2 or not comparisons or len(dates) != 2
            or bool(dates[0]) != bool(dates[1]) or any(x["kind"] not in _LABELS for x in comparisons)):
        return _verdict(["Revisa las comparaciones y las dos fechas de la relación."], invalid, [])
    fields = {(i, c[key]) for c in comparisons for i, key in enumerate(("left", "right"))}
    fields.update((1, col) for col in outputs)
    fields.update((i, col) for i, col in enumerate(dates) if col)
    producers, types = {}, {}
    for i, name in sorted(fields):
        item = identities[i]
        if name not in item["schema"]:
            return _verdict(["Falta una columna seleccionada en el esquema."], invalid, [])
        wid = item.get("workflow_id")
        producers[i, name] = (wid, item["node_key"]) if type(wid) is int and wid > 0 else None
        types[i, name] = str(item["schema"][name])
    if db is not None:
        active = active_development_nodes(db, owner) if type(owner) is int else {}
        ids = {ref[0] for ref in producers.values() if ref}
        if NEXO_REVISION not in active.get("nexo", ()) or (ids and ids != set(db.scalars(
                select(Workflow.id).where(Workflow.id.in_(ids), Workflow.owner_id == owner)))):
            return _verdict(["La relación no está disponible para esta cuenta."], invalid, [])
    notes = meaning._metadata(db, owner, producers)
    records = {key: notes.get((producer, key[1]), ()) for key, producer in producers.items()}
    facts = [[key, producer, types[key], records[key]] for key, producer in producers.items()]
    fingerprint = _digest(["nexo-identidad-1", facts, config, dates, intent])
    revisions = {r for entries in records.values() for r, _ in entries}
    evidence = []
    if revisions:
        source = "revisión" if len(revisions) == 1 else "revisiones"
        evidence.append(f"Se aplicaron definiciones de Semantic · {source} " +
                        ", ".join(map(str, sorted(revisions))) + ".")
    purpose = meaning._intent(intent)
    exclusions = _excluded_kinds(purpose[3])
    definitions = {key: meaning._meaning(key[1], entries) for key, entries in records.items()}
    scores, aligned, roles = [], True, set()
    families = {}

    def reject(reason):
        return _verdict([*evidence, reason], fingerprint, revisions)

    for key, field in definitions.items():
        restricted = _forbidden(field, records[key], purpose, exclusions)
        if restricted:
            return reject(f"Tabla {key[0]+1} · {restricted}")
    for i, day in enumerate(dates):
        if day:
            error = _temporal(definitions[i, day], i, types[i, day])
            if error:
                return reject(f"Tabla {i+1} · {error}")
    for index, pair in enumerate(comparisons, 1):
        kind = pair["kind"]
        keys = [(0, pair["left"]), (1, pair["right"])]
        label = f"Comparación {index} · {_LABELS[kind]}"
        if kind in exclusions:
            return reject(f"{label} · {_EXCLUDED}")
        if any(name == dates[i] or not _format(types[i, name], kind) for i, name in keys):
            return reject(f"{label} · Revisa el tipo de dato y las fechas de control.")
        a, b = (definitions[key] for key in keys)
        score, certain, reason = _comparison(a, b, kind, purpose)
        evidence.append(f"{label} · {reason}")
        if not score:
            return _verdict(evidence, fingerprint, revisions)
        # A literal comparison of a second surname, phone, etc. must not
        # turn one attribute into two votes under different method names.
        for family in sorted((_attributes(a) | _attributes(b)) & set(_LABELS)):
            if families.setdefault(family, kind) != kind:
                return reject(f"{label} · Usa el mismo tipo al repetir un atributo de identidad.")
        roles.update(a.named_roles | b.named_roles)
        scores.append(score)
        aligned &= certain
    if len(roles) > 1:
        return reject("Las comparaciones mezclan roles distintos. Selecciona atributos de la misma persona.")
    return _verdict(evidence, fingerprint, revisions, min(scores), aligned)
