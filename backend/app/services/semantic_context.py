"""Private revision 6. Share the reviewed experiment contract, never its stored records."""
from __future__ import annotations

from pydantic import Field

from ..models.development_node import SemanticContextDictionary, SemanticContextPlan, SemanticContextVocabulary
from .development_nodes import SEMANTIC_CONTEXT_REVISION, active_development_nodes
from .semantic_catalog import catalog
from .semantic_enterprise import (execute_enterprise, pin_enterprise, preview_enterprise,
                                  propose_enterprise, resolve_enterprise)
from .semantic_graph import KnowledgeBrief
from .semantic_impala import discover_impala
from .semantic_vocabulary import enterprise_annotations, vocabulary


class ContextBrief(KnowledgeBrief):
    objective: str = Field(default="", max_length=160)


def context_catalog(db, owner_id):
    version, terms = vocabulary(db, owner_id, model=SemanticContextVocabulary)
    return version, terms, enterprise_annotations(db, owner_id, terms, model=SemanticContextDictionary)


def _review_catalog(db, owner_id, plan):
    from .semantic_advisor import _plain
    from .semantic_understanding import _clauses, _contains, _text

    version, terms, annotate = context_catalog(db, owner_id)
    omitted = _clauses(plan.question)[2]
    if not omitted:
        return version, terms, annotate

    def apply(workflow_id, node_key, inherited):
        notes = annotate(workflow_id, node_key, inherited)
        for history in plan.histories:
            if history.node_key != node_key:
                continue
            for f in history.features:
                note = notes.get(f.column, {})
                names = [f.column, note.get("concept", ""), *note.get("aliases", [])]
                words = set(_text(" ".join(names + [note.get("description", "")])).split())
                if any(any(_contains(_plain(n), item) for n in names) or
                       (_text(item) and set(_text(item).split()) <= words) for item in omitted):
                    notes[f.column] = {**note, "role": "exclude"}
        return notes

    return version, terms, apply


def check_access(db, owner_id):
    if SEMANTIC_CONTEXT_REVISION not in active_development_nodes(db, owner_id).get("semantic", ()):
        raise ValueError("Habilita la revisión 6 de Semantic en tu consola.")


def resolve_context(db, owner_id, plan_id, *, destination=None):
    if destination is not None:
        check_access(db, owner_id)
    return resolve_enterprise(db, owner_id, plan_id, destination=destination,
                              model=SemanticContextPlan, provider=_review_catalog)


def execute_context(ctx, node, owner_id):
    return execute_enterprise(ctx, node, owner_id, resolve=resolve_context, prefix="context")


def pin_context(db, owner_id, payload):
    return pin_enterprise(db, owner_id, payload, model=SemanticContextPlan, provider=_review_catalog, guard=check_access)


def preview_context(db, owner_id, plan):
    return preview_enterprise(db, owner_id, plan, provider=_review_catalog)


def context_sources(db, owner_id):
    sources, truncated, skipped = catalog(db, owner_id)
    version, terms, annotate = context_catalog(db, owner_id)
    for source in sources:
        notes = annotate(source["workflow_id"], source["node_key"], source["metadata"])
        source["metadata"] = {k: v for k, v in notes.items() if k in source["schema"]}
    return sources, truncated, skipped, version, terms


def propose_context(brief, sources, remote, terms, version):
    from .semantic_advisor import _plain, entity_key
    from .semantic_enterprise import _clear_selection
    from .semantic_understanding import _clauses, understand

    context = understand(brief.question, sources, terms, objective=brief.objective)
    goal = context["objective"]
    # Older graph discovery treats every "sin" as negation of the whole goal.
    # Use only the positive clause to locate the population. Its feature draft
    # is discarded below and the original question remains in every plan.
    query = _clauses(brief.question)[0] if goal and context["exclusions"] else brief.question
    if brief.objective:
        # A confirmed option disambiguates the goal, including questions such
        # as "quedarse sin mercancía". Never synthesize a horizon or entity.
        days = context["horizon_days"]
        request = _clauses(brief.question)[1]
        query = goal + (f" a {days} días" if days else "") + (f" usando {request}" if request else "")
    result = propose_enterprise(query or brief.question, sources, remote, terms, version, confirmed=goal)
    # A similarity score does not authorize selecting a label. A conflict with the
    # physical graph also requires manual review, including ambiguous populations.
    conflict = (context["ambiguous"] or _plain(result["objective"]) != _plain(goal)
                or bool(context["entity"] and result["entity"] and
                        entity_key(context["entity"]) != entity_key(result["entity"])))
    if conflict:
        _clear_selection(result)
        context["matches"] = []
        result.update(objective="", unbound=[])
        if not context["questions"]:
            context["questions"].append("Confirma la población y el resultado antes de elegir las variables.")
    if context["exclusions"] or conflict:
        # Old recommenders do not recognize every exclusion clause. Do not
        # inherit their drafts, suggested SQL, memory or recipes in this case.
        result.update(histories=[], recommendations=[], engineering={"suggestions": [], "missing": [], "sql": []})
        result["neural"]["matches"] = []
        for route in result["graph"]["routes"]:
            route["variables"] = []
        for table in result["remote"]:
            table.update(suggested=[], sql="")
    if not result["entity"]:
        result["entity"] = context["entity"]
    result["horizon_days"] = context["horizon_days"]
    result["understanding"] = context
    return result


def discover_context(db, owner_id, brief):
    from .semantic_learning import learning

    sources, truncated, skipped, version, terms = context_sources(db, owner_id)
    remote = discover_impala(db, owner_id, brief.impala) if brief.impala else {"sources": [], "truncated": False, "skipped": 0}
    result = propose_context(brief, sources, remote["sources"], terms, version)
    history = {"studies": 0, "decisions": 0, "ranking": [], "truncated": False}
    if not result["understanding"]["exclusions"]:
        history = learning(db, owner_id, result, brief.question)
    result.update(truncated=truncated or remote["truncated"], skipped_previews=skipped, skipped_tables=remote["skipped"],
                  learning=history, memory={"local": 0, "imported": 0, "signals": []})
    return result
