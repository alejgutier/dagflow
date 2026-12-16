"""Read the graph and the evidence available for a single canvas run."""
from __future__ import annotations

import json
from collections import defaultdict
from datetime import datetime, timezone
from typing import Literal

from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..engine.email_messages import uses_result_messages
from ..engine.execution_events import NODE_EVENT_LOG_PREFIX, parse_node_event_line
from ..engine.graph import should_node_run
from ..engine.sensor_contract import SENSOR_DISABLED_RETURN_CODE, SENSOR_NO_OUTPUT_RETURN_CODE, SENSOR_WAITING_RETURN_CODE
from ..models.execution import Execution, ExecutionLog, ExecutionStatus
from ..schemas.execution import (
    ExecutionCanvasEdgeRead,
    ExecutionCanvasGraphRead,
    ExecutionCanvasInternalScopeRead,
    ExecutionCanvasNodeRead,
    ExecutionCanvasRead,
    ExecutionCanvasSensorRead,
    NodeExecutionRead,
)
from ..schemas.workflow import EdgeIn, GraphPayload, NodeIn
from .execution_diagnostics import failure_advice, recorded_execution_graph
from .runtime_security import sanitize_log_line

_ROUTE_CONDITIONS = {"on_success", "on_failure", "always"}
_DECISION_TYPES = {"branch", "sensor", "human_approval"}
_TERMINAL = {ExecutionStatus.SUCCESS, ExecutionStatus.FAILED, ExecutionStatus.SKIPPED, ExecutionStatus.CANCELLED}


def _recover_logged_runs(
    db: Session, execution_id: int, nodes: dict[str, NodeIn],
) -> tuple[dict[str, NodeExecutionRead], set[str]]:
    """Recover historic results that a canvas reset removed from the runtime rows."""
    starts: dict[tuple[str, int | None], datetime] = {}
    recovered: dict[str, NodeExecutionRead] = {}
    repeated: set[str] = set()
    events = db.execute(
        select(ExecutionLog.id, ExecutionLog.node_key, ExecutionLog.timestamp, ExecutionLog.line)
        .where(ExecutionLog.execution_id == execution_id, ExecutionLog.stream == "system",
               ExecutionLog.node_key.in_(nodes), ExecutionLog.line.startswith(NODE_EVENT_LOG_PREFIX))
        .order_by(ExecutionLog.id)
    )
    for log_id, node_key, timestamp, line in events:
        event = parse_node_event_line(line)
        if not event or event.get("execution_id") != execution_id or event.get("node_key") != node_key:
            continue
        try:
            status = ExecutionStatus(event.get("status"))
        except ValueError:
            continue
        try:
            timestamp = datetime.fromisoformat(event.get("event_timestamp", ""))
            if timestamp.tzinfo is not None:
                timestamp = timestamp.astimezone(timezone.utc).replace(tzinfo=None)
        except (ValueError, TypeError):
            pass
        run_id = event.get("node_run_id")
        run_id = run_id if type(run_id) is int and run_id > 0 else None
        progress = event.get("progress_percent")
        event_key = (node_key, run_id)
        previous = recovered.get(node_key)
        if previous and previous.finished_at and timestamp <= previous.finished_at:
            continue
        if status == ExecutionStatus.RUNNING:
            if not previous or previous.node_run_id != run_id or progress == 0:
                starts.setdefault(event_key, timestamp)
            continue
        if status not in _TERMINAL:
            continue
        started = starts.pop(event_key, None)
        if started and started > timestamp:
            started = None
        if previous:
            repeated.add(node_key)
        message = event.get("message")
        node = nodes[node_key]
        code = event.get("return_code")
        return_code = code if type(code) is int else None
        if node.type == "branch" and return_code is None:
            # The worker supplies an error message for genuine branch failures.
            if status == ExecutionStatus.SUCCESS:
                return_code = 0
            elif status == ExecutionStatus.FAILED and not message:
                return_code = 1
        recovered[node_key] = NodeExecutionRead(
            id=run_id or log_id, execution_id=execution_id, node_key=node_key, node_name=node.name,
            node_run_id=run_id, status=status, attempt=0, started_at=started, finished_at=timestamp,
            return_code=return_code,
            progress_percent=progress if type(progress) is int and 0 <= progress <= 100 else 0,
            error_message=message if status in {ExecutionStatus.FAILED, ExecutionStatus.CANCELLED}
            and isinstance(message, str) else None,
        )
    return recovered, repeated


def _started(node: NodeIn, run: NodeExecutionRead) -> bool:
    if not run.started_at or run.cache_reused or run.reused_from_node_execution_id is not None:
        return False
    if run.status == ExecutionStatus.SKIPPED:
        return node.type == "sensor" and run.return_code in {
            SENSOR_WAITING_RETURN_CODE, SENSOR_NO_OUTPUT_RETURN_CODE,
        }
    return run.status not in {ExecutionStatus.PENDING, ExecutionStatus.QUEUED}


