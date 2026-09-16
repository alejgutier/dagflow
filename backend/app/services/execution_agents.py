"""Execution-agent registry and durable leases for the Dagflow control plane."""
from __future__ import annotations

from datetime import datetime, timedelta
import os
import platform
import socket
from typing import Any, Mapping, Optional
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import __version__
from ..models.execution_platform import ExecutionAgent, ExecutionLease


DEFAULT_LEASE_SECONDS = 30


def embedded_agent_key() -> str:
    return f"embedded:{socket.gethostname()}:{os.getpid()}"


def register_execution_agent(
    db: Session,
    *,
    agent_key: str,
    name: str,
    kind: str,
    max_concurrency: int = 1,
    host: Optional[str] = None,
    capabilities: Optional[Mapping[str, Any]] = None,
    labels: Optional[Mapping[str, Any]] = None,
    metadata_json: Optional[Mapping[str, Any]] = None,
    platform_name: Optional[str] = None,
    python_version: Optional[str] = None,
    version: Optional[str] = None,
) -> ExecutionAgent:
    now = datetime.utcnow()
    agent = db.scalar(select(ExecutionAgent).where(ExecutionAgent.agent_key == agent_key))
    inserting = agent is None
    if agent is None:
        agent = ExecutionAgent(agent_key=agent_key, name=name, kind=kind)

    def apply_registration(current: ExecutionAgent) -> None:
        current.name = name
        current.kind = kind
        if current.status != "draining":
            current.status = "online"
        current.host = host or socket.gethostname()
        current.platform = platform_name or platform.platform()
        current.python = python_version or platform.python_version()
        current.version = version or __version__
        current.max_concurrency = max(1, int(max_concurrency or 1))
        current.capabilities = dict(capabilities or current.capabilities or {})
        current.labels = dict(labels or current.labels or {})
        current.metadata_json = dict(metadata_json or current.metadata_json or {})
        current.last_seen_at = now
        current.disconnected_at = None

    apply_registration(agent)
    db.add(agent)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        if not inserting:
            raise
        # Two requests can observe a missing process-local runner before either
        # insert commits. The unique key elects the winner; the loser reloads
        # that row and completes the registration as an update.
        agent = db.scalar(select(ExecutionAgent).where(ExecutionAgent.agent_key == agent_key))
        if agent is None:
            raise
        apply_registration(agent)
        db.add(agent)
        db.commit()
    db.refresh(agent)
    return agent


def register_embedded_agent(db: Session, *, concurrency: int) -> ExecutionAgent:
    return register_execution_agent(
        db,
        agent_key=embedded_agent_key(),
        name=f"Dagflow local - {socket.gethostname()}",
        kind="embedded",
        max_concurrency=concurrency,
        capabilities={
            "workflow_execution": True,
            "local_filesystem": True,
            "dataset_handles": ["1.0"],
            "execution_capsules": ["1.0"],
        },
        labels={"mode": "local"},
    )


def heartbeat_execution_agent(
    db: Session,
    *,
    agent_key: str,
    lease_seconds: int = DEFAULT_LEASE_SECONDS,
) -> Optional[ExecutionAgent]:
    now = datetime.utcnow()
    agent = db.scalar(select(ExecutionAgent).where(ExecutionAgent.agent_key == agent_key))
    if not agent:
        return None
    if agent.status != "draining":
        agent.status = "online"
    agent.last_seen_at = now
    agent.disconnected_at = None
    db.add(agent)
    active_leases = db.scalars(
        select(ExecutionLease)
        .where(ExecutionLease.agent_key == agent_key)
        .where(ExecutionLease.status == "active")
    ).all()
    for lease in active_leases:
        lease.heartbeat_at = now
        lease.expires_at = now + timedelta(seconds=max(5, int(lease_seconds)))
        db.add(lease)
    db.commit()
    db.refresh(agent)
    return agent


def mark_execution_agent_offline(db: Session, *, agent_key: str) -> None:
    agent = db.scalar(select(ExecutionAgent).where(ExecutionAgent.agent_key == agent_key))
    if not agent:
        return
    agent.status = "offline"
    agent.disconnected_at = datetime.utcnow()
    db.add(agent)
    db.commit()


