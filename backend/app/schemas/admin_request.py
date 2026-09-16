from __future__ import annotations

from datetime import datetime
from typing import Any, Optional

from pydantic import BaseModel, ConfigDict, Field

from ..models.admin_request import AdminRequestStatus, AdminRequestType
from .schedule import ScheduleRead
from .workflow import WorkflowRead


class AdminRequestRead(BaseModel):
    id: int
    request_uid: str
    requester_id: Optional[int] = None
    reviewer_id: Optional[int] = None
    request_type: AdminRequestType
    status: AdminRequestStatus
    title: str
    message: Optional[str] = None
    entity_type: str
    entity_id: Optional[int] = None
    workflow_id: Optional[int] = None
    schedule_id: Optional[int] = None
    payload: dict[str, Any]
    detected_changes: dict[str, Any]
    review_comment: Optional[str] = None
    requester_username: Optional[str] = None
    requester_full_name: Optional[str] = None
    reviewer_username: Optional[str] = None
    reviewer_full_name: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    reviewed_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class AdminResourceMapping(BaseModel):
    projects: dict[str, int] = Field(default_factory=dict)
    connections: dict[str, int] = Field(default_factory=dict)
    secrets: dict[str, int] = Field(default_factory=dict)


class AdminRequestReview(BaseModel):
    comment: Optional[str] = Field(default=None, max_length=2000)
    resource_mapping: Optional[AdminResourceMapping] = None


class MyRequestsSummaryRead(BaseModel):
    requests: list[AdminRequestRead] = Field(default_factory=list)
    schedules: list[ScheduleRead] = Field(default_factory=list)
    workflows: list[WorkflowRead] = Field(default_factory=list)
