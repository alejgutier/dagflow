"""Minimal auth surface for the local library mode."""
from __future__ import annotations

from fastapi import APIRouter, Depends, Response, status

from ..auth import get_current_user
from ..config import settings
from ..models.user import User
from ..schemas.auth import SsoConfigRead, UserRead

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.get("/me", response_model=UserRead)
def me(user: User = Depends(get_current_user)):
    return user


@router.get("/sso/config", response_model=SsoConfigRead)
def sso_config():
    return SsoConfigRead(enabled=False)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(response: Response):
    response.delete_cookie(
        key=settings.auth_cookie_name,
        path="/",
        secure=settings.auth_cookie_secure,
        samesite=settings.auth_cookie_samesite,
    )
    return None
