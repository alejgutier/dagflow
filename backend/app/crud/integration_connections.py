from __future__ import annotations

from typing import List, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.integration_connection import IntegrationConnection, IntegrationProvider
from ..schemas.integration_connection import (
    IntegrationConnectionCreate,
    IntegrationConnectionUpdate,
)


def _normalize_impala_payload(data: dict) -> dict:
    config = data.get("config") or {}
    dsn = str(config.get("dsn") or data.get("tenant_id") or data.get("name") or "").strip()
    data["name"] = dsn or "Impala ODBC"
    data["config"] = {"dsn": dsn}
    data["tenant_id"] = dsn or "-"
    data["client_id"] = "-"
    data["client_secret"] = "-"
    data["default_mailbox"] = "-"
    return data


def list_connections(
    db: Session,
    owner_id: Optional[int] = None,
    provider: Optional[IntegrationProvider] = None,
) -> List[IntegrationConnection]:
    stmt = select(IntegrationConnection).execution_options(populate_existing=True).order_by(IntegrationConnection.id.desc())
    if owner_id is not None:
        stmt = stmt.where(IntegrationConnection.owner_id == owner_id)
    if provider is not None:
        stmt = stmt.where(IntegrationConnection.provider == provider)
    return list(db.scalars(stmt).all())


def get_connection(
    db: Session,
    connection_id: int,
    owner_id: Optional[int] = None,
) -> Optional[IntegrationConnection]:
    conn = db.get(IntegrationConnection, connection_id, populate_existing=True)
    if conn is None:
        return None
    if owner_id is not None and conn.owner_id != owner_id:
        return None
    return conn


def create_connection(
    db: Session,
    payload: IntegrationConnectionCreate,
    owner_id: Optional[int] = None,
) -> IntegrationConnection:
    data = payload.model_dump()
    provider = data.get("provider")
    if provider == IntegrationProvider.IMPALA_ODBC or provider == IntegrationProvider.IMPALA_ODBC.value:
        data = _normalize_impala_payload(data)
    else:
        data["config"] = data.get("config") or {}
        if not data.get("client_secret") and data["config"].get("client_secret_secret_id"):
            data["client_secret"] = "-vault-"
    conn = IntegrationConnection(**data, owner_id=owner_id)
    db.add(conn)
    db.commit()
    db.refresh(conn)
    return conn


def update_connection(
    db: Session,
    conn: IntegrationConnection,
    payload: IntegrationConnectionUpdate,
) -> IntegrationConnection:
    data = payload.model_dump(exclude_unset=True)
    for key, value in data.items():
        if key == "client_secret" and not value:
            continue
        if key == "config" and conn.provider == IntegrationProvider.MICROSOFT_OUTLOOK:
            next_config = dict(conn.config or {})
            next_config.update(value or {})
            value = next_config
        if key == "config" and conn.provider == IntegrationProvider.IMPALA_ODBC:
            next_config = dict(value or {})
            value = {"dsn": next_config.get("dsn") or ""}
        setattr(conn, key, value)
    if (
        conn.provider == IntegrationProvider.MICROSOFT_OUTLOOK
        and (conn.config or {}).get("client_secret_secret_id")
    ):
        # A Vault-backed connection must not retain a legacy plaintext secret.
        conn.client_secret = "-vault-"
    if conn.provider == IntegrationProvider.IMPALA_ODBC:
        config = conn.config or {}
        dsn = str(config.get("dsn") or conn.tenant_id or conn.name or "").strip()
        conn.name = dsn or conn.name or "Impala ODBC"
        conn.config = {"dsn": dsn}
        conn.tenant_id = dsn or "-"
        conn.client_id = "-"
        conn.client_secret = "-"
        conn.default_mailbox = "-"
    db.add(conn)
    db.commit()
    db.refresh(conn)
    return conn


def delete_connection(db: Session, conn: IntegrationConnection) -> None:
    db.delete(conn)
    db.commit()
