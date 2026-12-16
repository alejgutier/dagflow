"""Private revision 5. Governed discovery, approved formulas and reproducible experiments."""
from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import func, select, update

from ..models.development_node import SemanticEnterprisePlan
from ..models.user import User
from .semantic_advisor import _plain, _role, entity_key
from .semantic_catalog import catalog
from .semantic_development import concept_key
from .semantic_embeddings import _PRIVATE
from .semantic_engineering import DerivedFeature, apply_features, suggest_features, validate_derived
from .semantic_experiments import experiment
from .semantic_graph import propose
from .semantic_impala import discover_impala
from .semantic_knowledge import KnowledgePlan, _inspect, _materialization, public_review
from .semantic_memory import model_memory, summarize
from .semantic_objectives import restricted_predictor
from .semantic_outcomes import evaluate_utility
from .semantic_plans import _check_files, _digest, _file_digest
from .semantic_vocabulary import domain_signals, enterprise_annotations, match_domain, vocabulary


class EnterprisePlan(KnowledgePlan):
    objective: str = Field(min_length=1, max_length=160)
    entity: str = Field(min_length=1, max_length=100)
    derived: list[DerivedFeature] = Field(default_factory=list, max_length=32)
    catalog_version: int = Field(default=0, ge=0)

    @model_validator(mode="after")
    def formula_contract(self):
        if not _plain(self.objective) or not _plain(self.entity):
            raise ValueError("Confirma el objetivo y la entidad para comparar experimentos.")
        validate_derived(self)
        return self


class PinEnterprise(BaseModel):
    model_config = ConfigDict(extra="forbid")
    plan: EnterprisePlan
    fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")


def _clear_selection(proposal):
    proposal.update(observations=None, events=None, histories=[], recommendations=[])
    proposal["neural"]["matches"] = []
    for route in proposal["graph"]["routes"]:
        if route["state"] != "remote":
            route["state"] = "unresolved"
        route["variables"] = []
    for table in proposal["remote"]:
        table.update(suggested=[], sql="")


def _scoped_sources(sources, labels):
    """Review a business goal against its own labels, even in a multi-target table."""
    choices = {(t["workflow_id"], t["source"], t["column"]) for t in labels if t["bound"]}
    scoped = []
    for source in sources:
        notes = dict(source["metadata"])
        for column in source["schema"]:
            note = notes.get(column, {})
            role = _role(column, note)
            if role in ("target", "event_at"):
                excluded = labels and (source["workflow_id"], source["node_key"], column) not in choices
            elif role in ("", "feature"):
                # Untyped outcome names are interpreted by the existing advisor. Only
                # remove sensitive predictor names here, before building the graph.
                excluded = any(_PRIVATE.intersection(_plain(name).split())
                               for name in [column, *note.get("aliases", []), note.get("description", "")])
            else:
                excluded = False
            if excluded:
                notes[column] = {**note, "role": "exclude"}
        scoped.append({**source, "metadata": notes})
    return scoped


def propose_enterprise(question, sources, remote, terms, version, *, confirmed=""):
    domain, matches, ambiguous = match_domain(question, terms)
    if confirmed:
        domain, ambiguous = confirmed, False
    labels = [t for t in terms if domain and t["role"] in ("target", "event_at")
              and _plain(domain) in map(_plain, [t["concept"], *t["objectives"]])]
    selected = _scoped_sources(sources, labels)
    result = propose(question, selected, _scoped_sources(remote, []), business_objective=domain)
    result["sources"] = sources
    # Catalog meanings are hypotheses. Never re-label a different outcome because
    # it happens to be the only published target, or silently resolve a conflict.
    if domain:
        if _plain(result["objective"]) != _plain(domain):
            ambiguous = True
        ref = result["events"] or result["observations"]
        if labels and ref:
            source = next(s for s in sources if (s["execution_id"], s["node_key"]) ==
                          (ref["execution_id"], ref["node_key"]))
            name = ref.get("event_at_column") or ref.get("target_column")
            chosen = source["metadata"].get(name, {}).get("concept", "")
            ambiguous |= not any(t["bound"] and t["concept"] == chosen and
                                 (t["workflow_id"], t["source"], t["column"]) ==
                                 (source["workflow_id"], source["node_key"], name) for t in labels)
        if labels and not ref:
            result["questions"].append("No hay una única etiqueta vinculada a este objetivo. Confirma la fuente y el horizonte.")
    if ambiguous:
        _clear_selection(result)
        if matches:
            result["questions"].append("Confirma el objetivo y su etiqueta. Hay definiciones en conflicto o sin vincular.")
    objective = (domain or result["objective"])[:160]
    missing = domain_signals(result, question, objective, terms) if not ambiguous else []
    result.update(objective=objective, catalog_version=version, domain_matches=matches,
                  unbound=missing, engineering=suggest_features(question, sources, result))
    return result


