"""Discovery and time-correct training datasets for the Semantic development node."""
from __future__ import annotations

import re
import unicodedata
from typing import Optional

from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import APP_TIME_ZONE
from ..models.development_node import SemanticDefinition, SemanticTrainingPlan
from ..models.execution import Execution, ExecutionStatus, NodeExecution, NodeXCom
from ..models.workflow import Workflow
from .etl_cache import managed_cache_file, managed_cache_root
from .semantic_development import SemanticSource, concept_key, source_snapshot


class ModelingBrief(BaseModel):
    question: str = Field(min_length=1, max_length=2000)


class ObservationSource(SemanticSource):
    entity_column: str = Field(min_length=1, max_length=255)
    cutoff_column: str = Field(min_length=1, max_length=255)
    target_column: str = Field(min_length=1, max_length=255)
    observed_through_column: str = Field(min_length=1, max_length=255)


class FeatureSource(SemanticSource):
    entity_column: str = Field(min_length=1, max_length=255)
    available_at_column: str = Field(min_length=1, max_length=255)
    columns: list[str] = Field(min_length=1, max_length=64)


class TrainingDefinition(ModelingBrief):
    name: str = Field(min_length=1, max_length=160)
    horizon_days: int = Field(ge=1, le=3650)
    observations: ObservationSource
    features: FeatureSource

    @model_validator(mode="after")
    def validate_roles(self):
        spine, features = self.observations, self.features
        roles = {concept_key(column) for column in (
            spine.entity_column, spine.cutoff_column, spine.target_column, spine.observed_through_column,
        )}
        keys = {concept_key(features.entity_column), concept_key(features.available_at_column)}
        selected = {concept_key(column) for column in features.columns}
        if not self.name.strip() or not self.question.strip() or len(roles) != 4 or "" in roles:
            raise ValueError("Define el objetivo y columnas distintas para entidad, corte, etiqueta y fin de observación.")
        if len(keys) != 2 or "" in keys or len(selected) != len(features.columns):
            raise ValueError("Usa columnas distintas para la entidad, la fecha de disponibilidad y las variables.")
        if "" in selected or selected & (roles | keys) or any(len(column) > 255 for column in features.columns):
            raise ValueError("La etiqueta, los identificadores y las fechas de control deben quedar fuera de las variables.")
        return self


def _tokens(text: str) -> set[str]:
    text = re.sub(r"([a-z])([A-Z])", r"\1 \2", text)
    plain = "".join(char for char in unicodedata.normalize("NFKD", text.casefold()) if not unicodedata.combining(char))
    return {word.removesuffix("s") for word in re.findall(r"[^\W\d_]+", plain) if len(word) > 2}


def discover_training_sources(db: Session, owner_id: int, question: str) -> dict:
    import polars as pl

    if not question.strip():
        raise ValueError("Describe qué quieres predecir.")
    requested = re.search(r"\bvariables(?:\s+deseadas)?\s*:\s*([^\n;]+)", question, re.IGNORECASE)
    requested_names = [item.strip(" .") for item in requested[1].split(",") if item.strip(" .")][:24] if requested else []
    horizons = re.findall(r"\b(?:a|de|en\s+(?:los\s+)?(?:próximos\s+)?)\s*(\d{1,4})\s*d[ií]as?\b", question, re.IGNORECASE)
    horizons = {int(value) for value in horizons if 1 <= int(value) <= 3650}
    candidates = db.execute(
        select(Execution.id, NodeXCom.node_key, Workflow.id, Workflow.name, NodeExecution.node_name, NodeXCom.value)
        .select_from(Execution)
        .join(NodeXCom, NodeXCom.execution_id == Execution.id)
        .join(Workflow, Workflow.id == Execution.workflow_id)
        .join(NodeExecution, (NodeExecution.execution_id == Execution.id) & (NodeExecution.node_key == NodeXCom.node_key))
        .where(Workflow.owner_id == owner_id, NodeXCom.key == "output_path", NodeExecution.status == ExecutionStatus.SUCCESS)
        .order_by(Execution.id.desc(), NodeXCom.id.desc()).limit(100)
    ).all()
    root = managed_cache_root(db, owner_id)
    glossary = {}
    definitions = db.scalars(select(SemanticDefinition).where(SemanticDefinition.owner_id == owner_id)
                             .order_by(SemanticDefinition.id.desc()).limit(100)).all()
    concepts = set()
    for definition in definitions:
        if definition.concept_key in concepts:
            continue
        concepts.add(definition.concept_key)
        spec = definition.definition
        terms = [_tokens(name) for name in [definition.name, *spec.get("aliases", [])]]
        for source in (spec.get("source"), spec.get("related_source")):
            if source:
                for column in spec.get("columns", []):
                    key = (source["execution_id"], source["node_key"], column)
                    glossary.setdefault(key, []).extend(terms)
    sources, seen = [], set()
    question_terms = _tokens(question)
    requested_terms = {name: _tokens(name) for name in requested_names}
    for execution_id, node_key, workflow_id, workflow_name, node_name, output in candidates:
        identity = (workflow_id, node_key)
        if identity in seen:
            continue
        path = managed_cache_file(output, root)
        if path is None or path.suffix.lower() != ".parquet":
            continue
        try:
            schema = pl.scan_parquet(path).collect_schema()
        except (OSError, pl.exceptions.PolarsError):
            continue
        seen.add(identity)
        matches = []
        for column in schema.names():
            terms = [_tokens(column), *glossary.get((execution_id, node_key, column), [])]
            explicit = [name for name, words in requested_terms.items() if words and any(words <= group for group in terms)]
            evidence = sorted(set().union(*terms) & question_terms)
            if explicit or evidence:
                matches.append({"column": column, "evidence": evidence, "requested": explicit})
        sources.append({"execution_id": execution_id, "node_key": node_key, "workflow": workflow_name, "node": node_name,
                        "schema": {name: str(dtype) for name, dtype in schema.items()},
                        "matches": sorted(matches, key=lambda item: (not item["requested"], -len(item["evidence"]), item["column"]))})
    sources.sort(key=lambda item: (-sum(bool(match["requested"]) for match in item["matches"]), -len(item["matches"])))
    sources = sources[:24]
    found = {name for source in sources for match in source["matches"] for name in match["requested"]}
    return {"horizon_days": next(iter(horizons)) if len(horizons) == 1 else None,
            "sources": sources, "missing": [name for name in requested_names if name not in found]}


