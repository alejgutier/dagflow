"""Secrets Vault encryption.

New secrets use Fernet authenticated encryption with a dedicated master key from
SECRET_VAULT_KEYS. Legacy stdlib ciphertexts can be decrypted only to support
rotation of older local data.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
from functools import lru_cache

from cryptography.fernet import Fernet, InvalidToken, MultiFernet

from ..config import settings

CURRENT_ENCRYPTION_VERSION = "fernet-v2"
FERNET_PREFIX = "fernet-v2:"

LEGACY_VERSION = b"\x01"
LEGACY_NONCE_SIZE = 16
LEGACY_MAC_SIZE = 32


class SecretVaultConfigurationError(RuntimeError):
    """Raised when the vault is used without a valid dedicated key."""


class SecretVaultDecryptionError(RuntimeError):
    """Raised when a secret cannot be authenticated or decrypted."""


def vault_key_count() -> int:
    return len(settings.secret_vault_keys)


def is_vault_configured() -> bool:
    try:
        _multi_fernet()
        return True
    except SecretVaultConfigurationError:
        return False


@lru_cache(maxsize=1)
def _multi_fernet() -> MultiFernet:
    keys = settings.secret_vault_keys
    if not keys:
        raise SecretVaultConfigurationError(
            "SECRET_VAULT_KEYS is required for Secrets Vault operations."
        )
    fernets = []
    for key in keys:
        try:
            fernets.append(Fernet(key.encode("ascii")))
        except Exception as exc:
            raise SecretVaultConfigurationError(
                "SECRET_VAULT_KEYS contains an invalid Fernet key."
            ) from exc
    return MultiFernet(fernets)


def encrypt_secret(value: str) -> str:
    token = _multi_fernet().encrypt(value.encode("utf-8")).decode("ascii")
    return FERNET_PREFIX + token


def decrypt_secret(value: str) -> str:
    if value.startswith(FERNET_PREFIX):
        token = value[len(FERNET_PREFIX) :].encode("ascii")
        try:
            return _multi_fernet().decrypt(token).decode("utf-8")
        except InvalidToken as exc:
            raise SecretVaultDecryptionError(
                "Secret could not be authenticated with the configured vault keys."
            ) from exc

    if not settings.secret_vault_allow_legacy_decrypt:
        raise SecretVaultDecryptionError(
            "Legacy secret decrypt is disabled. Rotate this secret with a new value."
        )
    return _decrypt_legacy_secret(value)


def rewrap_secret(value: str) -> str:
    return encrypt_secret(decrypt_secret(value))


def encryption_version_for(value: str) -> str:
    return CURRENT_ENCRYPTION_VERSION if value.startswith(FERNET_PREFIX) else "legacy-v1"


def _legacy_derive_key(label: bytes) -> bytes:
    return hmac.new(
        settings.jwt_secret.encode("utf-8"),
        b"dagflow-secrets-vault:" + label,
        hashlib.sha256,
    ).digest()


def _legacy_keystream(key: bytes, nonce: bytes, length: int) -> bytes:
    out = bytearray()
    counter = 0
    while len(out) < length:
        out.extend(
            hmac.new(
                key,
                nonce + counter.to_bytes(8, "big"),
                hashlib.sha256,
            ).digest()
        )
        counter += 1
    return bytes(out[:length])


def _decrypt_legacy_secret(value: str) -> str:
    try:
        raw = base64.urlsafe_b64decode(value.encode("ascii"))
    except Exception as exc:
        raise SecretVaultDecryptionError("Unsupported secret format.") from exc
    if len(raw) < 1 + LEGACY_NONCE_SIZE + LEGACY_MAC_SIZE or raw[:1] != LEGACY_VERSION:
        raise SecretVaultDecryptionError("Unsupported secret format.")

    nonce = raw[1 : 1 + LEGACY_NONCE_SIZE]
    mac = raw[1 + LEGACY_NONCE_SIZE : 1 + LEGACY_NONCE_SIZE + LEGACY_MAC_SIZE]
    ciphertext = raw[1 + LEGACY_NONCE_SIZE + LEGACY_MAC_SIZE :]
    enc_key = _legacy_derive_key(b"enc")
    mac_key = _legacy_derive_key(b"mac")
    expected_mac = hmac.new(
        mac_key,
        LEGACY_VERSION + nonce + ciphertext,
        hashlib.sha256,
    ).digest()
    if not hmac.compare_digest(mac, expected_mac):
        raise SecretVaultDecryptionError("Legacy secret authentication failed.")
    stream = _legacy_keystream(enc_key, nonce, len(ciphertext))
    plaintext = bytes(left ^ right for left, right in zip(ciphertext, stream))
    return plaintext.decode("utf-8")
