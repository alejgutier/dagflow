"""Workflow dependency triggers.

A trigger starts a target workflow when a source workflow finishes with the
configured status.
"""
from __future__ import annotations

import enum
from datetime import datetime

from sqlalchemy import Boolean, DateTime, Enum, ForeignKey, Integer
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..database import Base


class WorkflowTriggerStatus(str, enum.Enum):
    SUCCESS = "success"
    FAILURE = "failure"
    ALWAYS = "always"


class WorkflowTrigger(Base):
    __tablename__ = "workflow_triggers"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    source_workflow_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("workflows.id", ondelete="CASCADE"), nullable=False, index=True
    )
    target_workflow_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("workflows.id", ondelete="CASCADE"), nullable=False, index=True
    )
    on_status: Mapped[WorkflowTriggerStatus] = mapped_column(
        Enum(WorkflowTriggerStatus), nullable=False
    )
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, nullable=False
    )

    source_workflow: Mapped["Workflow"] = relationship(  # type: ignore[name-defined]
        foreign_keys=[source_workflow_id],
        back_populates="outgoing_triggers",
    )
    target_workflow: Mapped["Workflow"] = relationship(  # type: ignore[name-defined]
        foreign_keys=[target_workflow_id],
        back_populates="incoming_triggers",
    )
