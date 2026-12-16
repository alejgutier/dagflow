"""Workflow model.

A workflow is a directed graph of nodes that gets executed as a unit.
"""
from __future__ import annotations

from datetime import datetime
from typing import List, Optional

from sqlalchemy import String, Text, DateTime, Boolean, ForeignKey, Integer, JSON, false
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..database import Base


class Workflow(Base):
    __tablename__ = "workflows"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    owner_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True
    )
    name: Mapped[str] = mapped_column(String(255), index=True, nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    parameters: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    canvas_notes: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    graph_revision: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    # Workflow-level exact recovery is opt-in.  The JSON value is validated at
    # the API/service boundary and copied into every recovery chain so later
    # edits cannot change a recovery that is already in flight.
    recovery_policy: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)

    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_pinned: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    development_mode: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false(), nullable=False)

    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )

    nodes: Mapped[List["Node"]] = relationship(  # type: ignore[name-defined]
        back_populates="workflow",
        cascade="all, delete-orphan",
        lazy="selectin",
    )
    edges: Mapped[List["Edge"]] = relationship(  # type: ignore[name-defined]
        back_populates="workflow",
        cascade="all, delete-orphan",
        lazy="selectin",
    )
    schedules: Mapped[List["Schedule"]] = relationship(  # type: ignore[name-defined]
        back_populates="workflow",
        cascade="all, delete-orphan",
        lazy="selectin",
    )
    executions: Mapped[List["Execution"]] = relationship(  # type: ignore[name-defined]
        back_populates="workflow",
        cascade="all, delete-orphan",
        lazy="select",
    )
    outgoing_triggers: Mapped[List["WorkflowTrigger"]] = relationship(  # type: ignore[name-defined]
        back_populates="source_workflow",
        cascade="all, delete-orphan",
        foreign_keys="WorkflowTrigger.source_workflow_id",
        lazy="selectin",
    )
    incoming_triggers: Mapped[List["WorkflowTrigger"]] = relationship(  # type: ignore[name-defined]
        back_populates="target_workflow",
        cascade="all, delete-orphan",
        foreign_keys="WorkflowTrigger.target_workflow_id",
        lazy="selectin",
    )
    permissions: Mapped[List["WorkflowPermission"]] = relationship(  # type: ignore[name-defined]
        back_populates="workflow",
        cascade="all, delete-orphan",
        lazy="selectin",
    )
    versions: Mapped[List["WorkflowVersion"]] = relationship(  # type: ignore[name-defined]
        back_populates="workflow",
        cascade="all, delete-orphan",
        lazy="selectin",
        order_by="WorkflowVersion.version_number.desc()",
    )
