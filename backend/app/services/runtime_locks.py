"""Persistent runtime locks for external side effects."""
from __future__ import annotations

import hashlib
from datetime import datetime, timedelta
from typing import Any, Iterable, Optional, Sequence

from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..models.runtime_lock import RuntimeLock


class RuntimeLockConflict(RuntimeError):
    def __init__(self, message: str, *, lock: RuntimeLock | None = None) -> None:
        super().__init__(message)
        self.lock = lock


def cdp_job_lock_key(cml_host: str, project_id: str, job_id: str) -> str:
    """Stable lock key for one external CDP/CML job."""
    normalized = "|".join(
        [
            str(cml_host or "").strip().rstrip("/").lower(),
            str(project_id or "").strip(),
            str(job_id or "").strip(),
        ]
    )
    digest = hashlib.sha256(normalized.encode("utf-8")).hexdigest()
    return f"cdp_job:{digest}"


def workflow_node_lock_key(workflow_id: int, node_key: str) -> str:
    normalized = f"{int(workflow_id)}:{str(node_key).strip()}"
    digest = hashlib.sha256(normalized.encode("utf-8")).hexdigest()
    return f"workflow_node:{digest}"


def workflow_node_instance_lock_key(execution_id: int, node_key: str) -> str:
    normalized = f"{int(execution_id)}:{str(node_key).strip()}"
    digest = hashlib.sha256(normalized.encode("utf-8")).hexdigest()
    return f"workflow_node_instance:{digest}"


def acquire_runtime_lock(
    db: Session,
    *,
    lock_key: str,
    owner_type: str,
    execution_id: Optional[int],
    node_key: Optional[str],
    metadata: Optional[dict[str, Any]] = None,
    ttl_seconds: int = 21600,
) -> tuple[bool, RuntimeLock | None]:
    """Try to acquire a lock.

    Returns ``(True, lock)`` when acquired and ``(False, existing_lock)`` when
    another active execution owns the resource. Expired locks are cleaned first
    so a crashed worker does not block the system forever.
    """
    now = datetime.utcnow()
    expires_at = now + timedelta(seconds=max(60, int(ttl_seconds or 21600)))

    db.execute(
        delete(RuntimeLock).where(RuntimeLock.expires_at.is_not(None)).where(RuntimeLock.expires_at < now)
    )
    lock = RuntimeLock(
        lock_key=lock_key,
        owner_type=owner_type,
        execution_id=execution_id,
        node_key=node_key,
        metadata_json=dict(metadata or {}),
        created_at=now,
        expires_at=expires_at,
    )
    db.add(lock)
    try:
        db.commit()
        db.refresh(lock)
        return True, lock
    except IntegrityError:
        db.rollback()
        existing = db.scalar(select(RuntimeLock).where(RuntimeLock.lock_key == lock_key))
        return False, existing


def release_runtime_lock(
    db: Session,
    *,
    lock_key: str,
    execution_id: Optional[int],
    node_key: Optional[str],
) -> None:
    stmt = delete(RuntimeLock).where(RuntimeLock.lock_key == lock_key)
    if execution_id is not None:
        stmt = stmt.where(RuntimeLock.execution_id == execution_id)
    if node_key is not None:
        stmt = stmt.where(RuntimeLock.node_key == node_key)
    db.execute(stmt)
    db.commit()


def acquire_workflow_node_locks(
    db: Session,
    *,
    workflow_id: int,
    node_keys: Sequence[str],
    execution_id: Optional[int],
    trigger: str,
    run_id: str,
    ttl_seconds: int = 21600,
) -> list[RuntimeLock]:
    """Reserve logical workflow nodes before dispatch.

    Locks are inserted in one transaction through the runtime_locks unique
    constraint. If any node is busy, the transaction rolls back so the request
    behaves atomically from the caller's perspective.
    """
    seen: set[str] = set()
    ordered_keys = [str(key).strip() for key in node_keys if str(key).strip()]
    now = datetime.utcnow()
    expires_at = now + timedelta(seconds=max(60, int(ttl_seconds or 21600)))
    lock_specs: list[tuple[str, str]] = []
    for node_key in ordered_keys:
        if node_key in seen:
            continue
        seen.add(node_key)
        lock_specs.append((workflow_node_lock_key(workflow_id, node_key), node_key))
    if not lock_specs:
        return []

    lock_keys = [lock_key for lock_key, _node_key in lock_specs]
    db.execute(
        delete(RuntimeLock)
        .where(RuntimeLock.lock_key.in_(lock_keys))
        .where(RuntimeLock.expires_at.is_not(None))
        .where(RuntimeLock.expires_at < now)
    )
    existing = db.scalars(select(RuntimeLock).where(RuntimeLock.lock_key.in_(lock_keys))).first()
    if existing is not None:
        db.rollback()
        raise RuntimeLockConflict(describe_workflow_node_lock(existing), lock=existing)

    locks = [
        RuntimeLock(
            lock_key=lock_key,
            owner_type="workflow_node",
            execution_id=execution_id,
            node_key=node_key,
            metadata_json={
                "workflow_id": workflow_id,
                "node_key": node_key,
                "trigger": trigger,
                "run_id": run_id,
            },
            created_at=now,
            expires_at=expires_at,
        )
        for lock_key, node_key in lock_specs
    ]
    db.add_all(locks)
    try:
        db.commit()
        for lock in locks:
            db.refresh(lock)
        return locks
    except IntegrityError:
        db.rollback()
        existing = db.scalars(select(RuntimeLock).where(RuntimeLock.lock_key.in_(lock_keys))).first()
        raise RuntimeLockConflict(describe_workflow_node_lock(existing), lock=existing) from None


