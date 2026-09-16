"""Resolve a real Python interpreter for exported-project subprocesses."""
from __future__ import annotations

import os
import shutil
import sys
from pathlib import Path


def is_packaged() -> bool:
    if str(os.environ.get("DAGFLOW_DESKTOP_PACKAGED") or "").strip() == "1":
        return True
    return Path(str(sys.executable or "")).stem.casefold() == "dagflow"


def candidate_is_safe(value: object) -> bool:
    raw = str(value or "").strip()
    normalized = raw.replace("\\", "/").casefold()
    if not raw or normalized.rsplit("/", 1)[-1] in {"dagflow", "dagflow.exe"}:
        return False
    return "/microsoft/windowsapps/" not in f"/{normalized.strip('/')}/"


def resolve(configured: object = None) -> str:
    raw = str(configured or "").strip()
    if raw:
        if any(separator in raw for separator in ("/", "\\")):
            path = Path(raw).expanduser()
            if path.is_file() and candidate_is_safe(path):
                return str(path)
        else:
            found = shutil.which(raw)
            if found and candidate_is_safe(found):
                return found
        raise RuntimeError(f"El Ejecutable Python configurado no existe o no es válido: {raw}")

    if not is_packaged():
        return str(sys.executable or ("python" if os.name == "nt" else "python3"))
    names = ("python", "python3", "py") if os.name == "nt" else ("python3", "python")
    for name in names:
        found = shutil.which(name)
        if found and candidate_is_safe(found):
            return found
    raise RuntimeError(
        "Este paso requiere un Ejecutable Python externo. Dagflow.exe no es un intérprete; "
        "instala Python en PATH o configura python_executable en el proyecto exportado."
    )
