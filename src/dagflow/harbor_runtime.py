"""Keep Harbor and its pandas dependency out of Dagflow's interpreter."""
from __future__ import annotations

from contextlib import contextmanager
import errno
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import time
from typing import Callable


HARBOR_VERSION = "1.0.4"
HARBOR_PACKAGE = f"harbor-transporter=={HARBOR_VERSION}"


@contextmanager
def _runtime_lock(path: Path, cancelled: Callable[[], bool]):
    """Serialize preparation between processes; Windows and POSIX release on exit."""
    with path.open("a+b") as handle:
        if os.name == "nt":
            import msvcrt

            def acquire() -> None:
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            def acquire() -> None:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)

        deadline = time.monotonic() + 600
        while True:
            if cancelled():
                raise RuntimeError("Preparación de Harbor cancelada.")
            try:
                acquire()
                break
            except OSError as exc:
                if exc.errno not in {errno.EACCES, errno.EAGAIN, errno.EDEADLK}:
                    raise
                if time.monotonic() >= deadline:
                    raise RuntimeError("Otro proceso sigue preparando el entorno de Harbor.") from exc
                time.sleep(0.2)
        yield


def _has_pinned_version(python: Path) -> bool:
    try:
        result = subprocess.run(
            [str(python), "-I", "-c", "from importlib.metadata import version; print(version('harbor-transporter'))"],
            capture_output=True, text=True, timeout=15, check=False,
            **({"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}),
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return result.returncode == 0 and result.stdout.strip() == HARBOR_VERSION


def ensure_harbor_python(
    base_python: str,
    *,
    run: Callable[[list[str], Path], int],
    log: Callable[[str], None],
    cancelled: Callable[[], bool] = lambda: False,
) -> str:
    base = Path(shutil.which(base_python) or base_python).expanduser().absolute()
    home = Path(os.environ.get("DAGFLOW_HOME") or Path.home() / ".dagflow").expanduser().resolve()
    key = hashlib.sha256(os.fsencode(base)).hexdigest()[:12]
    root = home / "runtimes" / "harbor"
    root.mkdir(parents=True, exist_ok=True)
    runtime = root / f"{HARBOR_VERSION}-{key}"
    python = runtime / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    ready = runtime / ".ready"

    with _runtime_lock(root / f"{runtime.name}.lock", cancelled):
        if ready.is_file() and python.is_file() and _has_pinned_version(python):
            return str(python)
        ready.unlink(missing_ok=True)
        log(f"[dagflow] Preparando {HARBOR_PACKAGE} en el entorno aislado {runtime}")
        commands = (
            ([str(base), "-I", "-m", "venv", str(runtime)], "crear el entorno"),
            ([str(python), "-I", "-m", "pip", "install", "--disable-pip-version-check", "--no-input", HARBOR_PACKAGE], "instalar Harbor"),
            ([str(python), "-I", "-m", "pip", "check"], "validar las dependencias"),
        )
        for command, action in commands:
            if cancelled():
                raise RuntimeError("Preparación de Harbor cancelada.")
            code = run(command, root)
            if code:
                raise RuntimeError(
                    f"No se pudo {action} para {HARBOR_PACKAGE} (código {code}). "
                    "Revisa Python y el acceso al índice corporativo. La operación Harbor no se inició."
                )
        if not _has_pinned_version(python):
            raise RuntimeError(f"El entorno aislado no contiene {HARBOR_PACKAGE}.")
        ready.touch()
    return str(python)
