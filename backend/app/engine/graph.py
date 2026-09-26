"""Workflow graph helpers: topological ordering and dependency resolution."""
from __future__ import annotations

from collections import defaultdict, deque
from typing import Any, Dict, Iterable, List, Mapping, Tuple

from ..models.edge import Edge
from ..models.execution import ExecutionStatus
from ..models.node import Node, NodeType, coerce_node_type
from .sensor_contract import (
    SENSOR_BOTH_RETURN_CODE,
    SENSOR_DISABLED_RETURN_CODE,
    SENSOR_NO_OUTPUT_RETURN_CODE,
    SENSOR_WAITING_RETURN_CODE,
    normalize_sensor_output_mode,
)
from .email_messages import message_enabled, uses_result_messages


def email_result_for_node(
    node_key: str,
    edges: Iterable[Edge],
    statuses: Mapping[str, ExecutionStatus],
    return_codes: Mapping[str, int | None] | None = None,
    node_types: Mapping[str, Any] | None = None,
    node_configs: Mapping[str, Mapping[str, Any]] | None = None,
) -> str | None:
    """Result of the connected inputs, not the workflow's unrelated branches.

    Ordinary task errors override OK edges for this opt-in notification policy.
    Control decisions still gate their selected output; skipped paths alone do
    not become failures. Follow skipped dependencies only to find a real error.
    """
    edges = list(edges)
    return_codes, node_types, node_configs = return_codes or {}, node_types or {}, node_configs or {}
    incoming: dict[str, list[tuple[str, str]]] = defaultdict(list)
    decision_edges = {}
    for edge in edges:
        incoming[edge.target_node_key].append((edge.source_node_key, edge.condition))
        decision_edges[(edge.source_node_key, edge.condition)] = edge
    resolved: dict[tuple[str, str], str | None] = {}

    def result(key: str, condition: str, visiting: frozenset[str]) -> str | None:
        if key in visiting:
            return None
        lookup = (key, condition)
        if lookup not in resolved:
            resolved[lookup] = evaluate(key, condition, visiting)
        return resolved[lookup]

    def evaluate(key: str, condition: str, visiting: frozenset[str]) -> str | None:
        status = statuses.get(key)
        kind = coerce_node_type(node_types[key]) if key in node_types else None
        code = return_codes.get(key)
        is_decision = (kind == NodeType.BRANCH and code in {0, 1}) or (
            kind == NodeType.SENSOR and status != ExecutionStatus.FAILED
        ) or (kind == NodeType.HUMAN_APPROVAL and status in {ExecutionStatus.SUCCESS, ExecutionStatus.FAILED})
        if is_decision:
            edge = decision_edges.get((key, condition))
            if edge is None:
                return None
            # Reuse the existing TRUE/FALSE contract without notifying an
            # unselected route (FALSE is a valid decision, not a task error).
            matched = should_node_run(
                edge.target_node_key, [edge], dict(statuses),
                parent_return_codes=return_codes,
                parent_node_types=node_types,
                parent_node_configs=node_configs,
            )
            if not matched:
                return None
            return "failure" if kind == NodeType.HUMAN_APPROVAL and status == ExecutionStatus.FAILED else "success"
        if kind == NodeType.FLOW_CONTROL and status == ExecutionStatus.SUCCESS:
            # A join can complete after the rejection route was selected. Keep
            # that input result for a result-aware notification after the join.
            ancestors = [result(parent, cond, visiting | {key}) for parent, cond in incoming[key]]
            return "failure" if "failure" in ancestors else "success"
        if status == ExecutionStatus.FAILED:
            return "failure"
        if status == ExecutionStatus.SUCCESS:
            return "success"
        if status == ExecutionStatus.SKIPPED:
            ancestors = [result(parent, cond, visiting | {key}) for parent, cond in incoming[key]]
            return "failure" if "failure" in ancestors else None
        return None

    parents = incoming[node_key]
    if not parents:
        return "success"
    outcomes = [result(key, condition, frozenset()) for key, condition in parents]
    if "failure" in outcomes:
        return "failure"
    return "success" if "success" in outcomes else None


def _build_indegree(
    nodes: List[Node], edges: List[Edge]
) -> Tuple[Dict[str, int], Dict[str, List[str]], Dict[str, Node]]:
    by_key: Dict[str, Node] = {n.node_key: n for n in nodes}
    in_degree: Dict[str, int] = {n.node_key: 0 for n in nodes}
    children: Dict[str, List[str]] = defaultdict(list)
    for e in edges:
        if e.source_node_key not in by_key or e.target_node_key not in by_key:
            continue
        in_degree[e.target_node_key] += 1
        children[e.source_node_key].append(e.target_node_key)
    return in_degree, children, by_key


def topological_order(nodes: Iterable[Node], edges: Iterable[Edge]) -> List[Node]:
    """Return nodes in execution order. Raises ValueError if a cycle exists."""
    nodes = list(nodes)
    edges = list(edges)
    in_degree, children, by_key = _build_indegree(nodes, edges)

    queue = deque([k for k, d in in_degree.items() if d == 0])
    order: List[Node] = []
    while queue:
        key = queue.popleft()
        order.append(by_key[key])
        for child in children[key]:
            in_degree[child] -= 1
            if in_degree[child] == 0:
                queue.append(child)

    if len(order) != len(nodes):
        cycle_keys = [k for k, d in in_degree.items() if d > 0]
        raise ValueError(f"Cycle detected involving nodes: {cycle_keys}")

    return order


