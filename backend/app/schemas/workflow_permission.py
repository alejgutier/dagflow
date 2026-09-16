from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field

from ..models.workflow_permission import WorkflowPermissionLevel


class WorkflowPermissionCreate(BaseModel):
    username: str = Field(..., min_length=1, max_length=128)
    permission: WorkflowPermissionLevel


class WorkflowPermissionUpdate(BaseModel):
    permission: WorkflowPermissionLevel


class WorkflowPermissionRead(BaseModel):
    id: int
    workflow_id: int
    user_id: int
    user_email: str
    username: str
    user_full_name: str | None = None
    permission: WorkflowPermissionLevel
    created_at: datetime
