"""Owner-scoped relationship graph built from decisions and live workflow references.

A path is evidence about directed keys. It is not an authorization to read data.
The catalog only includes currently accessible producers. Reading the graph does
not scan table values or write new decisions. Checking a path measures that exact
relationship, not the best available alternative.
"""
from __future__ import annotations

from collections import defaultdict, deque
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import raiseload, selectinload

from ..models.nexo import NexoDecision, NexoPlan
from ..models.node import NodeType, coerce_node_type
from ..models.workflow import Workflow
from . import nexo, nexo_memory
from .development_nodes import development_graph_error
from .semantic_plans import _digest

_LIMIT = 500
_MISSING = "Esta relación ya no está disponible para tu cuenta. Actualiza el grafo."


def _iso(stamp):
    return stamp.replace(tzinfo=timezone.utc).isoformat()


def observation(row, route, decision, identities, dates, plan_id, repair, intent):
    """Keep the last eight distinct observations without samples or free-form prompts."""
    previous = row.evidence if row else {}
    used = [identities[i] for i in nexo._used(route)]
    history = list(previous.get("history", []))
    source_ids = [[item["execution_id"], item["sha256"]] for item in used]
    if (not history or previous.get("sources") != source_ids or history[-1]["decision"] != decision
            or previous.get("coverage") != route["coverage"]):
        history.append({"coverage":route["coverage"], "matched":route["matched"], "decision":decision,
                        "updated_at":_iso(datetime.utcnow())})
    return {**nexo._evidence(route), "graph":nexo_memory.graph(route, identities, dates),
            **({"identity":True} if route.get("identity_policy") else {}),
            "plan_id":plan_id, "repair":repair["title"] if repair else None,
            "meaning":route["semantic"]["fingerprint"] if not intent else None,
            "sources":source_ids, "history":history[-8:]}


def _catalog(db, owner):
    _, catalog = nexo_memory._catalog(nexo.sources(db, owner))
    return {(wid, key):source for (wid, key, _), source in catalog.items()}


def _visible(evidence, catalog):
    memory = evidence.get("graph")
    if not memory or any((w, k) not in catalog for w, k, _ in memory["nodes"]):
        return None
    tables = [catalog[w, k] for w,k,_ in memory["nodes"]]
    if evidence.get("identity"):
        from . import nexo_identity
        tables = nexo_identity.descriptors(tables)
    changed = any(_digest(item["schema"]) != shape
                  for item, (_, _, shape) in zip(tables, memory["nodes"]))
    return memory, tables, changed


def _plans(nodes):
    # Attribute nested readers to the outer supernode, which is what its
    # downstream consumers reference in the published graph.
    for node in nodes:
        pending = [(node.type, node.config)]
        while pending:
            kind, cfg = pending.pop()
            if not isinstance(cfg, dict):
                continue
            kind = coerce_node_type(kind)
            if kind == NodeType.NEXO and type(cfg.get("nexo_plan_id")) is int:
                yield node.node_key, cfg["nexo_plan_id"]
            if kind == NodeType.SUPER_NODE and isinstance(cfg.get("internal_nodes"), list):
                pending.extend((n.get("type"), n.get("config")) for n in cfg["internal_nodes"] if isinstance(n,dict))


def _dependencies(db, owner):
    """Index actual node references, including downstream consumers of published outputs."""
    names, consumers, next_nodes = {}, defaultdict(set), defaultdict(set)
    flows = db.scalars(select(Workflow).where(Workflow.owner_id == owner, Workflow.development_mode.is_(True))
                       .options(raiseload("*"), selectinload(Workflow.nodes), selectinload(Workflow.edges))
                       .execution_options(populate_existing=True))
    for flow in flows:
        if development_graph_error(db, flow, flow.nodes):
            continue
        names[flow.id] = flow.name
        for key, plan_id in _plans(flow.nodes):
            consumers[plan_id].add((flow.id, key))
        for edge in flow.edges:
            next_nodes[flow.id,edge.source_node_key].add((flow.id,edge.target_node_key))

    by_relation = defaultdict(set)
    plans = db.execute(select(NexoPlan.id, NexoPlan.definition).where(NexoPlan.owner_id == owner)
                       .execution_options(yield_per=50))
    for plan_id, spec in plans:
        route, identities = spec["route"], spec["identities"]
        if spec.get("repair"):
            sig = nexo._signature(route, identities, spec["dates"])
            by_relation[_digest([sig, "repair", spec["repair"]["id"]])].add(plan_id)
        else:
            by_relation[nexo._signature(route, identities, spec["dates"])].add(plan_id)
        for index in nexo._used(route):
            item = identities[index]
            if item["execution_id"]:
                next_nodes[item["workflow_id"],item["node_key"]].update(consumers.get(plan_id, ()))

    def impacts(signature):
        ids = by_relation.get(signature, set())
        direct = {n for p in ids for n in consumers.get(p, ())}
        queue, seen = deque(direct), set(direct)
        while queue:
            for node in next_nodes.get(queue.popleft(), ()):
                if node not in seen:
                    seen.add(node)
                    queue.append(node)
        first = {wid for wid, _ in direct}
        workflows = sorted({wid for wid, _ in seen}, key=lambda i:(i not in first, names[i], i))
        return len(ids), [{"id":i, "name":names[i], "indirect":i not in first} for i in workflows]
    return impacts


