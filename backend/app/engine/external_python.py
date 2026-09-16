"""Resolve a real Python interpreter for child runtimes.

Nuitka's Dagflow onefile embeds CPython, but ``Dagflow.exe`` is an application
host rather than a command-line Python interpreter.  Every feature that
creates a venv, invokes pip, or launches an isolated runner must use this
module so the packaged application never recursively launches itself.
"""
from __future__ import annotations

import os
import shutil
import sys
from pathlib import Path
from typing import Callable


LogFn = Callable[[str, str], None]


def is_packaged_desktop_runtime() -> bool:
    if str(os.environ.get("DAGFLOW_DESKTOP_PACKAGED") or "").strip() == "1":
        return True
    name = str(sys.executable or "").replace("\\", "/").rsplit("/", 1)[-1]
    return name.casefold() in {"dagflow", "dagflow.exe"}


def _normalized_identity(value: object) -> str:
    raw = str(value or "").strip()
    if not raw:
        return ""
    path = Path(raw).expanduser()
    try:
        normalized = str(path.resolve())
    except OSError:
        normalized = str(path.absolute())
    return os.path.normcase(normalized).replace("\\", "/").casefold()


def candidate_is_safe(candidate: object) -> bool:
    """Reject the desktop host and non-functional Microsoft Store aliases."""

    raw = str(candidate or "").strip()
    if not raw:
        return False
    normalized = raw.replace("\\", "/").casefold()
    name = normalized.rsplit("/", 1)[-1]
    if name in {"dagflow", "dagflow.exe"}:
        return False
    if "/microsoft/windowsapps/" in f"/{normalized.strip('/')}/":
        return False
    if is_packaged_desktop_runtime() and (
        _normalized_identity(raw) == _normalized_identity(sys.executable)
    ):
        return False
    return True


def _candidates_near_virtualenv() -> list[str]:
    virtualenv_bin = shutil.which("virtualenv")
    if not virtualenv_bin:
        return []
    scripts_dir = Path(virtualenv_bin).expanduser().parent
    candidates: list[str] = []
    for root in (scripts_dir, scripts_dir.parent):
        for name in ("python.exe", "python3.exe", "python", "python3"):
            candidate = root / name
            if candidate.is_file():
                candidates.append(str(candidate))
    return candidates


def runtime_python() -> str:
    runtime = str(sys.executable or "").strip()
    if not is_packaged_desktop_runtime():
        return runtime or ("python" if os.name == "nt" else "python3")

    names = ("python", "python3", "py") if os.name == "nt" else ("python3", "python")
    for name in names:
        candidate = shutil.which(name)
        if candidate and candidate_is_safe(candidate):
            return candidate
    for candidate in _candidates_near_virtualenv():
        if candidate_is_safe(candidate):
            return candidate
    raise RuntimeError(
        "Dagflow necesita un Ejecutable Python externo para esta operación. "
        "Dagflow.exe no puede usarse como Python. Instala Python y déjalo disponible en PATH, "
        "o configura explícitamente un ejecutable Python válido."
    )


def resolve_python(configured: object = None, *, log: LogFn | None = None) -> str:
    raw = str(configured or "").strip()
    if not raw:
        return runtime_python()

    if any(separator in raw for separator in ("/", "\\")):
        expanded = Path(raw).expanduser()
        if expanded.is_file() and candidate_is_safe(expanded):
            return str(expanded)
        if log:
            log(
                "system",
                f"[dagflow] Python configurado no existe o no es válido ({raw}); "
                "buscando un Python disponible",
            )
        return runtime_python()

    found = shutil.which(raw)
    if found and candidate_is_safe(found):
        return found
    if log:
        log(
            "system",
            f"[dagflow] Python configurado no está disponible ({raw}); buscando un Python disponible",
        )
    return runtime_python()


def virtualenv_environment(default_root: Path) -> dict[str, str]:
    """Return a stable virtualenv app-data location owned by Dagflow.

    On some Windows/platformdirs combinations virtualenv otherwise attempts to
    migrate ``AppData\\Local\\pypa\\virtualenv`` into its own ``Cache`` child,
    producing an alarming self-move warning even when creation succeeds.
    """

    configured = str(os.environ.get("VIRTUALENV_OVERRIDE_APP_DATA") or "").strip()
    app_data = (
        Path(configured).expanduser()
        if configured
        else Path(default_root).expanduser() / ".virtualenv-app-data"
    )
    app_data.mkdir(parents=True, exist_ok=True)
    return {"VIRTUALENV_OVERRIDE_APP_DATA": str(app_data.resolve())}
