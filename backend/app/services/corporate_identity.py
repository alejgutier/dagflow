"""Corporate identity helpers shared by admin and runtime flows."""
from __future__ import annotations

import re
from typing import Any


CORPORATE_EMAIL_DOMAIN = "bancolombia.com.co"
CORPORATE_EMAIL_SUFFIX = f"@{CORPORATE_EMAIL_DOMAIN}"
ATTACHMENT_SAFE_EMAIL_DOMAINS = frozenset(
    {CORPORATE_EMAIL_DOMAIN, "bam.com.gt", "bancoagricola.com.sv"}
)

_USERNAME_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{0,126}[a-z0-9]$|^[a-z0-9]$")
_EMAIL_RE = re.compile(
    r"^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@"
    r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
    r"(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$",
    re.IGNORECASE,
)
_RECIPIENT_SPLIT_RE = re.compile(r"[,;\n]+")


class CorporateIdentityError(ValueError):
    """Raised when a username/email does not match Dagflow corporate rules."""


def normalize_corporate_username(value: Any) -> str:
    raw = str(value or "").strip().lower()
    if "\\" in raw:
        raw = raw.split("\\", 1)[-1]
    if "@" in raw:
        local, domain = raw.rsplit("@", 1)
        if domain.strip().lower() != CORPORATE_EMAIL_DOMAIN:
            raise CorporateIdentityError(
                f"Solo se permiten correos {CORPORATE_EMAIL_SUFFIX}."
            )
        raw = local
    username = raw.strip()
    if not username:
        raise CorporateIdentityError("El usuario es obligatorio.")
    if any(ch.isspace() for ch in username):
        raise CorporateIdentityError(f"El usuario '{username}' no debe tener espacios.")
    if not _USERNAME_RE.fullmatch(username):
        raise CorporateIdentityError(
            f"El usuario '{username}' tiene un formato inválido. Usa letras, números, punto, guion o guion bajo."
        )
    return username


def corporate_email_for_username(value: Any) -> str:
    return f"{normalize_corporate_username(value)}{CORPORATE_EMAIL_SUFFIX}"


def normalize_corporate_email(value: Any) -> str:
    return corporate_email_for_username(value)


def parse_corporate_recipients(value: Any) -> list[str]:
    if isinstance(value, list):
        parts = value
    else:
        parts = _RECIPIENT_SPLIT_RE.split(str(value or ""))

    emails: list[str] = []
    seen: set[str] = set()
    for part in parts:
        raw = str(part or "").strip()
        if not raw:
            continue
        email = normalize_corporate_email(raw)
        key = email.lower()
        if key in seen:
            continue
        seen.add(key)
        emails.append(email)
    return emails


def normalize_email_recipient(value: Any) -> str:
    """Normalize a Send Email recipient.

    Bare network users keep the corporate convenience behavior and are expanded
    to @bancolombia.com.co. Fully-qualified emails may use any valid domain.
    Attachment policy is enforced separately by the Send Email node.
    """
    raw = str(value or "").strip().lower()
    if "\\" in raw:
        raw = raw.split("\\", 1)[-1]
    if "@" not in raw:
        return corporate_email_for_username(raw)
    if any(ch.isspace() for ch in raw):
        raise CorporateIdentityError(f"El correo '{raw}' no debe tener espacios.")
    if not _EMAIL_RE.fullmatch(raw):
        raise CorporateIdentityError(f"El correo '{raw}' tiene un formato inválido.")
    return raw


def parse_email_recipients(value: Any) -> list[str]:
    if isinstance(value, list):
        parts = value
    else:
        parts = _RECIPIENT_SPLIT_RE.split(str(value or ""))

    emails: list[str] = []
    seen: set[str] = set()
    for part in parts:
        raw = str(part or "").strip()
        if not raw:
            continue
        email = normalize_email_recipient(raw)
        key = email.lower()
        if key in seen:
            continue
        seen.add(key)
        emails.append(email)
    return emails


def email_recipient_domain(email: Any) -> str:
    return str(email or "").rsplit("@", 1)[-1].strip().lower()


def email_recipients_outside_attachment_safe_domains(recipients: list[str]) -> list[str]:
    return [
        recipient
        for recipient in recipients
        if email_recipient_domain(recipient) not in ATTACHMENT_SAFE_EMAIL_DOMAINS
    ]
