"""Runtime security helpers for nodes that touch the local operating system."""
from __future__ import annotations

import os
import re
import shlex
import zipfile
from pathlib import Path
from typing import Iterable

from ..config import settings


class RuntimeSecurityError(RuntimeError):
    """Raised when a node attempts an operation outside the allowed runtime policy."""


SHELL_MAX_STEPS = 25
SHELL_MAX_COMMAND_LENGTH = 2_000
SHELL_MAX_TOTAL_LENGTH = 16_000
SHELL_VIRTUAL_COMMANDS = ("cd", "dir", "echo", "pwd")
_SHELL_FORBIDDEN_SYNTAX_RE = re.compile(r"[;&|<>`]|\$\(|\$\{")
_SHELL_EXECUTABLE_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._+-]*$")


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


def ensure_script_path_allowed(script_path: Path | str, *, cwd: Path | None = None) -> Path:
    requested = Path(script_path).expanduser()
    # Relative scripts belong to the explicitly configured working directory,
    # not the directory from which the Dagflow server happened to be launched.
    if not requested.is_absolute() and cwd is not None:
        requested = cwd / requested
    resolved = requested.resolve()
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


def _normalized_shell_executable(value: object) -> str:
    executable = str(value or "").strip().lower()
    if not executable or not _SHELL_EXECUTABLE_RE.fullmatch(executable):
        raise RuntimeSecurityError(
            "El ejecutable debe indicarse por su nombre, sin rutas, variables ni caracteres especiales."
        )
    return executable.removesuffix(".exe")


def _ensure_aws_sso_login_allowed(cmd: list[str]) -> None:
    """Allow authentication for any configured AWS profile, but no AWS workload operation."""
    arguments = [str(item) for item in cmd[1:]]
    command_positions = [
        index
        for index in range(len(arguments) - 1)
        if arguments[index].lower() == "sso" and arguments[index + 1].lower() == "login"
    ]
    if len(command_positions) != 1:
        raise RuntimeSecurityError(
            "AWS solo permite autenticación SSO: aws sso login [--profile PERFIL]."
        )
    command_index = command_positions[0]
    options = arguments[:command_index] + arguments[command_index + 2:]
    flag_options = {"--no-browser", "--use-device-code", "--no-cli-pager"}
    value_options = {"--profile", "--sso-session", "--region"}
    seen: set[str] = set()
    position = 0
    while position < len(options):
        token = options[position]
        lowered = token.lower()
        if lowered in flag_options:
            if lowered in seen:
                raise RuntimeSecurityError(f"AWS SSO recibió la opción repetida: {token}")
            seen.add(lowered)
            position += 1
            continue
        option_name = lowered.split("=", 1)[0]
        if option_name not in value_options:
            raise RuntimeSecurityError(
                "AWS Shell solo admite sso login con --profile, --sso-session, --region, "
                "--no-browser, --use-device-code o --no-cli-pager."
            )
        if option_name in seen:
            raise RuntimeSecurityError(f"AWS SSO recibió la opción repetida: {option_name}")
        seen.add(option_name)
        if "=" in token:
            value = token.split("=", 1)[1]
            position += 1
        else:
            if position + 1 >= len(options):
                raise RuntimeSecurityError(f"AWS SSO requiere un valor después de {token}.")
            value = options[position + 1]
            position += 2
        if not value or value.startswith("-") or len(value) > 256:
            raise RuntimeSecurityError(f"AWS SSO recibió un valor inválido para {option_name}.")


