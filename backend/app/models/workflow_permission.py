"""Per-workflow sharing permissions."""
from __future__ import annotations

import enum
from datetime import datetime

from sqlalchemy import DateTime, Enum, ForeignKey, Integer, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..database import Base


class WorkflowPermissionLevel(str, enum.Enum):
    VIEW = "view"
    EDIT = "edit"


class WorkflowPermission(Base):
    __tablename__ = "workflow_permissions"
    __table_args__ = (
        UniqueConstraint("workflow_id", "user_id", name="uq_workflow_permissions_workflow_user"),
    )

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    workflow_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("workflows.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    permission: Mapped[WorkflowPermissionLevel] = mapped_column(
        Enum(WorkflowPermissionLevel), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, nullable=False
    )

    workflow: Mapped["Workflow"] = relationship(back_populates="permissions")  # type: ignore[name-defined]
    user: Mapped["User"] = relationship()  # type: ignore[name-defined]
