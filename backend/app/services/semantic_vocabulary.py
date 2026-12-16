"""Owner-scoped business concepts. Metadata never grants permission to read a source."""
from __future__ import annotations

import csv
import io
import json
from collections import defaultdict
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator
from sqlalchemy import select, update

from ..models.development_node import SemanticEnterpriseDictionary, SemanticVocabulary
from ..models.user import User
from .semantic_advisor import _brief, _plain, _role
from .semantic_catalog import catalog
from .semantic_embeddings import _NEGATED
from .semantic_graph import KnowledgeColumn
from .semantic_knowledge import annotations
from .semantic_plans import _digest
from .semantic_objectives import restricted_predictor


class ManifestInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    text: str = Field(min_length=1, max_length=2_000_000)
    fingerprint: Optional[str] = Field(default=None, pattern=r"^[a-f0-9]{64}$")


class BusinessTerm(KnowledgeColumn):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    concept: str = Field(min_length=1, max_length=120)
    column: str = Field(default="", max_length=255)
    source: str = Field(default="", max_length=64)
    workflow_id: Optional[int] = Field(default=None, ge=1, le=2**31 - 1)
    objectives: list[str] = Field(default_factory=list, max_length=16)

    @model_validator(mode="after")
    def validate_term(self):
        if not _plain(self.concept) or any(not _plain(x) or len(x) > 120 for x in self.objectives):
            raise ValueError("Revisa los nombres de conceptos y objetivos.")
        if self.role == "entity" and not self.entity:
            raise ValueError("Declara el nombre de la entidad.")
        if self.role != "entity" and self.entity:
            raise ValueError("Indica la entidad solo en su columna de identificación.")
        if len(self.aliases) >= 16:
            raise ValueError("Se admiten hasta 15 alias más el concepto.")
        return self


def parse_manifest(text):
    text = text.lstrip("\ufeff").strip()
    try:
        if text.startswith("["):
            rows = json.loads(text)
        else:
            first = text.splitlines()[0]
            delimiter = max((",", ";", "\t"), key=first.count)
            reader = csv.DictReader(io.StringIO(text), delimiter=delimiter, strict=True)
            headers = reader.fieldnames or []
            if len(headers) != len(set(headers)) or "concept" not in headers:
                raise ValueError("Revisa los encabezados. Se requiere concept y cada columna debe ser única.")
            rows = []
            for raw in reader:
                if None in raw or None in raw.values():
                    raise ValueError("Hay una fila con un número de campos incorrecto.")
                rows.append({k: ([v.strip() for v in value.split("|") if v.strip()]
                                 if k in {"aliases", "objectives"} else value)
                             for k, value in raw.items() if value.strip()})
                if len(rows) > 5000:
                    break
    except (csv.Error, json.JSONDecodeError, IndexError, RecursionError):
        raise ValueError("Usa CSV con encabezado o una lista JSON de definiciones.") from None
    if not isinstance(rows, list) or not 1 <= len(rows) <= 5000:
        raise ValueError("El catálogo admite entre 1 y 5.000 definiciones.")
    terms = []
    for index, row in enumerate(rows, 1):
        try:
            terms.append(BusinessTerm.model_validate(row).model_dump())
        except ValidationError as exc:
            issue = exc.errors()[0]
            key = ".".join(map(str, issue["loc"])) or "concept"
            raise ValueError(f"Revisa la definición {index}, campo {key}. Usa solo metadatos de la plantilla.") from None
    return terms


def vocabulary(db, owner_id, *, model=SemanticVocabulary):
    row = db.get(model, owner_id, populate_existing=True)
    return (row.version, row.entries) if row else (0, [])


def prepare_manifest(db, owner_id, payload):
    terms = parse_manifest(payload.text)
    return bind_terms(db, owner_id, terms)


