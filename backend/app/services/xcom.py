from __future__ import annotations

import json
import re
from datetime import datetime
from typing import Any, Literal, Optional, Tuple

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..engine.super_nodes import iter_workflow_nodes
from ..models.execution import Execution, ExecutionStatus, NodeExecution, NodeXCom
from ..models.node import Node, NodeType

_XCOM_REF_PATTERN = re.compile(
    r"\{\{\s*xcom\.([A-Za-z0-9_-]+)(?:\.([A-Za-z_][A-Za-z0-9_.-]*))?\s*\}\}"
)
_XCOM_EXACT_PATTERN = re.compile(
    r"^\s*\{\{\s*xcom\.([A-Za-z0-9_-]+)(?:\.([A-Za-z_][A-Za-z0-9_.-]*))?\s*\}\}\s*$"
)
_SENSOR_ALIAS_REF_PATTERN = re.compile(
    r"\$([A-Za-z0-9_-]+)\.(true|false)(?![A-Za-z0-9_.-])"
)
_SENSOR_ALIAS_EXACT_PATTERN = re.compile(
    r"^\s*\$([A-Za-z0-9_-]+)\.(true|false)\s*$"
)
_SENSOR_ALIAS_QUOTED_PATTERN = re.compile(
    r"(^|[^A-Za-z0-9_])(['\"])\$([A-Za-z0-9_-]+)\.(true|false)\2"
)
_XCOM_PUSH_PATTERN = re.compile(r"^::dagflow:xcom\s+(.+)$")
_XCOM_KEY_PATTERN = re.compile(r"^[A-Za-z_][A-Za-z0-9_.-]{0,127}$")

_SENSOR_ALIAS_LIST_KEYS = {
    "true": "true_dates",
    "false": "false_dates",
}
_SENSOR_ALIAS_TEXT_KEYS = {
    "true": "true_dates_csv",
    "false": "false_dates_csv",
}
_SENSOR_OUTPUT_LIST_KEYS = {"true_dates", "false_dates"}


class XComResolutionError(RuntimeError):
    pass


