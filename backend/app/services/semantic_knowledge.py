"""Private revision 4 plans. Only immutable Dagflow publications can become execution inputs."""
from __future__ import annotations

from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import func, select, update

from ..models.development_node import SemanticKnowledgeDictionary, SemanticKnowledgePlan
from ..models.user import User
from .etl_cache import managed_cache_root
from .semantic_advisor import entity_key
from .semantic_dataset import DatasetDefinition, build_dataset
from .semantic_development import concept_key
from .semantic_outcomes import EventLabel, evaluate_utility, generate_labels
from .semantic_objectives import is_outcome
from .semantic_plans import _check_files, _digest, _file_digest, _inspect_inputs, _source_details


class KnowledgePlan(DatasetDefinition):
    events: Optional[EventLabel] = None
    task: Literal["auto", "classification", "regression"] = "auto"

    @model_validator(mode="after")
    def independent_events(self):
        if self.events:
            if self.task == "regression":
                raise ValueError("La etiqueta de ocurrencia requiere clasificación.")
            for source in [self.observations, *self.histories]:
                if (source.execution_id, source.node_key) == (self.events.execution_id, self.events.node_key):
                    raise ValueError("Separa los eventos futuros de las observaciones y de los historiales.")
        return self


class PinKnowledge(BaseModel):
    model_config = ConfigDict(extra="forbid")
    plan: KnowledgePlan
    fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")


def annotations(db, owner_id):
    overlays = {(row.workflow_id, row.node_key): row.columns for row in db.scalars(
        select(SemanticKnowledgeDictionary).where(SemanticKnowledgeDictionary.owner_id == owner_id)
        .execution_options(populate_existing=True))}

    def apply(workflow_id, node_key, inherited):
        result = dict(inherited)
        for column, current in overlays.get((workflow_id, node_key), {}).items():
            if inherited.get(column, {}).get("role") != "exclude":
                result[column] = current
        return result

    return apply


def _inspect(db, owner_id, plan, destination=None, *, annotate=None):
    annotate = annotate or annotations(db, owner_id)
    paths, signatures, lineage = _inspect_inputs(db, owner_id, plan, destination, annotate=annotate)
    for history, info in zip(plan.histories, lineage[1:]):
        for feature in history.features:
            if is_outcome(feature.column, info["metadata"].get(feature.column, {})):
                raise ValueError(f"«{feature.column}» parece una etiqueta. Separa el resultado de las variables.")
    event = plan.events
    if event:
        path, signature, workflow_id, workflow, notes, origin = _source_details(db, owner_id, event, destination)
        if path in paths:
            raise ValueError("Los eventos futuros deben proceder de un archivo independiente.")
        notes = annotate(workflow_id, event.node_key, notes)
        kinds = {column for column, meaning in notes.items() if meaning.get("role") == "event_type"}
        if kinds and event.filter_column not in kinds:
            import polars as pl
            if kinds.intersection(pl.read_parquet_schema(path)):
                raise ValueError("Indica el tipo de evento y el valor exacto que define la etiqueta.")
        roles = {event.entity_column: "entity", event.event_at_column: "event_at"}
        if event.filter_column:
            roles[event.filter_column] = "event_type"
        for column, expected in roles.items():
            declared = notes.get(column, {}).get("role")
            if declared and declared != expected:
                raise ValueError(f"El diccionario no permite usar «{column}» para definir el evento.")
        paths.append(path)
        signatures.append(signature)
        lineage.append({**origin, "workflow_id": workflow_id, "workflow": workflow, "node_key": event.node_key,
                        "execution_id": event.execution_id, "metadata": {k: notes[k] for k in roles if k in notes}})
        entities = {entity_key(note["entity"]) for item in lineage for note in item["metadata"].values()
                    if note.get("role") == "entity" and note.get("entity")}
        if len(entities) > 1:
            raise ValueError("La entidad de los eventos no coincide con la población que quieres modelar.")
    return paths, signatures, lineage


@contextmanager
def _materialization(db, owner_id, plan, paths):
    # Keep temporary labels alive through LazyFrame evaluation, never in the user's catalog.
    with TemporaryDirectory(dir=managed_cache_root(db, owner_id), prefix="semantic4-") as directory:
        work = Path(directory)
        inputs = list(paths)
        labels = None
        if plan.events:
            labeled = work / "labels.parquet"
            event_path = inputs.pop()
            labels = generate_labels(plan.observations, plan.events, plan.horizon_days, inputs[0], event_path, labeled)
            inputs[0] = labeled
        frame, validation = build_dataset(plan, inputs)
        yield work, frame, validation, labels


