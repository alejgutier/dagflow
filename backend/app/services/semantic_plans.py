"""Preview, pin and materialize an immutable Semantic 3 modeling decision."""
from __future__ import annotations

import hashlib
import json
import tempfile
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from ..models.development_node import SemanticDatasetPlan, SemanticDictionary
from ..models.execution import Execution, NodeXCom
from ..models.user import User
from ..models.workflow import Workflow
from .etl_cache import managed_cache_root, managed_node_cache_dir
from .semantic_advisor import entity_key, exclusion_for_question, target_horizon_matches
from .semantic_dataset import DatasetDefinition, History, build_dataset
from .semantic_development import concept_key, source_snapshot


class PinDataset(BaseModel):
    model_config = ConfigDict(extra="forbid")
    plan: DatasetDefinition
    fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")


def _digest(value) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False, allow_nan=False).encode()).hexdigest()


def _file_digest(path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def _source_details(db, owner_id, source, destination=None):
    from .published_tables import is_table_source, table_snapshot

    if is_table_source(source.node_key):
        from .semantic_catalog import registered_cutoff_note

        item, path = table_snapshot(db, owner_id, source, destination=destination)
        info = path.stat()
        dictionary = db.get(SemanticDictionary, (owner_id, item["workflow_id"], source.node_key), populate_existing=True)
        notes = dictionary.columns if dictionary else {}
        notes = {**registered_cutoff_note(item, notes), **notes}
        origin = {key: item[key] for key in ("table", "cutoff", "producer")}
        return path, [str(path), info.st_size, info.st_mtime_ns], item["workflow_id"], item["workflow"], notes, origin
    output_dir = managed_node_cache_dir(managed_cache_root(db, owner_id), *destination).resolve() if destination else None
    path, signature = source_snapshot(db, owner_id, source)
    workflow_id, workflow = db.execute(
        select(Workflow.id, Workflow.name).join(Execution, Workflow.id == Execution.workflow_id)
        .where(Execution.id == source.execution_id, Workflow.owner_id == owner_id)
    ).one()
    if (workflow_id, source.node_key) == destination or output_dir in path.parents:
        raise ValueError("Semantic reemplazaría su propia fuente. Usa una salida de otro nodo.")
    result_mode = db.scalar(select(NodeXCom.value).where(
        NodeXCom.execution_id == source.execution_id, NodeXCom.node_key == source.node_key,
        NodeXCom.key == "query_lz_result_mode",
    ))
    if result_mode == "preview":
        raise ValueError("Query LZ publicó una vista previa. Ejecuta la consulta completa antes de modelar.")
    dictionary = db.get(SemanticDictionary, (owner_id, workflow_id, source.node_key), populate_existing=True)
    notes = dictionary.columns if dictionary else {}
    return path, signature, workflow_id, workflow, notes, {}


def _inspect_inputs(db: Session, owner_id: int, plan: DatasetDefinition, destination=None, *, annotate=None):
    paths, signatures, lineage, entities = [], [], [], set()
    for source in [plan.observations, *plan.histories]:
        path, signature, workflow_id, workflow, notes, origin = _source_details(db, owner_id, source, destination)
        if annotate is not None:
            notes = annotate(workflow_id, source.node_key, notes)
        controls = {source.entity_column: "entity"}
        selected = []
        if isinstance(source, History):
            controls[source.available_at_column] = "available_at"
            for feature in source.features:
                note = notes.get(feature.column, {})
                reason = exclusion_for_question(feature.column, note, plan.observations.target_column, plan.question)
                if reason:
                    raise ValueError(f"Revisa la variable «{feature.column}». {reason}")
                selected.append(feature.column)
        else:
            if not target_horizon_matches(source.target_column, notes.get(source.target_column, {}), plan.horizon_days):
                raise ValueError("El horizonte de la etiqueta no coincide con el del plan. Revisa la columna y sus alias.")
            controls.update({source.cutoff_column: "cutoff", source.target_column: "target",
                             source.observed_through_column: "observed_through"})
        for column, expected in controls.items():
            role = notes.get(column, {}).get("role")
            if role and role != expected:
                raise ValueError(f"La función de «{column}» contradice el diccionario de la fuente {source.node_key}.")
        entity = notes.get(source.entity_column, {}).get("entity")
        if entity:
            entities.add(entity_key(entity))
        paths.append(path)
        signatures.append(signature)
        lineage.append({**origin, "workflow_id": workflow_id, "workflow": workflow, "node_key": source.node_key,
                        "execution_id": source.execution_id,
                        "metadata": {k: notes[k] for k in [*controls, *selected] if k in notes}})
    if len(entities) > 1:
        raise ValueError("El diccionario identifica entidades distintas entre las fuentes del plan.")
    return paths, signatures, lineage


def _check_files(paths, signatures):
    for path, signature in zip(paths, signatures):
        info = path.stat()
        if signature != [str(path), info.st_size, info.st_mtime_ns]:
            raise ValueError("Una fuente cambió durante la validación. Vuelve a validar el dataset.")


def preview_dataset(db, owner_id, plan):
    paths, signatures, lineage = _inspect_inputs(db, owner_id, plan)
    _, validation = build_dataset(plan, paths)
    for path, item in zip(paths, lineage):
        item["sha256"] = _file_digest(path)
    _check_files(paths, signatures)
    definition = {"plan": plan.model_dump(mode="json"), "lineage": lineage, "validation": validation,
                  "source_signatures": signatures}
    return definition, _digest(definition)


def pin_dataset(db, owner_id, payload):
    definition, fingerprint = preview_dataset(db, owner_id, payload.plan)
    if fingerprint != payload.fingerprint:
        raise ValueError("Cambió el plan, una fuente o su diccionario. Revisa y valida de nuevo antes de fijar la versión.")
    key = concept_key(payload.plan.name)
    if len(key) > 160:
        raise ValueError("Acorta el nombre del plan.")
    db.execute(update(User).where(User.id == owner_id).values(id=User.id))
    version = db.scalar(select(func.max(SemanticDatasetPlan.version)).where(
        SemanticDatasetPlan.owner_id == owner_id, SemanticDatasetPlan.name_key == key,
    )) or 0
    record = SemanticDatasetPlan(owner_id=owner_id, name_key=key, version=version + 1, definition=definition)
    db.add(record)
    db.commit()
    return public_dataset(record)


def public_dataset(record):
    data = record.definition
    return {**data["plan"], "id": record.id, "version": record.version,
            "validation": data["validation"], "lineage": data["lineage"]}


def resolve_dataset_plan(db: Session, owner_id: int, plan_id, *, destination=None):
    if type(plan_id) is not int or plan_id < 1:
        raise ValueError("Valida y fija una versión del dataset en Semantic.")
    record = db.get(SemanticDatasetPlan, plan_id)
    if not record or record.owner_id != owner_id:
        raise ValueError("El plan de Semantic no está disponible para tu cuenta.")
    plan = DatasetDefinition.model_validate(record.definition["plan"])
    paths, signatures, lineage = _inspect_inputs(db, owner_id, plan, destination)
    if signatures != record.definition["source_signatures"] or any(
        actual["workflow_id"] != original["workflow_id"]
        for actual, original in zip(lineage, record.definition["lineage"])
    ):
        raise ValueError("Cambió una fuente del dataset. Valida una nueva versión con las ejecuciones actuales.")
    return record, plan, paths


def execute_dataset_plan(ctx, node, owner_id: int):
    import polars as pl
    from ..engine.etl import (ETL_CONFIG_HASH_KEY, _emit, dataframe_cache_output_path,
                              publish_prepared_dataframe_cache_output)

    destination = (ctx.workflow_id, node.node_key)
    record, plan, paths = resolve_dataset_plan(ctx.db, owner_id, node.config.get("dataset_plan_id"), destination=destination)
    definition = record.definition
    config = {ETL_CONFIG_HASH_KEY: _digest({"semantic_dataset": record.id, "version": record.version})}
    final = dataframe_cache_output_path(ctx, node, config)
    # Stage outside the destination directory so the managed-cache purge cannot remove the prepared file.
    with tempfile.TemporaryDirectory(dir=managed_cache_root(ctx.db, owner_id), prefix="semantic-") as scratch:
        prepared = Path(scratch) / "dataset.parquet"
        frame, validation = build_dataset(plan, paths)
        if validation != definition["validation"]:
            raise ValueError("La validación actual difiere de la versión fijada. Vuelve a validar el dataset.")
        frame.sink_parquet(prepared)
        schema = {name: str(dtype) for name, dtype in pl.read_parquet_schema(prepared).items()}
        if any(_file_digest(path) != origin["sha256"] for path, origin in zip(paths, definition["lineage"])):
            raise ValueError("El contenido de una fuente cambió. Vuelve a validar el dataset.")
        resolve_dataset_plan(ctx.db, owner_id, record.id, destination=destination)
        result = publish_prepared_dataframe_cache_output(
            ctx, node, config, prepared_output_path=str(prepared), final_output_path=final,
            schema=schema, row_count=validation["rows"], source_label="Semantic",
        )
    _emit(ctx, "semantic_dataset_plan", public_dataset(record))
    return result