def _sensor_output_date_list(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    return list(
        dict.fromkeys(
            str(item).strip()
            for item in value
            if str(item).strip()
        )
    )


def latest_sensor_output_snapshots(
    db: Session,
    workflow_id: int,
) -> list[dict[str, Any]]:
    """Return the latest coherent TRUE/FALSE date partition per Sensor.

    Values from different executions must never be mixed. The newest terminal
    Sensor execution that emitted route lists owns both sides of the snapshot,
    including an intentionally empty list.
    """
    root_nodes = db.scalars(
        select(Node).where(Node.workflow_id == workflow_id).where(Node.type.in_((NodeType.SENSOR, NodeType.SUPER_NODE)))
    ).all()
    sensor_node_keys = {
        node.node_key for node in iter_workflow_nodes(root_nodes) if node.type == NodeType.SENSOR
    }
    if not sensor_node_keys:
        return []

    rows = db.scalars(
        select(NodeXCom)
        .join(Execution, Execution.id == NodeXCom.execution_id)
        .join(
            NodeExecution,
            (NodeExecution.execution_id == NodeXCom.execution_id)
            & (NodeExecution.node_key == NodeXCom.node_key),
        )
        .where(Execution.workflow_id == workflow_id)
        .where(NodeXCom.node_key.in_(sensor_node_keys))
        .where(NodeXCom.key.in_(_SENSOR_OUTPUT_LIST_KEYS))
        .where(
            NodeExecution.status.in_(
                (ExecutionStatus.SUCCESS, ExecutionStatus.SKIPPED)
            )
        )
        .order_by(
            NodeXCom.execution_id.desc(),
            NodeXCom.created_at.desc(),
            NodeXCom.id.desc(),
        )
    ).all()

    selected_execution: dict[str, int] = {}
    snapshots: dict[str, dict[str, Any]] = {}
    for row in rows:
        node_key = str(row.node_key)
        execution_id = int(row.execution_id)
        selected_execution.setdefault(node_key, execution_id)
        if selected_execution[node_key] != execution_id:
            continue
        snapshot = snapshots.setdefault(
            node_key,
            {
                "node_key": node_key,
                "execution_id": execution_id,
                "true_dates": [],
                "false_dates": [],
                "updated_at": row.created_at,
            },
        )
        if row.created_at > snapshot["updated_at"]:
            snapshot["updated_at"] = row.created_at
        if row.key == "true_dates":
            snapshot["true_dates"] = _sensor_output_date_list(row.value)
        elif row.key == "false_dates":
            snapshot["false_dates"] = _sensor_output_date_list(row.value)

    return [snapshots[key] for key in sorted(snapshots)]


def parse_xcom_stdout_line(line: str) -> Optional[Tuple[str, Any]]:
    """Parse a stdout marker like `::dagflow:xcom total=42`.

    Values are parsed as JSON when possible, otherwise stored as text. A JSON
    payload form is also supported:
    `::dagflow:xcom {"key": "total", "value": 42}`.
    """
    match = _XCOM_PUSH_PATTERN.match(line.strip())
    if not match:
        return None

    payload = match.group(1).strip()
    try:
        decoded = json.loads(payload)
    except json.JSONDecodeError:
        decoded = None

    if isinstance(decoded, dict) and isinstance(decoded.get("key"), str):
        key = decoded["key"].strip()
        if not _XCOM_KEY_PATTERN.match(key):
            return None
        return key, decoded.get("value")

    if "=" not in payload:
        return None
    key, raw_value = payload.split("=", 1)
    key = key.strip()
    raw_value = raw_value.strip()
    if not _XCOM_KEY_PATTERN.match(key):
        return None

    try:
        value = json.loads(raw_value)
    except json.JSONDecodeError:
        value = raw_value
    return key, value


def upsert_node_xcom(
    db: Session,
    *,
    execution_id: int,
    node_key: str,
    key: str,
    value: Any,
) -> NodeXCom:
    # Sessions intentionally batch writes with autoflush disabled. Repeated
    # pushes before the first flush must update the same pending object.
    for pending in db.new:
        if isinstance(pending, NodeXCom) and (pending.execution_id, pending.node_key, pending.key) == (execution_id, node_key, key):
            pending.value = value
            pending.created_at = datetime.utcnow()
            return pending
    existing = db.scalar(
        select(NodeXCom)
        .where(NodeXCom.execution_id == execution_id)
        .where(NodeXCom.node_key == node_key)
        .where(NodeXCom.key == key)
    )
    if existing:
        existing.value = value
        existing.created_at = datetime.utcnow()
        return existing

    xcom = NodeXCom(
        execution_id=execution_id,
        node_key=node_key,
        key=key,
        value=value,
    )
    db.add(xcom)
    return xcom


def contains_xcom_reference(value: Any) -> bool:
    if isinstance(value, str):
        return (
            _XCOM_REF_PATTERN.search(value) is not None
            or _SENSOR_ALIAS_REF_PATTERN.search(value) is not None
        )
    if isinstance(value, list):
        return any(contains_xcom_reference(item) for item in value)
    if isinstance(value, dict):
        return any(contains_xcom_reference(item) for item in value.values())
    return False


def referenced_xcom_node_keys(value: Any) -> set[str]:
    """Return node keys referenced by XCom placeholders or Sensor aliases."""
    if isinstance(value, str):
        keys = {match.group(1) for match in _XCOM_REF_PATTERN.finditer(value)}
        keys.update(match.group(1) for match in _SENSOR_ALIAS_REF_PATTERN.finditer(value))
        return keys
    if isinstance(value, list):
        keys: set[str] = set()
        for item in value:
            keys.update(referenced_xcom_node_keys(item))
        return keys
    if isinstance(value, dict):
        keys: set[str] = set()
        for item in value.values():
            keys.update(referenced_xcom_node_keys(item))
        return keys
    return set()


def referenced_xcom_refs(value: Any) -> set[tuple[str, str]]:
    """Return concrete ``(node_key, key)`` references found in a config."""
    if isinstance(value, str):
        refs = {
            (match.group(1), match.group(2) or "return_code")
            for match in _XCOM_REF_PATTERN.finditer(value)
        }
        refs.update(
            (match.group(1), _SENSOR_ALIAS_LIST_KEYS[match.group(2)])
            for match in _SENSOR_ALIAS_REF_PATTERN.finditer(value)
        )
        return refs
    if isinstance(value, (list, tuple)):
        refs: set[tuple[str, str]] = set()
        for item in value:
            refs.update(referenced_xcom_refs(item))
        return refs
    if isinstance(value, dict):
        refs: set[tuple[str, str]] = set()
        for item in value.values():
            refs.update(referenced_xcom_refs(item))
        return refs
    return set()


def _xcoms_by_ref(db: Session, execution_id: int, workflow_id: int | None = None) -> dict[tuple[str, str], Any]:
    rows = db.execute(
        select(NodeXCom.node_key, NodeXCom.key, NodeXCom.value).where(NodeXCom.execution_id == execution_id)
    ).all()
    values = {(row.node_key, row.key): row.value for row in rows}
    # Preserve this worker's uncommitted pushes without reusing stale values
    # of otherwise clean ORM objects retained before another worker updated them.
    for row in (*db.new, *db.dirty):
        if isinstance(row, NodeXCom) and row.execution_id == execution_id:
            values[(row.node_key, row.key)] = row.value
    for row in db.deleted:
        if isinstance(row, NodeXCom) and row.execution_id == execution_id:
            values.pop((row.node_key, row.key), None)
    if workflow_id is None:
        return values

    # Once a producer has a row in this execution, its current outputs are
    # authoritative. Never fill a missing key with stale data from an older
    # run (for example an old output_path after a Python Script stopped
    # publishing a DataFrame).
    current_node_keys = set(
        db.scalars(
            select(NodeExecution.node_key)
            .where(NodeExecution.execution_id == execution_id)
        ).all()
    )

    historical_rows = db.execute(
        select(NodeXCom.node_key, NodeXCom.key, NodeXCom.value)
        .join(Execution, Execution.id == NodeXCom.execution_id)
        .join(
            NodeExecution,
            (NodeExecution.execution_id == NodeXCom.execution_id)
            & (NodeExecution.node_key == NodeXCom.node_key),
        )
        .where(Execution.workflow_id == workflow_id)
        .where(NodeXCom.execution_id != execution_id)
        .where(NodeExecution.status == ExecutionStatus.SUCCESS)
        .order_by(Execution.id.desc(), NodeXCom.created_at.desc())
    ).all()
    for row in historical_rows:
        if row.node_key in current_node_keys:
            continue
        values.setdefault((row.node_key, row.key), row.value)
    return values


def resolve_xcom_references(
    value: Any,
    *,
    db: Session,
    execution_id: int,
    workflow_id: int | None = None,
    sensor_alias_style: Literal["csv", "python_list"] = "csv",
    node_outputs: tuple[str, dict[str, Any]] | None = None,
) -> Any:
    """Resolve XCom placeholders and `$sensor_key.true|false` aliases."""
    xcoms = _xcoms_by_ref(db, execution_id, workflow_id)

    def load(node_key: str, key: Optional[str]) -> Any:
        effective_key = key or "return_code"
        if node_outputs is not None and node_key == node_outputs[0]:
            if effective_key in node_outputs[1]:
                return node_outputs[1][effective_key]
            raise XComResolutionError(f"XCom '{node_key}.{effective_key}' was not published by the current attempt")
        ref = (node_key, effective_key)
        if ref not in xcoms:
            current_source = db.scalar(
                select(NodeExecution)
                .where(NodeExecution.execution_id == execution_id)
                .where(NodeExecution.node_key == node_key)
                .order_by(NodeExecution.id.desc())
                .limit(1)
            )
            if current_source is not None and effective_key == "output_path":
                raise XComResolutionError(
                    f"Node '{node_key}' finished without publishing 'output_path' in execution "
                    f"#{execution_id}. If it is a Python Script, call "
                    "publish_dataframe(result) before using it as a DataFrame source."
                )
            raise XComResolutionError(
                f"XCom '{node_key}.{effective_key}' was not found in execution #{execution_id}"
            )
        return xcoms[ref]

    def stringify(inner: Any) -> str:
        if isinstance(inner, (dict, list)):
            return json.dumps(inner, ensure_ascii=False)
        if inner is None:
            return ""
        return str(inner)

    def resolve(inner: Any) -> Any:
        if isinstance(inner, str):
            exact = _XCOM_EXACT_PATTERN.match(inner)
            if exact:
                return load(exact.group(1), exact.group(2))

            sensor_exact = _SENSOR_ALIAS_EXACT_PATTERN.match(inner)
            if sensor_exact:
                node_key, route = sensor_exact.groups()
                return load(node_key, _SENSOR_ALIAS_LIST_KEYS[route])

            def replace(match: re.Match[str]) -> str:
                return stringify(load(match.group(1), match.group(2)))

            resolved = _XCOM_REF_PATTERN.sub(replace, inner)

            if sensor_alias_style == "python_list":
                def replace_quoted_sensor_alias(match: re.Match[str]) -> str:
                    prefix, _quote, node_key, route = match.groups()
                    return prefix + json.dumps(
                        load(node_key, _SENSOR_ALIAS_LIST_KEYS[route]),
                        ensure_ascii=False,
                        separators=(",", ":"),
                    )

                resolved = _SENSOR_ALIAS_QUOTED_PATTERN.sub(
                    replace_quoted_sensor_alias,
                    resolved,
                )

                def replace_python_sensor_alias(match: re.Match[str]) -> str:
                    node_key, route = match.groups()
                    return json.dumps(
                        load(node_key, _SENSOR_ALIAS_LIST_KEYS[route]),
                        ensure_ascii=False,
                        separators=(",", ":"),
                    )

                return _SENSOR_ALIAS_REF_PATTERN.sub(
                    replace_python_sensor_alias,
                    resolved,
                )

            def replace_sensor_alias(match: re.Match[str]) -> str:
                node_key, route = match.groups()
                return stringify(load(node_key, _SENSOR_ALIAS_TEXT_KEYS[route]))

            return _SENSOR_ALIAS_REF_PATTERN.sub(replace_sensor_alias, resolved)
        if isinstance(inner, list):
            return [resolve(item) for item in inner]
        if isinstance(inner, dict):
            return {key: resolve(item) for key, item in inner.items()}
        return inner

    return resolve(value)
