"""Schedule model - when a workflow should run automatically."""
from __future__ import annotations

import enum
from datetime import datetime
from typing import Optional

from sqlalchemy import String, Enum, ForeignKey, Boolean, DateTime, Integer, JSON, Index
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..database import Base


class ScheduleFrequency(str, enum.Enum):
    ONCE = "once"
    HOURLY = "hourly"
    DAILY = "daily"
    WEEKLY = "weekly"
    BIWEEKLY = "biweekly"
    MONTHLY = "monthly"
    CRON = "cron"  # Free-form cron expression


class Schedule(Base):
    __tablename__ = "schedules"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    owner_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True
    )
    workflow_id: Mapped[int] = mapped_column(
        ForeignKey("workflows.id", ondelete="CASCADE"), nullable=False, index=True
    )
    workflow_version_id: Mapped[Optional[int]] = mapped_column(
        Integer,
        ForeignKey("workflow_versions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )

    name: Mapped[str] = mapped_column(String(255), nullable=False)
    frequency: Mapped[ScheduleFrequency] = mapped_column(
        Enum(ScheduleFrequency), nullable=False
    )

    # Local wall-clock time, HH:MM[:SS]. Hourly schedules use minute and second.
    run_at_time: Mapped[Optional[str]] = mapped_column(String(8), nullable=True, default="00:00")

    # WEEKLY/BIWEEKLY -> 0=Mon ... 6=Sun
    day_of_week: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # MONTHLY -> 1..31
    day_of_month: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)

    # CRON
    cron_expression: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)

    # ONCE
    run_once_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)

    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    catchup_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    catchup_window_days: Mapped[int] = mapped_column(Integer, default=7, nullable=False)
    catchup_max_runs: Mapped[int] = mapped_column(Integer, default=25, nullable=False)
    catchup_anchor_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    execution_mode: Mapped[str] = mapped_column(String(16), default="local", nullable=False)

    condition_type: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    condition_config: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)

    last_run_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    next_run_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )

    workflow: Mapped["Workflow"] = relationship(back_populates="schedules")  # type: ignore[name-defined]

class ScheduleIssue(Base):
    """A scheduler outcome for which no workflow execution was created."""

    __tablename__ = "schedule_issues"
    __table_args__ = (Index("ix_schedule_issues_schedule_date", "schedule_id", "logical_date"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    schedule_id: Mapped[int] = mapped_column(ForeignKey("schedules.id", ondelete="CASCADE"), nullable=False)
    logical_date: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    trigger: Mapped[str] = mapped_column(String(32), nullable=False)
    code: Mapped[str] = mapped_column(String(32), nullable=False)
    message: Mapped[str] = mapped_column(String(1000), nullable=False)
