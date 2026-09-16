"""Durable checkpoints for operations executed inside a Python Project node.

Python projects are opaque subprocesses unless they opt into Dagflow's
operation protocol.  These rows are committed while the subprocess is still
running so a process, worker, or server crash cannot erase the last known
operation boundary.
"""
from __future__ import annotations

from datetime import datetime
from typing import Optional

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, JSON, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..database import Base


class PythonOperationExecution(Base):
    __tablename__ = "python_operation_executions"
    __table_args__ = (
        UniqueConstraint(
            "execution_id",
            "node_key",
            "identity_hash",
            name="uq_python_operation_execution_identity",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    execution_id: Mapped[int] = mapped_column(
        ForeignKey("executions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    root_execution_id: Mapped[int] = mapped_column(
        ForeignKey("executions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    node_key: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    operation_key: Mapped[str] = mapped_column(String(255), nullable=False)
    identity_hash: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    idempotency_key_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    fingerprint: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    effect: Mapped[str] = mapped_column(String(16), default="unknown", nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="started", nullable=False, index=True)
    resumable: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    source_operation_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("python_operation_executions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    attempt: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    event_metadata: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    error_message: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    started_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    finished_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )
