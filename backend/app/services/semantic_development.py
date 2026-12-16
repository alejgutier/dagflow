from __future__ import annotations

from typing import Literal, Optional, Union
import unicodedata

from pydantic import BaseModel, Field, StrictBool, StrictFloat, StrictInt, StrictStr, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.development_node import SemanticDefinition
from ..models.execution import Execution, ExecutionStatus, NodeExecution, NodeXCom
from ..models.workflow import Workflow
from .etl_cache import managed_cache_file, managed_cache_root


def concept_key(value: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", str(value)).casefold().split())


class SemanticSource(BaseModel):
    execution_id: int = Field(ge=1)
    node_key: str = Field(min_length=1, max_length=64)


class SemanticRelationship(BaseModel):
    left_key: str = Field(min_length=1, max_length=255)
    right_key: str = Field(min_length=1, max_length=255)
    how: Literal["inner", "left"] = "inner"


class SemanticRule(BaseModel):
    column: str = Field(min_length=1, max_length=255)
    equals: Optional[Union[StrictBool, StrictInt, StrictFloat, StrictStr]]


class SemanticDefinitionInput(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    aliases: list[str] = Field(default_factory=list, max_length=16)
    source: SemanticSource
    related_source: Optional[SemanticSource] = None
    relationship: Optional[SemanticRelationship] = None
    rules: list[SemanticRule] = Field(default_factory=list, max_length=30)
    columns: list[str] = Field(default_factory=list, max_length=100)

    @model_validator(mode="after")
    def validate_definition(self):
        if not concept_key(self.name) or any(not concept_key(alias) or len(alias) > 160 for alias in self.aliases):
            raise ValueError("El concepto y sus alias deben tener entre 1 y 160 caracteres.")
        if bool(self.related_source) != bool(self.relationship):
            raise ValueError("La segunda fuente requiere una relación explícita y viceversa.")
        if len(set(self.columns)) != len(self.columns) or any(not column.strip() for column in self.columns):
            raise ValueError("Las columnas de salida deben ser distintas y tener nombre.")
        return self


def source_snapshot(db: Session, owner_id: int, source: SemanticSource):
    from .published_tables import is_table_source, table_snapshot

    if is_table_source(source.node_key):
        _, path = table_snapshot(db, owner_id, source)
        info = path.stat()
        return path, [str(path), info.st_size, info.st_mtime_ns]
    output = db.scalar(
        select(NodeXCom.value)
        .join(Execution, Execution.id == NodeXCom.execution_id)
        .join(Workflow, Workflow.id == Execution.workflow_id)
        .join(NodeExecution, (NodeExecution.execution_id == Execution.id) & (NodeExecution.node_key == NodeXCom.node_key))
        .where(
            Workflow.owner_id == owner_id, Execution.id == source.execution_id,
            NodeXCom.node_key == source.node_key, NodeXCom.key == "output_path",
            NodeExecution.status == ExecutionStatus.SUCCESS,
        )
        .order_by(NodeXCom.id.desc()).limit(1)
    )
    path = managed_cache_file(output, managed_cache_root(db, owner_id))
    if path is None or path.suffix.lower() != ".parquet":
        raise ValueError(f"La fuente #{source.execution_id} / {source.node_key} debe ser un Parquet publicado por un nodo de tu cuenta.")
    info = path.stat()
    return path, [str(path), info.st_size, info.st_mtime_ns]


def resolved_sources(db: Session, definition: SemanticDefinition):
    specification = SemanticDefinitionInput.model_validate(definition.definition)
    inputs = [specification.source]
    if specification.related_source is not None:
        inputs.append(specification.related_source)
    snapshots = [source_snapshot(db, definition.owner_id, item) for item in inputs]
    if [signature for _, signature in snapshots] != definition.definition["source_signatures"]:
        raise ValueError("Cambió el dataset publicado. Registra una nueva versión del concepto para utilizarlo.")
    return specification, [path for path, _ in snapshots]


def resolve_concept(db: Session, owner_id: int, concept: str, version: int | None) -> SemanticDefinition:
    key = concept_key(concept)
    if not key:
        raise ValueError("Indica el concepto que quieres resolver.")
    rows = db.scalars(select(SemanticDefinition).where(SemanticDefinition.owner_id == owner_id)
                      .order_by(SemanticDefinition.version.desc())).all()
    candidates = {}
    for row in rows:
        if version is None or row.version == version:
            candidates.setdefault(row.concept_key, row)
    if key in candidates:
        return candidates[key]
    matches = [row for row in candidates.values() if key in map(concept_key, row.definition.get("aliases", []))]
    if len(matches) != 1:
        if matches:
            raise ValueError("Hay más de un concepto con ese alias. Elige su nombre exacto.")
        raise ValueError("No se encontró esa definición en tu catálogo de desarrollo.")
    return matches[0]


def public_plan(definition: SemanticDefinition) -> dict:
    content = SemanticDefinitionInput.model_validate(definition.definition).model_dump(mode="json")
    return {**content, "version": definition.version}


def build_semantic_frame(specification: SemanticDefinitionInput, paths):
    import polars as pl

    frame = pl.scan_parquet(paths[0])
    if specification.relationship is not None:
        relation = specification.relationship
        frame = frame.join(pl.scan_parquet(paths[1]), left_on=relation.left_key,
                           right_on=relation.right_key, how=relation.how, validate="m:1")
    for rule in specification.rules:
        column = pl.col(rule.column)
        frame = frame.filter(column.is_null() if rule.equals is None else column == pl.lit(rule.equals))
    if specification.columns:
        frame = frame.select(specification.columns)
    frame.collect_schema()
    return frame


def execute_semantic(ctx, node) -> int:
    from ..engine.etl import ETL_CONFIG_HASH_KEY, _emit, _finish_dataset, _stable_hash
    from .development_nodes import SEMANTIC_CONTEXT_REVISION, SEMANTIC_ENTERPRISE_REVISION, SEMANTIC_KNOWLEDGE_REVISION, SEMANTIC_DATASET_REVISION, SEMANTIC_TRAINING_REVISION, development_graph_error

    workflow = ctx.db.get(Workflow, ctx.workflow_id)
    error = development_graph_error(ctx.db, workflow, [node])
    if error:
        raise RuntimeError(error)
    if node.config.get("development_revision") == SEMANTIC_CONTEXT_REVISION:
        from .semantic_context import execute_context

        return execute_context(ctx, node, workflow.owner_id)
    if node.config.get("development_revision") == SEMANTIC_ENTERPRISE_REVISION:
        from .semantic_enterprise import execute_enterprise

        return execute_enterprise(ctx, node, workflow.owner_id)
    if node.config.get("development_revision") == SEMANTIC_KNOWLEDGE_REVISION:
        from .semantic_knowledge import execute_knowledge_plan

        return execute_knowledge_plan(ctx, node, workflow.owner_id)
    if node.config.get("development_revision") == SEMANTIC_DATASET_REVISION:
        from .semantic_plans import execute_dataset_plan

        return execute_dataset_plan(ctx, node, workflow.owner_id)
    if node.config.get("development_revision") == SEMANTIC_TRAINING_REVISION:
        from .semantic_training import execute_training_plan

        return execute_training_plan(ctx, node, workflow.owner_id)
    version = node.config.get("definition_version")
    if type(version) is not int or version < 1:
        raise ValueError("Resuelve el concepto y guarda una versión antes de ejecutar Semantic.")
    definition = resolve_concept(ctx.db, workflow.owner_id, str(node.config.get("concept") or ""), version)
    specification, paths = resolved_sources(ctx.db, definition)
    frame = build_semantic_frame(specification, paths)
    result = _finish_dataset(ctx, node, frame, {ETL_CONFIG_HASH_KEY: _stable_hash({"definition": definition.id, "version": version})})
    resolved_sources(ctx.db, definition)
    _emit(ctx, "semantic_plan", public_plan(definition))
    return result
