"""Opt-in metadata checks for a single private Semantic 5 installation."""
from datetime import datetime
from typing import Optional

from sqlalchemy import DateTime, ForeignKey, Index, JSON, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..database import Base


class SemanticMonitor(Base):
    __tablename__ = "semantic_monitors"
    __table_args__ = (
        UniqueConstraint("owner_id", "runtime_key", "scope_key"),
        Index("ix_semantic_monitors_due", "runtime_key", "enabled", "next_check"),
        {"sqlite_autoincrement": True},
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    connection_id: Mapped[int] = mapped_column(ForeignKey("integration_connections.id", ondelete="CASCADE"))
    runtime_key: Mapped[str] = mapped_column(String(64))
    connection_key: Mapped[str] = mapped_column(String(64))
    scope_key: Mapped[str] = mapped_column(String(64))
    database_name: Mapped[str] = mapped_column(String(128))
    tables: Mapped[list] = mapped_column(JSON)
    interval_minutes: Mapped[int]
    enabled: Mapped[bool] = mapped_column(default=True)
    status: Mapped[str] = mapped_column(String(16), default="pending")
    failures: Mapped[int] = mapped_column(default=0)
    version: Mapped[int] = mapped_column(default=1)
    lease_until: Mapped[Optional[datetime]] = mapped_column(DateTime)
    next_check: Mapped[Optional[datetime]] = mapped_column(DateTime)
    last_check: Mapped[Optional[datetime]] = mapped_column(DateTime)
    changed_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    # Only names and normalized types. Never rows, comments, credentials or SQL.
    snapshot: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    table_count: Mapped[int] = mapped_column(default=0)
    column_count: Mapped[int] = mapped_column(default=0)
    changes: Mapped[list] = mapped_column(JSON, default=list)
    change_count: Mapped[int] = mapped_column(default=0)
