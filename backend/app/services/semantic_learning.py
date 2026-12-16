"""Owner-only, reversible feature ranking for Semantic 6.

Evidence is a sign of held-out permutation importance, never a raw prediction,
row or fitted model. A cohort can contribute at most one sign and one editable
decision per transformation. Neither the plan nor its proposal is rewritten.
"""
from __future__ import annotations

from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
import math
from typing import Literal
from zoneinfo import ZoneInfo

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, update

from ..config import APP_TIME_ZONE
from ..models.development_node import SemanticContextPlan
from ..models.semantic_learning import SemanticDecision
from ..models.user import User
from .semantic_advisor import _plain, entity_key
from .semantic_embeddings import _NEGATED
from .semantic_objectives import restricted_predictor
from .semantic_plans import _digest


_MAX_PLANS = 100
_MAX_STUDIES = 40
_MAX_SIGNALS = 24


class Feedback(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    plan_id: int = Field(ge=1, le=2**63 - 1)
    output: str = Field(min_length=1, max_length=255)
    decision: Literal["useful", "discard", "clear"]


def _context(plan):
    return _plain(plan["objective"]), entity_key(plan["entity"]), plan["horizon_days"]


def _study(data):
    """Versions and reuploads of the same cohort must not amplify a signal."""
    plan, lineage = data["plan"], data["lineage"]
    obs = plan["observations"]
    population = [lineage[0]["sha256"], obs["entity_column"], obs["cutoff_column"]]
    event = plan.get("events")
    if event:
        target = [lineage[-1]["sha256"], event["entity_column"], event["event_at_column"],
                  event.get("filter_column"), event.get("filter_value")]
    else:
        target = [obs["target_column"]]
    return _digest([_context(plan), population, target])


def _identity(source, column, note):
    # Governed concepts may travel to a new publisher only when they have one
    # current, direct, authorized match. A bare name stays at its own producer.
    concept = _plain(note.get("concept") or "")
    if concept:
        return ("concept", concept)
    return ("column", source["workflow_id"], source["node_key"], column)


def _features(data):
    plan = data["plan"]
    target = plan["observations"]["target_column"]
    fields = {}
    for history, source in zip(plan["histories"], data["lineage"][1:]):
        for feature in history["features"]:
            column = feature["column"]
            note = source["metadata"].get(column, {})
            if restricted_predictor(column, note, target, plan["question"]):
                continue
            key = _identity(source, column, note)
            fields[feature["output"]] = (key, feature["operation"], feature.get("window_days"))
    # Two identically named concepts can have different meanings. Do not
    # attribute an arbitrary member's importance or decision to that group.
    counts = Counter(fields.values())
    return {output: key for output, key in fields.items() if counts[key] == 1}


def _plan(db, owner_id, plan_id):
    if type(owner_id) is not int or owner_id <= 0 or type(plan_id) is not int or not 0 < plan_id < 2**63:
        raise ValueError("El plan no está disponible para tu cuenta.")
    row = db.scalar(select(SemanticContextPlan).where(
        SemanticContextPlan.owner_id == owner_id, SemanticContextPlan.id == plan_id))
    if not row:
        raise ValueError("El plan no está disponible para tu cuenta.")
    return row.definition


def set_feedback(db, owner_id, payload: Feedback):
    """Replace or revoke the decision, serialized with other writes by the owner."""
    data = _plan(db, owner_id, payload.plan_id)
    key = _features(data).get(payload.output)
    if not key:
        raise ValueError("Elige una variable de historial inequívoca del plan fijado.")
    db.execute(update(User).where(User.id == owner_id).values(id=User.id))
    pk = (owner_id, _study(data), _digest(key))
    row = db.get(SemanticDecision, pk, populate_existing=True)
    if payload.decision == "clear":
        if row:
            db.delete(row)
    elif row:
        row.decision = payload.decision
    else:
        db.add(SemanticDecision(owner_id=owner_id, study_key=pk[1], feature_key=pk[2], decision=payload.decision))
    db.commit()
    return payload.model_dump(mode="json")


def plan_feedback(db, owner_id, plan_id):
    data = _plan(db, owner_id, plan_id)
    choices = dict(db.execute(select(SemanticDecision.feature_key, SemanticDecision.decision).where(
        SemanticDecision.owner_id == owner_id, SemanticDecision.study_key == _study(data))).all())
    return {output: choices[_digest(key)] for output, key in _features(data).items() if _digest(key) in choices}


def _evidence(data, today):
    """Only completed out-of-time tests can vote. Scores are aggregates across
    folds, so an immature fold disqualifies the entire aggregate."""
    report = data["experiment"]
    if report["status"] != "ok" or report["metric"] not in ("balanced_accuracy", "mae"):
        return {}
    tested = [f for f in report["folds"] if f["score"] is not None and not f["reason"]]
    if not tested or len(tested) != report["valid_folds"]:
        return {}
    # Require maturity before the start of the current Bogotá day, even for
    # cuts at the very last nanosecond of the corresponding holdout day.
    boundary = today - timedelta(days=data["plan"]["horizon_days"])
    if any(date.fromisoformat(f["holdout_date"]) >= boundary for f in tested):
        return {}
    signs = {}
    for feature in report["features"]:
        value = feature["importance"]
        if (not feature["warning"] and value is not None and math.isfinite(value)
                and 0 < feature["folds"] <= len(tested)):
            signs[feature["output"]] = (value > 0) - (value < 0)
    return signs


def _current(proposal, question, wanted):
    """Only score unambiguous features the current graph can actually use."""
    obs = proposal["observations"]
    target = obs["target_column"]
    direct = {(r["execution_id"], r["node_key"]): r for r in proposal["graph"]["routes"]
              if r["state"] == "direct" and r["execution_id"] > 0}
    blocked = {(r["execution_id"], r["node_key"]) for r in (obs, proposal.get("events")) if r}
    matches = defaultdict(list)
    for source in proposal["sources"]:
        ref = source["execution_id"], source["node_key"]
        if ref in blocked or ref not in direct or source.get("impala"):
            continue
        route = direct[ref]
        for column, dtype in source["schema"].items():
            if column in (route["entity_column"], route["available_at_column"]):
                continue
            note = source["metadata"].get(column, {})
            key = _identity(source, column, note)
            if key not in wanted or restricted_predictor(column, note, target, question):
                continue
            if not dtype.startswith(("Int", "UInt", "Decimal", "Float", "String", "Boolean")):
                continue
            matches[key].append((source, column, note.get("concept") or column, dtype))
    return {key: items[0] for key, items in matches.items() if len(items) == 1}


def learning(db, owner_id, proposal, question):
    """Return advisory ranking only. The scoring rule uses unitless votes so
    that MAE magnitudes and balanced-accuracy differences are never averaged."""
    result = {"studies": 0, "decisions": 0, "truncated": False, "ranking": []}
    context_info = proposal.get("understanding") or {}
    if (type(owner_id) is not int or owner_id <= 0 or context_info.get("ambiguous") or context_info.get("exclusions")
            or not all(proposal.get(key) for key in ("objective", "entity", "horizon_days", "observations"))
            or _NEGATED.search(_plain(question))):
        return result
    context = _context(proposal)
    today = datetime.now(ZoneInfo(APP_TIME_ZONE)).date()
    rows = db.scalars(select(SemanticContextPlan).where(SemanticContextPlan.owner_id == owner_id)
                      .order_by(SemanticContextPlan.id.desc()).limit(_MAX_PLANS + 1))
    studies = {}
    for i, row in enumerate(rows):
        if i == _MAX_PLANS:
            result["truncated"] = True
            break
        data = row.definition
        if _context(data["plan"]) != context:
            continue
        key = _study(data)
        if key not in studies and len(studies) >= _MAX_STUDIES:
            result["truncated"] = True
            continue
        # Most recent pin wins for each signal within a cohort. Renaming an
        # output, copying the plan or fitting it again never adds another vote.
        features = studies.setdefault(key, {})
        evidence = _evidence(data, today)
        for output, spec in _features(data).items():
            features.setdefault(spec, evidence.get(output))
    if not studies:
        return result
    choices = {(row.study_key, row.feature_key): row.decision for row in db.execute(
        select(SemanticDecision.study_key, SemanticDecision.feature_key, SemanticDecision.decision)
        .where(SemanticDecision.owner_id == owner_id, SemanticDecision.study_key.in_(studies.keys())))}
    available = _current(proposal, question, {spec[0] for values in studies.values() for spec in values})
    votes = defaultdict(Counter)
    for study, values in studies.items():
        counted = False
        for spec, sign in values.items():
            if spec[0] not in available:
                continue
            if available[spec[0]][3] == "Boolean" and spec[1] not in ("latest", "count"):
                continue
            decision = choices.get((study, _digest(spec)))
            if decision:
                votes[spec][decision] += 1
                result["decisions"] += 1
            if sign is not None:
                votes[spec]["studies"] += 1
                votes[spec]["positive"] += int(sign > 0)
                votes[spec]["net"] += sign
            counted |= decision is not None or sign is not None
        result["studies"] += int(counted)
    for (key, operation, days), tally in votes.items():
        source, column, concept, _ = available[key]
        good, bad = tally["useful"], tally["discard"]
        measured, positive = tally["studies"], tally["positive"]
        # An explicit choice weighs twice an observed sign. Two neutral prior
        # votes shrink estimates from very small histories toward zero.
        score = (2 * (good - bad) + tally["net"]) / (2 + 2 * (good + bad) + measured)
        result["ranking"].append({
            "execution_id": source["execution_id"], "node_key": source["node_key"],
            "column": column, "concept": concept, "operation": operation, "window_days": days,
            "score": round(score, 6), "studies": measured, "positive": positive, "useful": good, "discarded": bad,
            "reason": (f"Importancia positiva en {positive} de {measured} estudios. "
                       f"Decisiones favorables {good}, descartes {bad}."),
        })
    ranked = sorted(result["ranking"], key=lambda r: (-r["score"], -r["studies"], r["concept"],
                    r["node_key"], r["column"], r["operation"], r["window_days"] or 0))
    result["truncated"] |= len(ranked) > _MAX_SIGNALS
    result["ranking"] = ranked[:_MAX_SIGNALS]
    return result
