"""Password and browser sessions for development mode in the desktop instance."""
from __future__ import annotations

from hashlib import sha256
import secrets
from threading import Lock
from time import monotonic

from fastapi import HTTPException, Request, Response
from sqlalchemy import update
from sqlalchemy.orm import Session

from ..config import settings
from ..models.development_node import DevelopmentPassword
from ..models.user import User
from .local_resource_policy import is_local_request, is_loopback_host

COOKIE = "dagflow_development"
SESSION_SECONDS = 8 * 60 * 60
_lock = Lock()
# This process owns the local server. Restarting it locks every browser.
_sessions: dict[bytes, tuple[int, int, float]] = {}
_attempts: dict[int, list[float]] = {}


def eligible(user: User, request: Request) -> bool:
    if not (settings.desktop_development_password_gate and user.is_active and user.is_superuser
            and is_local_request(request) and is_loopback_host(request.url.hostname or "")):
        return False
    admin_email = settings.development_admin_email.strip().lower()
    if (settings.auth_enabled or admin_email) and user.email.lower() != admin_email:
        return False
    origin = request.headers.get("origin")
    return request.headers.get("sec-fetch-site") not in {"cross-site", "same-site"} and (
        origin is None or origin == f"{request.url.scheme}://{request.url.netloc}"
    )


def _session_key(request: Request) -> bytes:
    return sha256(request.cookies.get(COOKIE, "").encode()).digest()


def unlocked(user: User, request: Request) -> bool:
    if not eligible(user, request):
        return False
    with _lock:
        session = _sessions.get(_session_key(request))
        return bool(session and session[:2] == (user.id, user.session_version) and session[2] > monotonic())


def status(db: Session, user: User, request: Request) -> str | None:
    if not eligible(user, request):
        return None
    if unlocked(user, request):
        return "unlocked"
    if db.get(DevelopmentPassword, user.id):
        return "locked"
    return "setup" if getattr(request.state, "desktop_authenticated", False) else "launch_required"


def _check_attempt(user_id: int) -> None:
    with _lock:
        now = monotonic()
        recent = [stamp for stamp in _attempts.get(user_id, ()) if now - stamp < 60]
        if len(recent) >= 5:
            raise HTTPException(status_code=429, detail="Demasiados intentos. Espera un minuto y vuelve a probar.")
        _attempts[user_id] = [*recent, now]


def enter(db: Session, user: User, request: Request, response: Response, password: str, *, setup: bool) -> None:
    from ..auth import hash_password, verify_password

    if not eligible(user, request) or (setup and not getattr(request.state, "desktop_authenticated", False)):
        raise HTTPException(status_code=404, detail="Página no disponible.")
    if not 1 <= len(password.encode()) <= 72:
        raise HTTPException(status_code=422, detail="Usa una contraseña de hasta 72 bytes.")
    if setup:
        if len(password) < 10 or not password.strip():
            raise HTTPException(status_code=422, detail="Usa al menos 10 caracteres para la contraseña de desarrollo.")
        password_hash = hash_password(password)
        # Serialize the first setup across tabs. An existing password cannot
        # be overwritten by another setup request.
        db.execute(update(User).where(User.id == user.id).values(id=User.id))
        if db.get(DevelopmentPassword, user.id, populate_existing=True):
            db.rollback()
            raise HTTPException(status_code=409, detail="Ya existe una contraseña de desarrollo. Vuelve a abrir la consola.")
        db.add(DevelopmentPassword(user_id=user.id, password_hash=password_hash))
        db.commit()
    else:
        _check_attempt(user.id)
        credential = db.get(DevelopmentPassword, user.id)
        if credential is None or not verify_password(password, credential.password_hash):
            raise HTTPException(status_code=403, detail="La contraseña de desarrollo es incorrecta.")

    token = secrets.token_urlsafe(32)
    now = monotonic()
    with _lock:
        for key, session in list(_sessions.items()):
            if session[2] <= now:
                _sessions.pop(key)
        _sessions.pop(_session_key(request), None)
        _attempts.pop(user.id, None)
        _sessions[sha256(token.encode()).digest()] = (user.id, user.session_version, now + SESSION_SECONDS)
    response.set_cookie(COOKIE, token, max_age=SESSION_SECONDS, path="/api", httponly=True, samesite="strict",
                        secure=request.url.scheme == "https")


def leave(user: User, request: Request, response: Response) -> None:
    if not eligible(user, request):
        raise HTTPException(status_code=404, detail="Página no disponible.")
    with _lock:
        _sessions.pop(_session_key(request), None)
    response.delete_cookie(COOKIE, path="/api", httponly=True, samesite="strict",
                           secure=request.url.scheme == "https")
