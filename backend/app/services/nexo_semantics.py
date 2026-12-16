"""Role and domain evidence for Nexo. No values or samples are examined here.

A physical match does not prove identity. Explicitly incompatible dictionary
declarations and exclusions are vetoes. Lexical matches are explanations for
human review, never authorization to open another publication or bind a key.
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
import re

from sqlalchemy import JSON, and_, func, or_, select, true, type_coerce

from ..models.development_node import (
    SemanticContextDictionary, SemanticContextVocabulary, SemanticDictionary,
    SemanticEnterpriseDictionary, SemanticKnowledgeDictionary, SemanticVocabulary,
)
from ..models.workflow import Workflow
from .development_nodes import (
    NEXO_REVISION, SEMANTIC_CONTEXT_REVISION, SEMANTIC_DATASET_REVISION,
    SEMANTIC_ENTERPRISE_REVISION, SEMANTIC_KNOWLEDGE_REVISION, active_development_nodes,
)
from .semantic_advisor import _ENTITIES, _plain, _terms, entity_key
from .semantic_plans import _digest
from .semantic_understanding import _clauses, _text

_DICTIONARIES = {
    SEMANTIC_DATASET_REVISION: SemanticDictionary,
    SEMANTIC_KNOWLEDGE_REVISION: SemanticKnowledgeDictionary,
    SEMANTIC_ENTERPRISE_REVISION: SemanticEnterpriseDictionary,
    SEMANTIC_CONTEXT_REVISION: SemanticContextDictionary,
}
_CATALOGS = {
    SEMANTIC_ENTERPRISE_REVISION: SemanticVocabulary,
    SEMANTIC_CONTEXT_REVISION: SemanticContextVocabulary,
}
_ROLES = {
    "titular": "titular titulares titularidad propietario propietarios owner owners holder holders accountholder cardholder",
    "beneficiario": "beneficiario beneficiaria beneficiarios beneficiarias beneficiary beneficiaries",
    "cotitular": "cotitular cotitulares coholder coholders",
    "remitente": "remitente remitentes ordenante ordenantes sender senders originator payer pagador",
    "destinatario": "destinatario destinatarios receptor receptores recipient recipients receiver payee",
    "avalista": "avalista avalistas codeudor codeudores guarantor guarantors cosigner",
    "deudor": "deudor deudores prestatario borrower borrowers debtor",
}
_DOMAINS = {
    **_ENTITIES,
    "persona": "persona personas person persons individual individuals",
    "transacción": "transaccion transacciones transaction transactions movimiento movimientos",
    "empleado": "empleado empleados employee employees trabajador trabajadores",
    "proveedor": "proveedor proveedores supplier suppliers vendor vendors",
    "vehículo": "vehiculo vehiculos vehicle vehicles",
    "tarjeta": "tarjeta tarjetas card cards",
    "pedido": "pedido pedidos order orders",
    "dispositivo": "dispositivo dispositivos device devices",
    "sucursal": "sucursal sucursales branch branches",
    "país": "pais paises country countries",
}
_PEOPLE = {"cliente", "usuario", "persona"}
_BRIDGE = {"cuenta", "contrato"}
_GENERIC = {"id", "key", "codigo", "cod", "llave", "num", "numero", "number", "code",
            "identificador", "identifier", "fk", "pk", "clave"}
_NON_KEYS = {"target", "cutoff", "available_at", "observed_through", "event_at", "event_type", "feature"}
_FACTS = ("role", "entity", "aliases", "description", "concept")


def _vocabulary(db, owner, model, selected):
    """Filter the owner's JSON manifest in SQL, before pulling terms into Python."""
    dialect = db.get_bind().dialect.name
    if dialect not in {"sqlite", "postgresql"}:
        return
    expand = func.json_each if dialect == "sqlite" else func.json_array_elements
    terms = expand(model.entries).table_valued("value")
    term = type_coerce(terms.c.value, JSON)
    allowed = or_(*(and_(term["workflow_id"].as_integer() == wid, term["source"].as_string() == key,
                         term["column"].as_string().in_(sorted(columns)))
                    for (wid, key), columns in selected.items()))
    stmt = (select(term).select_from(model).join(terms, true())
            .where(model.owner_id == owner, term["bound"].as_boolean().is_(True), allowed))
    for entry in db.scalars(stmt):
        if isinstance(entry, dict) and entry.get("bound") is True:
            yield entry


