"""Rebuild the owner's knowledge graph from current, authorized metadata for each question."""
from __future__ import annotations

from collections import Counter, defaultdict, deque
from typing import Literal, Optional

from pydantic import ConfigDict, Field

from .semantic_advisor import (_brief, _entity, _metadata, _plain, _ref, _role, _roles,
                               advise, exclusion_for_question)
from .semantic_catalog import ColumnMeaning, DictionaryPatch, catalog
from .semantic_embeddings import _NEGATED, interpret
from .semantic_objectives import _outcomes, mark_outcomes
from .semantic_impala import ImpalaScope, discover_impala, query_lz_template
from .semantic_knowledge import annotations
from .semantic_training import ModelingBrief


class KnowledgeBrief(ModelingBrief):
    model_config = ConfigDict(extra="forbid")
    impala: Optional[ImpalaScope] = None


class KnowledgeColumn(ColumnMeaning):
    role: Literal["", "entity", "cutoff", "target", "observed_through", "available_at", "feature", "exclude",
                  "event_at", "event_type"] = ""


class KnowledgeDictionaryPatch(DictionaryPatch):
    columns: dict[str, Optional[KnowledgeColumn]] = Field(min_length=1, max_length=512)


def _identity(source):
    return source["execution_id"], source["node_key"]


def _graph(sources, entity, candidates, observations, events=None):
    """Typed entity ↔ source ↔ variable edges. Only direct unique joins are selectable."""
    by_id = {_identity(s): s for s in sources}
    neighbors = defaultdict(list)
    links, columns, evidence = [], defaultdict(list), defaultdict(list)
    keys = defaultdict(list)
    for ref, source in by_id.items():
        # Match the advisor's precedence: a declared key or timestamp takes
        # priority over additional columns inferred from naming alone.
        declared = {meta.get("role") for meta in source.get("metadata", {}).values() if meta.get("role")}
        for name, dtype in source["schema"].items():
            meta = _metadata(source, name)
            role = _role(name, meta)
            eligible = role not in declared or bool(meta.get("role"))
            if role == "entity" and dtype.startswith(("Int", "UInt", "String")):
                business_key = _entity(source, name)
                if not business_key:
                    continue
                vertex = (business_key, dtype)
                # The first coordinate is a string for entity vertices and an int for sources.
                neighbors[vertex].append(ref)
                neighbors[ref].append(vertex)
                if business_key == entity and eligible:
                    keys[ref].append(name)
                links.append({**_ref(source), "entity": business_key, "column": name, "dtype": dtype,
                              "declared": bool(meta.get("entity"))})
            elif role == "available_at" and eligible and dtype.startswith(("String", "Date")):
                columns[ref].append(name)
    for candidate in candidates:
        ref = _identity(candidate)
        if ref in by_id and candidate["column"] in by_id[ref]["schema"]:
            evidence[ref].append(candidate)

    # Traverse via sources that carry two business keys. A path is evidence
    # for review; a bridge does not establish grain, cardinality or temporal validity.
    anchor = by_id.get(_identity(observations)) if observations else None
    start_type = anchor["schema"][observations["entity_column"]] if anchor else None
    starts = [key for key in neighbors if key[0] == entity and (not start_type or key[1] == start_type)]
    visited = {key: [key] for key in starts}
    queue = deque(starts)
    while queue:
        key = queue.popleft()
        path = visited[key]
        if len(path) >= 6:
            continue
        for other in neighbors[key]:
            if other not in visited:
                visited[other] = path + [other]
                queue.append(other)

    routes = []
    for ref, source in by_id.items():
        path = visited.get(ref, [])
        variables = list(dict.fromkeys(item["column"] for item in evidence[ref]))
        if not path and not variables:
            continue
        chain = [by_id[key]["node"] if key in by_id else key[0] for key in path]
        matching = keys[ref]
        if start_type and any(source["schema"][name] != start_type for name in matching):
            matching = []
        if source.get("impala"):
            state = "remote"
        elif anchor and ref == _identity(observations):
            state = "population"
        elif events and ref == _identity(events):
            state = "event"
            variables = []
        elif not anchor or not path:
            state = "unresolved"
        elif len(path) > 2:
            state = "bridge"
        elif len(matching) == 1 and len(columns[ref]) == 1:
            state = "direct"
        else:
            state = "unresolved"
        routes.append({**_ref(source), "state": state, "chain": chain, "variables": variables[:64],
                       "entity_column": matching[0] if len(matching) == 1 else "",
                       "available_at_column": columns[ref][0] if state != "event" and len(columns[ref]) == 1 else ""})
    routes.sort(key=lambda route: (not bool(route["variables"]), len(route["chain"]) or 100))
    return {"links": links, "routes": routes, "entities": sorted({edge["entity"] for edge in links})}