def discover_enterprise(db, owner_id, brief):
    sources, truncated, skipped = catalog(db, owner_id)
    version, terms = vocabulary(db, owner_id)
    annotate = enterprise_annotations(db, owner_id, terms)
    for source in sources:
        notes = annotate(source["workflow_id"], source["node_key"], source["metadata"])
        source["metadata"] = {k: v for k, v in notes.items() if k in source["schema"]}
    remote = discover_impala(db, owner_id, brief.impala) if brief.impala else {"sources": [], "truncated": False, "skipped": 0}
    result = propose_enterprise(brief.question, sources, remote["sources"], terms, version)
    result.update(truncated=truncated or remote["truncated"], skipped_previews=skipped, skipped_tables=remote["skipped"],
                  memory=model_memory(db, owner_id, result, result["objective"], brief.question))
    return result


def _inputs(db, owner_id, plan, destination=None, *, reviewing=False, provider=None):
    if provider:
        version, _, annotate = provider(db, owner_id, plan)
    else:
        version, terms = vocabulary(db, owner_id)
        annotate = enterprise_annotations(db, owner_id, terms)
    if reviewing and version != plan.catalog_version:
        raise ValueError("El catálogo cambió. Vuelve a proponer el dataset.")
    result = _inspect(db, owner_id, plan, destination, annotate=annotate)
    for history, info in zip(plan.histories, result[2][1:]):
        for f in history.features:
            if restricted_predictor(f.column, info["metadata"].get(f.column, {}), plan.observations.target_column, plan.question):
                raise ValueError(f"Revisa «{f.column}». El nombre o su definición indica una etiqueta o un dato sensible.")
    for source in result[2]:
        for note in source["metadata"].values():
            if note.get("role") == "entity" and note.get("entity") and entity_key(note["entity"]) != entity_key(plan.entity):
                raise ValueError("La entidad del experimento contradice el diccionario de las fuentes.")
    return result


def assess(frame, plan):
    extended, derived = apply_features(frame, plan)
    task = "classification" if plan.events else plan.task
    return {"utility": evaluate_utility(frame, plan, task), "derived_stats": derived,
            "experiment": experiment(extended, plan, task)}


def preview_enterprise(db, owner_id, plan, *, provider=None):
    import polars as pl

    paths, signatures, lineage = _inputs(db, owner_id, plan, reviewing=True, provider=provider)
    with _materialization(db, owner_id, plan, paths) as (work, frame, validation, labels):
        # All folds read the same private snapshot. Avoid re-running point-in-time joins per fold.
        snapshot = work / "evaluation.parquet"
        frame.sink_parquet(snapshot)
        evidence = assess(pl.scan_parquet(snapshot, glob=False), plan)
    for path, ref in zip(paths, lineage):
        ref["sha256"] = _file_digest(path)
    _check_files(paths, signatures)
    data = {"plan": plan.model_dump(mode="json"), "source_signatures": signatures, "lineage": lineage,
            "validation": validation, "labels": labels, **evidence}
    return data, _digest(data)


def review(data):
    return {**public_review(data), "experiment": data["experiment"], "derived_stats": data["derived_stats"]}