def bind_terms(db, owner_id, terms, *, model=SemanticVocabulary):
    sources, truncated, _ = catalog(db, owner_id)
    version, old = vocabulary(db, owner_id, model=model)
    by_column = defaultdict(list)
    for s in sources:
        for field in s["schema"]:
            by_column[field].append((s["workflow_id"], s["node_key"]))
    bound, unresolved = set(), []
    for term in terms:
        field = term["column"]
        refs = [(wf, node) for wf, node in by_column.get(field, [])
                if (not term["source"] or term["source"] == node)
                and (not term["workflow_id"] or term["workflow_id"] == wf)]
        # A partial catalog cannot establish uniqueness of an unqualified column.
        # A physical table name is not permission to resolve a similarly named local field.
        external_only = term.get("origin") and not term["source"]
        if external_only or len(refs) != 1 or (truncated and not (term["workflow_id"] and term["source"])):
            unresolved.append(term["concept"])
            term["bound"] = False
            continue
        key = (*refs[0], field)
        if key in bound:
            raise ValueError("Hay varias definiciones para la misma columna. Agrupa sus alias y objetivos.")
        bound.add(key)
        term.update(workflow_id=refs[0][0], source=refs[0][1], bound=True)
    return {"version": version, "previous": len(old), "total": len(terms), "bound": len(bound),
            "unresolved": unresolved[:30], "truncated": truncated, "sample": terms[:10],
            "fingerprint": _digest([version, terms])}, terms


def activate_manifest(db, owner_id, payload):
    db.execute(update(User).where(User.id == owner_id).values(id=User.id))
    result, entries = prepare_manifest(db, owner_id, payload)
    return save_terms(db, owner_id, payload.fingerprint, result, entries)


def save_terms(db, owner_id, fingerprint, result, entries, *, model=SemanticVocabulary):
    if fingerprint != result["fingerprint"]:
        raise ValueError("La propuesta del catálogo cambió. Vuelve a revisarla antes de activar.")
    row = db.get(model, owner_id)
    if row is None:
        row = model(owner_id=owner_id)
        db.add(row)
    row.version, row.entries = result["version"] + 1, entries
    db.commit()
    return {"version": row.version, "total": len(entries)}


def enterprise_annotations(db, owner_id, terms, *, model=SemanticEnterpriseDictionary):
    inherit = annotations(db, owner_id)
    glossary = defaultdict(dict)
    for t in terms:
        if t["bound"]:
            glossary[t["workflow_id"], t["source"]][t["column"]] = t
    overrides = {(r.workflow_id, r.node_key): r.columns for r in db.scalars(
        select(model).where(model.owner_id == owner_id)
        .execution_options(populate_existing=True))}

    def apply(workflow_id, node_key, inherited):
        result = inherit(workflow_id, node_key, inherited)
        key = workflow_id, node_key
        for name, term in glossary[key].items():
            previous = result.get(name, {})
            role = previous.get("role") or _role(name, previous)
            # The catalog may supply meaning but cannot turn controls or exclusions into predictors.
            if role == "exclude" or (role and term["role"] and role != term["role"] and term["role"] != "exclude"):
                continue
            aliases = list(dict.fromkeys([term["concept"], *term["aliases"], *previous.get("aliases", [])]))
            result[name] = {**previous, "role": term["role"] or role, "aliases": aliases[:16],
                            "entity": term["entity"] or previous.get("entity", ""),
                            "description": term["description"] or previous.get("description", ""),
                            "concept": term["concept"], "objectives": term["objectives"]}
            if "origin" in term:
                result[name].update(origin=term["origin"], related=term["related"])
        for field, current in overrides.get(key, {}).items():
            old = result.get(field, {})
            if old.get("role") != "exclude":
                result[field] = {**old, **current}
        return result
    return apply


