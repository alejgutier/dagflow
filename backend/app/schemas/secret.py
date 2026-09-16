from __future__ import annotations

from datetime import datetime
from typing import Optional

from pydantic import BaseModel, Field


class SecretRead(BaseModel):
    id: int
    owner_id: int
    name: str
    description: Optional[str] = None
    encryption_version: str
    is_active: bool
    created_at: datetime
    updated_at: datetime
    last_rotated_at: datetime
    last_used_at: Optional[datetime] = None


class SecretUsageRead(BaseModel):
    kind: str = "node"
    workflow_id: int
    workflow_name: str
    node_key: str
    node_name: str
    node_type: str
    config_key: str


class SecretVaultStatusRead(BaseModel):
    configured: bool
    cipher: str
    key_count: int


class SecretVaultSnapshotRead(BaseModel):
    secrets: list[SecretRead] = Field(default_factory=list)
    status: SecretVaultStatusRead


class SecretCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    value: str = Field(..., min_length=1, max_length=10000)
    description: Optional[str] = Field(default=None, max_length=2000)
    is_active: bool = True


class SecretUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=255)
    value: Optional[str] = Field(default=None, min_length=1, max_length=10000)
    description: Optional[str] = Field(default=None, max_length=2000)
    is_active: Optional[bool] = None