def _annotations(db, owner, model, selected):
    """Return just the fields in candidate keys, even for wide publications."""
    fields = func.json_each(model.columns).table_valued("key", "value")
    allowed = or_(*(and_(model.workflow_id == wid, model.node_key == key,
                         fields.c.key.in_(sorted(names))) for (wid, key), names in selected.items()))
    stmt = (select(model.workflow_id, model.node_key, fields.c.key, type_coerce(fields.c.value, JSON))
            .select_from(model).join(fields, true()).where(model.owner_id == owner, allowed))
    return db.execute(stmt)


def _metadata(db, owner, producers):
    notes = defaultdict(list)

    def add(source, name, revision, entry):
        if isinstance(entry, dict):
            facts = {k: entry[k] for k in _FACTS if entry.get(k)}
            if facts:
                notes[source, name].append((revision, facts))

    if db is None or type(owner) is not int:
        return notes
    grants = active_development_nodes(db, owner)
    revisions = set(grants.get("semantic", ())) & _DICTIONARIES.keys()
    if not revisions or NEXO_REVISION not in grants.get("nexo", ()):
        return notes
    selected = defaultdict(set)
    for (_, name), source in producers.items():
        if source:
            selected[source].add(name)
    if not selected:
        return notes
    # The caller already validated the publication and private producer grants.
    # Check ownership again before reading any dictionary for the pair.
    owned = set(db.scalars(select(Workflow.id).where(
        Workflow.id.in_({wid for wid, _ in selected}), Workflow.owner_id == owner)))
    selected = {p: names for p, names in selected.items() if p[0] in owned}
    if not selected:
        return notes
    for revision in sorted(revisions):
        model = _DICTIONARIES[revision]
        for wid, key, name, entry in _annotations(db, owner, model, selected):
            add((wid, key), name, revision, entry)
        if revision in _CATALOGS:
            for item in _vocabulary(db, owner, _CATALOGS[revision], selected):
                source = (item["workflow_id"], item["source"])
                if item["column"] in selected.get(source, ()):
                    add(source, item["column"], revision, item)
    return notes


def _tokens(value):
    text = _plain(re.sub(r"([A-Z])([A-Z][a-z])", r"\1 \2", value))
    # Split compact identifiers such as CLIENTEID without treating a bare
    # identifier on both sides as evidence of the same business entity.
    text = re.sub(r"\b(?:id|codigo|cod)([a-z]{4,})\b", r"\1", text)
    text = re.sub(r"\b([a-z]{4,})(?:id|key)\b", r"\1", text)
    return set(text.split()) - _GENERIC


def _labels(words, vocabulary):
    return {name for name, synonyms in vocabulary.items() if words.intersection(synonyms.split())}


def entity_name(name):
    """A numeric beneficiary, branch or holder is not an additive measure."""
    words = _tokens(name)
    return bool(_labels(words, _ROLES) or _labels(words, _DOMAINS))


def repair_contracts(db, owner, identities, options):
    """Do not promote an ID, excluded field or outcome to a measure or tie breaker."""
    fields = {}
    for option in options:
        name = option["measure"] or option["order_by"]
        if name:
            i = option["table"]
            source = identities[i]
            fields[i, name] = (source["workflow_id"], source["node_key"]) if source["workflow_id"] else None
    notes = _metadata(db, owner, fields) if fields else {}
    approved = {}
    for option in options:
        name = option["measure"] or option["order_by"]
        source = fields.get((option["table"], name))
        records = notes.get((source, name), ())
        roles = {facts.get("role") for _,facts in records}
        if roles & {"entity", "event_type", "target", "exclude", "observed_through"}:
            continue
        if option["measure"] and roles & {"cutoff", "event_at", "available_at"}:
            continue
        approved[option["id"]] = _digest([source, name, records])
    return approved


def _intent(text):
    # Also handle common contrasts that are not feature exclusions in Semantic.
    text = re.sub(r"\b(?:en vez de|en lugar de|rather than|instead of|no (?:quiero )?(?:al|el|la|del|por)|not the)\b",
                  " excluye ", text, flags=re.I)
    text = re.sub(r"\b(?:no|not) (?!solo\b|only\b)", " excluye ", text, flags=re.I)
    text = re.sub(r"\b(?:sino|but)\b", " usando ", text, flags=re.I)
    head, request, excluded = _clauses(text)
    positive = " ".join((head, request)).strip()
    words = _tokens(positive)
    return positive, _labels(words, _ROLES), _labels(words, _DOMAINS), excluded