def training_sources(db: Session, owner_id: int, plan: TrainingDefinition):
    snapshots = [source_snapshot(db, owner_id, source) for source in (plan.observations, plan.features)]
    return [path for path, _ in snapshots], [signature for _, signature in snapshots]


def resolve_training_plan(db: Session, owner_id: int, plan_id: Optional[int], *, destination: tuple[int, str] | None = None):
    if type(plan_id) is not int or plan_id < 1:
        raise ValueError("Guarda o selecciona un plan de entrenamiento en Semantic.")
    record = db.get(SemanticTrainingPlan, plan_id)
    if record is None or record.owner_id != owner_id:
        raise ValueError("El plan de entrenamiento no está disponible para tu cuenta.")
    plan = TrainingDefinition.model_validate(record.definition)
    if destination is not None:
        workflow_id, node_key = destination
        input_runs = [source.execution_id for source in (plan.observations, plan.features) if source.node_key == node_key]
        if input_runs and db.scalar(select(Execution.id).where(Execution.id.in_(input_runs), Execution.workflow_id == workflow_id).limit(1)):
            raise ValueError("Usa una salida publicada por otro nodo. Este nodo reemplaza su propia salida al ejecutar.")
    paths, signatures = training_sources(db, owner_id, plan)
    if signatures != record.definition["source_signatures"]:
        raise ValueError("Cambió una fuente del plan. Selecciona una ejecución disponible y guarda una nueva versión.")
    return record, plan, paths


def public_training_plan(record: SemanticTrainingPlan) -> dict:
    return {**TrainingDefinition.model_validate(record.definition).model_dump(mode="json"),
            "id": record.id, "version": record.version, "validation": record.definition["validation"]}


def _timestamp(pl, schema, column: str):
    dtype = schema[column]
    expression = pl.col(column)
    if dtype == pl.String:
        return expression.str.to_datetime(time_zone=APP_TIME_ZONE, time_unit="us", strict=True).dt.convert_time_zone("UTC")
    if dtype == pl.Date:
        expression = expression.cast(pl.Datetime("us"))
    elif dtype.base_type() != pl.Datetime:
        raise ValueError(f"La columna temporal '{column}' debe ser Date, Datetime o una fecha ISO.")
    elif dtype.time_zone:
        return expression.dt.convert_time_zone("UTC").cast(pl.Datetime("us", "UTC"))
    return expression.dt.replace_time_zone(APP_TIME_ZONE).dt.convert_time_zone("UTC").cast(pl.Datetime("us", "UTC"))


