"""Resolve private, successful Dagflow publications. Clients never supply paths."""
from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import and_, select
from sqlalchemy.orm import aliased

from ..models.execution import Execution, ExecutionStatus, NodeExecution, NodeXCom
from ..models.workflow import Workflow
from .etl_cache import managed_cache_file, managed_cache_root, managed_node_cache_dir
from .semantic_plans import _file_digest


class Reference(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)
    execution_id: int = Field(ge=1, le=2**63 - 1)
    node_key: str = Field(min_length=1, max_length=64)


class Inputs(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    primary: Reference
    lookup: Optional[Reference] = None

    def refs(self):
        return [self.primary, self.lookup] if self.lookup else [self.primary]

    @model_validator(mode="after")
    def different(self):
        if self.primary == self.lookup:
            raise ValueError("Elige dos publicaciones distintas para el cruce.")
        return self


class Application(Inputs):
    latest: bool = False


class Pair(Inputs):
    expected: Reference

    @model_validator(mode="after")
    def separate_target(self):
        if self.expected in self.refs():
            raise ValueError("Separa los insumos y el resultado esperado.")
        return self


def _publications(owner_id, *, running_execution: int | None = None):
    mode = aliased(NodeXCom)
    execution = (Execution.status == ExecutionStatus.SUCCESS if running_execution is None else
                 (Execution.id == running_execution) & (Execution.status.in_(
                     (ExecutionStatus.RUNNING, ExecutionStatus.SUCCESS))))
    return (
        select(Workflow.id.label("workflow_id"), Workflow.name.label("workflow"),
               Execution.id.label("execution_id"), NodeExecution.node_key, NodeExecution.node_name.label("node"),
               NodeXCom.value.label("path"), mode.value.label("mode"))
        .select_from(Execution)
        .join(Workflow, Workflow.id == Execution.workflow_id)
        .join(NodeExecution, NodeExecution.execution_id == Execution.id)
        .outerjoin(NodeXCom, and_(NodeXCom.execution_id == Execution.id,
                                  NodeXCom.node_key == NodeExecution.node_key, NodeXCom.key == "output_path"))
        .outerjoin(mode, and_(mode.execution_id == Execution.id,
                              mode.node_key == NodeExecution.node_key, mode.key == "query_lz_result_mode"))
        .where(Workflow.owner_id == owner_id, execution,
               NodeExecution.status == ExecutionStatus.SUCCESS)
        .order_by(Execution.id.desc(), NodeExecution.id.desc())
    )


def _path(row, root, destination=None):
    if row is None or row.mode == "preview":
        raise ValueError("Usa una publicación completa de tu cuenta. No se admiten vistas previas.")
    path = managed_cache_file(row.path, root)
    directory = managed_node_cache_dir(root, row.workflow_id, row.node_key)
    if not path or path.suffix.lower() != ".parquet" or directory not in path.parents:
        raise ValueError("Falta una publicación Parquet de Dagflow. Vuelve a ejecutar la fuente.")
    if destination and (destination == (row.workflow_id, row.node_key)
                        or managed_node_cache_dir(root, *destination) in path.parents):
        raise ValueError("Mimic reemplazaría su propia entrada. Usa la publicación de otro nodo.")
    return path


def _metadata(path, *, example):
    import polars as pl
    import pyarrow.parquet as pq

    rows, columns, budget = (5000, 32, 16 << 20) if example else (500000, 96, 256 << 20)
    if path.stat().st_size > budget:
        raise ValueError("La publicación supera el límite de tamaño de Mimic.")
    metadata = pq.read_metadata(path)
    if (not 1 <= metadata.num_rows <= rows or not 1 <= metadata.num_columns <= columns
            or sum(metadata.row_group(i).total_byte_size for i in range(metadata.num_row_groups)) > budget):
        raise ValueError(f"Usa tablas de 1 a {rows} filas, hasta {columns} columnas y {budget >> 20} MB.")
    schema = pl.read_parquet_schema(path)
    if any(not k.strip() or len(k) > 255 or v.is_nested() or v == pl.Binary for k, v in schema.items()):
        raise ValueError("Mimic necesita columnas escalares con nombres de 1 a 255 caracteres.")
    return metadata.num_rows, {k: str(v) for k, v in schema.items()}


def list_sources(db, owner_id, *, metadata=None):
    import polars as pl
    from pyarrow import ArrowException

    root = managed_cache_root(db, owner_id)
    items, seen = [], set()
    stmt = _publications(owner_id).where(NodeXCom.id.is_not(None)).limit(500)
    for row in db.execute(stmt):
        try:
            path = _path(row, root)
            if path in seen:
                continue
            rows, schema = (metadata or _metadata)(path, example=False)
        except (OSError, ValueError, ArrowException, pl.exceptions.PolarsError):
            continue
        seen.add(path)
        items.append({"workflow_id": row.workflow_id, "workflow": row.workflow, "node": row.node,
                      "execution_id": row.execution_id, "node_key": row.node_key, "schema": schema, "rows": rows})
        if len(items) == 200:
            break
    return items


@dataclass
class Publication:
    path: Path
    identity: dict
    frame: object


def content_key(frame):
    # Detect re-exports with a different file name, codec, row or column order.
    frame = frame.select(sorted(frame.columns))
    return hashlib.sha256(frame.hash_rows(seed=29).sort().to_numpy().tobytes()).hexdigest()


class Snapshot:
    """One request-local view. Pinned executions open application inputs only."""

    def __init__(self, db, owner_id, destination=None, *, metadata_only=False):
        self.metadata_only = metadata_only
        self.db, self.owner_id = db, owner_id
        self.root = managed_cache_root(db, owner_id)
        self.destination = destination
        self.loaded = {}

    def _resolve(self, ref, latest):
        stmt = _publications(self.owner_id).where(NodeExecution.node_key == ref.node_key)
        if latest:
            stmt = stmt.where(Workflow.id == latest["workflow_id"], Execution.id >= latest["execution_id"])
        else:
            stmt = stmt.where(Execution.id == ref.execution_id)
        row = self.db.execute(stmt.limit(1)).first()
        path = _path(row, self.root, self.destination)
        return row, path

    def read(self, ref, *, example=True, latest=None):
        import polars as pl
        from pyarrow import ArrowException

        key = ref, latest["workflow_id"] if latest else None
        if key in self.loaded:
            return self.loaded[key]
        row, path = self._resolve(ref, latest)
        try:
            rows, schema = _metadata(path, example=example)
            sha = _file_digest(path)
            frame = None if self.metadata_only else pl.read_parquet(path, glob=False)
        except (OSError, ArrowException, pl.exceptions.PolarsError):
            raise ValueError("No se pudo leer la publicación Parquet. Revisa el archivo de origen.") from None
        if frame is not None and (frame.height != rows or {k: str(v) for k, v in frame.schema.items()} != schema
                                  or frame.estimated_size() > (16 << 20 if example else 256 << 20)):
            raise ValueError("Cambiaron los datos o exceden el tamaño permitido.")
        identity = {"workflow_id": row.workflow_id, "execution_id": row.execution_id, "node_key": row.node_key,
                    "sha256": sha, "schema": schema}
        if getattr(row, "table", None):
            identity.update(table=row.table, cutoff=row.cutoff, producer=row.producer)
        publication = Publication(path, identity, frame)
        self.loaded[key] = publication
        return publication

    def check(self):
        for (ref, producer), publication in self.loaded.items():
            identity = publication.identity
            row, path = self._resolve(ref, identity if producer is not None else None)
            if path != publication.path or row.execution_id != identity["execution_id"] or _file_digest(path) != identity["sha256"]:
                raise ValueError("Una publicación cambió durante el cálculo. Vuelve a revisar la receta.")
