"""Auth utilities: password hashing, JWT issuance and FastAPI deps."""
from __future__ import annotations

from datetime import datetime, timedelta
import getpass
import os
import secrets
from typing import Any, Dict, Optional, Union

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordBearer
from jose import JWTError, jwt
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from passlib.context import CryptContext
from sqlalchemy.orm import Session

from .config import settings
from .database import get_db
from .models.user import User


pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")

# tokenUrl is informational - we don't actually use OAuth2 password flow,
# but FastAPI's docs UI uses it to render the "Authorize" dialog.
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login", auto_error=False)


CREDENTIALS_EXC = HTTPException(
    status_code=status.HTTP_401_UNAUTHORIZED,
    detail="Could not validate credentials",
    headers={"WWW-Authenticate": "Bearer"},
)


def _normalize_local_username(value: str) -> str:
    username = value.split("\\", 1)[-1].split("@", 1)[0].strip().lower()
    return username or "dagflow"


def _resolve_local_username() -> str:
    configured = (settings.local_user_username or "").strip()
    normalized_configured = _normalize_local_username(configured) if configured else ""
    if normalized_configured and normalized_configured != "dagflow":
        return normalized_configured
    for candidate in (getpass.getuser(), os.environ.get("USER"), os.environ.get("USERNAME")):
        if not candidate:
            continue
        username = _normalize_local_username(candidate)
        if username and username != "dagflow":
            return username
    return "dagflow"


def _resolve_local_full_name(username: str) -> str:
    configured = (settings.local_user_full_name or "").strip()
    if configured and configured.lower() != "dagflow local":
        return configured
    return username


def get_or_create_local_user(db: Session) -> User:
    """Return the single local-library user used when login is disabled."""
    username = _resolve_local_username()
    email = f"{username}@dagflow.local"
    full_name = _resolve_local_full_name(username)
    user = db.scalar(select(User).where(func.lower(User.username) == username))
    if not user:
        user = db.scalar(select(User).where(func.lower(User.email) == email))
    if not user and username != "dagflow":
        user = (
            db.scalar(select(User).where(func.lower(User.username) == "dagflow"))
            or db.scalar(select(User).where(func.lower(User.email) == "dagflow@dagflow.local"))
        )
    if user:
        changed = False
        if user.username != username:
            user.username = username
            changed = True
        if user.email != email:
            user.email = email
            changed = True
        if user.full_name != full_name:
            user.full_name = full_name
            changed = True
        if not user.is_active:
            user.is_active = True
            changed = True
        if not user.is_superuser:
            user.is_superuser = True
            user.role = "super_admin"
            changed = True
        if changed:
            db.add(user)
            try:
                db.commit()
            except IntegrityError:
                db.rollback()
                user = (
                    db.scalar(select(User).where(func.lower(User.username) == username))
                    or db.scalar(select(User).where(func.lower(User.email) == email))
                )
                if user:
                    return user
                raise
            db.refresh(user)
        return user

    user = User(
        email=email,
        username=username,
        hashed_password=hash_password(secrets.token_urlsafe(32)),
        full_name=full_name,
        role="super_admin",
        is_active=True,
        is_superuser=True,
        last_login_at=datetime.utcnow(),
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        user = (
            db.scalar(select(User).where(func.lower(User.username) == username))
            or db.scalar(select(User).where(func.lower(User.email) == email))
        )
        if user:
            return user
        raise
    db.refresh(user)
    return user


def _truncate(plain: str) -> str:
    """bcrypt silently truncates at 72 bytes — we do it explicitly to avoid errors."""
    encoded = plain.encode("utf-8")
    return encoded[:72].decode("utf-8", errors="ignore")


def hash_password(plain: str) -> str:
    return pwd_context.hash(_truncate(plain))


def verify_password(plain: str, hashed: str) -> bool:
    try:
        return pwd_context.verify(_truncate(plain), hashed)
    except Exception:
        return False


def create_access_token(
    subject: Union[int, str],
    expires_minutes: Optional[int] = None,
    extra_claims: Optional[Dict[str, Any]] = None,
) -> str:
    expire = datetime.utcnow() + timedelta(
        minutes=expires_minutes or settings.jwt_expire_minutes
    )
    to_encode: Dict[str, Any] = {"sub": str(subject), "exp": expire}
    if extra_claims:
        to_encode.update(extra_claims)
    return jwt.encode(to_encode, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def create_user_access_token(user: User, *, extra_claims: Optional[Dict[str, Any]] = None) -> str:
    claims = {"sv": user.session_version}
    if extra_claims:
        claims.update(extra_claims)
    return create_access_token(user.id, extra_claims=claims)


def decode_token(token: str) -> Dict[str, Any]:
    return jwt.decode(token, settings.jwt_secret, algorithms=[settings.jwt_algorithm])


def _user_from_token(token: str, db: Session) -> User:
    if not token:
        raise CREDENTIALS_EXC
    try:
        payload = decode_token(token)
        user_id_str = payload.get("sub")
        if not user_id_str:
            raise CREDENTIALS_EXC
        user_id = int(user_id_str)
    except (JWTError, ValueError):
        raise CREDENTIALS_EXC

    user = db.get(User, user_id)
    if not user or not user.is_active:
        raise CREDENTIALS_EXC
    try:
        token_session_version = int(payload.get("sv"))
    except (TypeError, ValueError):
        raise CREDENTIALS_EXC
    if token_session_version != user.session_version:
        raise CREDENTIALS_EXC
    return user


def token_from_request(request: Request, bearer_token: Optional[str] = None) -> str:
    """Resolve an auth token from Bearer first, then the HttpOnly session cookie."""
    if bearer_token:
        return bearer_token
    return request.cookies.get(settings.auth_cookie_name) or ""


def authenticate_request(
    request: Request,
    db: Session,
    bearer_token: Optional[str] = None,
) -> User:
    user = (_user_from_token(token_from_request(request, bearer_token), db)
            if settings.auth_enabled else get_or_create_local_user(db))
    if settings.desktop_development_password_gate:
        from .services.development_nodes import can_manage_development_nodes

        db.info["development_actor"] = user.id if can_manage_development_nodes(user, request) else None
    return user


def get_current_user(
    request: Request,
    token: Optional[str] = Depends(oauth2_scheme),
    db: Session = Depends(get_db),
) -> User:
    return authenticate_request(request, db, token)


def authenticate_with_query_token(token: str, db: Session) -> User:
    """Validate a token passed as a `?token=...` query parameter.

    EventSource (used for SSE in the browser) cannot send custom headers, so the
    streaming endpoint accepts the token via query string.
    """
    if not settings.auth_enabled:
        return get_or_create_local_user(db)
    return _user_from_token(token, db)