@dataclass
class _Meaning:
    name: str
    domains: set
    roles: set
    named_roles: set
    declared: set
    technical: set
    revisions: set
    aliases: set
    terms: set


def _meaning(name, notes):
    technical, declared, aliases, descriptions = set(), set(), {name}, set()
    for _, note in notes:
        technical.add(note.get("role", ""))
        if note.get("entity"):
            declared.add(entity_key(note["entity"]))
        aliases.update(note.get("aliases", []))
        if note.get("concept"):
            aliases.add(note["concept"])
        if note.get("description"):
            descriptions.add(note["description"])
    words = _tokens(" ".join(sorted(aliases | declared)))
    context = _tokens(" ".join(sorted(descriptions)))
    named_roles = _labels(words, _ROLES)
    roles = named_roles or _labels(context, _ROLES)
    domains = _labels(_tokens(" ".join(sorted(declared))), _DOMAINS)
    if not domains:
        domains = _labels(words, _DOMAINS) or _labels(context, _DOMAINS)
        if roles and (not domains or domains <= _PEOPLE | {"cuenta", "tarjeta", "contrato", "póliza", "crédito"}):
            domains = {"persona"}
    # Names, aliases and exact declarations can disambiguate an identifier.
    # The description contributes only soft evidence, never raw output text.
    document = " ".join(sorted(words | context))
    terms = (_terms(document) | set(_text(document).split())) - _GENERIC
    return _Meaning(name, domains, roles, named_roles, declared, technical, {r for r, _ in notes},
                    {_plain(x) for x in aliases | declared}, terms)


def _omitted(key, exclusions):
    for item in exclusions:
        words = _tokens(item) - {"usar", "utilizar", "incluir", "quiero", "use", "include", "a", "al", "por"}
        if _plain(item) in key.aliases:
            return True
        roles = _labels(words, _ROLES)
        if roles:
            if roles & key.named_roles:
                return True
        elif words and (words <= _tokens(key.name) or len(words) == 1 and _labels(words, _DOMAINS) & key.domains):
            return True
    return False


def _entity_family(entity):
    """Respect custom business declarations. Shared fragments are not aliases."""
    words = _tokens(entity)
    if _labels(words, _ROLES):
        return "persona"
    labels = _labels(words, _DOMAINS)
    if len(labels) == 1 and len(words) == 1:
        return next(iter(labels))
    return entity


def _pair(a, b, intent):
    positive, requested, focus, exclusions = intent
    technical = a.technical | b.technical
    if "exclude" in technical:
        return "conflict", 0., True, "Semantic excluye al menos una de las llaves."
    if technical & _NON_KEYS:
        return "conflict", 0., True, "Semantic asignó a una llave una función incompatible con la identificación."
    if _omitted(a, exclusions) or _omitted(b, exclusions):
        return "conflict", 0., True, "La intención excluye una llave o un rol de este cruce."
    declarations = {_entity_family(x) for x in a.declared | b.declared}
    if len(declarations) > 1 and not (declarations <= _PEOPLE or declarations <= _BRIDGE):
        return "conflict", 0., True, "Semantic declara entidades incompatibles para estas llaves."
    for key in (a, b):
        if len(key.declared) > 1 and len(_labels(_tokens(" ".join(sorted(key.declared))), _ROLES)) > 1:
            return "conflict", 0., True, "Semantic declara roles contradictorios para la misma llave."
    if len(a.roles) > 1 or len(b.roles) > 1:
        return "uncertain", .25, False, "Una columna sugiere varios roles. Confirma cuál identifica."
    if a.roles and b.roles and a.roles != b.roles:
        roles = " y ".join(sorted(a.roles | b.roles))
        if a.named_roles and b.named_roles:
            return "conflict", .03, True, f"Los roles de {roles} son distintos aunque coincidan los valores."
        return "uncertain", .25, False, f"Las descripciones mencionan roles distintos, {roles}. Verifica la identidad."
    domains = a.domains | b.domains
    if any(len(k.domains) > 1 for k in (a, b)):
        return "uncertain", .35, False, "El nombre admite varias entidades. Revisa el significado de la llave."
    if domains == _BRIDGE:
        return "uncertain", .58, False, "Cuenta y contrato pueden vincularse mediante una correspondencia documentada."
    if len(domains) > 1 and not domains <= _PEOPLE:
        labels = " y ".join(sorted(domains))
        return "conflict", .10, False, f"Las llaves sugieren entidades distintas, {labels}."
    roles = a.roles | b.roles
    if roles:
        role = next(iter(roles))
        if len(requested) == 1 and role not in requested:
            return "conflict", .08, False, f"El rol de {role} difiere del solicitado."
        if len(requested) > 1:
            return "uncertain", .40, False, "La intención menciona varios roles. Elige cuál debe guiar el cruce."
        if not (a.named_roles or b.named_roles):
            return "uncertain", .55, False, f"Una descripción menciona el rol de {role}. Confirma la identidad."
        if roles == requested:
            if not a.domains or not b.domains:
                return "uncertain", .72, False, f"Se reconoce el rol de {role}. Falta confirmar la otra llave."
            return "aligned", .98, False, f"El rol de {role} coincide con el solicitado. Verifica la identidad."
        if a.roles == b.roles:
            return "aligned", .90, False, f"Ambas llaves indican el rol de {role}."
        return "uncertain", .61, False, f"El rol de {role} es posible. Confirma si es la persona que buscas."
    if len(focus) == 1 and a.domains == b.domains == focus:
        domain = next(iter(focus))
        return "aligned", .97, False, f"Las dos llaves sugieren la entidad solicitada, {domain}."
    if a.declared and a.declared == b.declared:
        return "aligned", .95, False, "Ambas llaves comparten la entidad declarada en Semantic."
    if a.domains and b.domains:
        if a.domains == b.domains:
            domain = next(iter(domains))
            return "aligned", .86, False, f"Las dos llaves sugieren la entidad {domain}."
        return "aligned", .75, False, "Ambas llaves identifican personas. Revisa que usen el mismo identificador."
    if positive and (a.revisions or b.revisions):
        # Reuse the bilingual and inflection-normalized local representation.
        # Generic vocabulary alone can never turn an unknown key into a match.
        query = _terms(_plain(positive)) | set(_text(positive).split())
        if query & (a.terms | b.terms):
            return "uncertain", .57, False, "El vocabulario de Semantic coincide con parte de la solicitud. Valida la entidad."
    return "uncertain", .32, False, "Los nombres y las definiciones no bastan para confirmar que sea la misma entidad."


