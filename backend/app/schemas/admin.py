from __future__ import annotations

from datetime import datetime
from typing import Any, Optional

from pydantic import BaseModel, Field


class AdminUserRead(BaseModel):
    id: int
    email: str
    username: str
    full_name: Optional[str] = None
    role: str = "user"
    is_active: bool
    is_superuser: bool
    created_at: datetime
    last_login_at: Optional[datetime] = None
    last_session_revoked_at: Optional[datetime] = None
    is_online: bool


class AdminUserCreate(BaseModel):
    username: str = Field(..., min_length=1, max_length=128)
    password: str = Field(..., min_length=6, max_length=128)
    full_name: Optional[str] = Field(default=None, max_length=255)
    role: Optional[str] = Field(default=None, max_length=32)
    is_superuser: bool = False
    is_active: bool = True


class AdminBulkUserCreate(BaseModel):
    users: list[AdminUserCreate] = Field(..., min_length=1, max_length=200)


class AdminBulkUserItemResult(BaseModel):
    username: str
    email: Optional[str] = None
    id: Optional[int] = None
    status: str
    reason: Optional[str] = None


class AdminBulkUserCreateResult(BaseModel):
    created: list[AdminBulkUserItemResult]
    skipped: list[AdminBulkUserItemResult]
    errors: list[AdminBulkUserItemResult]


class AdminUserUpdate(BaseModel):
    role: Optional[str] = Field(default=None, max_length=32)
    is_superuser: Optional[bool] = None
    is_active: Optional[bool] = None


class AdminUserCredentialsEmail(BaseModel):
    username: str = Field(..., min_length=1, max_length=128)
    password: str = Field(..., min_length=6, max_length=128)
    recipient_email: str = Field(..., min_length=3, max_length=320)


class AdminAuditLogRead(BaseModel):
    id: int
    actor_user_id: Optional[int] = None
    actor_username: Optional[str] = None
    actor_email: Optional[str] = None
    action: str
    entity_type: str
    entity_id: Optional[str] = None
    ip_address: Optional[str] = None
    status_code: Optional[int] = None
    metadata_json: dict[str, Any]
    created_at: datetime