def _route_state(
    edge: EdgeIn,
    source: NodeIn,
    target: NodeIn,
    incoming: list[EdgeIn],
    runs: dict[str, NodeExecutionRead],
    statuses: dict[str, ExecutionStatus],
    return_codes: dict[str, int | None],
    types: dict[str, str],
    configs: dict[str, dict],
    repeated: set[str],
) -> Literal["used", "unused", "unknown"]:
    upstream = runs.get(source.node_key)
    downstream = runs.get(target.node_key)
    if not downstream or source.node_key in repeated or target.node_key in repeated:
        return "unknown"
    if not _started(target, downstream):
        if (downstream.status in {ExecutionStatus.SUCCESS, ExecutionStatus.FAILED}
                and not downstream.started_at and not downstream.cache_reused
                and downstream.reused_from_node_execution_id is None):
            return "unknown"
        return "unused"
    if not upstream or (source.type == "sensor" and upstream.return_code is None):
        return "unknown"
    if source.type == "loop_end" and target.type == "loop_start":
        return "unknown"
    if upstream.loop_iteration and downstream.loop_iteration:
        # The rows contain the latest node state, not the sequence of choices
        # across loop passes. Don't project one pass onto another.
        return "unknown"
    if statuses[source.node_key] not in _TERMINAL or not upstream.finished_at:
        return "unknown"
    if downstream.started_at and upstream.finished_at > downstream.started_at:
        return "unknown"

    if target.type == "send_email" and uses_result_messages(target.config):
        # A result-aware email receives an outcome across its inputs. A run
        # alone cannot identify a unique edge responsible for that outcome.
        return "used" if len(incoming) == 1 else "unknown"
    if (
        target.type == "flow_control"
        and str(target.config.get("mode") or "join").strip().lower() == "join"
        and str(target.config.get("completion_policy") or "all_success").strip().lower() == "all_done"
        and source.type not in _DECISION_TYPES
    ):
        return "used" if sum(item.source_node_key == source.node_key for item in incoming) == 1 else "unknown"

    satisfied = should_node_run(
        target.node_key, [edge], statuses,
        parent_return_codes=return_codes, parent_node_types=types, parent_node_configs=configs,
        node_type=target.type, node_config=target.config,
    )
    return "used" if satisfied else "unused"


def _canvas_sensor_events(
    db: Session, execution_id: int, node_keys: set[str],
) -> dict[str, ExecutionCanvasSensorRead]:
    if not node_keys:
        return {}
    prefix = "::dagflow:sensor "
    latest_ids = (
        select(func.max(ExecutionLog.id))
        .where(ExecutionLog.execution_id == execution_id, ExecutionLog.node_key.in_(node_keys),
               ExecutionLog.stream == "system", ExecutionLog.line.startswith(prefix))
        .group_by(ExecutionLog.node_key)
    )
    result = {}
    for key, line in db.execute(
        select(ExecutionLog.node_key, ExecutionLog.line).where(ExecutionLog.id.in_(latest_ids))
    ):
        try:
            payload = json.loads(line[len(prefix):])
        except (ValueError, TypeError):
            continue
        if not isinstance(payload, dict):
            continue
        next_check = None
        raw_next = payload.get("next_poke_at")
        if isinstance(raw_next, str):
            try:
                next_check = datetime.fromisoformat(raw_next.replace("Z", "+00:00"))
            except ValueError:
                pass
        condition = payload.get("sensor_type")
        phase = payload.get("sensor_state")
        observed = payload.get("observed")
        attempt = payload.get("attempts", payload.get("attempt"))
        result[key] = ExecutionCanvasSensorRead(
            condition_type=condition[:64] if isinstance(condition, str) else None,
            phase=phase[:64] if isinstance(phase, str) else None,
            observed=sanitize_log_line(observed)[:1000] if isinstance(observed, str) else None,
            attempt=attempt if type(attempt) is int and attempt >= 0 else None,
            next_check_at=next_check,
        )
    return result

