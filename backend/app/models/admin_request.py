"""Admin approval requests for mesh execution and platform changes."""
from __future__ import annotations

import enum
import uuid
from datetime import datetime
from typing import Optional

from sqlalchemy import DateTime, Enum, ForeignKey, Integer, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..database import Base


class AdminRequestStatus(str, enum.Enum):
    PENDING = "pending"
    APPROVED = "approved"
    REJECTED = "rejected"
    IN_PROGRESS = "in_progress"
    CONFIGURED = "configured"
    CANCELLED = "cancelled"


class AdminRequestType(str, enum.Enum):
    MESH_SCHEDULE_RUN = "mesh_schedule_run"
    MESH_CONFIGURATION = "mesh_configuration"


def new_request_uid() -> str:
    """Public, globally unique request id shared across the control plane and runtime."""
    return f"REQ-{uuid.uuid4().hex.upper()}"


class AdminRequest(Base):
    __tablename__ = "admin_requests"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    request_uid: Mapped[str] = mapped_column(
        String(36), nullable=False, unique=True, index=True, default=new_request_uid
    )
    requester_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    reviewer_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    request_type: Mapped[AdminRequestType] = mapped_column(
        Enum(AdminRequestType), nullable=False, default=AdminRequestType.MESH_SCHEDULE_RUN
    )
    status: Mapped[AdminRequestStatus] = mapped_column(
        Enum(AdminRequestStatus), nullable=False, default=AdminRequestStatus.PENDING, index=True
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    message: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    entity_type: Mapped[str] = mapped_column(String(64), nullable=False)
    entity_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, index=True)
    workflow_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("workflows.id", ondelete="SET NULL"), nullable=True, index=True
    )
    schedule_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("schedules.id", ondelete="SET NULL"), nullable=True, index=True
    )
    payload: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    detected_changes: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    review_comment: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
