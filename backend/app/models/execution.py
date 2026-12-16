"""Execution & log models.

An Execution represents one full run of a workflow. Each node within that run
gets its own NodeExecution row, and stdout/stderr lines are stored as
ExecutionLog rows for live tailing in the UI.
"""
from __future__ import annotations

import enum
from datetime import datetime
from typing import Any, List, Optional

from sqlalchemy import (
    String,
    Text,
    Enum,
    ForeignKey,
    DateTime,
    Integer,
    JSON,
    Boolean,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..database import Base


class ExecutionStatus(str, enum.Enum):
    PENDING = "pending"
    QUEUED = "queued"
    RUNNING = "running"
    SUCCESS = "success"
    FAILED = "failed"
    CANCELLED = "cancelled"
    PAUSED = "paused"
    SKIPPED = "skipped"


class Execution(Base):
    __tablename__ = "executions"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    workflow_id: Mapped[int] = mapped_column(
        ForeignKey("workflows.id", ondelete="CASCADE"), nullable=False, index=True
    )
    schedule_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("schedules.id", ondelete="SET NULL"), nullable=True
    )

    status: Mapped[ExecutionStatus] = mapped_column(
        Enum(ExecutionStatus), default=ExecutionStatus.PENDING, nullable=False, index=True
    )
    # Monotonic lifecycle revision.  Consumers must reconcile execution state
    # with this value instead of arrival time (HTTP polling and SSE can race).
    state_version: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    state_changed_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, nullable=False
    )

    trigger: Mapped[str] = mapped_column(String(32), default="manual", nullable=False)
    # "manual" | "schedule" | "api"
    run_id: Mapped[str] = mapped_column(String(160), nullable=False, index=True)
    logical_date: Mapped[Optional[datetime]] = mapped_column(
        DateTime, nullable=True, index=True
    )
    run_config: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)

    # Recovery lineage. Historical executions remain immutable; every retry is
    # a separate row linked to the failed attempt that produced it.
    parent_execution_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("executions.id", ondelete="SET NULL"), nullable=True, index=True
    )
    root_execution_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("executions.id", ondelete="SET NULL"), nullable=True, index=True
    )
    recovery_attempt: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    started_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    finished_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)

    error_message: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, nullable=False
    )

    workflow: Mapped["Workflow"] = relationship(back_populates="executions")  # type: ignore[name-defined]
    node_executions: Mapped[List["NodeExecution"]] = relationship(
        back_populates="execution", cascade="all, delete-orphan", lazy="selectin"
    )
    logs: Mapped[List["ExecutionLog"]] = relationship(
        back_populates="execution", cascade="all, delete-orphan", lazy="select"
    )
    xcoms: Mapped[List["NodeXCom"]] = relationship(
        back_populates="execution", cascade="all, delete-orphan", lazy="select"
    )
    approval_requests: Mapped[List["ApprovalRequest"]] = relationship(  # type: ignore[name-defined]
        cascade="all, delete-orphan", lazy="selectin"
    )


class NodeExecution(Base):
    __tablename__ = "node_executions"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    execution_id: Mapped[int] = mapped_column(
        ForeignKey("executions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    node_key: Mapped[str] = mapped_column(String(64), nullable=False)
    node_name: Mapped[str] = mapped_column(String(255), nullable=False)

    status: Mapped[ExecutionStatus] = mapped_column(
        Enum(ExecutionStatus), default=ExecutionStatus.PENDING, nullable=False
    )
    # Durable ordering token shared by canvas, history and logs.  It advances
    # only when the canonical lifecycle changes (or a new attempt is opened).
    state_version: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    state_changed_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, nullable=False
    )

    started_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    finished_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    queued_at: Mapped[Optional[datetime]] = mapped_column(DateTime, default=datetime.utcnow, nullable=True)
    return_code: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    error_message: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    attempt: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    progress_percent: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    sla_seconds: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    deadline_seconds: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    sla_missed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    deadline_missed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    reused_from_node_execution_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("node_executions.id", ondelete="SET NULL"), nullable=True, index=True
    )

    execution: Mapped["Execution"] = relationship(back_populates="node_executions")


class PublishedOutputTable(Base):
    __tablename__ = "published_output_tables"
    __table_args__ = (UniqueConstraint("execution_id", "source_key", name="uq_published_output_source"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    execution_id: Mapped[int] = mapped_column(ForeignKey("executions.id", ondelete="CASCADE"), index=True)
    node_key: Mapped[str] = mapped_column(String(64), nullable=False)
    source_key: Mapped[str] = mapped_column(String(64), nullable=False)
    connection_id: Mapped[int] = mapped_column(nullable=False)
    table_name: Mapped[str] = mapped_column(String(255), nullable=False)
    cutoff: Mapped[str] = mapped_column(String(10), nullable=False)
    cutoff_column: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    parquet_path: Mapped[str] = mapped_column(String, nullable=False)
    row_count: Mapped[int] = mapped_column(nullable=False)
    columns: Mapped[dict] = mapped_column(JSON, nullable=False)


class NodeXCom(Base):
    __tablename__ = "node_xcoms"
    __table_args__ = (
        UniqueConstraint("execution_id", "node_key", "key", name="uq_node_xcom_execution_node_key"),
    )

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    execution_id: Mapped[int] = mapped_column(
        ForeignKey("executions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    node_key: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    key: Mapped[str] = mapped_column(String(128), nullable=False)
    value: Mapped[Any] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, nullable=False
    )

    execution: Mapped["Execution"] = relationship(back_populates="xcoms")


class ExecutionLog(Base):
    __tablename__ = "execution_logs"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    execution_id: Mapped[int] = mapped_column(
        ForeignKey("executions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    node_key: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    timestamp: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, nullable=False
    )
    # "stdout" | "stderr" | "system"
    stream: Mapped[str] = mapped_column(String(16), default="stdout", nullable=False)
    line: Mapped[str] = mapped_column(Text, nullable=False)

    execution: Mapped["Execution"] = relationship(back_populates="logs")
