"""Permission-preserving model memory. Only explicitly reviewed business summaries are portable."""
from __future__ import annotations

from collections import defaultdict
from statistics import median
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import select, update

from ..models.development_node import SemanticContribution, SemanticEnterprisePlan
from ..models.user import User
from .semantic_advisor import _plain, entity_key
from .semantic_embeddings import _NEGATED
from .semantic_plans import _digest
from .semantic_objectives import restricted_predictor


class Measurement(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, strict=True, allow_inf_nan=False)
    concept: str = Field(min_length=1, max_length=120)
    importance: float = Field(ge=-1e100, le=1e100)
    folds: int = Field(ge=1, le=10000)


class Contribution(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True, allow_inf_nan=False)
    version: int = Field(ge=1, le=1)
    objective: str = Field(min_length=1, max_length=160)
    entity: str = Field(min_length=1, max_length=100)
    horizon_days: int = Field(ge=1, le=3650)
    metric: Literal["balanced_accuracy", "mae"]
    features: list[Measurement] = Field(min_length=1, max_length=64)

    @model_validator(mode="after")
    def distinct(self):
        labels = {_plain(m.concept) for m in self.features}
        if not _plain(self.objective) or not _plain(self.entity) or "" in labels or len(labels) != len(self.features):
            raise ValueError("Indica objetivo, entidad y conceptos de negocio únicos.")
        if self.metric == "balanced_accuracy" and any(abs(m.importance) > 1 for m in self.features):
            raise ValueError("La importancia se expresa como diferencia de exactitud balanceada, entre −1 y 1.")
        return self


def _summary_id(summary):
    values = sorted([_plain(f["concept"]), float(f["importance"]) or 0.0, f["folds"]] for f in summary["features"])
    return _digest([_plain(summary["objective"]), entity_key(summary["entity"]), summary["horizon_days"],
                    summary["metric"], values])


def import_summary(db, owner_id, payload):
    data = payload.model_dump(mode="json")
    key = _summary_id(data)
    db.execute(update(User).where(User.id == owner_id).values(id=User.id))
    if db.get(SemanticContribution, (owner_id, key)):
        raise ValueError("El resumen ya está incorporado.")
    db.add(SemanticContribution(owner_id=owner_id, digest=key, summary=data))
    db.commit()
    return {"digest": key}


def contributions(db, owner_id):
    rows = db.scalars(select(SemanticContribution).where(SemanticContribution.owner_id == owner_id)
                      .order_by(SemanticContribution.created_at.desc()).limit(100))
    return [{"digest": r.digest, **r.summary} for r in rows]


def forget(db, owner_id, digest):
    row = db.get(SemanticContribution, (owner_id, digest))
    if not row:
        raise ValueError("El aporte no está disponible.")
    db.delete(row)
    db.commit()
    return {"deleted": True}


def summarize(data, *, portable=False):
    """Exclude physical names from portable summaries. Keep aggregate formulas distinct."""
    plan, report = data["plan"], data["experiment"]
    if report["status"] != "ok" or not plan["objective"] or not plan["entity"]:
        return None
    names = {}
    target = (plan.get("observations") or {}).get("target_column", "")
    for history, source in zip(plan["histories"], data["lineage"][1:]):
        for f in history["features"]:
            note = source["metadata"].get(f["column"], {})
            if restricted_predictor(f["column"], note, target, plan.get("question", "")):
                continue
            concept = note.get("concept")
            if not concept and not portable:
                concept = f["column"]
            if not concept:
                continue
            if f["operation"] != "latest":
                concept += f" · {f['operation']} {f['window_days']}d"
            names[f["output"]] = concept
    if not portable:
        for d in plan["derived"]:
            names[d["output"]] = d["output"]
    measures = []
    for f in report["features"]:
        concept = names.get(f["output"])
        if (concept and len(concept) <= 120 and f["importance"] is not None and f["folds"]
                and abs(f["importance"]) <= 1e100 and not f["warning"] and _plain(concept)):
            measures.append({"concept": concept, "importance": f["importance"], "folds": f["folds"]})
    # A name collision across producers has no unique business interpretation.
    counts = defaultdict(int)
    for item in measures:
        counts[_plain(item["concept"])] += 1
    measures = [item for item in measures if counts[_plain(item["concept"])] == 1]
    if not measures:
        return None
    return {"version": 1, "objective": plan["objective"], "entity": plan["entity"],
            "horizon_days": plan["horizon_days"], "metric": report["metric"], "features": measures}


def model_memory(db, owner_id, proposal, objective, question):
    """Group comparable studies without mixing metric scales, owners, or repeated pins."""
    entity, days = proposal.get("entity"), proposal.get("horizon_days")
    empty = {"local": 0, "imported": 0, "signals": []}
    if not entity or not objective or not days or _NEGATED.search(_plain(question)):
        return empty
    def compatible(item):
        return item and _plain(item["objective"]) == _plain(objective) and item["horizon_days"] == days and (
            entity_key(item["entity"]) == entity_key(entity))
    seen, results, counts = set(), defaultdict(list), {"local": 0, "imported": 0}
    def consume(data, kind):
        if not compatible(data):
            return
        key = _summary_id(data)
        if key in seen:
            return
        seen.add(key)
        counts[kind] += 1
        for measurement in data["features"]:
            results[_plain(measurement["concept"]), data["metric"], kind].append(measurement)
    imported = [item for item in contributions(db, owner_id) if compatible(item)]
    rows = db.scalars(select(SemanticEnterprisePlan).where(SemanticEnterprisePlan.owner_id == owner_id)
                      .order_by(SemanticEnterprisePlan.id.desc()).limit(100))
    for row in rows:
        if not compatible(row.definition["plan"]):
            continue
        consume(summarize(row.definition), "local")
        if imported:
            shared = summarize(row.definition, portable=True)
            if shared:
                seen.add(_summary_id(shared))
    for data in imported:
        consume(data, "imported")
    if not results:
        return empty
    wanted = {key for key, _, _ in results}
    eligible = defaultdict(list)
    direct = {(r["execution_id"], r["node_key"]) for r in proposal["graph"]["routes"] if r["state"] == "direct"}
    target = (proposal["observations"] or {}).get("target_column", "")
    for source in proposal["sources"]:
        if (source["execution_id"], source["node_key"]) not in direct:
            continue
        for col, dtype in source["schema"].items():
            note = source["metadata"].get(col, {})
            if not dtype.startswith(("Int", "UInt", "Decimal", "Float", "String", "Boolean")):
                continue
            key = _plain(note.get("concept") or col)
            if key not in wanted or restricted_predictor(col, note, target, question):
                continue
            eligible[key].append({"execution_id": source["execution_id"], "node_key": source["node_key"],
                                  "column": col, "governed": bool(note.get("concept"))})
    signals = []
    for (key, metric, kind), items in results.items():
        refs = [v for v in eligible[key] if kind == "local" or v["governed"]]
        values = [item["importance"] for item in items]
        signals.append({"concept": items[0]["concept"], "metric": metric, "origin": kind, "studies": len(items),
                        "positive": sum(v > 0 for v in values), "median_importance": median(values),
                        "match": refs[0] if len(refs) == 1 else None})
    signals.sort(key=lambda r: (r["origin"] != "local", r["metric"], -r["positive"], -r["median_importance"]))
    return {**counts, "signals": signals[:40]}
