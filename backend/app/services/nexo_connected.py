"""Check replay of a Nexo proposal against its two connected producers."""
from __future__ import annotations

import polars as pl
from sqlalchemy import select

from ..models.execution import NodeExecution
from ..models.node import NodeType, coerce_node_type
from ..models.workflow import Workflow
from . import development_publications as publications, mimic_sources


CHANGED = "Cambió una tabla conectada a Nexo. Abre el nodo y vuelve a revisar las dos tablas."


def verify_graph(db, owner, contract, identities, *, workflow=None):
    flow = workflow or db.get(Workflow, contract["workflow_id"], populate_existing=True)
    target = contract["node_key"]
    inputs = {item["node_key"] for item in identities}
    if (not flow or flow.id != contract["workflow_id"] or flow.owner_id != owner
            or not flow.development_mode or len(identities) != 2 or len(inputs) != 2
            or any(item["workflow_id"] != flow.id or not item["execution_id"] for item in identities)
            or not any(node.node_key == target and coerce_node_type(node.type) == NodeType.NEXO
                       and not (node.config or {}).get("role") for node in flow.nodes)
            or {edge.source_node_key for edge in flow.edges if edge.target_node_key == target} != inputs):
        raise ValueError("Conecta las dos tablas directamente a este nodo Nexo, guarda el flujo y vuelve a revisar.")


def contract(db, owner, request, frames, identities):
    if request.connected_node_key is None:
        return None
    result = {"workflow_id":request.workflow_id, "node_key":request.connected_node_key}
    verify_graph(db, owner, result, identities)
    # Physical Parquet files are replaced by ETL runs. Bind the ordered,
    # typed table as well so file encoding changes don't invalidate the plan.
    result["content"] = [publications._output_hash(frame) for frame in frames]
    return result


class ConnectedSnapshot(publications.Snapshot):
    def __init__(self, db, owner, destination, contract, pinned, *, execution_id=None,
                 identity=False, metadata_only=False):
        super().__init__(db, owner, destination, metadata_only=metadata_only)
        self.workflow_id = contract["workflow_id"]
        self.execution_id = execution_id
        self.contract = contract
        self.expected = {item["node_key"]:(item, digest) for item, digest in zip(pinned, contract["content"])}
        self.identity = identity

    def authorize(self):
        from .nexo import access

        access(self.db, self.owner_id)

    def _resolve(self, ref, latest):
        if self.execution_id is not None and self.db.scalar(
            select(NodeExecution.id).where(NodeExecution.execution_id == self.execution_id,
                                           NodeExecution.node_key == ref.node_key).limit(1)
        ):
            stmt = mimic_sources._publications(self.owner_id, running_execution=self.execution_id).where(
                NodeExecution.node_key == ref.node_key, Workflow.id == self.workflow_id)
            row = self.db.execute(stmt.limit(1)).first()
            if not row or not publications._allowed(self.db, self.owner_id, self.workflow_id, self.execution_id):
                raise ValueError(CHANGED)
            return row, mimic_sources._path(row, self.root, self.destination)
        return super()._resolve(ref, latest)

    def source(self, ref):
        pinned, digest = self.expected[ref.node_key]
        try:
            item = super().source(mimic_sources.Reference(**ref.model_dump()), latest=pinned)
            actual = item.identity
            if self.identity:
                from .nexo_identity import descriptors

                actual = descriptors([actual])[0]
            if (actual["schema"] != pinned["schema"] or actual["workflow_id"] != self.workflow_id
                    or actual["node_key"] != pinned["node_key"]):
                raise ValueError(CHANGED)
            if actual["sha256"] != pinned["sha256"]:
                frame = item.frame if item.frame is not None else pl.read_parquet(item.path, glob=False)
                if frame.estimated_size() > 64 << 20 or publications._output_hash(frame) != digest:
                    raise ValueError(CHANGED)
        except (ValueError, OSError, pl.exceptions.PolarsError) as exc:
            raise ValueError(CHANGED) from exc
        # Keep the actual publication in Snapshot.loaded for the final check.
        # Downstream model verification still sees the original reviewed identity.
        return mimic_sources.Publication(item.path, pinned, item.frame)

    def check(self):
        super().check()
        verify_graph(self.db, self.owner_id, self.contract, [item for item, _ in self.expected.values()])
