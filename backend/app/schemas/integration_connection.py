from __future__ import annotations

from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field, field_serializer

from ..models.integration_connection import IntegrationProvider


class IntegrationConnectionBase(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    provider: IntegrationProvider = IntegrationProvider.IMPALA_ODBC
    tenant_id: Optional[str] = Field(default=None, max_length=255)
    client_id: Optional[str] = Field(default=None, max_length=255)
    default_mailbox: Optional[str] = Field(default=None, max_length=255)
    config: dict = Field(default_factory=dict)
    is_active: bool = True


class IntegrationConnectionCreate(IntegrationConnectionBase):
    name: Optional[str] = Field(default=None, min_length=1, max_length=255)
    client_secret: Optional[str] = None


class IntegrationConnectionUpdate(BaseModel):
    name: Optional[str] = Field(default=None, max_length=255)
    tenant_id: Optional[str] = Field(default=None, max_length=255)
    client_id: Optional[str] = Field(default=None, max_length=255)
    client_secret: Optional[str] = None
    default_mailbox: Optional[str] = Field(default=None, max_length=255)
    config: Optional[dict] = None
    is_active: Optional[bool] = None


class IntegrationConnectionRead(IntegrationConnectionBase):
    id: int
    owner_id: Optional[int] = None
    has_client_secret: bool = True
    last_health_status: Optional[str] = None
    last_health_checked_at: Optional[datetime] = None
    last_health_message: Optional[str] = None
    last_health_latency_ms: Optional[int] = None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)

    @field_serializer("config")
    def serialize_config(self, value: dict) -> dict:
        config = dict(value or {})
        if "password" in config:
            config["has_password"] = bool(config.get("password"))
            config.pop("password", None)
        return config


class IntegrationConnectionHealthRead(BaseModel):
    id: int
    ok: bool
    status: str
    message: str
    latency_ms: int
    checked_at: datetime


class IntegrationConnectionLocalHealthUpdate(BaseModel):
    ok: bool
    status: Optional[str] = None
    message: str = ""
    latency_ms: int = 0
    checked_at: Optional[datetime] = None
