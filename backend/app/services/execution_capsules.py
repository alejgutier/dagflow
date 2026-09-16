"""Reproducible execution manifests.

Capsules capture graph, parameters, runtime identity, node outcomes and dataset
fingerprints without persisting secret values. They are operational metadata;
failure to create a capsule must never fail the workflow itself.
"""
from __future__ import annotations

from datetime import datetime
import hashlib
from importlib import metadata
import json
import platform
import sys
from typing import Any, Mapping

from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import __version__
from ..models.edge import Edge
from ..models.execution import Execution, NodeExecution, NodeXCom
from ..models.execution_platform import ExecutionCapsule, ExecutionLease
from ..models.node import Node, node_type_value
from ..models.workflow_version import WorkflowVersion
from .dataset_handles import execution_dataset_handles
from .runtime_security import is_sensitive_config_key
from .project_source_snapshot import PROJECT_SOURCE_SNAPSHOT_XCOM


CAPSULE_SCHEMA_VERSION = "1.0"
_DEPENDENCIES = ("polars", "pyarrow", "pandas", "numpy", "scikit-learn", "sqlalchemy", "fastapi")


def _utc_iso(value: datetime | None = None) -> str:
    return (value or datetime.utcnow()).replace(microsecond=0).isoformat() + "Z"


def _stable_hash(value: Any) -> str:
    payload = json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _is_sensitive_key(key: Any) -> bool:
    normalized = str(key or "").strip().lower().replace("-", "_")
    if "secret" in normalized and normalized.endswith(("_id", "_ref", "_alias", "_name")):
        return False
    return is_sensitive_config_key(normalized)


def _sanitize(value: Any, *, key: str = "") -> Any:
    if _is_sensitive_key(key):
        return {"resolved": bool(value not in (None, "", [], {})), "value": "[REDACTED]"}
    if isinstance(value, Mapping):
        return {str(item_key): _sanitize(item_value, key=str(item_key)) for item_key, item_value in value.items()}
    if isinstance(value, (list, tuple)):
        return [_sanitize(item, key=key) for item in value]
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    return str(value)


def _dependency_versions() -> dict[str, str]:
    versions: dict[str, str] = {}
    for package in _DEPENDENCIES:
        try:
            versions[package] = metadata.version(package)
        except metadata.PackageNotFoundError:
            continue
    return versions


def _environment_manifest() -> dict[str, Any]:
    dependencies = _dependency_versions()
    manifest = {
        "dagflow": __version__,
        "python": platform.python_version(),
        "python_implementation": platform.python_implementation(),
        "platform": platform.platform(),
        "architecture": platform.machine(),
        "dependencies": dependencies,
    }
    manifest["fingerprint"] = _stable_hash(manifest)
    return manifest


def _graph_manifest(db: Session, execution: Execution) -> dict[str, Any]:
    run_config = dict(execution.run_config or {})
    version_id = run_config.get("workflow_version_id")
    version = db.get(WorkflowVersion, int(version_id)) if str(version_id or "").isdigit() else None
    execution_snapshot = run_config.get("_dagflow_execution_graph_snapshot")
    snapshot = (
        dict(version.graph_snapshot or {})
        if version and version.workflow_id == execution.workflow_id
        else dict(execution_snapshot)
        if isinstance(execution_snapshot, Mapping)
        else None
    )
    if snapshot is not None:
        node_rows = []
        for raw_node in snapshot.get("nodes", []):
            if not isinstance(raw_node, Mapping):
                continue
            sanitized_config = _sanitize(dict(raw_node.get("config") or {}))
            node_rows.append(
                {
                    "key": str(raw_node.get("node_key") or ""),
                    "name": str(raw_node.get("name") or raw_node.get("node_key") or ""),
                    "type": str(raw_node.get("type") or ""),
                    "config_fingerprint": _stable_hash(sanitized_config),
                    "runtime": _sanitize((raw_node.get("config") or {}).get("runtime") or {}),
                }
            )
        edge_rows = [
            {
                "source": str(raw_edge.get("source_node_key") or ""),
                "target": str(raw_edge.get("target_node_key") or ""),
                "condition": raw_edge.get("condition"),
            }
            for raw_edge in snapshot.get("edges", [])
            if isinstance(raw_edge, Mapping)
        ]
        manifest = {
            "nodes": node_rows,
            "edges": edge_rows,
            "workflow_version_id": version.id if version else None,
        }
        manifest["checksum"] = version.checksum if version else _stable_hash(manifest)
        return manifest

    nodes = db.scalars(
        select(Node).where(Node.workflow_id == execution.workflow_id).order_by(Node.node_key.asc())
    ).all()
    edges = db.scalars(
        select(Edge).where(Edge.workflow_id == execution.workflow_id).order_by(Edge.id.asc())
    ).all()
    node_rows = []
    for node in nodes:
        sanitized_config = _sanitize(dict(node.config or {}))
        node_rows.append(
            {
                "key": node.node_key,
                "name": node.name,
                "type": node_type_value(node.type),
                "config_fingerprint": _stable_hash(sanitized_config),
                "runtime": _sanitize((node.config or {}).get("runtime") or {}),
            }
        )
    edge_rows = [
        {
            "source": edge.source_node_key,
            "target": edge.target_node_key,
            "condition": getattr(edge, "condition", None),
        }
        for edge in edges
    ]
    manifest = {"nodes": node_rows, "edges": edge_rows}
    manifest["checksum"] = _stable_hash(manifest)
    return manifest