def _event_date(source, name, objective):
    meta = _metadata(source, name)
    role = _role(name, meta)
    if role not in ("", "event_at"):
        return False
    names = [_plain(value) for value in [name, *meta.get("aliases", [])]]
    words = set(" ".join(names).split())
    # A table called 'cancelaciones' does not make its publication date
    # (or any other timestamp it carries) a cancellation date.
    if words & {"disponible", "disponibilidad", "available", "availability", "published", "publicacion",
                "ingestion", "carga", "loaded", "updated", "actualizacion", "prevista", "estimada"}:
        return False
    topics = set().union(*map(_outcomes, names))
    if topics:
        return topics == {objective} and (role == "event_at" or bool(words & {"fecha", "date", "at", "timestamp", "instante"}))
    context = _outcomes(source["node"])
    if role == "event_at":
        return not context or context == {objective}
    generic = {"fecha", "date", "timestamp", "instante", "fecha evento", "fecha de evento", "event date", "event at"}
    return context == {objective} and any(value in generic for value in names)


def _event_proposal(sources, objective, entity, horizon):
    """Suggest an event only where a single named event and an unlabeled spine agree."""
    if not objective:
        return None, None
    bases, events = [], []
    for source in sources:
        mapping = _roles(source, objective, entity, horizon)
        key = mapping.get("entity_column")
        if not key:
            continue
        domain = _entity(source, key)
        if not domain:
            continue
        grain = (domain, source["schema"][key])
        if "cutoff_column" in mapping and "observed_through_column" in mapping:
            if "target_column" not in mapping and not any(
                _plain(c) == "semantic target" or _role(c, _metadata(source, c)) == "target" for c in source["schema"]
            ):
                bases.append((source, grain))
            continue
        for name, dtype in source["schema"].items():
            if name != key and dtype.startswith(("String", "Date")) and _event_date(source, name, objective):
                events.append((source, grain, key, name))
    if len(bases) != 1:
        return None, None
    base, grain = bases[0]
    matches = [(source, key, name) for source, kind, key, name in events if kind == grain]
    if len(matches) != 1:
        return None, None
    source, key, name = matches[0]
    kinds = [col for col in source["schema"] if _metadata(source, col).get("role") == "event_type"]
    if len(kinds) > 1:
        return None, None
    # Never infer a value from catalog text or count a mixture of event types.
    # The draft stays incomplete until the user supplies the exact literal.
    return base, {**_ref(source), "entity_column": key, "event_at_column": name,
                  "filter_column": kinds[0] if kinds else None, "filter_value": None}


def _draft_signals(proposal, routes, matches):
    """An open question can start with unique local signals, never inferred bridge joins."""
    obs = proposal["observations"]
    candidates = [m for m in matches if routes.get(_identity(m), {}).get("state") == "direct"]
    counts = Counter(_plain(m["column"]) for m in candidates)
    families = Counter(m["signal"] for m in candidates)
    reserved = {_plain(value) for field, value in obs.items() if field.endswith("_column")}
    histories = {}
    for match in candidates:
        name, key = match["column"], _identity(match)
        canonical = _plain(name)
        if (counts[canonical] > 1 or families[match["signal"]] > 1 or canonical in reserved
                or (key not in histories and len(histories) >= 8)):
            continue
        route = routes[key]
        history = histories.setdefault(key, {**_ref(route), "entity_column": route["entity_column"],
                                             "available_at_column": route["available_at_column"], "features": []})
        history["features"].append({"column": name, "output": name, "operation": "latest", "window_days": None})
        proposal["recommendations"].insert(0, {**_ref(route), "kind": "related",
                                                "column": name, "reason": match["reason"]})
    if histories:
        proposal["histories"] = list(histories.values())
        proposal["questions"] = [q for q in proposal["questions"] if not q.startswith("Selecciona variables de un historial")]
        proposal["questions"].append("Revisa las variables sugeridas por similitud antes de validar el dataset.")


