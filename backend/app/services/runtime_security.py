"""Runtime security helpers for nodes that touch the local operating system."""
from __future__ import annotations

import re
import zipfile
from pathlib import Path
from typing import Iterable

from ..config import settings


class RuntimeSecurityError(RuntimeError):
    """Raised when a node attempts an operation outside the allowed runtime policy."""


BLOCKED_EMAIL_ATTACHMENT_EXTENSIONS = frozenset(
    {
        ".app", ".bat", ".bash", ".bin", ".cmd", ".com", ".cpl", ".dll",
        ".dmg", ".exe", ".fish", ".gadget", ".hta", ".img", ".inf", ".ins",
        ".iso", ".jar", ".js", ".jse", ".lnk", ".macho", ".msi", ".msp",
        ".pif", ".pkg", ".ps1", ".ps1xml", ".ps2", ".ps2xml", ".psc1",
        ".psc2", ".psd1", ".psm1", ".py", ".pyc", ".pyo", ".pyw", ".reg",
        ".scr", ".sh", ".sys", ".url", ".vb", ".vbe", ".vbs", ".ws", ".wsc",
        ".wsf", ".wsh", ".xll", ".zsh", ".docm", ".dotm", ".xlsm", ".xltm",
        ".xlam", ".xlsb", ".pptm", ".potm", ".ppam", ".ppsm", ".sldm",
    }
)
_EXECUTABLE_FILE_PREFIXES = (
    b"MZ",                 # Windows PE / DOS executable
    b"\x7fELF",            # Linux executable
    b"\xfe\xed\xfa\xce", # Mach-O
    b"\xfe\xed\xfa\xcf",
    b"\xce\xfa\xed\xfe",
    b"\xcf\xfa\xed\xfe",
)


_SENSITIVE_KEY = r"password|passwd|pwd|secret|token|api[_\-\s]?key|pat|authorization|client[_\-\s]?secret"
_SENSITIVE_ASSIGNMENT_RE = re.compile(
    rf"(?i)\b(?P<key>{_SENSITIVE_KEY})\b(?P<sep>\s*[:=]\s*)(?P<quote>[\"']?)(?P<value>[^\s,;&\"']+)(?P=quote)"
)
_SENSITIVE_JSON_RE = re.compile(
    rf"(?i)(?P<key_quote>[\"'])(?P<key>{_SENSITIVE_KEY})(?P=key_quote)(?P<sep>\s*:\s*)"
    r"(?P<value_quote>[\"'])(?P<value>.*?)(?P=value_quote)"
)
_SENSITIVE_QUERY_RE = re.compile(
    rf"(?i)(?P<prefix>[?&][^=\s&#]*(?:{_SENSITIVE_KEY})[^=\s&#]*=)(?P<value>[^&#\s]+)"
)
_AUTHORIZATION_HEADER_RE = re.compile(r"(?i)\b(authorization\s*[:=]\s*)(bearer|basic)\s+[^\s,;]+")
_SENSITIVE_HEADER_PATTERNS = [
    re.compile(r"(?i)(bearer\s+)([a-z0-9._~+/=-]{12,})"),
    re.compile(r"(?i)(basic\s+)([a-z0-9._~+/=-]{12,})"),
]
_SENSITIVE_CONFIG_KEY_PARTS = (
    "password",
    "passwd",
    "secret",
    "token",
    "api_key",
    "apikey",
    "private_key",
    "credential",
    "client_secret",
    "authorization",
)
_SENSITIVE_CONFIG_KEY_TOKENS = {"pat", "pwd", "auth"}


def is_sensitive_config_key(key: object) -> bool:
    """Classify secret-bearing config keys without treating ``path`` as PAT."""
    lowered = str(key or "").strip().lower().replace("-", "_")
    if any(part in lowered for part in _SENSITIVE_CONFIG_KEY_PARTS):
        return True
    tokens = {token for token in re.split(r"[^a-z0-9]+", lowered) if token}
    return bool(tokens & _SENSITIVE_CONFIG_KEY_TOKENS)


def sanitize_log_line(line: str, extra_secrets: Iterable[str | None] = ()) -> str:
    """Mask common secret-looking fragments before persisting logs."""
    sanitized = str(line)
    for secret in extra_secrets:
        if secret and len(secret) >= 4:
            sanitized = sanitized.replace(secret, "***")
    sanitized = _SENSITIVE_JSON_RE.sub(
        lambda match: (
            f"{match.group('key_quote')}{match.group('key')}{match.group('key_quote')}"
            f"{match.group('sep')}{match.group('value_quote')}***{match.group('value_quote')}"
        ),
        sanitized,
    )
    sanitized = _SENSITIVE_QUERY_RE.sub(lambda match: f"{match.group('prefix')}***", sanitized)
    sanitized = _AUTHORIZATION_HEADER_RE.sub(lambda match: f"{match.group(1)}***", sanitized)
    sanitized = _SENSITIVE_ASSIGNMENT_RE.sub(
        lambda match: f"{match.group('key')}{match.group('sep')}{match.group('quote')}***{match.group('quote')}",
        sanitized,
    )
    for pattern in _SENSITIVE_HEADER_PATTERNS:
        sanitized = pattern.sub(lambda match: f"{match.group(1)}***", sanitized)
    return sanitized