def claim_execution_lease(
    db: Session,
    *,
    execution_id: int,
    agent_key: str,
    lease_seconds: int = DEFAULT_LEASE_SECONDS,
) -> ExecutionLease:
    now = datetime.utcnow()
    expires_at = now + timedelta(seconds=max(5, int(lease_seconds)))
    lease = db.scalar(select(ExecutionLease).where(ExecutionLease.execution_id == execution_id))
    if lease and lease.status == "active" and lease.expires_at > now and lease.agent_key != agent_key:
        raise RuntimeError(
            f"Execution #{execution_id} already has an active lease owned by {lease.agent_key}."
        )
    if lease is None:
        lease = ExecutionLease(
            execution_id=execution_id,
            agent_key=agent_key,
            lease_id=uuid4().hex,
            expires_at=expires_at,
        )
    else:
        lease.agent_key = agent_key
        lease.lease_id = uuid4().hex
        lease.status = "active"
        lease.claimed_at = now
        lease.heartbeat_at = now
        lease.expires_at = expires_at
        lease.released_at = None
        lease.release_reason = None
    db.add(lease)
    db.commit()
    db.refresh(lease)
    return lease


def release_execution_lease(db: Session, *, execution_id: int, reason: str) -> Optional[ExecutionLease]:
    lease = db.scalar(select(ExecutionLease).where(ExecutionLease.execution_id == execution_id))
    if not lease:
        return None
    lease.status = "released"
    lease.released_at = datetime.utcnow()
    lease.release_reason = str(reason or "execution finished")[:1000]
    db.add(lease)
    db.commit()
    db.refresh(lease)
    return lease


def execution_agents_payload(db: Session) -> dict[str, Any]:
    now = datetime.utcnow()
    stale_before = now - timedelta(seconds=45)
    agents = db.scalars(select(ExecutionAgent).order_by(ExecutionAgent.last_seen_at.desc())).all()
    leases = db.scalars(
        select(ExecutionLease).where(ExecutionLease.status == "active")
    ).all()
    active_by_agent: dict[str, int] = {}
    for lease in leases:
        if lease.expires_at <= now:
            lease.status = "expired"
            lease.released_at = now
            lease.release_reason = "heartbeat expired"
            db.add(lease)
            continue
        active_by_agent[lease.agent_key] = active_by_agent.get(lease.agent_key, 0) + 1
    rows: list[dict[str, Any]] = []
    for agent in agents:
        effective_status = agent.status
        current_embedded = agent.kind == "embedded" and agent.agent_key == embedded_agent_key()
        if not current_embedded and (not agent.last_seen_at or agent.last_seen_at < stale_before):
            effective_status = "offline"
        rows.append(
            {
                "agent_key": agent.agent_key,
                "name": agent.name,
                "kind": agent.kind,
                "status": effective_status,
                "host": agent.host,
                "platform": agent.platform,
                "python": agent.python,
                "version": agent.version,
                "max_concurrency": agent.max_concurrency,
                "active_leases": active_by_agent.get(agent.agent_key, 0),
                "capabilities": agent.capabilities or {},
                "labels": agent.labels or {},
                "last_seen_at": agent.last_seen_at.isoformat() if agent.last_seen_at else None,
                "desired_state": "draining" if agent.status == "draining" else "active",
                "shared_with_team": False,
                "queued_tasks": 0,
                "running_tasks": active_by_agent.get(agent.agent_key, 0),
                "orphaned_tasks": 0,
            }
        )
    db.commit()
    online = sum(1 for row in rows if row["status"] == "online")
    return {
        "contract": "dagflow.execution_agents",
        "version": "1.0",
        "summary": {
            "total": len(rows),
            "online": online,
            "offline": len(rows) - online,
            "active_leases": sum(active_by_agent.values()),
            "capacity": sum(int(row["max_concurrency"] or 0) for row in rows if row["status"] == "online"),
            "queued_tasks": sum(int(row.get("queued_tasks") or 0) for row in rows),
            "orphaned_tasks": sum(int(row.get("orphaned_tasks") or 0) for row in rows),
        },
        "agents": rows,
    }