def bind_workflow_node_locks_to_execution(
    db: Session,
    *,
    workflow_id: int,
    node_keys: Sequence[str],
    execution_id: int,
) -> None:
    lock_keys = [
        workflow_node_lock_key(workflow_id, node_key)
        for node_key in node_keys
        if str(node_key).strip()
    ]
    if not lock_keys:
        return
    db.execute(
        update(RuntimeLock)
        .where(RuntimeLock.lock_key.in_(lock_keys))
        .where(RuntimeLock.owner_type == "workflow_node")
        .values(execution_id=execution_id)
    )
    db.commit()


def ensure_workflow_node_lock_for_execution(
    db: Session,
    *,
    workflow_id: int,
    node_key: str,
    execution_id: int,
    trigger: str,
    run_id: str,
    ttl_seconds: int = 21600,
) -> None:
    lock_key = workflow_node_lock_key(workflow_id, node_key)
    existing = db.scalar(select(RuntimeLock).where(RuntimeLock.lock_key == lock_key))
    if existing is not None:
        if existing.execution_id == execution_id:
            return
        raise RuntimeLockConflict(describe_workflow_node_lock(existing), lock=existing)
    ensure_workflow_node_locks_for_execution(
        db,
        workflow_id=workflow_id,
        node_keys=[node_key],
        execution_id=execution_id,
        trigger=trigger,
        run_id=run_id,
        ttl_seconds=ttl_seconds,
    )


def ensure_workflow_node_locks_for_execution(
    db: Session,
    *,
    workflow_id: int,
    node_keys: Sequence[str],
    execution_id: int,
    trigger: str,
    run_id: str,
    ttl_seconds: int = 21600,
    commit: bool = True,
) -> None:
    seen: set[str] = set()
    lock_specs: list[tuple[str, str]] = []
    for node_key in node_keys:
        clean_key = str(node_key).strip()
        if not clean_key or clean_key in seen:
            continue
        seen.add(clean_key)
        lock_specs.append((workflow_node_lock_key(workflow_id, clean_key), clean_key))
    if not lock_specs:
        return
    lock_keys = [lock_key for lock_key, _node_key in lock_specs]
    now = datetime.utcnow()
    db.execute(
        delete(RuntimeLock)
        .where(RuntimeLock.lock_key.in_(lock_keys))
        .where(RuntimeLock.expires_at.is_not(None))
        .where(RuntimeLock.expires_at < now)
    )
    existing_rows = db.scalars(select(RuntimeLock).where(RuntimeLock.lock_key.in_(lock_keys))).all()
    for existing in existing_rows:
        if existing.execution_id == execution_id:
            continue
        db.rollback()
        raise RuntimeLockConflict(describe_workflow_node_lock(existing), lock=existing)

    existing_keys = {row.lock_key for row in existing_rows}
    missing = [(lock_key, node_key) for lock_key, node_key in lock_specs if lock_key not in existing_keys]
    if not missing:
        if commit:
            db.commit()
        return

    expires_at = now + timedelta(seconds=max(60, int(ttl_seconds or 21600)))
    db.add_all(
        RuntimeLock(
            lock_key=lock_key,
            owner_type="workflow_node",
            execution_id=execution_id,
            node_key=node_key,
            metadata_json={
                "workflow_id": workflow_id,
                "node_key": node_key,
                "trigger": trigger,
                "run_id": run_id,
            },
            created_at=now,
            expires_at=expires_at,
        )
        for lock_key, node_key in missing
    )
    try:
        if commit:
            db.commit()
        else:
            db.flush()
    except IntegrityError:
        db.rollback()
        existing = db.scalars(select(RuntimeLock).where(RuntimeLock.lock_key.in_(lock_keys))).first()
        raise RuntimeLockConflict(describe_workflow_node_lock(existing), lock=existing) from None


