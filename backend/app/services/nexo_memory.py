"""Find missing intermediaries using confirmed links and currently accessible producers.

Store metadata and aggregate evidence only. A remembered path is a proposal
for a fresh discovery, never a source of authority or a join result.
"""
from __future__ import annotations

from collections import defaultdict, deque

from sqlalchemy import select

from ..models.nexo import NexoDecision
from .semantic_plans import _digest


def _producer(identity):
    return identity["workflow_id"], identity["node_key"], _digest(identity["schema"])


def graph(route, identities, dates):
    indices = [0, *(step["right"] for step in route["steps"])]
    return {"nodes":[list(_producer(identities[i])) for i in indices],
            "dates":[dates[i] for i in indices],
            "links":[{k:step[k] for k in ("left_on","right_on")} for step in route["steps"]]}


def _catalog(items):
    refs = {(s["execution_id"], s["node_key"]):s for s in items}
    current = {}
    for item in sorted(items, key=lambda r:r["execution_id"]):
        current[item["workflow_id"],item["node_key"]] = item
    return refs, {_producer(s):s for s in current.values()}


def _connections(db, owner, catalog):
    # Directed relationships: reversing a verified many-to-one edge may
    # multiply records. Never infer the opposite direction from the vote.
    confirmed, rejected = defaultdict(list), set()
    decisions = db.scalars(select(NexoDecision).where(NexoDecision.owner_id == owner)
                           .order_by(NexoDecision.updated_at.desc(), NexoDecision.signature).limit(500))
    for row in decisions:
        memory = row.evidence.get("graph")
        if not memory or row.evidence.get("repair") or row.evidence.get("identity"):
            # A corrected table is not the original producer. A new bridge
            # cannot borrow that edge or turn probabilistic signals into keys.
            continue
        nodes = [tuple(n) for n in memory["nodes"]]
        if not all(n in catalog for n in nodes):
            continue
        if row.decision == "rejected":
            rejected.add(_digest(memory))
            continue
        for i, link in enumerate(memory["links"]):
            edge = (nodes[i+1], link, memory["dates"][i], memory["dates"][i+1])
            if edge not in confirmed[nodes[i]]:
                confirmed[nodes[i]].append(edge)
    return confirmed, rejected


def _blocked(nodes, dates, links, rejected):
    # A rejected intermediate subpath must not sneak back through another
    # confirmed route. Ignore irrelevant rejections with different keys.
    for first in range(len(links)):
        if _digest({"nodes":nodes[first:], "dates":dates[first:], "links":links[first:]}) in rejected:
            return True
    return False


def bridges(db, owner, request, items):
    if len(request.sources) != 2:
        raise ValueError("Elige solo el origen y el destino para buscar tablas intermedias.")
    refs, current = _catalog(items)
    endpoints = [refs.get((r.execution_id, r.node_key)) for r in request.sources]
    if not all(endpoints):
        raise ValueError("Actualiza las fuentes y elige dos publicaciones disponibles.")
    start, end = map(_producer, endpoints)
    current.update({start:endpoints[0], end:endpoints[1]})
    links, rejected = _connections(db, owner, current)
    paths, seen, notes = [], set(), []
    waiting = deque([([start], [request.dates[0]], [])])
    remaining = 1000
    while waiting and len(paths) < 5 and remaining:
        nodes, dates, steps = waiting.popleft()
        if len(nodes) >= 10:
            continue
        for dest, link, previous_date, available in links.get(nodes[-1], ()):
            if not remaining or len(paths) >= 5:
                break
            remaining -= 1
            if dest in nodes:
                continue
            if not steps and request.keys[0] and link["left_on"] != request.keys[0]:
                continue
            if dest == end and (not steps or request.keys[1] and link["right_on"] != request.keys[1]):
                continue
            if dest == end and request.dates[1] and request.dates[1] != available:
                continue
            days = list(dates)
            if not steps and not days[0]:
                days[0] = previous_date
            if available and not days[0]:
                continue
            if not steps and previous_date and previous_date != days[0]:
                continue
            chain = [*nodes, dest]
            days.append(available)
            route = [*steps, link]
            if _blocked(chain, days, route, rejected):
                continue
            if dest != end:
                waiting.append((chain, days, route))
                continue
            identifier = _digest([chain, days, route])
            if identifier in seen:
                continue
            seen.add(identifier)
            tables = [current[node] for node in chain]
            paths.append({"sources":[{"node_key":t["node_key"],"execution_id":t["execution_id"]} for t in tables],
                          "dates":days, "labels":[t["node"] for t in tables], "links":route,
                          "keys":[route[0]["left_on"], *([] for _ in chain[1:-1]), route[-1]["right_on"]]})
    if paths:
        notes.append("Estos puentes combinan relaciones aceptadas. Comprueba las llaves y las fechas "
                     "antes de revisar la cobertura con las publicaciones seleccionadas.")
    else:
        notes.append("No encontré puentes confirmados entre esas fuentes. Agrega una tabla intermedia "
                     "manualmente y verifica sus relaciones.")
    if not remaining or (waiting and len(paths) >= 5):
        notes.append("Se acotó la exploración de puentes. Se muestran hasta cinco opciones.")
    return {"paths":paths, "notes":notes}
