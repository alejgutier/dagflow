"""Resolve user-owned secrets for execution-time integrations."""
from __future__ import annotations

from datetime import datetime

from sqlalchemy.orm import Session

from ..models.secret import Secret
from .secret_crypto import (
    SecretVaultConfigurationError,
    SecretVaultDecryptionError,
    decrypt_secret,
)


def resolve_secret_for_owner(
    db: Session,
    *,
    secret_id: object,
    owner_id: int,
    usage: str,
) -> str:
    if not secret_id:
        raise RuntimeError(f"{usage} requires a selected secret")
    try:
        parsed_secret_id = int(secret_id)
    except (TypeError, ValueError):
        raise RuntimeError(f"{usage} has an invalid secret id")

    # Execution sessions retain ORM identities (expire_on_commit=False). Always
    # reread value, ownership and activation state; a secret ID is not a version.
    secret = db.get(Secret, parsed_secret_id, populate_existing=True)
    if not secret or secret.owner_id != owner_id:
        raise RuntimeError(f"{usage} secret not found for this owner")
    if not secret.is_active:
        raise RuntimeError(f"{usage} secret '{secret.name}' is inactive")
    try:
        value = decrypt_secret(secret.encrypted_value)
    except (SecretVaultConfigurationError, SecretVaultDecryptionError) as exc:
        raise RuntimeError(f"{usage} could not be decrypted: {exc}")

    secret.last_used_at = datetime.utcnow()
    db.commit()
    return value
