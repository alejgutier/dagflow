"""Authentication endpoints: register, login, /me."""
from __future__ import annotations

import secrets
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..auth import (
    create_user_access_token,
    get_current_user,
    hash_password,
    verify_password,
)
from ..config import settings
from ..database import engine, get_db
from ..migrations import backfill_owner_for_user
from ..models.user import User
from ..schemas.auth import (
    LoginRequest,
    RegisterRequest,
    SessionSecurityRead,
    SsoCallbackRequest,
    SsoCallbackResponse,
    SsoConfigRead,
    SsoStartResponse,
    TokenResponse,
    UserRead,
)
from ..services import entra_sso


router = APIRouter(prefix="/api/auth", tags=["auth"])


def _ensure_auth_enabled() -> None:
    if not settings.auth_enabled:
        raise HTTPException(status_code=404, detail="El login está deshabilitado en Dagflow local.")


def _request_uses_https(request: Request) -> bool:
    forwarded_proto = (request.headers.get("x-forwarded-proto") or "").split(",", 1)[0].strip().lower()
    host = (request.headers.get("host") or "").lower()
    return (
        request.url.scheme == "https"
        or forwarded_proto == "https"
        or host.endswith(".devtunnels.ms")
        or ".devtunnels.ms:" in host
    )


def _set_session_cookie(request: Request, response: Response, token: str) -> None:
    response.set_cookie(
        key=settings.auth_cookie_name,
        value=token,
        max_age=settings.jwt_expire_minutes * 60,
        httponly=True,
        secure=settings.auth_cookie_secure or _request_uses_https(request),
        samesite=settings.auth_cookie_samesite,
        path="/",
    )


def _clear_session_cookie(request: Request, response: Response) -> None:
    response.delete_cookie(
        key=settings.auth_cookie_name,
        path="/",
        secure=settings.auth_cookie_secure or _request_uses_https(request),
        samesite=settings.auth_cookie_samesite,
    )


def _user_count(db: Session) -> int:
    return int(db.scalar(select(func.count(User.id))) or 0)


def _normalize_username(username: str) -> str:
    return username.split("\\", 1)[-1].split("@", 1)[0].strip().lower()


def _synthetic_email(username: str) -> str:
    return f"{username}@dagflow.local"


def _network_username_from_request(request: Request) -> str | None:
    for header in ("x-remote-user", "x-forwarded-user", "x-authenticated-user"):
        value = request.headers.get(header)
        if value:
            username = value.split("\\", 1)[-1].split("@", 1)[0].strip().lower()
            if username:
                return username
    return None


@router.post(
    "/register",
    response_model=TokenResponse,
    status_code=status.HTTP_201_CREATED,
)
def register(
    payload: RegisterRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    _ensure_auth_enabled()
    is_first_user = _user_count(db) == 0
    if not is_first_user:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="El registro público está deshabilitado. Solicita al administrador crear tu usuario.",
        )

    username = _network_username_from_request(request) or _normalize_username(payload.username)
    if not username:
        raise HTTPException(status_code=400, detail="El usuario es obligatorio.")
    if db.scalar(select(User).where(func.lower(User.username) == username)):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Ya existe una cuenta con ese usuario.",
        )

    user = User(
        email=_synthetic_email(username),
        username=username,
        hashed_password=hash_password(payload.password),
        full_name=payload.full_name,
        role="super_admin",
        is_active=True,
        is_superuser=is_first_user,
        last_login_at=datetime.utcnow(),
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    # First user adopts every previously orphaned row.
    if is_first_user:
        backfill_owner_for_user(engine, user.id)

    token = create_user_access_token(user)
    _set_session_cookie(request, response, token)
    return TokenResponse(access_token=token, user=user)


@router.post("/login", response_model=TokenResponse)
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    _ensure_auth_enabled()
    username = _normalize_username(payload.username)
    user = db.scalar(
        select(User).where(
            or_(
                func.lower(User.username) == username,
                func.lower(User.email) == payload.username.strip().lower(),
            )
        )
    )
    if not user or not verify_password(payload.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Usuario o contraseña incorrectos.",
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="La cuenta está deshabilitada.",
        )
    user.last_login_at = datetime.utcnow()
    db.add(user)
    db.commit()
    db.refresh(user)
    token = create_user_access_token(user)
    _set_session_cookie(request, response, token)
    return TokenResponse(access_token=token, user=user)


@router.get("/sso/config", response_model=SsoConfigRead)
def sso_config():
    return SsoConfigRead(enabled=bool(settings.auth_enabled and settings.sso_enabled))


@router.get("/sso/start", response_model=SsoStartResponse)
def sso_start(return_to: str = "/"):
    _ensure_auth_enabled()
    return SsoStartResponse(authorization_url=entra_sso.authorization_url(return_to))


@router.post("/sso/callback", response_model=SsoCallbackResponse)
def sso_callback(
    payload: SsoCallbackRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    _ensure_auth_enabled()
    state = entra_sso.decode_sso_state(payload.state)
    tokens = entra_sso.exchange_code_for_tokens(payload.code)
    id_token = tokens.get("id_token")
    if not id_token:
        raise HTTPException(status_code=401, detail="Entra ID no devolvió id_token.")
    claims = entra_sso.validate_id_token(id_token, expected_nonce=state["nonce"])
    username, full_name, principal = entra_sso.principal_from_claims(claims)
    user = db.scalar(
        select(User).where(
            or_(
                func.lower(User.username) == username,
                func.lower(User.email) == (principal or "").lower(),
            )
        )
    )
    is_first_user = _user_count(db) == 0
    if not user:
        if not settings.sso_auto_create_users:
            raise HTTPException(status_code=403, detail="Usuario no aprovisionado en Dagflow.")
        new_role = "super_admin" if is_first_user else ("admin" if username in settings.sso_default_admins else "user")
        user = User(
            email=_synthetic_email(username),
            username=username,
            hashed_password=hash_password(secrets.token_urlsafe(32)),
            full_name=full_name,
            role=new_role,
            is_active=True,
            is_superuser=new_role in {"admin", "super_admin"},
            last_login_at=datetime.utcnow(),
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        if is_first_user:
            backfill_owner_for_user(engine, user.id)
    else:
        if not user.is_active:
            raise HTTPException(status_code=403, detail="La cuenta está deshabilitada.")
        user.username = username
        if full_name and not user.full_name:
            user.full_name = full_name
        user.last_login_at = datetime.utcnow()
        db.add(user)
        db.commit()
        db.refresh(user)
    token = create_user_access_token(user, extra_claims={"auth": "sso"})
    _set_session_cookie(request, response, token)
    return SsoCallbackResponse(access_token=token, user=user, return_to=state.get("return_to") or "/")


@router.get("/me", response_model=UserRead)
def me(
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    network_username = _network_username_from_request(request)
    if network_username and user.username != network_username:
        user.username = network_username
        db.add(user)
        db.commit()
        db.refresh(user)
    return user


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(request: Request, response: Response):
    _clear_session_cookie(request, response)
    return None


@router.post("/sessions/revoke-all", response_model=SessionSecurityRead)
def revoke_all_sessions(
    request: Request,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user.session_version += 1
    user.last_session_revoked_at = datetime.utcnow()
    db.add(user)
    db.commit()
    db.refresh(user)
    _clear_session_cookie(request, response)
    return SessionSecurityRead(
        session_version=user.session_version,
        last_session_revoked_at=user.last_session_revoked_at,
    )