def ensure_shell_command_allowed(cmd: list[str]) -> None:
    """Apply the administrator-owned allowlist to one already-tokenized step."""
    if not settings.execution_enable_shell_commands:
        raise RuntimeSecurityError(
            "El nodo Shell está deshabilitado por la política de este equipo."
        )
    if not cmd:
        raise RuntimeSecurityError("El paso de Shell está vacío.")
    executable = _normalized_shell_executable(cmd[0])
    if executable in {"cd", "chdir"}:
        if len(cmd) > 3 or (len(cmd) == 3 and str(cmd[1]).lower() != "/d"):
            raise RuntimeSecurityError("cd acepta una ruta; en Windows también puedes usar cd /d RUTA.")
        if len(cmd) == 2 and str(cmd[1]).lower() == "/d":
            raise RuntimeSecurityError("cd /d requiere una ruta.")
        return
    if executable == "dir":
        positional = [
            item for item in cmd[1:]
            if str(item).lower() not in {"/b", "/a", "-a"}
        ]
        if len(positional) > 1:
            raise RuntimeSecurityError("dir acepta una sola carpeta y, opcionalmente, /b o /a.")
        return
    if executable == "pwd":
        if len(cmd) != 1:
            raise RuntimeSecurityError("pwd no acepta argumentos.")
        return
    if executable == "echo":
        return
    blocked = {item.lower().removesuffix(".exe") for item in settings.execution_shell_blocked_commands}
    if executable in blocked:
        raise RuntimeSecurityError(f"Comando bloqueado por política de seguridad: {executable}")
    allowed = set(settings.execution_shell_allowed_commands)
    if executable not in allowed:
        allowed_label = ", ".join(sorted(allowed)) or "ninguno"
        raise RuntimeSecurityError(
            f"Comando no autorizado: {executable}. Permitidos en este equipo: {allowed_label}."
        )
    if executable == "aws":
        _ensure_aws_sso_login_allowed(cmd)
    if executable == "hostname" and len(cmd) > 1:
        raise RuntimeSecurityError("hostname solo puede usarse sin argumentos para consultar el equipo.")
    if executable == "ipconfig":
        allowed_arguments = {"/all", "/displaydns"}
        arguments = {str(item).lower() for item in cmd[1:]}
        if len(arguments) > 1 or not arguments.issubset(allowed_arguments):
            raise RuntimeSecurityError("ipconfig solo admite consulta simple, /all o /displaydns.")
    if executable == "systeminfo" and len(cmd) > 1:
        raise RuntimeSecurityError("systeminfo solo puede consultar el equipo local sin argumentos.")
    if executable == "tasklist":
        remote_switches = {"/s", "/u", "/p"}
        if any(
            str(item).lower() in remote_switches
            or any(str(item).lower().startswith(f"{switch}:") for switch in remote_switches)
            for item in cmd[1:]
        ):
            raise RuntimeSecurityError("tasklist no permite conexión remota ni credenciales.")


def shell_command_is_virtual(cmd: list[str]) -> bool:
    if not cmd:
        return False
    return _normalized_shell_executable(cmd[0]) in {*SHELL_VIRTUAL_COMMANDS, "chdir"}


def resolve_shell_command(cmd: list[str]) -> list[str]:
    """Resolve an allowlisted command only from administrator-owned roots.

    Passing an absolute executable to ``subprocess`` avoids Windows searching
    the node's working directory and executing a same-named planted file.
    """
    ensure_shell_command_allowed(cmd)
    if shell_command_is_virtual(cmd):
        raise RuntimeSecurityError("El comando integrado debe ejecutarse dentro de Dagflow.")
    executable = str(cmd[0]).strip()
    extensions = [""]
    if os.name == "nt":
        suffix = Path(executable).suffix.lower()
        if suffix and suffix not in {".com", ".exe"}:
            raise RuntimeSecurityError("El modo de comandos autorizados solo abre ejecutables .exe o .com.")
        configured = [item.lower() for item in os.environ.get("PATHEXT", ".COM;.EXE").split(";")
                      if item.lower() in {".com", ".exe"}]
        extensions = [""] if suffix else configured
    for root in settings.execution_shell_allowed_executable_roots:
        for extension in extensions:
            candidate = (root / f"{executable}{extension}").resolve()
            try:
                candidate.relative_to(root)
            except ValueError:
                continue
            if candidate.is_file() and (os.name == "nt" or os.access(candidate, os.X_OK)):
                return [str(candidate), *cmd[1:]]
    roots = ", ".join(str(root) for root in settings.execution_shell_allowed_executable_roots)
    raise RuntimeSecurityError(
        f"El comando autorizado '{executable}' no está instalado en las rutas ejecutables aprobadas: {roots}."
    )


