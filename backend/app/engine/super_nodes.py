"""Read nodes and edges stored inside a Super node."""
from __future__ import annotations

from types import SimpleNamespace
from typing import Any, Iterable, Iterator, Mapping

from ..models.node import Node, NodeType, coerce_node_type


def super_node_child_from_payload(payload: Mapping[str, Any], parent: Node, ordinal: int) -> SimpleNamespace:
    node_key = str(payload.get("node_key") or payload.get("id") or f"{parent.node_key}__child_{ordinal + 1}")
    return SimpleNamespace(
        id=-(ordinal + 1),
        super_node_key=parent.node_key,
        workflow_id=parent.workflow_id,
        node_key=node_key,
        name=str(payload.get("name") or node_key),
        type=coerce_node_type(payload.get("type")),
        config=dict(payload.get("config") or {}),
        position_x=float(payload.get("position_x") or 0.0),
        position_y=float(payload.get("position_y") or 0.0),
        max_retries=int(payload.get("max_retries") or 0),
        retry_delay_seconds=int(payload.get("retry_delay_seconds") or 0),
        retry_backoff_multiplier=float(payload.get("retry_backoff_multiplier") or 1.0),
        retry_max_delay_seconds=int(payload.get("retry_max_delay_seconds") or 0),
        retry_jitter_seconds=int(payload.get("retry_jitter_seconds") or 0),
        pool_id=payload.get("pool_id"),
        pool_slots=int(payload.get("pool_slots") or 1),
        queue_id=payload.get("queue_id"),
        timeout_seconds=int(payload.get("timeout_seconds") or 0),
        sla_seconds=int(payload.get("sla_seconds") or 0),
        deadline_seconds=int(payload.get("deadline_seconds") or 0),
        description=payload.get("description"),
    )


def super_node_edge_from_payload(payload: Mapping[str, Any], parent: Node, ordinal: int) -> SimpleNamespace:
    return SimpleNamespace(
        id=-(ordinal + 1),
        workflow_id=parent.workflow_id,
        source_node_key=str(payload.get("source_node_key") or payload.get("source") or ""),
        target_node_key=str(payload.get("target_node_key") or payload.get("target") or ""),
        condition=str(payload.get("condition") or "on_success"),
        label=payload.get("label"),
    )


def super_node_children(parent: Node) -> list[SimpleNamespace]:
    payloads = (parent.config or {}).get("internal_nodes")
    if not isinstance(payloads, list):
        return []
    return [super_node_child_from_payload(payload, parent, index)
            for index, payload in enumerate(payloads) if isinstance(payload, Mapping)]


def super_node_edges(parent: Node) -> list[SimpleNamespace]:
    payloads = (parent.config or {}).get("internal_edges")
    if not isinstance(payloads, list):
        return []
    return [super_node_edge_from_payload(payload, parent, index)
            for index, payload in enumerate(payloads) if isinstance(payload, Mapping)]


def iter_workflow_nodes(nodes: Iterable[Any]) -> Iterator[Any]:
    for node in nodes:
        yield node
        if coerce_node_type(node.type) == NodeType.SUPER_NODE:
            yield from iter_workflow_nodes(super_node_children(node))
