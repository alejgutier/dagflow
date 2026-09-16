"""Pydantic schemas for authentication."""
from __future__ import annotations

from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field


class RegisterRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=128)
    password: str = Field(..., min_length=6, max_length=128)
    full_name: Optional[str] = Field(default=None, max_length=255)


class LoginRequest(BaseModel):
    username: str
    password: str


class UserRead(BaseModel):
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

    model_config = ConfigDict(from_attributes=True)


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: Optional[UserRead] = None


class SessionSecurityRead(BaseModel):
    session_version: int
    last_session_revoked_at: Optional[datetime] = None


class SsoConfigRead(BaseModel):
    enabled: bool
    provider: str = "Microsoft Entra ID"


class SsoStartResponse(BaseModel):
    authorization_url: str


class SsoCallbackRequest(BaseModel):
    code: str
    state: str


class SsoCallbackResponse(TokenResponse):
    return_to: str = "/"
