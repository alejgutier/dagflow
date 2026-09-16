from __future__ import annotations

from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field


class ExecutionQueueCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=128)
    description: Optional[str] = None
    workers: int = Field(default=1, ge=1, le=500)
    is_active: bool = True


class ExecutionQueueUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=128)
    description: Optional[str] = None
    workers: Optional[int] = Field(default=None, ge=1, le=500)
    is_active: Optional[bool] = None


class ExecutionQueueRead(BaseModel):
    id: int
    owner_id: int
    name: str
    description: Optional[str] = None
    workers: int
    active_tasks: int = 0
    queued_tasks: int = 0
    is_active: bool
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)