def propose(question, sources, remote, *, business_objective=""):
    if not question.strip():
        raise ValueError("Describe qué quieres modelar.")
    originals = sources
    sources = [mark_outcomes(s) for s in sources]
    remote = [mark_outcomes(s) for s in remote]
    corpus = [*sources, *remote]
    neural = interpret(question, corpus)
    head, explicit, entity, horizon, requested, ambiguous = _brief(question, [])
    negated = bool(_NEGATED.search(_plain(question)))
    objective = explicit or neural["objective"] or business_objective
    outcomes = _outcomes(head)
    conflict = len(outcomes) > 1 or bool(outcomes and neural["objective"] and neural["objective"] not in outcomes)
    # Neural expansions inform a hypothesis, never the source identifiers or SQL.
    query = question if explicit or ambiguous or not objective or business_objective else objective + ". " + question
    proposal = advise(query, sources)
    sources_by_id = {_identity(s): s for s in corpus}
    if objective and proposal["observations"]:
        obs = proposal["observations"]
        target = obs["target_column"]
        meta = _metadata(sources_by_id[_identity(obs)], target)
        named = _outcomes(target).union(*map(_outcomes, meta.get("aliases", [])))
        conflict = conflict or bool(named and named != {objective})
    events = None
    review = conflict or ambiguous or negated
    if not proposal["observations"] and not review:
        base, suggested = _event_proposal(sources, objective, entity, horizon)
        if base:
            expanded = {**base, "schema": {**base["schema"], "semantic_target": "Int8"},
                        "metadata": {**base.get("metadata", {}), "semantic_target": {"role": "target"}}}
            eligible = [expanded if s is base else s for s in sources if _identity(s) != _identity(suggested)]
            alternative = advise(query, eligible)
            if alternative["observations"] and alternative["observations"]["target_column"] == "semantic_target":
                proposal, events = alternative, suggested
                proposal["questions"].append("Confirma que los eventos representan el resultado y cubren todo el horizonte.")
                if events["filter_column"]:
                    proposal["questions"].append(f"Confirma el valor exacto de «{events['filter_column']}» que define el evento.")
    if review:
        neural["matches"] = []
        proposal.update(observations=None, histories=[], recommendations=[])
        if conflict:
            proposal["questions"].append("Hay más de una interpretación del objetivo. Confirma una única etiqueta.")
        if negated:
            proposal["questions"] = ["Detecté una negación. Confirma el objetivo y las variables que deseas incluir."]
    obs = proposal["observations"]
    target = obs["target_column"] if obs else ""
    proposal["objective"] = objective or proposal["objective"]
    neural["matches"] = [
        item for item in neural["matches"]
        if (not events or _identity(item) != _identity(events))
        and not exclusion_for_question(item["column"], _metadata(sources_by_id[_identity(item)], item["column"]), target, query)
    ]
    remote_matches = advise(query, remote)["recommendations"] if remote and not review else []
    candidates = [item for item in [*proposal["recommendations"], *remote_matches] if item["kind"] != "excluded"]
    graph = _graph(corpus, proposal["entity"] or entity, [*candidates, *neural["matches"]], obs, events)
    routes = {_identity(route): route for route in graph["routes"]}
    # A truncated list cannot establish that a signal is unique in this catalog.
    if neural.get("truncated") and not review:
        proposal["questions"].append("Hay más de 24 coincidencias neuronales. Revisa las primeras o precisa la búsqueda.")
    elif obs and not requested and not proposal["histories"] and not review:
        _draft_signals(proposal, routes, neural["matches"])
    templates = []
    for source in remote:
        route = routes.get(_identity(source), {})
        roles = _roles(source, objective, entity, horizon) if not review else {}
        projection = list(dict.fromkeys([*roles.values(), *route.get("variables", [])]))
        templates.append({**source, "suggested": projection,
                          "sql": query_lz_template(source, projection) if projection else ""})
    return {**proposal, "events": events, "graph": graph, "neural": neural, "remote": templates,
            "sources": originals, "similar": []}


def discover_knowledge(db, owner_id, brief: KnowledgeBrief):
    if not brief.question.strip():
        raise ValueError("Describe qué quieres modelar.")
    sources, truncated, skipped_previews = catalog(db, owner_id)
    annotate = annotations(db, owner_id)
    for source in sources:
        meta = annotate(source["workflow_id"], source["node_key"], source["metadata"])
        source["metadata"] = {k: v for k, v in meta.items() if k in source["schema"]}
    remote = discover_impala(db, owner_id, brief.impala) if brief.impala else {"sources": [], "truncated": False, "skipped": 0}
    return {**propose(brief.question, sources, remote["sources"]), "truncated": truncated or remote["truncated"],
            "skipped_previews": skipped_previews, "skipped_tables": remote["skipped"]}