def preview_knowledge(db, owner_id, plan):
    paths, signatures, lineage = _inspect(db, owner_id, plan)
    with _materialization(db, owner_id, plan, paths) as (_, frame, validation, labels):
        utility = evaluate_utility(frame, plan, "classification" if plan.events else plan.task)
    for path, item in zip(paths, lineage):
        item["sha256"] = _file_digest(path)
    _check_files(paths, signatures)
    definition = {"plan": plan.model_dump(mode="json"), "lineage": lineage, "source_signatures": signatures,
                  "validation": validation, "labels": labels, "utility": utility}
    return definition, _digest(definition)


def public_review(definition):
    return {key: definition[key] for key in ("validation", "lineage", "labels", "utility")}


def public_knowledge(row):
    return {**row.definition["plan"], "id": row.id, "version": row.version, **public_review(row.definition)}


def pin_knowledge(db, owner_id, payload):
    data, digest = preview_knowledge(db, owner_id, payload.plan)
    if digest != payload.fingerprint:
        raise ValueError("Cambió el plan o su evidencia. Repite la validación antes de fijar una versión.")
    key = concept_key(payload.plan.name)
    if len(key) > 160:
        raise ValueError("Acorta el nombre del plan.")
    db.execute(update(User).where(User.id == owner_id).values(id=User.id))
    version = db.scalar(select(func.max(SemanticKnowledgePlan.version)).where(
        SemanticKnowledgePlan.owner_id == owner_id, SemanticKnowledgePlan.name_key == key,
    )) or 0
    row = SemanticKnowledgePlan(owner_id=owner_id, name_key=key, version=version + 1, definition=data)
    db.add(row)
    db.commit()
    return public_knowledge(row)


def resolve_knowledge_plan(db, owner_id, plan_id, *, destination=None):
    if type(plan_id) is not int or plan_id < 1:
        raise ValueError("Valida y fija una versión de Semantic 4.")
    row = db.get(SemanticKnowledgePlan, plan_id)
    if not row or row.owner_id != owner_id:
        raise ValueError("Plan de Semantic 4 no disponible para tu cuenta.")
    data = row.definition
    plan = KnowledgePlan.model_validate(data["plan"])
    paths, signatures, lineage = _inspect(db, owner_id, plan, destination)
    if signatures != data["source_signatures"] or any(
        ref["workflow_id"] != original["workflow_id"] or ref["metadata"] != original["metadata"]
        for ref, original in zip(lineage, data["lineage"])
    ):
        raise ValueError("Cambió una fuente o definición de negocio. Revisa y valida otra versión de Semantic.")
    return row, plan, paths


def execute_knowledge_plan(ctx, node, owner_id):
    import polars as pl
    from ..engine.etl import (ETL_CONFIG_HASH_KEY, _emit, dataframe_cache_output_path,
                              publish_prepared_dataframe_cache_output)

    destination = (ctx.workflow_id, node.node_key)
    row, plan, paths = resolve_knowledge_plan(ctx.db, owner_id, node.config.get("knowledge_plan_id"), destination=destination)
    data = row.definition
    config = {ETL_CONFIG_HASH_KEY: _digest({"semantic_knowledge": row.id, "version": row.version})}
    final = dataframe_cache_output_path(ctx, node, config)
    with _materialization(ctx.db, owner_id, plan, paths) as (work, frame, validation, labels):
        if data["validation"] != validation or data["labels"] != labels:
            raise ValueError("La población o las etiquetas difieren del plan fijado. Repite la validación.")
        output = work / "dataset.parquet"
        frame.sink_parquet(output)
        schema = {name: str(dtype) for name, dtype in pl.read_parquet_schema(output).items()}
        if any(_file_digest(path) != ref["sha256"] for path, ref in zip(paths, data["lineage"])):
            raise ValueError("El contenido de las fuentes cambió. Repite la validación.")
        resolve_knowledge_plan(ctx.db, owner_id, row.id, destination=destination)
        result = publish_prepared_dataframe_cache_output(
            ctx, node, config, prepared_output_path=str(output), final_output_path=final, schema=schema,
            row_count=validation["rows"], source_label="Semantic",
        )
    _emit(ctx, "semantic_knowledge_plan", public_knowledge(row))
    return result
