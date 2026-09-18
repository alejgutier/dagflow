"""Durable editor state, one latest execution per currently configured node."""
from __future__ import annotations

from collections import defaultdict
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session, lazyload

from ..models.execution import Execution, NodeExecution
from ..models.node import node_type_value
from ..models.workflow import Workflow
from ..schemas.execution import NodeExecutionRead

_POLICY_DEFAULTS = {
    "max_retries": 0, "retry_delay_seconds": 0, "retry_backoff_multiplier": 1,
    "retry_max_delay_seconds": 0, "retry_jitter_seconds": 0, "pool_id": None,
    "pool_slots": 1, "queue_id": None, "timeout_seconds": 0, "sla_seconds": 0, "deadline_seconds": 0,
}


def _node_map(payloads: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    result = {}
    for payload in payloads:
        if not isinstance(payload, dict):
            continue
        key = payload.get("node_key") or payload.get("id")
        if key:
            result[str(key)] = payload
        if node_type_value(payload.get("type")) == "super_node":
            result.update(_node_map((payload.get("config") or {}).get("internal_nodes") or []))
    return result


def _configuration(payload: dict[str, Any]) -> dict[str, Any]:
    return {
        "type": node_type_value(payload.get("type")),
        "config": payload.get("config") or {},
        **{key: payload.get(key, default) for key, default in _POLICY_DEFAULTS.items()},
    }


def latest_workflow_node_runtime(db: Session, workflow: Workflow) -> list[NodeExecutionRead]:
    # A global graph-signature mismatch (e.g. adding an unrelated branch) does
    # not erase the successful state of every other node. Validate each node.
    current = _node_map([{
        "node_key": node.node_key, "type": node.type, "config": node.config,
        **{key: getattr(node, key) for key in _POLICY_DEFAULTS},
    } for node in workflow.nodes])
    if not current:
        return []
    # Rank before validating configuration: an older success must never hide a
    # more recent failure or an incompatible attempt on this same node.
    ranked = (
        select(
            NodeExecution.id.label("node_id"),
            func.row_number().over(
                partition_by=NodeExecution.node_key,
                order_by=(NodeExecution.execution_id.desc(), NodeExecution.id.desc()),
            ).label("rank"),
        )
        .join(Execution, Execution.id == NodeExecution.execution_id)
        .where(Execution.workflow_id == workflow.id, NodeExecution.node_key.in_(current))
        .subquery()
    )
    rows = db.scalars(
        select(NodeExecution)
        .join(ranked, ranked.c.node_id == NodeExecution.id)
        .where(ranked.c.rank == 1)
    ).all()
    if not rows:
        return []
    # Fetch selected runs in one batch without loading every historical node,
    # approval, log, or output. Runtime resets delete rows and stay authoritative.
    executions = {
        item.id: item for item in db.scalars(
            select(Execution).options(lazyload("*"))
            .where(Execution.id.in_({row.execution_id for row in rows}))
        ).all()
    }
    groups: dict[int, list[NodeExecution]] = defaultdict(list)
    snapshots = {}
    for row in rows:
        execution = executions[row.execution_id]
        if execution.id not in snapshots:
            snapshot = (execution.run_config or {}).get("_dagflow_execution_graph_snapshot")
            snapshots[execution.id] = _node_map(snapshot.get("nodes") or []) if isinstance(snapshot, dict) else None
        snapshot_nodes = snapshots[execution.id]
        if snapshot_nodes is not None:
            source = snapshot_nodes.get(row.node_key)
            if source is None or _configuration(source) != _configuration(current[row.node_key]):
                continue
        groups[row.execution_id].append(row)
    # Local import avoids a module cycle with the public REST projection.
    from ..routers.executions import project_execution_nodes

    return [
        projected for execution_id, selected in groups.items()
        for projected in project_execution_nodes(db, executions[execution_id], selected)
    ]