def build_training_frame(plan: TrainingDefinition, paths):
    import polars as pl

    spine, history = [pl.scan_parquet(path) for path in paths]
    left, right = plan.observations, plan.features
    spine_schema, history_schema = spine.collect_schema(), history.collect_schema()
    for schema, columns in ((spine_schema, [left.entity_column, left.cutoff_column, left.target_column, left.observed_through_column]),
                            (history_schema, [right.entity_column, right.available_at_column, *right.columns])):
        missing = [column for column in columns if column not in schema]
        if missing:
            raise ValueError(f"La fuente no contiene las columnas {', '.join(missing)}.")
    entity_dtype, target_dtype = spine_schema[left.entity_column], spine_schema[left.target_column]
    if entity_dtype != history_schema[right.entity_column] or not (entity_dtype.is_integer() or entity_dtype == pl.String):
        raise ValueError("Las claves de entidad de ambas fuentes deben tener el mismo tipo de texto o entero.")
    if not (target_dtype.is_numeric() or target_dtype in {pl.Boolean, pl.String}):
        raise ValueError("La etiqueta debe ser numérica, booleana o de texto.")

    spine = spine.select(pl.col(left.entity_column).alias("entity"), _timestamp(pl, spine_schema, left.cutoff_column).alias("cutoff"),
                         pl.col(left.target_column).alias("target"),
                         _timestamp(pl, spine_schema, left.observed_through_column).alias("observed_through"))
    output_columns = {name: f"feature_{index}" for index, name in enumerate(right.columns)}
    history = history.select(pl.col(right.entity_column).alias("entity"),
                             _timestamp(pl, history_schema, right.available_at_column).alias("available_at"),
                             *(pl.col(name).alias(alias) for name, alias in output_columns.items()))

    target_invalid = pl.col("target").is_null()
    if target_dtype.is_float():
        target_invalid = target_invalid | ~pl.col("target").is_finite()
    if target_dtype == pl.String:
        target_invalid = target_invalid | (pl.col("target").str.strip_chars() == "")
    entity_invalid = pl.col("entity").is_null()
    if entity_dtype == pl.String:
        entity_invalid = entity_invalid | (pl.col("entity").str.strip_chars() == "")
    spine_stats = spine.select(
        pl.len().alias("rows"), pl.struct("entity", "cutoff").n_unique().alias("keys"),
        (pl.any_horizontal(pl.col("cutoff", "observed_through").is_null()) | entity_invalid | target_invalid).sum().alias("invalid"),
        (pl.col("observed_through") < pl.col("cutoff") + pl.duration(days=plan.horizon_days)).sum().alias("immature"),
        pl.col("target").n_unique().alias("targets"),
    ).collect().row(0, named=True)
    if spine_stats["invalid"] or spine_stats["keys"] != spine_stats["rows"]:
        raise ValueError("Las observaciones requieren una fila única por entidad y corte, con etiqueta y fechas completas.")
    if spine_stats["immature"]:
        raise ValueError("Hay etiquetas cuyo período de observación no cubre el horizonte definido.")
    if spine_stats["targets"] < 2:
        raise ValueError("El dataset requiere al menos dos valores distintos de la etiqueta.")
    history_stats = history.select(
        pl.len().alias("rows"), pl.struct("entity", "available_at").n_unique().alias("keys"),
        (pl.col("available_at").is_null() | entity_invalid).sum().alias("invalid"),
    ).collect().row(0, named=True)
    if history_stats["invalid"] or history_stats["rows"] != history_stats["keys"]:
        raise ValueError("El historial requiere una fila única por entidad y fecha de disponibilidad, sin claves vacías.")

    joined = spine.sort("cutoff").join_asof(history.sort("available_at"), left_on="cutoff", right_on="available_at",
                                           by="entity", strategy="backward", check_sortedness=False)
    counts = joined.select(pl.col("available_at").is_not_null().sum().alias("matched"),
                           *(pl.col(alias).is_not_null().sum().alias(alias) for alias in output_columns.values())).collect().row(0, named=True)
    if not counts["matched"] or not any(counts[alias] for alias in output_columns.values()):
        raise ValueError("Ninguna variable tiene datos utilizables a la fecha de corte de las observaciones.")
    validation = {"rows": spine_stats["rows"], "matched": counts["matched"],
                  "non_null": {name: counts[alias] for name, alias in output_columns.items()}}
    frame = joined.select(pl.col("entity").alias(left.entity_column), pl.col("cutoff").alias(left.cutoff_column),
                          pl.col("target").alias(left.target_column), *(pl.col(alias).alias(name) for name, alias in output_columns.items()))
    return frame, validation


def execute_training_plan(ctx, node, owner_id: int) -> int:
    from ..engine.etl import ETL_CONFIG_HASH_KEY, _emit, _finish_dataset, _stable_hash

    record, plan, paths = resolve_training_plan(ctx.db, owner_id, node.config.get("training_plan_id"),
                                               destination=(ctx.workflow_id, node.node_key))
    frame, validation = build_training_frame(plan, paths)
    result = _finish_dataset(ctx, node, frame, {ETL_CONFIG_HASH_KEY: _stable_hash({"training_plan": record.id, "version": record.version})})
    resolve_training_plan(ctx.db, owner_id, record.id)
    _emit(ctx, "semantic_training_plan", {**public_training_plan(record), "validation": validation})
    return result
