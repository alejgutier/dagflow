"""Read bounded, owner-scoped publications with producer and consumer permission checks."""
from __future__ import annotations

import polars as pl
from sqlalchemy import select

from ..models.execution import Execution
from ..models.workflow import Workflow
from . import mimic_sources
from .development_nodes import development_graph_error
from .execution_diagnostics import recorded_execution_graph
from .semantic_plans import _digest


def _allowed(db, owner, workflow_id, execution_id=None):
    flow = db.get(Workflow, workflow_id, populate_existing=True)
    if not flow or flow.owner_id != owner:
        return False
    # A consumer grant never grants access to a private producer.
    if not flow.development_mode:
        return True
    if development_graph_error(db, flow, flow.nodes):
        return False
    if execution_id is not None:
        run = db.get(Execution, execution_id, populate_existing=True)
        if not run or run.workflow_id != workflow_id:
            return False
        graph, _ = recorded_execution_graph(db, run)
        if graph and development_graph_error(db, flow, graph.get("nodes")):
            return False
    return True


def _metadata(path, *, example=False):
    import pyarrow.parquet as pq

    if path.stat().st_size > 64 << 20:
        raise ValueError("La publicación excede los 64 MiB permitidos.")
    meta = pq.read_metadata(path)
    if (not 1 <= meta.num_rows <= 100_000 or not 1 <= meta.num_columns <= 64
            or meta.num_rows * meta.num_columns > 3_000_000
            or sum(meta.row_group(i).total_byte_size for i in range(meta.num_row_groups)) > 64 << 20):
        raise ValueError("Usa una publicación de hasta 100.000 filas, 64 columnas, tres millones de celdas y 64 MiB.")
    return mimic_sources._metadata(path, example=False)


def publications(db, owner):
    rows = mimic_sources.list_sources(db, owner, metadata=_metadata)
    ids = {r["workflow_id"] for r in rows}
    ordinary = set(db.scalars(select(Workflow.id).where(Workflow.owner_id == owner,
                       Workflow.id.in_(ids), Workflow.development_mode.is_(False))))
    allowed = {eid for wid, eid in {(r["workflow_id"], r["execution_id"]) for r in rows}
               if wid in ordinary or _allowed(db, owner, wid, eid)}
    return [r for r in rows if r["execution_id"] in allowed]


class Snapshot(mimic_sources.Snapshot):
    def authorize(self):
        raise NotImplementedError

    def _resolve(self, ref, latest):
        row, path = super()._resolve(ref, latest)
        if not _allowed(self.db, self.owner_id, row.workflow_id, row.execution_id):
            raise ValueError("La publicación no está disponible para este experimento.")
        return row, path

    def source(self, ref, *, latest=None):
        self.authorize()
        _, path = self._resolve(ref, latest)
        from pyarrow import ArrowException

        try:
            _metadata(path)
            publication = self.read(ref, example=False, latest=latest)
        except (OSError, ArrowException, pl.exceptions.PolarsError) as exc:
            raise ValueError("La publicación no está disponible o no es un Parquet válido.") from exc
        if publication.frame is not None and publication.frame.estimated_size() > 64 << 20:
            raise ValueError("La tabla descomprimida excede los 64 MiB.")
        return publication

    def check(self):
        super().check()
        self.authorize()


def _schema(frame):
    return {k:str(v) for k,v in frame.schema.items()}


def _output_hash(frame):
    from hashlib import sha256

    digest = sha256(_digest([frame.columns, _schema(frame)]).encode())
    digest.update(frame.hash_rows(seed=73).to_numpy())
    return digest.hexdigest()