def execution_canvas(db: Session, execution: Execution, node_rows: list[NodeExecutionRead]) -> ExecutionCanvasRead:
    snapshot, graph_source = recorded_execution_graph(db, execution)
    graph = None
    if snapshot is not None:
        try:
            graph = GraphPayload.model_validate({"nodes": snapshot.get("nodes"), "edges": snapshot.get("edges")})
        except ValidationError:
            graph_source = "unavailable"

    runs = {row.node_key: row for row in sorted(node_rows, key=lambda row: row.id)}
    if graph is None or not graph.nodes:
        graph_source = "unavailable"
        # Keep historic diagnostics available even when the saved wiring is missing.
        nodes = [
            NodeIn(node_key=key, name=row.node_name, type="", position_x=(index % 4) * 232,
                   position_y=(index // 4) * 160)
            for index, (key, row) in enumerate(runs.items())
        ]
        graph = GraphPayload(nodes=nodes, edges=[])

    internal_graphs: dict[str, GraphPayload] = {}
    missing: dict[str, NodeIn] = {}
    pending = list(graph.nodes)
    sensor_keys = set(runs) if graph_source == "unavailable" else set()
    while pending:
        node = pending.pop()
        if node.type == "sensor":
            sensor_keys.add(node.node_key)
        if node.node_key not in runs:
            missing[node.node_key] = node
        if node.type != "super_node" or node.node_key in internal_graphs:
            continue
        try:
            internal = GraphPayload.model_validate({
                "nodes": node.config.get("internal_nodes") or [],
                "edges": node.config.get("internal_edges") or [],
            })
        except ValidationError:
            continue
        if internal.nodes:
            internal_graphs[node.node_key] = internal
            pending.extend(internal.nodes)

    repeated: set[str] = set()
    if missing and execution.status in _TERMINAL:
        recovered, repeated = _recover_logged_runs(db, execution.id, missing)
        runs.update(recovered)

    approvals = {request.node_key: request.status for request in execution.approval_requests}
    sensor_events = _canvas_sensor_events(db, execution.id, sensor_keys)
    canvas_graph = _canvas_graph(graph, internal_graphs, runs, approvals, repeated, sensor_events, set())
    internal_scope = None
    config = execution.run_config or {}
    if config.get("dagflow_scope") == "run_until_super_node_child":
        parent = config.get("_dagflow_super_node_key")
        target = config.get("target_node_key")
        if isinstance(parent, str) and parent and isinstance(target, str) and target:
            internal_scope = ExecutionCanvasInternalScopeRead(super_node_key=parent, target_node_key=target)
    return ExecutionCanvasRead(
        id=execution.id, workflow_id=execution.workflow_id, status=execution.status,
        created_at=execution.created_at, started_at=execution.started_at, finished_at=execution.finished_at,
        error_message=sanitize_log_line(execution.error_message)[:4000] if execution.error_message else None,
        graph_source=graph_source, internal_scope=internal_scope, nodes=canvas_graph.nodes, edges=canvas_graph.edges,
    )


def _canvas_graph(
    graph: GraphPayload,
    internal_graphs: dict[str, GraphPayload],
    runs: dict[str, NodeExecutionRead],
    approvals: dict[str, str],
    repeated: set[str],
    sensor_events: dict[str, ExecutionCanvasSensorRead],
    ancestors: set[str],
) -> ExecutionCanvasGraphRead:
    canvas_nodes = []
    for node in graph.nodes:
        row = runs.get(node.node_key)
        decision = None
        failure = None
        if row:
            if row.error_message:
                row = row.model_copy(update={"error_message": sanitize_log_line(row.error_message)[:4000]})
            if node.type == "branch" and row.status in {ExecutionStatus.SUCCESS, ExecutionStatus.FAILED}:
                if row.return_code == 0:
                    decision = "true"
                elif row.return_code == 1 and not row.error_message:
                    decision = "false"
            elif node.type == "human_approval" and approvals.get(node.node_key) in {"approved", "rejected"}:
                decision = approvals[node.node_key]
            if row.status == ExecutionStatus.FAILED and decision not in {"false", "rejected"}:
                category, action = failure_advice(row.error_message or "")
                failure = {"category": category, "action": action}
        internal = internal_graphs.get(node.node_key) if node.type == "super_node" else None
        internal_graph = (
            _canvas_graph(internal, internal_graphs, runs, approvals, repeated, sensor_events, ancestors | {node.node_key})
            if internal is not None and node.node_key not in ancestors else None
        )
        sensor = sensor_events.get(node.node_key)
        if sensor is None and node.type == "sensor":
            sensor = ExecutionCanvasSensorRead(
                condition_type=str(node.config.get("sensor_type") or "query_lz_ingestion")[:64],
            )
        canvas_nodes.append(ExecutionCanvasNodeRead(
            node_key=node.node_key, name=node.name, type=node.type or None,
            position_x=node.position_x, position_y=node.position_y,
            run=row, decision=decision, failure=failure, sensor=sensor, internal_graph=internal_graph,
        ))

    by_key = {node.node_key: node for node in graph.nodes}
    types = {key: node.type for key, node in by_key.items()}
    configs = {key: node.config for key, node in by_key.items()}
    statuses = {
        key: ExecutionStatus.SUCCESS
        if types.get(key) == "sensor" and row.return_code == SENSOR_DISABLED_RETURN_CODE
        else row.status
        for key in by_key if (row := runs.get(key)) is not None
    }
    return_codes = {key: runs[key].return_code for key in statuses}
    valid_edges = [
        edge for edge in graph.edges
        if edge.condition in _ROUTE_CONDITIONS and edge.source_node_key in by_key and edge.target_node_key in by_key
    ]
    incoming: dict[str, list[EdgeIn]] = defaultdict(list)
    for edge in valid_edges:
        incoming[edge.target_node_key].append(edge)
    canvas_edges = [
        ExecutionCanvasEdgeRead(
            source_node_key=edge.source_node_key, target_node_key=edge.target_node_key, condition=edge.condition,
            route=_route_state(
                edge, by_key[edge.source_node_key], by_key[edge.target_node_key], incoming[edge.target_node_key],
                runs, statuses, return_codes, types, configs, repeated,
            ),
        )
        for edge in valid_edges
    ]
    return ExecutionCanvasGraphRead(nodes=canvas_nodes, edges=canvas_edges)