def available_shell_commands() -> list[str]:
    available: list[str] = list(SHELL_VIRTUAL_COMMANDS)
    for executable in settings.execution_shell_allowed_commands:
        if executable in available or executable == "chdir":
            continue
        try:
            resolve_shell_command([executable])
        except RuntimeSecurityError:
            continue
        available.append(executable)
    return available


def _tokenize_shell_step(line: str, *, line_number: int) -> list[str]:
    if len(line) > SHELL_MAX_COMMAND_LENGTH:
        raise RuntimeSecurityError(
            f"La línea {line_number} supera {SHELL_MAX_COMMAND_LENGTH} caracteres."
        )
    if any(ord(character) < 32 and character not in {"\t"} for character in line):
        raise RuntimeSecurityError(f"La línea {line_number} contiene caracteres de control no permitidos.")
    if _SHELL_FORBIDDEN_SYNTAX_RE.search(line):
        raise RuntimeSecurityError(
            f"La línea {line_number} contiene sintaxis de shell no permitida. "
            "No uses pipes, redirecciones, encadenamiento ni sustitución de comandos."
        )
    try:
        tokens = shlex.split(line, posix=os.name != "nt")
    except ValueError as exc:
        raise RuntimeSecurityError(f"La línea {line_number} tiene comillas incompletas: {exc}") from exc
    if os.name == "nt":
        tokens = [
            token[1:-1] if len(token) >= 2 and token[0] == token[-1] and token[0] in {"'", '"'} else token
            for token in tokens
        ]
    if not tokens:
        raise RuntimeSecurityError(f"La línea {line_number} está vacía.")
    ensure_shell_command_allowed(tokens)
    return tokens


def parse_shell_commands(value: object) -> list[list[str]]:
    """Parse a safe, sequential Shell program without invoking a shell interpreter.

    A string contains one independent command per non-empty line. Full-line
    comments are ignored. A list of strings remains supported as the legacy
    pre-tokenized representation of one command.
    """
    if isinstance(value, list):
        tokens = [str(part) for part in value if str(part).strip()]
        if not tokens:
            raise RuntimeSecurityError("Agrega al menos una sentencia para ejecutar.")
        raw = " ".join(tokens)
        if len(raw) > SHELL_MAX_TOTAL_LENGTH:
            raise RuntimeSecurityError(f"La configuración supera {SHELL_MAX_TOTAL_LENGTH} caracteres.")
        if any(_SHELL_FORBIDDEN_SYNTAX_RE.search(token) for token in tokens):
            raise RuntimeSecurityError("El comando contiene sintaxis de shell no permitida.")
        ensure_shell_command_allowed(tokens)
        return [tokens]

    raw = str(value or "")
    if len(raw) > SHELL_MAX_TOTAL_LENGTH:
        raise RuntimeSecurityError(f"La configuración supera {SHELL_MAX_TOTAL_LENGTH} caracteres.")
    lines = [
        (line_number, line.strip())
        for line_number, line in enumerate(raw.splitlines(), start=1)
        if line.strip() and not line.lstrip().startswith("#")
    ]
    if not lines:
        raise RuntimeSecurityError("Agrega al menos una sentencia para ejecutar.")
    if len(lines) > SHELL_MAX_STEPS:
        raise RuntimeSecurityError(f"Shell admite máximo {SHELL_MAX_STEPS} sentencias por nodo.")
    return [_tokenize_shell_step(line, line_number=line_number) for line_number, line in lines]