def describe(db, owner, scope):
    nexo._context(db, owner, scope)
    catalog = _catalog(db, owner)
    rows = db.scalars(select(NexoDecision).where(NexoDecision.owner_id == owner)
                      .order_by(NexoDecision.updated_at.desc(), NexoDecision.signature)
                      .limit(_LIMIT + 1).execution_options(populate_existing=True)).all()
    impacts = _dependencies(db, owner) if rows else None
    nodes, paths, notes = {}, [], []
    for row in rows[:_LIMIT]:
        data = row.evidence
        visible = _visible(data, catalog)
        if not visible:
            continue
        memory, tables, changed = visible
        chain = []
        for item in tables:
            key = _digest([item["workflow_id"], item["node_key"]])
            chain.append(key)
            nodes[key] = {"id":key, "label":item["node"], "workflow":item["workflow"],
                          "source":{k:item[k] for k in ("execution_id","node_key")}}
        plans, flows = impacts(row.signature)
        paths.append({"id":row.signature, "nodes":chain, "decision":row.decision,
                      "updated_at":_iso(row.updated_at), "coverage":data["coverage"],
                      "links":memory["links"], "dates":memory["dates"], "schema_changed":changed,
                      "impacts":flows, "plans":plans, "repair":data.get("repair"),
                      **({"identity":True} if data.get("identity") else {}), "history":data.get("history",[])})
    if len(rows) > _LIMIT:
        notes.append(f"Se consultaron las {_LIMIT} decisiones más recientes.")
    if not paths:
        notes.append("Confirma o descarta una relación con fuentes disponibles para verla en tu grafo.")
    else:
        notes.append("Solo se muestran relaciones con fuentes disponibles. El impacto sigue las versiones de Nexo "
                     "utilizadas en tus flujos privados y sus dependencias actuales. Para ejecutar una versión se requieren sus publicaciones originales.")
    nexo._context(db, owner, scope)
    return {"nodes":list(nodes.values()), "paths":paths, "notes":notes}


def _unversioned(data, memory, tables):
    # Older feedback stored keys and aggregate scores only. Reconstruct a
    # minimal measurement contract using the checked, compatible schemas.
    prior = data.get("sources", [])
    identities = []
    for i, item in enumerate(tables):
        eid, sha = prior[i] if prior else (item["execution_id"], None)
        identities.append({"workflow_id":item["workflow_id"], "node_key":item["node_key"],
                           "execution_id":eid, "sha256":sha, "schema":item["schema"]})
    steps = [{"left":i, "right":i+1, **link, "cardinality":data["cardinality"][i]}
             for i, link in enumerate(memory["links"])]
    route = {"steps":steps, "coverage":data["coverage"], "semantic":{"fingerprint":data.get("meaning")}}
    return {"sources":[{k:item[k] for k in ("execution_id", "node_key")} for item in identities],
            "identities":identities, "dates":memory["dates"], "rows":tables[0]["rows"], "route":route}


def check(db, owner, request):
    nexo._context(db, owner, request)
    row = db.get(NexoDecision, (owner,request.path_id), populate_existing=True)
    if not row:
        raise ValueError(_MISSING)
    data = row.evidence
    visible = _visible(data, _catalog(db, owner))
    if not visible:
        raise ValueError(_MISSING)
    memory, tables, changed = visible
    reply = {"previous_coverage":data["coverage"], "current_coverage":None, "status":"blocked"}
    if changed:
        return {**reply, "reasons":["Cambió el esquema de una fuente. Revisa sus tipos y llaves."]}
    if data.get("plan_id"):
        spec = nexo.plan(db, owner, data["plan_id"]).definition
    else:
        spec = _unversioned(data, memory, tables)
    result = nexo._check_spec(db, owner, spec)
    nexo._context(db, owner, request)
    reasons = list(result["reasons"])
    if not data.get("plan_id") and not data.get("meaning"):
        reasons.append("Se comprobaron las llaves sin un objetivo guardado. Confirma su significado antes de reutilizarlas.")
    if row.decision == "rejected":
        reasons.insert(0,"Esta relación sigue descartada. La comprobación no modifica tu decisión.")
        result["status"] = "blocked"
    return {**reply, "status":result["status"], "current_coverage":result["current_coverage"], "reasons":reasons}