def topological_levels(
    nodes: Iterable[Node], edges: Iterable[Edge]
) -> List[List[Node]]:
    """Group nodes by topological level.

    Each level is a list of nodes that have no remaining unresolved dependencies
    after the previous levels finish. Nodes in the same level can be executed
    concurrently because they have no edges between them.

    Implementation: Kahn's algorithm processed wave-by-wave.
    """
    nodes = list(nodes)
    edges = list(edges)
    in_degree, children, by_key = _build_indegree(nodes, edges)

    levels: List[List[Node]] = []
    current = [k for k, d in in_degree.items() if d == 0]
    visited = 0

    while current:
        levels.append([by_key[k] for k in current])
        visited += len(current)
        next_level: List[str] = []
        for k in current:
            for c in children[k]:
                in_degree[c] -= 1
                if in_degree[c] == 0:
                    next_level.append(c)
        current = next_level

    if visited != len(nodes):
        cycle_keys = [k for k, d in in_degree.items() if d > 0]
        raise ValueError(f"Cycle detected involving nodes: {cycle_keys}")

    return levels


def parents_of(node_key: str, edges: Iterable[Edge]) -> List[Tuple[str, str]]:
    """Return list of (parent_key, condition) pairs for a given node."""
    return [(e.source_node_key, e.condition) for e in edges if e.target_node_key == node_key]


def should_node_run(
    node_key: str,
    edges: Iterable[Edge],
    parent_status: Dict[str, ExecutionStatus],
    *,
    parent_return_codes: Mapping[str, int | None] | None = None,
    parent_node_types: Mapping[str, Any] | None = None,
    parent_node_configs: Mapping[str, Mapping[str, Any]] | None = None,
    node_type: Any | None = None,
    node_config: Mapping[str, Any] | None = None,
) -> bool:
    """Resolve direct-parent readiness without imposing global graph barriers.

    Regular nodes use OR semantics after all direct parents become terminal.
    A flow-control join is the explicit exception and requires every distinct
    parent. Alternative outputs from one decision parent count as one input.

    A Sensor's ``on_failure`` edge is its explicit FALSE output. It is only
    satisfied when the check completed normally without a match (return code
    75). Infrastructure or configuration failures must remain failures and
    must not be presented to downstream nodes as a valid FALSE decision.
    """
    edges = list(edges)
    if (
        node_type is not None
        and coerce_node_type(node_type) == NodeType.SEND_EMAIL
        and uses_result_messages(node_config or {})
    ):
        outcome = email_result_for_node(
            node_key, edges, parent_status, parent_return_codes, parent_node_types, parent_node_configs,
        )
        return message_enabled(node_config or {}, outcome)
    parents = parents_of(node_key, edges)
    if not parents:
        return True
    def edge_is_satisfied(parent_key: str, condition: str) -> bool:
        status = parent_status.get(parent_key)
        if status is None:
            return False
        parent_type = (parent_node_types or {}).get(parent_key)
        parent_is_sensor = parent_type is not None and coerce_node_type(parent_type) == NodeType.SENSOR
        if parent_is_sensor:
            config = (parent_node_configs or {}).get(parent_key)
            output_mode = normalize_sensor_output_mode(config, missing_config_default="both")
            return_code = (parent_return_codes or {}).get(parent_key)
            # A date-aware sensor can finish correctly while producing no
            # values for either enabled output. That outcome is a hard path
            # boundary: even an ``always`` edge must not revive the branch and
            # resolve empty XCom aliases into downstream configuration.
            if return_code == SENSOR_NO_OUTPUT_RETURN_CODE:
                return False
            if condition == "always":
                return True
            if (
                condition == "on_success"
                and output_mode in {"true", "both"}
                and status == ExecutionStatus.SUCCESS
                and return_code in {0, SENSOR_BOTH_RETURN_CODE, SENSOR_DISABLED_RETURN_CODE}
            ):
                return True
            if (
                condition == "on_failure"
                and output_mode in {"false", "both"}
                and (
                    (status == ExecutionStatus.SKIPPED and return_code == SENSOR_WAITING_RETURN_CODE)
                    or (status == ExecutionStatus.SUCCESS and return_code == SENSOR_BOTH_RETURN_CODE)
                )
            ):
                return True
            return False
        if condition == "always":
            return True
        if condition == "on_success" and status == ExecutionStatus.SUCCESS:
            return True
        if condition == "on_failure":
            if status in {
                ExecutionStatus.FAILED,
                ExecutionStatus.SKIPPED,
                ExecutionStatus.CANCELLED,
            }:
                return True
        return False

    effective_node_type = coerce_node_type(node_type) if node_type is not None else None
    flow_control_mode = str((node_config or {}).get("mode") or "join").strip().lower()
    if effective_node_type == NodeType.FLOW_CONTROL and flow_control_mode == "join":
        completion_policy = str((node_config or {}).get("completion_policy") or "all_success").strip().lower()
        by_parent: dict[str, list[str]] = defaultdict(list)
        for parent_key, condition in parents:
            by_parent[parent_key].append(condition)
        if completion_policy == "all_done":
            return all(
                parent_status.get(parent_key) is not None
                and (
                    (parent_node_types or {}).get(parent_key) is None
                    or coerce_node_type((parent_node_types or {})[parent_key])
                    not in {NodeType.BRANCH, NodeType.SENSOR, NodeType.HUMAN_APPROVAL}
                    or any(edge_is_satisfied(parent_key, condition) for condition in conditions)
                )
                for parent_key, conditions in by_parent.items()
            )
        # Distinct upstream tasks are a barrier; A/R from one approval are
        # alternatives, so only its selected output needs to be satisfied.
        return all(
            any(edge_is_satisfied(parent_key, condition) for condition in conditions)
            for parent_key, conditions in by_parent.items()
        )
    return any(edge_is_satisfied(parent_key, condition) for parent_key, condition in parents)