def match_domain(question, terms):
    """Match custom vocabulary, including paraphrases outside the bundled neural taxonomy."""
    head, _, _, _, _, ambiguous = _brief(question, [])
    text = _plain(head)
    if not text or ambiguous or _NEGATED.search(_plain(question)):
        return "", [], True
    phrases = defaultdict(set)
    for term in terms:
        for name in term["objectives"]:
            phrases[_plain(name)].add(name)
        if term["role"] in ("target", "event_at"):
            for phrase in [term["concept"], *term["aliases"]]:
                if phrase:
                    phrases[_plain(phrase)].add(term["concept"])
    if not phrases:
        return "", [], False
    hits = {phrase for phrase in phrases if phrase and f" {phrase} " in f" {text} "}
    exact = {name for phrase in hits for name in phrases[phrase]
             if not any(phrase != other and f" {phrase} " in f" {other} " for other in hits)}
    if exact:
        ranked = [{"name": n, "score": 1.0} for n in sorted(exact)]
        return (ranked[0]["name"] if len(ranked) == 1 else ""), ranked[:5], len(ranked) > 1
    # Approximate matches are shown for review. They never change the population or the label.
    from sklearn.feature_extraction.text import TfidfVectorizer
    labels = list(phrases)
    vectors = TfidfVectorizer(analyzer="char_wb", ngram_range=(3, 5), max_features=30000).fit_transform([*labels, text])
    scores = (vectors[:-1] @ vectors[-1].T).tocoo()
    best = {}
    for idx, score in zip(scores.row, scores.data):
        if score >= .32:
            for name in phrases[labels[idx]]:
                best[name] = max(float(score), best.get(name, 0))
    return "", [{"name": n, "score": round(s, 4)} for n, s in sorted(best.items(), key=lambda p: -p[1])[:5]], False


def domain_signals(proposal, question, domain, terms):
    """Add only unambiguous governed variables on confirmed, direct paths."""
    key = _plain(domain)
    relevant = [t for t in terms if key and key in map(_plain, t["objectives"]) and t["role"] in ("", "feature")]
    sources = {(s["workflow_id"], s["node_key"]): s for s in proposal["sources"]}
    routes = {(r["execution_id"], r["node_key"]): r for r in proposal["graph"]["routes"]}
    obs = proposal["observations"]
    _, _, _, _, requested, ambiguous = _brief(question, [])
    available, missing = defaultdict(list), []
    for t in relevant:
        source = sources.get((t["workflow_id"], t["source"])) if t["bound"] else None
        field = t["column"]
        meta = source["metadata"].get(field, {}) if source else {}
        if not source or field not in source["schema"] or meta.get("concept") != t["concept"]:
            missing.append(t["concept"])
            continue
        ref = source["execution_id"], source["node_key"]
        route = routes.get(ref)
        if not route or route["state"] != "direct" or not obs or restricted_predictor(field, meta, obs["target_column"], question):
            missing.append(t["concept"])
            continue
        if not source["schema"][field].startswith(("Int", "UInt", "Decimal", "Float", "Boolean", "String")):
            missing.append(t["concept"])
            continue
        available[_plain(t["concept"])].append((t, route))
    if obs and not ambiguous and not requested and not _NEGATED.search(_plain(question)):
        reserved = {_plain(v) for k, v in obs.items() if k.endswith("_column")}
        histories = proposal["histories"]
        outputs = {_plain(f["output"]) for h in histories for f in h["features"]}
        for candidates in available.values():
            if len(candidates) != 1:
                proposal["questions"].append("Varias fuentes definen «" + candidates[0][0]["concept"] + "». Elige la publicación.")
                continue
            t, route = candidates[0]
            col = t["column"]
            if _plain(col) in reserved | outputs or len(outputs) >= 64:
                continue
            h = next((h for h in histories if (h["execution_id"], h["node_key"]) ==
                      (route["execution_id"], route["node_key"])), None)
            if not h:
                if len(histories) >= 8:
                    break
                h = {k: route[k] for k in ("execution_id", "node_key", "entity_column", "available_at_column")}
                h["features"] = []
                histories.append(h)
            h["features"].append({"column": col, "output": col, "operation": "latest", "window_days": None})
            outputs.add(_plain(col))
            if col not in route["variables"]:
                route["variables"].append(col)
            proposal["recommendations"].insert(0, {"execution_id": h["execution_id"], "node_key": h["node_key"],
                "column": col, "kind": "related", "reason": f"El catálogo vincula «{t['concept']}» con «{domain}»."})
        if histories:
            proposal["questions"] = [q for q in proposal["questions"] if not q.startswith("Selecciona variables de un historial")]
    return list(dict.fromkeys(missing))
