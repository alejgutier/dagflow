from __future__ import annotations

from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field


class ExecutionPoolCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=128)
    description: Optional[str] = None
    slots: int = Field(default=1, ge=1, le=500)
    is_active: bool = True


class ExecutionPoolUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=128)
    description: Optional[str] = None
    slots: Optional[int] = Field(default=None, ge=1, le=500)
    is_active: Optional[bool] = None


class ExecutionPoolRead(BaseModel):
    id: int
    owner_id: int
    name: str
    description: Optional[str] = None
    slots: int
    is_active: bool
    used_slots: int = 0
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)