def acquire_workflow_node_instance_lock(
    db: Session,
    *,
    workflow_id: int,
    node_key: str,
    execution_id: int,
    trigger: str,
    run_id: str,
    ttl_seconds: int = 21600,
    allow_existing_for_execution: bool = False,
) -> RuntimeLock:
    """Mark one logical node instance as actively running.

    ``workflow_node`` locks reserve a node across overlapping workflow triggers.
    This instance lock is narrower: it protects one ``execution_id + node_key``
    from duplicate worker/callback starts inside that run.
    """
    clean_key = str(node_key).strip()
    if not clean_key:
        raise RuntimeLockConflict("El nodo no tiene identificador para bloquearse.")

    lock_key = workflow_node_instance_lock_key(execution_id, clean_key)
    now = datetime.utcnow()
    db.execute(
        delete(RuntimeLock)
        .where(RuntimeLock.lock_key == lock_key)
        .where(RuntimeLock.expires_at.is_not(None))
        .where(RuntimeLock.expires_at < now)
    )

    expires_at = now + timedelta(seconds=max(60, int(ttl_seconds or 21600)))
    lock = RuntimeLock(
        lock_key=lock_key,
        owner_type="workflow_node_instance",
        execution_id=execution_id,
        node_key=clean_key,
        metadata_json={
            "workflow_id": workflow_id,
            "node_key": clean_key,
            "trigger": trigger,
            "run_id": run_id,
        },
        created_at=now,
        expires_at=expires_at,
    )
    db.add(lock)
    try:
        db.commit()
        return lock
    except IntegrityError:
        db.rollback()
        existing = db.scalar(select(RuntimeLock).where(RuntimeLock.lock_key == lock_key))
        if allow_existing_for_execution and existing is not None and existing.execution_id == execution_id:
            return existing
        raise RuntimeLockConflict(describe_workflow_node_instance_lock(existing), lock=existing) from None


def release_workflow_node_instance_lock(
    db: Session,
    *,
    execution_id: int,
    node_key: Optional[str] = None,
) -> None:
    stmt = (
        delete(RuntimeLock)
        .where(RuntimeLock.owner_type == "workflow_node_instance")
        .where(RuntimeLock.execution_id == execution_id)
    )
    if node_key is not None:
        clean_key = str(node_key).strip()
        if not clean_key:
            return
        stmt = stmt.where(RuntimeLock.lock_key == workflow_node_instance_lock_key(execution_id, clean_key))
    db.execute(stmt)
    db.commit()


def release_workflow_node_locks(
    db: Session,
    *,
    workflow_id: Optional[int] = None,
    execution_id: Optional[int] = None,
    node_keys: Optional[Iterable[str]] = None,
) -> None:
    stmt = delete(RuntimeLock).where(RuntimeLock.owner_type == "workflow_node")
    if execution_id is not None:
        stmt = stmt.where(RuntimeLock.execution_id == execution_id)
    if workflow_id is not None and node_keys is not None:
        lock_keys = [
            workflow_node_lock_key(workflow_id, node_key)
            for node_key in node_keys
            if str(node_key).strip()
        ]
        if not lock_keys:
            return
        stmt = stmt.where(RuntimeLock.lock_key.in_(lock_keys))
    db.execute(stmt)
    db.commit()


def describe_workflow_node_lock(lock: RuntimeLock | None) -> str:
    if lock is None:
        return "El nodo ya está reservado por otra ejecución."
    metadata = dict(lock.metadata_json or {})
    node_key = lock.node_key or metadata.get("node_key") or "nodo"
    owner = f"ejecución #{lock.execution_id}" if lock.execution_id else "otra ejecución en preparación"
    trigger = metadata.get("trigger")
    suffix = f" ({trigger})" if trigger else ""
    return f"El nodo '{node_key}' ya está en cola o ejecutándose en {owner}{suffix}."


def describe_workflow_node_instance_lock(lock: RuntimeLock | None) -> str:
    if lock is None:
        return "La instancia del nodo ya está ejecutándose."
    metadata = dict(lock.metadata_json or {})
    node_key = lock.node_key or metadata.get("node_key") or "nodo"
    owner = f"ejecución #{lock.execution_id}" if lock.execution_id else "esta ejecución"
    trigger = metadata.get("trigger")
    suffix = f" ({trigger})" if trigger else ""
    return f"La instancia del nodo '{node_key}' ya está ejecutándose en {owner}{suffix}."


def describe_runtime_lock(lock: RuntimeLock | None) -> str:
    if lock is None:
        return "recurso externo actualmente bloqueado"
    metadata = dict(lock.metadata_json or {})
    job = metadata.get("job_name") or metadata.get("job_id") or "job"
    project = metadata.get("project_name") or metadata.get("project_id") or "proyecto"
    owner = f"ejecución #{lock.execution_id}" if lock.execution_id else "otra ejecución"
    return f"{job} en {project}, usado por {owner}"
