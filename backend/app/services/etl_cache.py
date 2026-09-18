from __future__ import annotations

import shutil
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable, Sequence

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..models.execution import Execution, NodeXCom
from .user_settings import etl_cache_root_for_owner


@dataclass
class EtlCacheCleanupResult:
    files_deleted: int = 0
    bytes_deleted: int = 0
    xcoms_deleted: int = 0


def safe_cache_part(value: Any) -> str:
    raw = str(value or "node").strip()
    clean = "".join(ch if ch.isalnum() or ch in {"_", "-"} else "_" for ch in raw)
    return (clean or "node")[:80]


def managed_cache_root(db: Session | None = None, owner_id: int | None = None) -> Path:
    return etl_cache_root_for_owner(db, owner_id).expanduser().resolve()


def managed_cache_path(path_value: Any, root: Path) -> Path | None:
    if not path_value:
        return None
    try:
        path = Path(str(path_value)).expanduser().resolve()
        path.relative_to(root)
    except (OSError, ValueError):
        return None
    return path


def managed_cache_file(path_value: Any, root: Path) -> Path | None:
    path = managed_cache_path(path_value, root)
    if path is None:
        return None
    return path if path.is_file() else None


def managed_node_cache_dir(root: Path, workflow_id: int | str | None, node_key: str) -> Path:
    return root / f"workflow_{workflow_id or 'unknown'}" / safe_cache_part(node_key)


def _remove_empty_parents(path: Path, stop_at: Path) -> None:
    try:
        current = path.parent.resolve()
        stop = stop_at.resolve()
    except OSError:
        return
    while current != stop and stop in current.parents:
        try:
            current.rmdir()
        except OSError:
            break
        current = current.parent


def delete_managed_path(path: Path, *, root: Path) -> EtlCacheCleanupResult:
    result = EtlCacheCleanupResult()
    try:
        root = root.expanduser().resolve()
        resolved = path.expanduser().resolve()
        resolved.relative_to(root)
    except (OSError, ValueError):
        return result
    # A malformed output_path must never turn a node reset into deletion of
    # the complete cache (and unrelated workflows).
    if resolved == root or not resolved.exists():
        return result
    try:
        if resolved.is_file():
            size = resolved.stat().st_size
            resolved.unlink()
            result.files_deleted += 1
            result.bytes_deleted += size
            _remove_empty_parents(resolved, root)
        elif resolved.is_dir():
            for item in resolved.rglob("*"):
                if item.is_file():
                    result.files_deleted += 1
                    result.bytes_deleted += item.stat().st_size
            shutil.rmtree(resolved)
            _remove_empty_parents(resolved, root)
    except OSError:
        return result
    return result


def _merge_result(target: EtlCacheCleanupResult, item: EtlCacheCleanupResult) -> None:
    target.files_deleted += item.files_deleted
    target.bytes_deleted += item.bytes_deleted
    target.xcoms_deleted += item.xcoms_deleted


def purge_managed_cache_for_nodes(
    db: Session | None,
    *,
    workflow_id: int,
    node_keys: Iterable[str],
    owner_id: int | None,
    delete_xcom_rows: bool,
    keys: Sequence[str] = ("output_path", "report_path", "html_path"),
) -> EtlCacheCleanupResult:
    root = managed_cache_root(db, owner_id)
    result = EtlCacheCleanupResult()
    normalized_keys = sorted({str(key) for key in node_keys if str(key)})
    if not normalized_keys:
        return result

    xcom_ids: list[int] = []
    if db is not None:
        rows = db.execute(
            select(NodeXCom)
            .join(Execution, Execution.id == NodeXCom.execution_id)
            .where(Execution.workflow_id == workflow_id)
            .where(NodeXCom.node_key.in_(normalized_keys))
            .where(NodeXCom.key.in_(tuple(keys)))
        ).scalars().all()
        seen_paths: set[Path] = set()
        for xcom in rows:
            cache_path = managed_cache_path(xcom.value, root)
            if cache_path is None:
                continue
            if cache_path not in seen_paths:
                _merge_result(result, delete_managed_path(cache_path, root=root))
                seen_paths.add(cache_path)
            if delete_xcom_rows:
                xcom_ids.append(xcom.id)

    for node_key in normalized_keys:
        _merge_result(
            result,
            delete_managed_path(managed_node_cache_dir(root, workflow_id, node_key), root=root),
        )

    if delete_xcom_rows and xcom_ids and db is not None:
        db.execute(delete(NodeXCom).where(NodeXCom.id.in_(xcom_ids)))
        result.xcoms_deleted += len(xcom_ids)
    return result


def purge_managed_cache_for_workflow(
    db: Session | None,
    *,
    workflow_id: int,
    owner_id: int | None,
    delete_xcom_rows: bool,
    keys: Sequence[str] = ("output_path", "report_path", "html_path"),
) -> EtlCacheCleanupResult:
    root = managed_cache_root(db, owner_id)
    result = EtlCacheCleanupResult()
    xcom_ids: list[int] = []
    execution_ids: list[int] = []

    if db is not None:
        execution_ids = list(db.scalars(select(Execution.id).where(Execution.workflow_id == workflow_id)).all())
        rows = db.execute(
            select(NodeXCom)
            .join(Execution, Execution.id == NodeXCom.execution_id)
            .where(Execution.workflow_id == workflow_id)
            .where(NodeXCom.key.in_(tuple(keys)))
        ).scalars().all()
        seen_paths: set[Path] = set()
        for xcom in rows:
            cache_path = managed_cache_path(xcom.value, root)
            if cache_path is None:
                continue
            if cache_path not in seen_paths:
                _merge_result(result, delete_managed_path(cache_path, root=root))
                seen_paths.add(cache_path)
            if delete_xcom_rows:
                xcom_ids.append(xcom.id)

    for execution_id in execution_ids:
        _merge_result(
            result,
            delete_managed_path(root / f"execution_{execution_id}", root=root),
        )

    _merge_result(
        result,
        delete_managed_path(root / f"workflow_{workflow_id}", root=root),
    )

    if delete_xcom_rows and xcom_ids and db is not None:
        db.execute(delete(NodeXCom).where(NodeXCom.id.in_(xcom_ids)))
        result.xcoms_deleted += len(xcom_ids)
    return result
