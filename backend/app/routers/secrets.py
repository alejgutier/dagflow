from __future__ import annotations

import logging
from datetime import datetime
from time import perf_counter

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import get_db
from ..models.node import Node
from ..models.secret import Secret
from ..models.user import User
from ..models.workflow import Workflow
from ..schemas.secret import (
    SecretCreate,
    SecretRead,
    SecretUpdate,
    SecretUsageRead,
    SecretVaultSnapshotRead,
    SecretVaultStatusRead,
)
from ..services.secret_crypto import (
    CURRENT_ENCRYPTION_VERSION,
    SecretVaultConfigurationError,
    encrypt_secret,
    is_vault_configured,
    vault_key_count,
)

router = APIRouter(prefix="/api/secrets", tags=["secrets"])
logger = logging.getLogger(__name__)


def _read(secret: Secret) -> SecretRead:
    return SecretRead(
        id=secret.id,
        owner_id=secret.owner_id,
        name=secret.name,
        description=secret.description,
        encryption_version=secret.encryption_version,
        is_active=secret.is_active,
        created_at=secret.created_at,
        updated_at=secret.updated_at,
        last_rotated_at=secret.last_rotated_at,
        last_used_at=secret.last_used_at,
    )


def _vault_status() -> SecretVaultStatusRead:
    return SecretVaultStatusRead(
        configured=is_vault_configured(),
        cipher=CURRENT_ENCRYPTION_VERSION,
        key_count=vault_key_count(),
    )


def _get_owned_secret(db: Session, secret_id: int, owner_id: int) -> Secret:
    secret = db.get(Secret, secret_id, populate_existing=True)
    if not secret or secret.owner_id != owner_id:
        raise HTTPException(status_code=404, detail="Secret not found")
    return secret


def _iter_secret_refs(value, path: str = "config"):
    if isinstance(value, dict):
        for key, child in value.items():
            child_path = f"{path}.{key}"
            if key.endswith("_secret_id") and child not in (None, ""):
                try:
                    yield int(child), child_path
                except (TypeError, ValueError):
                    pass
            yield from _iter_secret_refs(child, child_path)
    elif isinstance(value, list):
        for index, child in enumerate(value):
            yield from _iter_secret_refs(child, f"{path}[{index}]")


def _ensure_unique_name(db: Session, owner_id: int, name: str, secret_id: int | None = None) -> None:
    stmt = select(func.count(Secret.id)).where(
        Secret.owner_id == owner_id,
        func.lower(Secret.name) == name.lower(),
    )
    if secret_id is not None:
        stmt = stmt.where(Secret.id != secret_id)
    if db.scalar(stmt):
        raise HTTPException(status_code=409, detail="Ya existe un secreto con ese nombre.")


@router.get("", response_model=list[SecretRead])
def list_secrets(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    secrets = db.scalars(
        select(Secret)
        .where(Secret.owner_id == user.id)
        .order_by(Secret.updated_at.desc(), Secret.id.desc())
    ).all()
    return [_read(secret) for secret in secrets]


@router.get("/vault-status")
def vault_status(user: User = Depends(get_current_user)):
    del user
    return _vault_status()


@router.get("/vault", response_model=SecretVaultSnapshotRead)
def secret_vault_snapshot(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    started = perf_counter()
    secrets = db.scalars(
        select(Secret)
        .where(Secret.owner_id == user.id)
        .order_by(Secret.updated_at.desc(), Secret.id.desc())
    ).all()
    snapshot = SecretVaultSnapshotRead(
        secrets=[_read(secret) for secret in secrets],
        status=_vault_status(),
    )
    logger.info(
        "Secret Vault snapshot user_id=%s secrets=%s elapsed_ms=%.1f",
        user.id,
        len(snapshot.secrets),
        (perf_counter() - started) * 1000,
    )
    return snapshot


@router.get("/{secret_id}/usage", response_model=list[SecretUsageRead])
def secret_usage(
    secret_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    _get_owned_secret(db, secret_id, user.id)
    rows = db.execute(
        select(Node, Workflow)
        .join(Workflow, Workflow.id == Node.workflow_id)
        .where(Workflow.owner_id == user.id)
        .order_by(Workflow.name.asc(), Node.name.asc(), Node.id.asc())
    ).all()
    usage: list[SecretUsageRead] = []
    for node, workflow in rows:
        for referenced_secret_id, config_key in _iter_secret_refs(node.config or {}):
            if referenced_secret_id != secret_id:
                continue
            usage.append(
                SecretUsageRead(
                    workflow_id=workflow.id,
                    workflow_name=workflow.name,
                    node_key=node.node_key,
                    node_name=node.name,
                    node_type=node.type.value if hasattr(node.type, "value") else str(node.type),
                    config_key=config_key,
                )
            )
    return usage


@router.post("", response_model=SecretRead, status_code=status.HTTP_201_CREATED)
def create_secret(
    payload: SecretCreate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    name = payload.name.strip()
    _ensure_unique_name(db, user.id, name)
    now = datetime.utcnow()
    try:
        encrypted_value = encrypt_secret(payload.value)
    except SecretVaultConfigurationError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    secret = Secret(
        owner_id=user.id,
        name=name,
        description=payload.description,
        encrypted_value=encrypted_value,
        encryption_version=CURRENT_ENCRYPTION_VERSION,
        is_active=payload.is_active,
        created_at=now,
        updated_at=now,
        last_rotated_at=now,
    )
    db.add(secret)
    db.commit()
    db.refresh(secret)
    return _read(secret)


@router.patch("/{secret_id}", response_model=SecretRead)
def update_secret(
    secret_id: int,
    payload: SecretUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    secret = _get_owned_secret(db, secret_id, user.id)
    if payload.name is not None:
        name = payload.name.strip()
        _ensure_unique_name(db, user.id, name, secret_id=secret.id)
        secret.name = name
    if payload.description is not None:
        secret.description = payload.description
    if payload.is_active is not None:
        secret.is_active = payload.is_active
    if payload.value:
        try:
            secret.encrypted_value = encrypt_secret(payload.value)
        except SecretVaultConfigurationError as exc:
            raise HTTPException(status_code=503, detail=str(exc))
        secret.encryption_version = CURRENT_ENCRYPTION_VERSION
        secret.last_rotated_at = datetime.utcnow()
    secret.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(secret)
    return _read(secret)


@router.delete("/{secret_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_secret(
    secret_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    secret = _get_owned_secret(db, secret_id, user.id)
    db.delete(secret)
    db.commit()
    return None
