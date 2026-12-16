"""Owner-scoped transfer of approved operations, never of input data or SQL.

Aggregate preferences only after an exact replay. No historical plan is executed,
and no vote can introduce a candidate, change the proof or skip validation.
"""
from __future__ import annotations

from collections import Counter

from sqlalchemy import select

from ..models.mimic import MimicPatternVote, MimicPreference
from .semantic_plans import _digest


def _shape(sample):
    frames, target = sample
    return _digest([1, [[str(t) for t in f.dtypes] for f in [*frames, target]]])


# Map field roles to their ordinal positions. Retain operators and constants
# inside the digest so that e.g. filtering a different category cannot inherit
# the vote of a different predicate. Never persist the expanded structure.
_FIELDS = {"column","right","left","third","order","partition","group_by","key","keys",
           "values","index","rate","output","index_output","as_of","available"}


def _pattern(recipe):
    combine = recipe["combine"]
    names = {}
    schemas = []
    for schema in combine["schemas"]:
        schemas.append([names.setdefault(k, len(names)) for k in schema])

    def encode(value, role=""):
        if isinstance(value, list):
            return [encode(v, role) for v in value]
        if isinstance(value, dict):
            return {k:encode(value[k], k) for k in sorted(value)}
        if role in _FIELDS and isinstance(value, str):
            return names.setdefault(value, len(names))
        return value

    return _digest([1, schemas, combine["kind"], encode(combine["joins"]),
                    encode(recipe["chain"]), encode(recipe["transform"])])


def decision(sample, candidates, chosen, rejected):
    if rejected is not None and (rejected not in candidates or rejected == chosen):
        raise ValueError("Elige otra regla de la misma búsqueda para indicar la corrección.")
    recipe = candidates[chosen]["recipe"]
    return {"shape":_shape(sample), "accepted":_pattern(recipe), "template":_template(recipe),
            "rejected":_pattern(candidates[rejected]["recipe"]) if rejected else None,
            "rejected_choice":rejected}


def rerank(db, owner, sample, context, scores, public, candidates):
    if not candidates:
        return
    v, p = MimicPatternVote, MimicPreference
    votes = db.execute(select(v, p.context, p.choice).join(p, p.plan_id == v.plan_id).where(
        v.owner_id == owner, p.owner_id == owner, v.shape == _shape(sample)
    ).order_by(v.plan_id.desc()).limit(64)).all()
    if not votes:
        return
    patterns = {key:_pattern(item["recipe"]) for key,item in candidates.items()}
    positive, negative = Counter(), Counter()
    counts, corrected = Counter(), Counter()
    local = Counter(scores)
    for i, (vote, source, choice) in enumerate(votes):
        weight = 0.75 ** i
        if source == context:
            if vote.rejected_choice:
                local[choice] += 2 * weight
                local[vote.rejected_choice] -= 2 * weight
            continue
        counts[vote.accepted] += 1
        positive[vote.accepted] += weight
        if vote.rejected:
            corrected[vote.accepted] += 1
            positive[vote.accepted] += weight
            negative[vote.rejected] += 2 * weight

    # Two endorsements or one deliberate correction before transferring.
    # Local decisions take precedence over votes for other schemas.
    def rank(key):
        shape = patterns[key]
        score = positive[shape] if counts[shape] >= 2 or corrected[shape] else 0
        return local[key], score - negative[shape]

    items = public["candidates"]
    order = sorted(range(len(items)), key=lambda i:rank(items[i]["id"]), reverse=True)
    public["candidates"] = [items[i] for i in order]
    if public.get("witness"):
        answers = public["witness"]["answers"]
        public["witness"]["answers"] = [answers[i] for i in order]
    for entry in items:
        entry["preferred"] = False
    first = public["candidates"][0]
    key = first["id"]
    if rank(key) > (0, 0) and (len(items) == 1 or rank(key) > rank(items[order[1]]["id"])):
        first["preferred"] = True
        if local[key] == 0:
            first["transfer"] = {"approvals":counts[patterns[key]], "corrections":corrected[patterns[key]]}



def _template(recipe):
    """Portable arithmetic prefix. Only fixed opcodes and column positions."""
    if recipe["combine"]["kind"] != "single" or recipe["chain"]["prepare"]:
        return []
    columns = list(recipe["combine"]["schemas"][0])
    steps = []
    for step in recipe["chain"]["stages"]:
        if step["kind"] == "calculate":
            steps.append([step["op"], columns.index(step["column"]), columns.index(step["right"])])
            columns.append(step["output"])
        elif step["kind"] == "distinct":
            steps.append(["distinct"])
        else:
            # Never transfer historical category values, thresholds, keys,
            # source identifiers or any one user's data into a new process.
            break
    return steps if any(len(s) == 3 for s in steps) else []


def recover(db, owner, samples, instruction, scores, original):
    """Try a few approved calculation sequences missed by the bounded search.

    Reconstruct fields from the new schema and infer the entire final operation
    from the new examples. There is no lookup or replay of prior plan bodies.
    """
    from . import mimic_chain_ops as ops, mimic_deep as deep

    if len(samples[0][0]) != 1:
        return original, {}
    v = MimicPatternVote
    history = list(db.scalars(select(v).where(v.owner_id == owner, v.shape == _shape(samples[0]))
                               .order_by(v.plan_id.desc()).limit(64)))
    votes = Counter()
    patterns = {}
    for vote in history:
        if vote.template:
            patterns.setdefault(vote.accepted, vote.template)
            votes[vote.accepted] += 2 if vote.rejected else 1
        if vote.rejected:
            votes[vote.rejected] -= 2
    if not patterns:
        return original, {}
    search = deep.Search(samples, instruction)
    root = next((p for p in search._roots() if p.prep is None), None)
    if root is None:
        return original, {}
    selected = []
    for key, template in patterns.items():
        if votes[key] >= 2 and template not in selected and len(template) <= search.ceiling:
            selected.append(template)
        if len(selected) == 3:
            break
    for steps in sorted(selected, key=len):
        path = root
        try:
            for item in steps:
                if not search._room():
                    break
                source = path.pairs[0][0]
                if item == ["distinct"]:
                    child = ops._item({"kind":"distinct"}, "Quitar filas idénticas conservando la primera aparición.", "deduplicate")
                else:
                    op, left, right = item
                    child = ops.calculation(source, op, source.columns[left], source.columns[right])
                pairs = [(ops.apply_stage(x, child["recipe"], learning=True), y) for x,y in path.pairs]
                if any(a.height < b.height for a,b in pairs) or all(
                        a.equals(b) for (a,_),(b,_) in zip(pairs,path.pairs)):
                    break
                path = path.extend(pairs,child)
            else:
                search.depth = max(search.depth, len(steps))
                search._test([path])
        except (*deep._SKIP, IndexError, TypeError, KeyError):
            continue
    if not search.results:
        return original, {}
    search.stop_reason = "exact"
    search.truncated = True
    public, found = deep.describe(search, scores)
    stats = public["deep"]
    previous = original["deep"]
    for field in ("explored", "pruned"):
        stats[field] += previous[field]
    stats["limit"] = previous["limit"] + search.explored
    stats["depth"] = max(previous["depth"], search.depth)
    stats["depth_limit"] = max(previous["depth_limit"], stats["depth"])
    stats["extensions"] = previous["extensions"]
    stats["reused"] = True
    public["notes"] = [
        "Se recuperó una secuencia de cálculos aprobada en procesos similares. "
        "Se comprobó de nuevo con todos los ejemplos de este proceso.", *public["notes"]]
    return public, found