def allowed_runtime_roots() -> list[Path]:
    return [root.expanduser().resolve() for root in settings.execution_allowed_cwd_roots]


def ensure_path_allowed(path: Path | str, *, label: str) -> Path:
    resolved = Path(path).expanduser().resolve()
    for root in allowed_runtime_roots():
        try:
            resolved.relative_to(root)
            return resolved
        except ValueError:
            continue
    allowed = ", ".join(str(root) for root in allowed_runtime_roots())
    raise RuntimeSecurityError(
        f"{label} está fuera de las rutas permitidas para ejecución. "
        f"Ruta: {resolved}. Permitidas: {allowed}"
    )


def ensure_optional_cwd_allowed(cwd: Path | str | None) -> Path | None:
    if not cwd:
        return None
    resolved = ensure_path_allowed(cwd, label="cwd")
    if not resolved.is_dir():
        raise RuntimeSecurityError(f"cwd no existe o no es una carpeta: {resolved}")
    return resolved


def ensure_script_path_allowed(script_path: Path | str) -> Path:
    resolved = Path(script_path).expanduser().resolve()
    if resolved.suffix.lower() != ".py":
        raise RuntimeSecurityError("python_script solo puede ejecutar archivos .py.")
    if not resolved.is_file():
        raise RuntimeSecurityError(f"script_path no existe o no es un archivo: {resolved}")
    return resolved


def email_attachment_name_is_blocked(path_value: Path | str) -> bool:
    name = Path(str(path_value or "").rstrip(" .")).name.lower()
    suffixes = Path(name).suffixes
    return any(suffix in BLOCKED_EMAIL_ATTACHMENT_EXTENSIONS for suffix in suffixes)


def ensure_email_attachment_allowed(path_value: Path | str) -> Path:
    """Reject executable/script-like mail attachments and unsafe archives."""
    raw = str(path_value or "").strip()
    if not raw:
        raise RuntimeSecurityError("La ruta del adjunto está vacía.")
    path = Path(raw).expanduser().resolve()
    if not path.is_file():
        raise RuntimeSecurityError(f"El adjunto no existe o no es un archivo regular: {path}")
    if email_attachment_name_is_blocked(path):
        raise RuntimeSecurityError(
            f"Tipo de adjunto bloqueado por seguridad: {path.suffix.lower() or path.name}"
        )
    try:
        with path.open("rb") as handle:
            prefix = handle.read(8)
    except OSError as exc:
        raise RuntimeSecurityError(f"No se puede leer el adjunto: {path}") from exc
    if prefix.startswith(_EXECUTABLE_FILE_PREFIXES) or prefix.startswith(b"#!"):
        raise RuntimeSecurityError(
            f"El contenido del adjunto parece ejecutable o script y fue bloqueado: {path.name}"
        )
    if zipfile.is_zipfile(path):
        try:
            with zipfile.ZipFile(path) as archive:
                blocked_member = next(
                    (name for name in archive.namelist() if email_attachment_name_is_blocked(name)),
                    None,
                )
        except (OSError, zipfile.BadZipFile) as exc:
            raise RuntimeSecurityError(f"No se pudo inspeccionar el archivo comprimido: {path.name}") from exc
        if blocked_member:
            raise RuntimeSecurityError(
                f"El comprimido '{path.name}' contiene un archivo bloqueado: {blocked_member}"
            )
    return path


def ensure_shell_command_allowed(cmd: list[str]) -> None:
    if not settings.execution_enable_shell_commands:
        raise RuntimeSecurityError(
            "Los nodos shell_command están deshabilitados. "
            "Actívalos explícitamente con EXECUTION_ENABLE_SHELL_COMMANDS=true si realmente los necesitas."
        )
    if not cmd:
        raise RuntimeSecurityError("shell_command está vacío.")
    executable = Path(str(cmd[0])).name.lower()
    blocked = {item.lower() for item in settings.execution_shell_blocked_commands}
    if executable in blocked:
        raise RuntimeSecurityError(f"Comando bloqueado por política de seguridad: {executable}")
