"""Microsoft Entra ID OpenID Connect integration."""
from __future__ import annotations

import json
import secrets
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta
from typing import Any, Optional

from fastapi import HTTPException, status
from jose import JWTError, jwt

from ..config import settings

DISCOVERY_CACHE: dict[str, dict[str, Any]] = {}
JWKS_CACHE: dict[str, dict[str, Any]] = {}
SSO_SCOPE = "openid profile email"


def _tenant() -> str:
    return (settings.entra_tenant_id or "").strip() or "organizations"


def _base_authority() -> str:
    return f"https://login.microsoftonline.com/{_tenant()}/v2.0"


def _fetch_json(url: str, data: Optional[dict[str, str]] = None) -> dict[str, Any]:
    body = None
    headers = {"Accept": "application/json"}
    if data is not None:
        body = urllib.parse.urlencode(data).encode("utf-8")
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    request = urllib.request.Request(url, data=body, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=12) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        try:
            detail = json.loads(exc.read().decode("utf-8"))
        except Exception:
            detail = {"error": str(exc)}
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Entra ID rejected the SSO request: {detail.get('error_description') or detail.get('error')}",
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"No se pudo conectar con Entra ID: {exc}",
        )


def _discovery() -> dict[str, Any]:
    tenant = _tenant()
    cached = DISCOVERY_CACHE.get(tenant)
    if cached:
        return cached
    url = f"{_base_authority()}/.well-known/openid-configuration"
    metadata = _fetch_json(url)
    DISCOVERY_CACHE[tenant] = metadata
    return metadata


def _jwks(jwks_uri: str) -> dict[str, Any]:
    cached = JWKS_CACHE.get(jwks_uri)
    if cached:
        return cached
    keys = _fetch_json(jwks_uri)
    JWKS_CACHE[jwks_uri] = keys
    return keys


def _require_config() -> None:
    missing = [
        name
        for name, value in {
            "ENTRA_CLIENT_ID": settings.entra_client_id,
            "ENTRA_CLIENT_SECRET": settings.entra_client_secret,
            "ENTRA_REDIRECT_URI": settings.entra_redirect_uri,
        }.items()
        if not value
    ]
    if not settings.sso_enabled:
        raise HTTPException(status_code=404, detail="SSO is not enabled")
    if missing:
        raise HTTPException(
            status_code=503,
            detail=f"SSO no está configurado. Faltan: {', '.join(missing)}",
        )


def _safe_return_to(return_to: Optional[str]) -> str:
    value = (return_to or "/").strip() or "/"
    if not value.startswith("/") or value.startswith("//"):
        return "/"
    return value


def create_sso_state(return_to: Optional[str]) -> tuple[str, str]:
    nonce = secrets.token_urlsafe(24)
    payload = {
        "typ": "sso_state",
        "nonce": nonce,
        "return_to": _safe_return_to(return_to),
        "exp": datetime.utcnow() + timedelta(minutes=10),
    }
    state = jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)
    return state, nonce


def decode_sso_state(state: str) -> dict[str, Any]:
    try:
        payload = jwt.decode(state, settings.jwt_secret, algorithms=[settings.jwt_algorithm])
    except JWTError:
        raise HTTPException(status_code=400, detail="Estado de SSO inválido o expirado.")
    if payload.get("typ") != "sso_state" or not payload.get("nonce"):
        raise HTTPException(status_code=400, detail="Estado de SSO inválido.")
    return payload


def authorization_url(return_to: Optional[str] = None) -> str:
    _require_config()
    state, nonce = create_sso_state(return_to)
    params = {
        "client_id": settings.entra_client_id or "",
        "response_type": "code",
        "redirect_uri": settings.entra_redirect_uri or "",
        "response_mode": "query",
        "scope": SSO_SCOPE,
        "state": state,
        "nonce": nonce,
        "prompt": "select_account",
    }
    metadata = _discovery()
    return f"{metadata['authorization_endpoint']}?{urllib.parse.urlencode(params)}"


def exchange_code_for_tokens(code: str) -> dict[str, Any]:
    _require_config()
    metadata = _discovery()
    return _fetch_json(
        metadata["token_endpoint"],
        {
            "client_id": settings.entra_client_id or "",
            "client_secret": settings.entra_client_secret or "",
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": settings.entra_redirect_uri or "",
            "scope": SSO_SCOPE,
        },
    )


def validate_id_token(id_token: str, expected_nonce: str) -> dict[str, Any]:
    metadata = _discovery()
    header = jwt.get_unverified_header(id_token)
    claims = jwt.get_unverified_claims(id_token)
    kid = header.get("kid")
    keys = _jwks(metadata["jwks_uri"]).get("keys", [])
    key = next((item for item in keys if item.get("kid") == kid), None)
    if not key:
        JWKS_CACHE.pop(metadata["jwks_uri"], None)
        keys = _jwks(metadata["jwks_uri"]).get("keys", [])
        key = next((item for item in keys if item.get("kid") == kid), None)
    if not key:
        raise HTTPException(status_code=401, detail="No se pudo validar la firma de Entra ID.")

    issuer = metadata.get("issuer")
    if issuer and "{tenantid}" in issuer and claims.get("tid"):
        issuer = issuer.replace("{tenantid}", claims["tid"])
    try:
        decode_kwargs = {
            "algorithms": ["RS256"],
            "audience": settings.entra_client_id,
        }
        if issuer:
            decode_kwargs["issuer"] = issuer
        verified = jwt.decode(
            id_token,
            key,
            **decode_kwargs,
        )
    except JWTError:
        raise HTTPException(status_code=401, detail="Token de Entra ID inválido.")
    if verified.get("nonce") != expected_nonce:
        raise HTTPException(status_code=401, detail="Nonce de SSO inválido.")
    return verified


def principal_from_claims(claims: dict[str, Any]) -> tuple[str, Optional[str], Optional[str]]:
    principal = (
        claims.get("preferred_username")
        or claims.get("unique_name")
        or claims.get("upn")
        or claims.get("email")
        or ""
    )
    full_name = claims.get("name")
    object_id = claims.get("oid") or claims.get("sub")
    username = principal.split("\\", 1)[-1].split("@", 1)[0].strip().lower()
    if not username and object_id:
        username = str(object_id).strip().lower()
    if not username:
        raise HTTPException(status_code=401, detail="Entra ID no entregó un usuario válido.")
    allowed_domains = settings.sso_allowed_domains
    if allowed_domains and "@" in principal:
        domain = principal.rsplit("@", 1)[-1].lower()
        if domain not in allowed_domains:
            raise HTTPException(status_code=403, detail="Dominio corporativo no permitido.")
    return username, full_name, principal or None
