"""Versioned, lightweight references to datasets produced by nodes.

DatasetHandle is intentionally metadata-only. Creating one never scans rows or
loads a dataframe, which keeps the contract safe for very large and very wide
datasets. Existing output_path XCom values remain available for compatibility.
"""
from __future__ import annotations

from datetime import datetime
import hashlib
from pathlib import Path
from typing import Any, Mapping, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.execution import NodeXCom
from .xcom import upsert_node_xcom


DATASET_HANDLE_VERSION = "1.0"
_FULL_HASH_LIMIT = 8 * 1024 * 1024
_SAMPLE_BYTES = 1024 * 1024
_DATASET_SUFFIXES = {
    ".parquet": "parquet",
    ".pq": "parquet",
    ".csv": "csv",
    ".tsv": "tsv",
    ".xlsx": "excel",
    ".xls": "excel",
    ".json": "json",
    ".jsonl": "jsonl",
    ".ndjson": "jsonl",
    ".arrow": "arrow",
    ".feather": "arrow",
}


def _utc_iso() -> str:
    return datetime.utcnow().replace(microsecond=0).isoformat() + "Z"


def _safe_int(value: Any) -> Optional[int]:
    try:
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def _normalized_schema(value: Any) -> dict[str, str]:
    if not isinstance(value, Mapping):
        return {}
    return {str(key): str(dtype) for key, dtype in value.items()}


def _sampled_file_fingerprint(path: Path) -> tuple[str, str]:
    size = path.stat().st_size
    digest = hashlib.sha256()
    digest.update(str(size).encode("ascii"))
    with path.open("rb") as stream:
        if size <= _FULL_HASH_LIMIT:
            for block in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(block)
            return digest.hexdigest(), "sha256-full-v1"
        digest.update(stream.read(_SAMPLE_BYTES))
        stream.seek(max(0, size - _SAMPLE_BYTES))
        digest.update(stream.read(_SAMPLE_BYTES))
    return digest.hexdigest(), "sha256-sampled-v1"


def _directory_fingerprint(path: Path) -> tuple[str, str, int, int]:
    digest = hashlib.sha256()
    total_size = 0
    file_count = 0
    for item in sorted(candidate for candidate in path.rglob("*") if candidate.is_file()):
        relative = item.relative_to(path).as_posix()
        size = item.stat().st_size
        total_size += size
        file_count += 1
        digest.update(relative.encode("utf-8", errors="replace"))
        digest.update(str(size).encode("ascii"))
        with item.open("rb") as stream:
            digest.update(stream.read(min(_SAMPLE_BYTES, size)))
            if size > _SAMPLE_BYTES:
                stream.seek(max(0, size - _SAMPLE_BYTES))
                digest.update(stream.read(_SAMPLE_BYTES))
    return digest.hexdigest(), "sha256-directory-sampled-v1", total_size, file_count


def build_dataset_handle(
    path_value: Any,
    *,
    execution_id: int,
    node_key: str,
    row_count: Any = None,
    schema: Any = None,
    memory_bytes: Any = None,
) -> Optional[dict[str, Any]]:
    raw_path = str(path_value or "").strip()
    if not raw_path:
        return None
    path = Path(raw_path).expanduser()
    suffix = path.suffix.lower()
    dataset_format = _DATASET_SUFFIXES.get(suffix)
    if dataset_format is None and not path.is_dir():
        return None

    exists = path.exists()
    size_bytes: Optional[int] = None
    file_count = 0
    fingerprint: Optional[str] = None
    fingerprint_method: Optional[str] = None
    if exists:
        try:
            if path.is_file():
                size_bytes = path.stat().st_size
                file_count = 1
                fingerprint, fingerprint_method = _sampled_file_fingerprint(path)
            elif path.is_dir():
                fingerprint, fingerprint_method, size_bytes, file_count = _directory_fingerprint(path)
                dataset_format = dataset_format or "dataset_directory"
        except OSError:
            exists = False

    normalized_schema = _normalized_schema(schema)
    return {
        "contract": "dagflow.dataset_handle",
        "version": DATASET_HANDLE_VERSION,
        "uri": str(path),
        "format": dataset_format or "unknown",
        "storage": "local_filesystem",
        "exists": exists,
        "size_bytes": size_bytes,
        "file_count": file_count,
        "row_count": _safe_int(row_count),
        "column_count": len(normalized_schema) if normalized_schema else None,
        "schema": normalized_schema,
        "estimated_memory_bytes": _safe_int(memory_bytes),
        "fingerprint": fingerprint,
        "fingerprint_method": fingerprint_method,
        "producer": {"execution_id": int(execution_id), "node_key": str(node_key)},
        "capabilities": {
            "projection_pushdown": dataset_format in {"parquet", "arrow"},
            "predicate_pushdown": dataset_format == "parquet",
            "streaming_read": dataset_format in {"parquet", "arrow", "csv", "tsv", "jsonl"},
        },
        "created_at": _utc_iso(),
    }


def persist_dataset_handle(
    db: Session,
    *,
    execution_id: int,
    node_key: str,
    outputs: Mapping[str, Any],
) -> Optional[dict[str, Any]]:
    effective_outputs = dict(outputs)
    if not effective_outputs.get("output_path"):
        rows = db.scalars(
            select(NodeXCom)
            .where(NodeXCom.execution_id == execution_id)
            .where(NodeXCom.node_key == node_key)
            .where(NodeXCom.key.in_(("output_path", "row_count", "schema", "memory_bytes", "dataset_handle")))
        ).all()
        for row in rows:
            effective_outputs.setdefault(row.key, row.value)
    existing = effective_outputs.get("dataset_handle")
    if isinstance(existing, Mapping):
        handle = dict(existing)
    else:
        handle = build_dataset_handle(
            effective_outputs.get("output_path"),
            execution_id=execution_id,
            node_key=node_key,
            row_count=effective_outputs.get("row_count"),
            schema=effective_outputs.get("schema"),
            memory_bytes=effective_outputs.get("memory_bytes"),
        )
    if handle is None:
        return None
    upsert_node_xcom(
        db,
        execution_id=execution_id,
        node_key=node_key,
        key="dataset_handle",
        value=handle,
    )
    upsert_node_xcom(
        db,
        execution_id=execution_id,
        node_key=node_key,
        key="dataset_handle_version",
        value=DATASET_HANDLE_VERSION,
    )
    return handle


def execution_dataset_handles(db: Session, execution_id: int) -> list[dict[str, Any]]:
    rows = db.scalars(
        select(NodeXCom)
        .where(NodeXCom.execution_id == execution_id)
        .where(NodeXCom.key == "dataset_handle")
        .order_by(NodeXCom.node_key.asc())
    ).all()
    handles: list[dict[str, Any]] = []
    for row in rows:
        if not isinstance(row.value, Mapping):
            continue
        handles.append({"node_key": row.node_key, **dict(row.value)})
    return handles
