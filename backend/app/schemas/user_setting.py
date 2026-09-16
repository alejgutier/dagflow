from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class UserSettingsUpdate(BaseModel):
    settings: dict[str, Any] = Field(default_factory=dict)


class UserSettingsRead(BaseModel):
    owner_id: int
    settings: dict[str, Any]
    defaults: dict[str, Any]
    updated_at: datetime | None = None

    model_config = ConfigDict(from_attributes=True)
