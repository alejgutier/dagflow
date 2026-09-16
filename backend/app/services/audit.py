"""Centralized audit trail for API mutations."""
from __future__ import annotations

from typing import Optional
from urllib.parse import parse_qsl, urlencode

from jose import JWTError
from sqlalchemy.orm import Session
from starlette.requests import Request

from ..auth import decode_token
from ..database import SessionLocal
from ..models.audit_log import AuditLog
from ..models.user import User

MUTATING_METHODS = {"POST", "PUT", "PATCH", "DELETE"}
SKIPPED_PREFIXES = (
    "/api/admin/activity/heartbeat",
    "/api/auth/login",
    "/api/auth/logout",
    "/api/auth/register",
    "/api/auth/sso/callback",
)
SKIPPED_CONTAINS = ("/presence/",)
SENSITIVE_QUERY_FRAGMENTS = (
    "authorization",
    "credential",
    "password",
    "secret",
    "token",
    "pat",
    "key",
)


def should_audit_request(request: Request) -> bool:
    path = request.url.path
    if request.method.upper() not in MUTATING_METHODS:
        return False
    if not path.startswith("/api/"):
        return False
    if any(path.startswith(prefix) for prefix in SKIPPED_PREFIXES):
        return False
    if any(fragment in path for fragment in SKIPPED_CONTAINS):
        return False
    return True


def _actor_from_request(request: Request, db: Session) -> tuple[Optional[int], Optional[str]]:
    authorization = request.headers.get("authorization", "")
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token:
        return None, None
    try:
        payload = decode_token(token)
        user_id = int(payload.get("sub") or 0)
    except (JWTError, TypeError, ValueError):
        return None, None
    user = db.get(User, user_id)
    if not user:
        return user_id, None
    return user.id, user.email


def _entity_from_path(path: str) -> tuple[str, Optional[str]]:
    parts = [part for part in path.split("/") if part]
    api_parts = parts[1:] if parts[:1] == ["api"] else parts
    entity_type = api_parts[0] if api_parts else "unknown"
    entity_id = next((part for part in api_parts[1:] if part.isdigit()), None)
    return entity_type, entity_id


def _sanitized_query(query: str) -> str:
    """Keep audit metadata useful without persisting credentials."""
    if not query:
        return ""
    sanitized = []
    for key, value in parse_qsl(query, keep_blank_values=True):
        lowered = key.lower()
        if any(fragment in lowered for fragment in SENSITIVE_QUERY_FRAGMENTS):
            sanitized.append((key, "[redacted]"))
        else:
            sanitized.append((key, value))
    return urlencode(sanitized, doseq=True)


def write_audit_log(request: Request, status_code: int) -> None:
    if not should_audit_request(request):
        return

    path = request.url.path
    entity_type, entity_id = _entity_from_path(path)
    db = SessionLocal()
    try:
        actor_user_id, actor_email = _actor_from_request(request, db)
        db.add(
            AuditLog(
                actor_user_id=actor_user_id,
                actor_email=actor_email,
                action=f"{request.method.upper()} {path}",
                entity_type=entity_type,
                entity_id=entity_id,
                ip_address=request.client.host if request.client else None,
                status_code=status_code,
                metadata_json={
                    "method": request.method.upper(),
                    "path": path,
                    "query": _sanitized_query(request.url.query),
                },
            )
        )
        db.commit()
    except Exception:
        db.rollback()
    finally:
        db.close()
