"""Private Semantic 3 catalog. Discovery only reads Parquet schemas and owner metadata."""
from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from ..models.development_node import SemanticDatasetPlan, SemanticDefinition, SemanticDictionary
from ..models.execution import Execution, ExecutionStatus, NodeExecution, NodeXCom
from ..models.user import User
from ..models.workflow import Workflow
from .etl_cache import managed_cache_file, managed_cache_root
from .published_tables import table_sources
from .semantic_advisor import advise, exclusion_reason
from .semantic_development import SemanticSource, concept_key, source_snapshot


class ColumnMeaning(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    description: str = Field(default="", max_length=600)
    aliases: list[str] = Field(default_factory=list, max_length=16)
    role: Literal["", "entity", "cutoff", "target", "observed_through", "available_at", "feature", "exclude"] = ""
    entity: str = Field(default="", max_length=100)

    @model_validator(mode="after")
    def check_aliases(self):
        if any(not item or len(item) > 160 for item in self.aliases):
            raise ValueError("Cada alias debe tener entre 1 y 160 caracteres.")
        return self


class DictionaryPatch(SemanticSource):
    model_config = ConfigDict(extra="forbid")
    columns: dict[str, Optional[ColumnMeaning]] = Field(min_length=1, max_length=512)


def update_dictionary(db: Session, owner_id: int, patch: DictionaryPatch, *, model=SemanticDictionary) -> dict:
    import polars as pl

    path, _ = source_snapshot(db, owner_id, patch)
    schema = pl.read_parquet_schema(path)
    if any(column not in schema for column in patch.columns):
        raise ValueError("El diccionario solo admite columnas publicadas por la fuente.")
    db.execute(update(User).where(User.id == owner_id).values(id=User.id))
    workflow_id = db.scalar(select(Execution.workflow_id).where(Execution.id == patch.execution_id))
    row = db.get(model, (owner_id, workflow_id, patch.node_key))
    if not row:
        row = model(owner_id=owner_id, workflow_id=workflow_id, node_key=patch.node_key, columns={})
        db.add(row)
    columns = dict(row.columns)
    for column, item in patch.columns.items():
        if item is None:
            columns.pop(column, None)
        else:
            columns[column] = item.model_dump()
    row.columns = columns
    db.commit()
    return {"updated": len(patch.columns)}


def _registered_names(db, owner_id):
    """Only single-column definitions can give a column a name, never an entire join."""
    rows = db.scalars(select(SemanticDefinition).where(SemanticDefinition.owner_id == owner_id)
                      .order_by(SemanticDefinition.id.desc()).limit(200))
    seen, terms = set(), {}
    for row in rows:
        if row.concept_key in seen:
            continue
        seen.add(row.concept_key)
        spec = row.definition
        if len(spec.get("columns", ())) != 1 or spec.get("related_source") or spec.get("rules"):
            continue
        source = spec["source"]
        key = (source["execution_id"], source["node_key"])
        terms.setdefault(key, []).append((spec["source_signatures"][0], spec["columns"][0], [row.name, *spec.get("aliases", [])]))
    return terms


def registered_cutoff_note(source, notes):
    from .semantic_advisor import _role

    column = source.get("cutoff_column")
    if not column:
        return {}
    uses_row_cutoff = any(name != column and dtype.startswith(("Date", "String")) and
                          _role(name, notes.get(name, {})) == "cutoff" for name, dtype in source["schema"].items())
    return {column: ColumnMeaning(role="exclude" if uses_row_cutoff else "cutoff",
                                 description="Fecha de corte declarada por el nodo productor.",
                                 aliases=["fecha de corte"]).model_dump()}


def catalog(db: Session, owner_id: int):
    import polars as pl

    # Rank by producer, not by run: a frequently executed flow must not fill the catalog.
    rank = func.row_number().over(partition_by=(Workflow.id, NodeXCom.node_key), order_by=Execution.id.desc())
    latest = (
        select(Execution.id.label("execution_id"), NodeXCom.node_key, Workflow.id.label("workflow_id"),
               Workflow.name.label("workflow"), NodeExecution.node_name.label("node"), NodeXCom.value, rank.label("rank"))
        .select_from(Execution)
        .join(Workflow, Workflow.id == Execution.workflow_id)
        .join(NodeXCom, Execution.id == NodeXCom.execution_id)
        .join(NodeExecution, (Execution.id == NodeExecution.execution_id) & (NodeXCom.node_key == NodeExecution.node_key))
        .where(Workflow.owner_id == owner_id, NodeXCom.key == "output_path", NodeExecution.status == ExecutionStatus.SUCCESS)
        .subquery()
    )
    candidates = db.execute(select(latest).where(latest.c.rank == 1).order_by(
        latest.c.execution_id.desc(), latest.c.node_key).limit(201)).all()
    result_modes = db.execute(select(NodeXCom.execution_id, NodeXCom.node_key, NodeXCom.value).where(
        NodeXCom.execution_id.in_({row.execution_id for row in candidates}),
        NodeXCom.key == "query_lz_result_mode",
    ))
    modes = {(execution_id, key): value for execution_id, key, value in result_modes}
    glossary = _registered_names(db, owner_id)
    dictionaries = {(row.workflow_id, row.node_key): row.columns for row in db.scalars(
        select(SemanticDictionary).where(SemanticDictionary.owner_id == owner_id))}
    root = managed_cache_root(db, owner_id)
    sources, remaining = [], 16000
    truncated = len(candidates) > 200
    skipped_previews = 0
    for item in table_sources(db, owner_id, latest=True):
        if len(item["schema"]) > remaining:
            truncated = True
            continue
        remaining -= len(item["schema"])
        notes = dictionaries.get((item["workflow_id"], item["node_key"]), {})
        sources.append({**item,
                        "metadata": {**registered_cutoff_note(item, notes), **{k: v for k, v in notes.items() if k in item["schema"]}}})
    for row in candidates[:200]:
        if len(sources) >= 200:
            truncated = True
            break
        mode = modes.get((row.execution_id, row.node_key))
        if mode == "preview":
            skipped_previews += 1
            continue
        path = managed_cache_file(row.value, root)
        if path is None or path.suffix.lower() != ".parquet":
            continue
        try:
            info = path.stat()
            schema = pl.read_parquet_schema(path)
        except (OSError, pl.exceptions.PolarsError):
            continue
        if len(schema) > remaining:
            truncated = True
            continue
        remaining -= len(schema)
        notes = dictionaries.get((row.workflow_id, row.node_key), {})
        metadata = {col: notes[col] for col in schema if col in notes}
        for signature, column, names in glossary.get((row.execution_id, row.node_key), []):
            if signature == [str(path), info.st_size, info.st_mtime_ns] and column in schema and column not in metadata:
                metadata[column] = ColumnMeaning(aliases=names[:16]).model_dump()
        sources.append({"workflow_id": row.workflow_id, "workflow": row.workflow, "node_key": row.node_key, "node": row.node,
                        "execution_id": row.execution_id, "query_lz": mode == "full",
                        "schema": {k: str(v) for k, v in schema.items()}, "metadata": metadata})
    return sources, truncated, skipped_previews


def _similar_plans(db, owner_id, question, sources):
    """Retrieve past decisions, never silently apply their labels or add their inputs."""
    import re

    records = db.scalars(select(SemanticDatasetPlan).where(SemanticDatasetPlan.owner_id == owner_id)
                         .order_by(SemanticDatasetPlan.id.desc()).limit(100))
    current = {(s["execution_id"], s["node_key"]): s for s in sources}
    eligible, seen = [], set()
    for row in records:
        if row.name_key in seen:
            continue
        seen.add(row.name_key)
        plan = row.definition["plan"]
        if not all((item["execution_id"], item["node_key"]) in current for item in [plan["observations"], *plan["histories"]]):
            continue
        if any(exclusion_reason(f["column"], current[h["execution_id"], h["node_key"]]["metadata"].get(f["column"], {}),
                                plan["observations"]["target_column"]) for h in plan["histories"] for f in h["features"]):
            continue
        eligible.append(row)
    if not eligible:
        return []

    # Local TF-IDF with a latent space learned only from this account's confirmed briefs.
    # On tiny corpora direct cosine is better defined than a low-rank approximation.
    from sklearn.feature_extraction.text import TfidfVectorizer
    from sklearn.metrics.pairwise import cosine_similarity

    def text(value):
        return re.sub(r"\b(?:quiero|predecir|modelar|usando|dias?|días?|pr[oó]ximos|clientes?|predict|days?|next|using|\d+)\b",
                      " ", value.casefold())

    briefs = [text(row.definition["plan"]["question"]) for row in eligible]
    try:
        vectorizer = TfidfVectorizer(strip_accents="unicode", ngram_range=(1, 2), token_pattern=r"(?u)\b\w\w\w+\b")
        corpus = vectorizer.fit_transform(briefs)
    except ValueError:
        return []
    query = vectorizer.transform([text(question)])
    scores = cosine_similarity(query, corpus)[0]
    if min(corpus.shape) >= 12:
        from sklearn.decomposition import TruncatedSVD

        svd = TruncatedSVD(n_components=min(32, min(corpus.shape) // 2), random_state=0)
        vectors = svd.fit_transform(corpus)
        scores = 0.65 * scores + 0.35 * cosine_similarity(svd.transform(query), vectors)[0]
    return [{"id": row.id, "name": row.definition["plan"]["name"], "version": row.version,
             "question": row.definition["plan"]["question"]}
            for row, score in sorted(zip(eligible, scores), key=lambda item: -item[1]) if score >= 0.28][:3]


def discover_dataset(db: Session, owner_id: int, question: str):
    if not concept_key(question):
        raise ValueError("Escribe una pregunta de modelación.")
    sources, truncated, skipped_previews = catalog(db, owner_id)
    proposal = advise(question, sources)
    return {**proposal, "sources": sources, "truncated": truncated, "skipped_previews": skipped_previews,
            "similar": _similar_plans(db, owner_id, question, sources)}