def public_enterprise(row):
    return {"id": row.id, "version": row.version, **row.definition["plan"], **review(row.definition),
            "contribution": summarize(row.definition, portable=True)}


def pin_enterprise(db, owner_id, payload, *, model=SemanticEnterprisePlan, provider=None, guard=None):
    data, digest = preview_enterprise(db, owner_id, payload.plan, provider=provider)
    if digest != payload.fingerprint:
        raise ValueError("Cambió el plan o el experimento. Vuelve a validar antes de fijar una versión.")
    key = concept_key(payload.plan.name)
    if len(key) > 160:
        raise ValueError("Acorta el nombre del plan.")
    db.execute(update(User).where(User.id == owner_id).values(id=User.id))
    if guard:
        # Serialize with revocation and catalog changes after long-running experiments.
        guard(db, owner_id)
        _, signatures, lineage = _inputs(db, owner_id, payload.plan, reviewing=True, provider=provider)
        if signatures != data["source_signatures"] or any(
                current != {k: v for k, v in original.items() if k != "sha256"}
                for current, original in zip(lineage, data["lineage"])):
            raise ValueError("Cambió una fuente o definición durante el experimento. Repite la validación.")
    version = db.scalar(select(func.max(model.version)).where(
        model.owner_id == owner_id, model.name_key == key)) or 0
    row = model(owner_id=owner_id, name_key=key, version=version + 1, definition=data)
    db.add(row)
    db.commit()
    return public_enterprise(row)


def resolve_enterprise(db, owner_id, plan_id, *, destination=None, model=SemanticEnterprisePlan, provider=None):
    row = db.get(model, plan_id) if type(plan_id) is int and plan_id > 0 else None
    if not row or row.owner_id != owner_id:
        revision = 5 if model is SemanticEnterprisePlan else 6
        raise ValueError(f"Valida y fija una versión de Semantic {revision} para esta cuenta.")
    data = row.definition
    plan = EnterprisePlan.model_validate(data["plan"])
    paths, signatures, lineage = _inputs(db, owner_id, plan, destination, provider=provider)
    if signatures != data["source_signatures"] or any(
        ref["workflow_id"] != original["workflow_id"] or ref["metadata"] != original["metadata"]
        for ref, original in zip(lineage, data["lineage"])
    ):
        raise ValueError("Cambió una fuente o definición de negocio. Valida otra versión de Semantic.")
    return row, plan, paths


def execute_enterprise(ctx, node, owner_id, *, resolve=resolve_enterprise, prefix="enterprise"):
    import polars as pl
    from ..engine.etl import (ETL_CONFIG_HASH_KEY, _emit, dataframe_cache_output_path,
                              publish_prepared_dataframe_cache_output)

    destination = (ctx.workflow_id, node.node_key)
    row, plan, paths = resolve(ctx.db, owner_id, node.config.get(f"{prefix}_plan_id"), destination=destination)
    data = row.definition
    config = {ETL_CONFIG_HASH_KEY: _digest({f"semantic_{prefix}": row.id, "version": row.version})}
    final = dataframe_cache_output_path(ctx, node, config)
    with _materialization(ctx.db, owner_id, plan, paths) as (work, frame, validation, labels):
        extended, stats = apply_features(frame, plan)
        if data["validation"] != validation or data["labels"] != labels or data["derived_stats"] != stats:
            raise ValueError("La población o las variables cambiaron. Repite la validación.")
        output = work / "dataset.parquet"
        extended.sink_parquet(output)
        schema = {k: str(v) for k, v in pl.read_parquet_schema(output).items()}
        if any(_file_digest(path) != ref["sha256"] for path, ref in zip(paths, data["lineage"])):
            raise ValueError("El contenido de las fuentes cambió. Repite la validación.")
        resolve(ctx.db, owner_id, row.id, destination=destination)
        result = publish_prepared_dataframe_cache_output(
            ctx, node, config, prepared_output_path=str(output), final_output_path=final, schema=schema,
            row_count=validation["rows"], source_label="Semantic",
        )
    _emit(ctx, f"semantic_{prefix}_plan", public_enterprise(row))
    return result