def _fields(route):
    for step in route["steps"]:
        for n, (left, right) in enumerate(zip(step["left_on"], step["right_on"]), 1):
            yield (step["left"], left), (step["right"], right), n


def assess(db, owner, frames, identities, routes, intent=""):
    """Return explanations and a scoped digest, independent of coverage and row values."""
    producers = {}
    definitions = {}
    fields = {key for route in routes for a, b, _ in _fields(route) for key in (a, b)}
    for i, name in fields:
        identity = identities[i] if identities and i < len(identities) else None
        if isinstance(identity, dict):
            wid, key = identity.get("workflow_id"), identity.get("node_key")
            columns = identity.get("schema")
            if columns is None:
                columns = frames[i].columns if frames and frames[i] is not None else ()
            if type(wid) is int and wid > 0 and key and name in columns:
                producers[i, name] = (wid, key)
        producers.setdefault((i, name), None)
    notes = _metadata(db, owner, producers)
    for (i, name), producer in producers.items():
        entries = notes.get((producer, name), ())
        definitions[i, name] = (_meaning(name, entries), _digest([producer, name, entries]))
    purpose = _intent(intent)
    answers = {}
    for route in routes:
        evidence, signatures, scores, statuses = [], [], [], set()
        blocked, revisions = False, set()
        for a, b, n in _fields(route):
            first, sig_a = definitions[a]
            second, sig_b = definitions[b]
            signatures.append([sig_a, sig_b])
            status, score, veto, reason = _pair(first, second, purpose)
            origin = sorted(first.revisions | second.revisions)
            prefix = f"t{a[0]+1} → t{b[0]+1} · llave {n}"
            if origin:
                revisions.update(origin)
                prefix += " · Semantic · revisión " + ", ".join(map(str, origin))
            evidence.append(f"{prefix} · {reason}")
            scores.append(score)
            statuses.add(status)
            blocked |= veto
        status = "conflict" if "conflict" in statuses else "uncertain" if "uncertain" in statuses else "aligned"
        score = min(scores) if status == "conflict" else (min(scores) + sum(scores) / len(scores)) / 2
        answers[route["id"]] = {
            "status": status, "score": round(score, 4), "blocked": blocked, "evidence": evidence,
            "revisions": sorted(revisions),
            "fingerprint": _digest(["nexo-significado-1", signatures, intent.strip()]),
        }
    return answers