def create_execution_capsule(db: Session, execution_id: int) -> ExecutionCapsule | None:
    existing = db.scalar(select(ExecutionCapsule).where(ExecutionCapsule.execution_id == execution_id))
    if existing:
        return existing
    execution = db.get(Execution, execution_id)
    if not execution:
        return None
    environment = _environment_manifest()
    graph = _graph_manifest(db, execution)
    run_config = dict(execution.run_config or {})
    parameters = _sanitize(run_config.get("dagflow_parameters") or {})
    source = {
        "workflow_version_id": run_config.get("workflow_version_id"),
        "workflow_version_number": run_config.get("workflow_version_number"),
        "workflow_version_checksum": run_config.get("workflow_version_checksum"),
        "graph_signature": run_config.get("_dagflow_graph_signature"),
        "project_snapshots": _sanitize(run_config.get("dagflow_source_snapshots") or {}),
    }
    manifest = {
        "contract": "dagflow.execution_capsule",
        "version": CAPSULE_SCHEMA_VERSION,
        "execution": {
            "id": execution.id,
            "workflow_id": execution.workflow_id,
            "run_id": execution.run_id,
            "trigger": execution.trigger,
            "logical_date": execution.logical_date.isoformat() if execution.logical_date else None,
            "created_at": _utc_iso(execution.created_at),
        },
        "source": source,
        "parameters": parameters,
        "graph": graph,
        "environment": environment,
        "status": "open",
    }
    capsule = ExecutionCapsule(
        execution_id=execution.id,
        schema_version=CAPSULE_SCHEMA_VERSION,
        workflow_checksum=str(source.get("workflow_version_checksum") or graph["checksum"]),
        environment_fingerprint=environment["fingerprint"],
        status="open",
        manifest=manifest,
    )
    db.add(capsule)
    db.commit()
    db.refresh(capsule)
    return capsule


def finalize_execution_capsule(db: Session, execution_id: int) -> ExecutionCapsule | None:
    capsule = create_execution_capsule(db, execution_id)
    execution = db.get(Execution, execution_id)
    if not capsule or not execution:
        return capsule
    nodes = db.scalars(
        select(NodeExecution)
        .where(NodeExecution.execution_id == execution_id)
        .order_by(NodeExecution.id.asc())
    ).all()
    metric_rows = db.scalars(
        select(NodeXCom)
        .where(NodeXCom.execution_id == execution_id)
        .where(NodeXCom.key.in_((
            "resource_peak_rss_bytes",
            "resource_cpu_percent_avg",
            "resource_cpu_seconds",
            "duration_seconds",
            "row_count",
        )))
    ).all()
    source_snapshot_rows = db.scalars(
        select(NodeXCom)
        .where(NodeXCom.execution_id == execution_id)
        .where(NodeXCom.key == PROJECT_SOURCE_SNAPSHOT_XCOM)
        .order_by(NodeXCom.node_key.asc())
    ).all()
    metrics: dict[str, dict[str, Any]] = {}
    for row in metric_rows:
        metrics.setdefault(row.node_key, {})[row.key] = row.value
    node_results = []
    for node in nodes:
        node_results.append(
            {
                "key": node.node_key,
                "name": node.node_name,
                "status": node.status.value if hasattr(node.status, "value") else str(node.status),
                "attempt": node.attempt,
                "return_code": node.return_code,
                "started_at": node.started_at.isoformat() if node.started_at else None,
                "finished_at": node.finished_at.isoformat() if node.finished_at else None,
                "metrics": metrics.get(node.node_key, {}),
            }
        )
    manifest = dict(capsule.manifest or {})
    lease = db.scalar(select(ExecutionLease).where(ExecutionLease.execution_id == execution_id))
    manifest.update(
        {
            "status": execution.status.value if hasattr(execution.status, "value") else str(execution.status),
            "finished_at": _utc_iso(execution.finished_at) if execution.finished_at else _utc_iso(),
            "agent": {
                "agent_key": lease.agent_key,
                "lease_id": lease.lease_id,
            } if lease else None,
            "nodes": node_results,
            "datasets": execution_dataset_handles(db, execution_id),
            "source_snapshots": {
                **dict((manifest.get("source") or {}).get("project_snapshots") or {}),
                **{
                    row.node_key: row.value
                    for row in source_snapshot_rows
                    if isinstance(row.value, Mapping)
                },
            },
        }
    )
    manifest["result_fingerprint"] = _stable_hash(
        {
            "status": manifest["status"],
            "nodes": node_results,
            "datasets": manifest["datasets"],
        }
    )
    capsule.manifest = manifest
    capsule.status = "finalized"
    capsule.finalized_at = datetime.utcnow()
    db.add(capsule)
    db.commit()
    db.refresh(capsule)
    return capsule


def capsule_payload(capsule: ExecutionCapsule) -> dict[str, Any]:
    return {
        "execution_id": capsule.execution_id,
        "schema_version": capsule.schema_version,
        "workflow_checksum": capsule.workflow_checksum,
        "environment_fingerprint": capsule.environment_fingerprint,
        "status": capsule.status,
        "created_at": capsule.created_at.isoformat(),
        "finalized_at": capsule.finalized_at.isoformat() if capsule.finalized_at else None,
        "manifest": capsule.manifest or {},
    }
