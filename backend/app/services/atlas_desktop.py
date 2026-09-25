"""Launch and observe the Atlas Generator desktop UI outside Dagflow's process."""
from __future__ import annotations

import json
import os
import shutil
from pathlib import Path
import subprocess
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Optional
from uuid import uuid4

from ..config import settings
from ..engine import external_python
from .workflow_parameters import app_timezone


ATLAS_DISTRIBUTION = "atlas-generator"
ATLAS_ENTRY_POINT = "atlas"
_MAX_WATCHED_YAML_FILES = 2_000
_MAX_SCANNED_FILES = 20_000
_MAX_WATCH_DEPTH = 6
_SESSION_RETENTION_SECONDS = 6 * 60 * 60
_runtime_install_lock = threading.Lock()


class AtlasDesktopError(RuntimeError):
    pass


@dataclass
class AtlasDesktopSession:
    session_id: str
    owner_id: int
    process: subprocess.Popen[Any]
    python_executable: str
    watch_directory: Path
    started_at: datetime
    started_epoch: float
    initial_files: dict[str, tuple[int, int]] = field(default_factory=dict)
    log_path: Optional[Path] = None
    _log_handle: Any = None


_sessions: dict[str, AtlasDesktopSession] = {}
_sessions_lock = threading.RLock()


def _clean_gui_environment() -> dict[str, str]:
    env = dict(os.environ)
    # A packaged Dagflow process can carry Nuitka/Python/Qt paths that are
    # invalid for the external interpreter. Atlas must discover its own PyQt6
    # plugins from the environment where atlas-generator is installed.
    for key in (
        "PYTHONHOME",
        "PYTHONPATH",
        "QT_API",
        "QT_PLUGIN_PATH",
        "QT_QPA_PLATFORM_PLUGIN_PATH",
        "QML2_IMPORT_PATH",
    ):
        env.pop(key, None)
    env.setdefault("PYTHONUTF8", "1")
    env.setdefault("PYTHONIOENCODING", "utf-8:replace")
    return env


def _subprocess_window_options() -> dict[str, Any]:
    if os.name != "nt":
        return {"start_new_session": True}
    creationflags = 0
    creationflags |= int(getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0))
    creationflags |= int(getattr(subprocess, "CREATE_NO_WINDOW", 0))
    return {"creationflags": creationflags}


def _atlas_probe_script() -> str:
    return (
        "import json\n"
        "from importlib import metadata\n"
        "from PyQt6 import QtCore, QtWidgets\n"
        f"eps = [e for e in metadata.distribution({ATLAS_DISTRIBUTION!r}).entry_points "
        f"if e.group in ('console_scripts', 'gui_scripts') and e.name == {ATLAS_ENTRY_POINT!r}]\n"
        "if not eps:\n"
        "    raise SystemExit('atlas-generator does not expose the atlas entry point')\n"
        "print(json.dumps({'entry_point': eps[0].value, "
        f"'version': metadata.version({ATLAS_DISTRIBUTION!r}), "
        "'qt_version': QtCore.QT_VERSION_STR, 'pyqt_version': QtCore.PYQT_VERSION_STR}))\n"
    )


def _atlas_launch_script() -> str:
    return (
        "import sys\n"
        "from importlib import metadata\n"
        f"eps = [e for e in metadata.distribution({ATLAS_DISTRIBUTION!r}).entry_points "
        f"if e.group in ('console_scripts', 'gui_scripts') and e.name == {ATLAS_ENTRY_POINT!r}]\n"
        "if not eps:\n"
        "    raise SystemExit('atlas-generator does not expose the atlas entry point')\n"
        f"sys.argv = [{ATLAS_ENTRY_POINT!r}]\n"
        "result = eps[0].load()()\n"
        "raise SystemExit(result if isinstance(result, int) else 0)\n"
    )


def _atlas_python_candidates(configured: object = None) -> list[str]:
    explicit = str(configured or os.environ.get("DAGFLOW_ATLAS_PYTHON") or "").strip()
    if explicit:
        candidate = str(Path(explicit).expanduser()) if Path(explicit).expanduser().is_file() else shutil.which(explicit)
        if not candidate or not external_python.candidate_is_safe(candidate):
            raise AtlasDesktopError(f"El Python de Atlas no existe o no es válido: {explicit}. Selecciona el python.exe del entorno donde funciona Atlas.")
        return [candidate]

    candidates: list[str] = []
    # Prefer the environment providing the actual Atlas command, not simply
    # the first Python on PATH (which often differs in a packaged desktop).
    entrypoint = shutil.which(ATLAS_ENTRY_POINT)
    if entrypoint:
        scripts = Path(entrypoint).parent
        candidates.extend(str(scripts / name) for name in ("python.exe", "python", "python3"))
        candidates.append(str(scripts.parent / "python.exe"))
        if os.name != "nt":
            try:
                with Path(entrypoint).open(encoding="utf-8") as handle:
                    shebang = handle.readline(1024).strip()
                if shebang.startswith("#!/") and " " not in shebang[2:]:
                    candidates.insert(0, shebang[2:])
            except (OSError, UnicodeError):
                pass
    virtualenv = os.environ.get("VIRTUAL_ENV")
    if virtualenv:
        candidates.extend([str(Path(virtualenv) / "Scripts" / "python.exe"), str(Path(virtualenv) / "bin" / "python")])
    try:
        candidates.append(external_python.resolve_python())
    except RuntimeError:
        pass
    candidates.extend(filter(None, (shutil.which(name) for name in ("python", "python3", "py"))))
    unique: dict[str, str] = {}
    for candidate in candidates:
        if not Path(candidate).is_file() or not external_python.candidate_is_safe(candidate):
            continue
        # Do not resolve symlinks: a venv's symlink and its base interpreter
        # load different site-packages even though they point to one binary.
        unique.setdefault(os.path.normcase(os.path.abspath(candidate)), candidate)
    return list(unique.values())[:8]


def _probe_atlas_python(python: str, *, timeout: float = 10) -> dict[str, str]:
    try:
        result = subprocess.run(
            [python, "-c", _atlas_probe_script()],
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
            env=_clean_gui_environment(),
            **_subprocess_window_options(),
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise AtlasDesktopError(f"No se pudo validar la interfaz de Atlas: {exc}") from exc
    if result.returncode != 0:
        detail = (result.stderr or result.stdout or "").strip()
        raise AtlasDesktopError(
            f"Atlas UI no está disponible en {python}. Instala atlas-generator y PyQt6 en ese mismo Python."
            + (f" Detalle: {detail[-1200:]}" if detail else "")
        )
    try:
        payload = json.loads((result.stdout or "").strip().splitlines()[-1])
    except (IndexError, json.JSONDecodeError) as exc:
        raise AtlasDesktopError("Atlas respondió, pero no fue posible validar su runtime PyQt6.") from exc
    if not isinstance(payload, dict) or not payload.get("entry_point"):
        raise AtlasDesktopError("La respuesta de Atlas no contiene un punto de entrada válido.")
    return {
        "python_executable": python,
        "entry_point": str(payload.get("entry_point") or ""),
        "version": str(payload.get("version") or ""),
        "qt_version": str(payload.get("qt_version") or ""),
        "pyqt_version": str(payload.get("pyqt_version") or ""),
    }


def probe_atlas_desktop(python_executable: object = None) -> dict[str, str]:
    candidates = _atlas_python_candidates(python_executable)
    failures: list[str] = []
    deadline = time.monotonic() + 25
    for python in candidates:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        try:
            return _probe_atlas_python(python, timeout=min(10, remaining))
        except AtlasDesktopError as exc:
            failures.append(str(exc))
    if not candidates:
        raise AtlasDesktopError("No se encontró un Python externo para Atlas. Selecciona su ejecutable en «Entorno de Atlas».")
    # CMD treats unquoted > and < in version constraints as redirections.
    # list2cmdline only quotes whitespace, so quote these arguments explicitly.
    command = f'"{candidates[0]}" -m pip install "atlas-generator>=1.1.6" "PyQt6>=6.10,<6.11"'
    raise AtlasDesktopError(
        "No se encontró un entorno con Atlas y su interfaz PyQt6. "
        "La ventana se abre en un proceso externo: las librerías incluidas en Dagflow.exe no se instalan en ese Python. "
        "En «Entorno de Atlas» selecciona el Python donde ya funciona el comando atlas, "
        f"o instala sus dependencias en CMD con: {command}. "
        f"Detalle: {failures[0][-1200:]}"
    )


def _prepare_managed_atlas_runtime() -> dict[str, str]:
    """Install the GUI in its own persistent venv, never in the user's Python."""
    try:
        base_python = external_python.resolve_python()
    except RuntimeError as exc:
        raise AtlasDesktopError(
            "Atlas necesita un Python externo para su ventana PyQt6. Instala Python o selecciona su entorno en «Entorno de Atlas»."
        ) from exc
    root = Path(settings.workspaces_dir).expanduser() / "atlas-ui-runtime"
    python = root / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    with _runtime_install_lock:
        if python.is_file():
            try:
                return _probe_atlas_python(str(python))
            except AtlasDesktopError:
                pass
        try:
            root.parent.mkdir(parents=True, exist_ok=True)
            if not python.is_file():
                created = subprocess.run(
                    [base_python, "-m", "venv", str(root)], capture_output=True,
                    text=True, timeout=120, check=False,
                    env=_clean_gui_environment(), **_subprocess_window_options(),
                )
                if created.returncode != 0:
                    raise AtlasDesktopError(f"No se pudo crear el entorno de Atlas: {(created.stderr or created.stdout)[-1200:]}")
            installed = subprocess.run(
                [str(python), "-m", "pip", "--disable-pip-version-check", "install",
                 "atlas-generator>=1.1.6", "PyQt6>=6.10,<6.11"],
                capture_output=True, text=True, timeout=600, check=False,
                env=_clean_gui_environment(), **_subprocess_window_options(),
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise AtlasDesktopError(f"No se pudo preparar la interfaz de Atlas: {exc}") from exc
        if installed.returncode != 0:
            raise AtlasDesktopError(
                "No se pudo instalar Atlas/PyQt6 en el entorno aislado de Dagflow. "
                f"Detalle: {(installed.stderr or installed.stdout)[-1200:]}"
            )
        return _probe_atlas_python(str(python))


def _default_watch_directory(yaml_path: str | None, workspace_directory: str | None) -> Path:
    if workspace_directory and str(workspace_directory).strip():
        candidate = Path(str(workspace_directory)).expanduser()
        if candidate.exists() and not candidate.is_dir():
            raise AtlasDesktopError(f"La carpeta de trabajo de Atlas no es válida: {candidate}")
    elif yaml_path and str(yaml_path).strip():
        yaml_candidate = Path(str(yaml_path)).expanduser()
        candidate = yaml_candidate if yaml_candidate.is_dir() else yaml_candidate.parent
    else:
        candidate = Path(settings.workspaces_dir).expanduser() / "atlas"
    try:
        candidate.mkdir(parents=True, exist_ok=True)
        return candidate.resolve()
    except OSError as exc:
        raise AtlasDesktopError(f"No se pudo preparar la carpeta de trabajo de Atlas: {exc}") from exc


def _yaml_snapshot(directory: Path) -> dict[str, tuple[int, int]]:
    snapshot: dict[str, tuple[int, int]] = {}
    scanned = 0
    try:
        root_depth = len(directory.parts)
        for current_root, directory_names, file_names in os.walk(directory, followlinks=False):
            depth = len(Path(current_root).parts) - root_depth
            directory_names[:] = [
                name
                for name in directory_names
                if not name.startswith(".") and depth < _MAX_WATCH_DEPTH
            ]
            for file_name in file_names:
                scanned += 1
                if scanned > _MAX_SCANNED_FILES or len(snapshot) >= _MAX_WATCHED_YAML_FILES:
                    return snapshot
                path = Path(current_root) / file_name
                if path.suffix.lower() not in {".yaml", ".yml"}:
                    continue
                try:
                    stat = path.stat()
                    snapshot[str(path.resolve())] = (int(stat.st_mtime_ns), int(stat.st_size))
                except OSError:
                    continue
    except OSError:
        return snapshot
    return snapshot


def _cleanup_sessions(now: float) -> None:
    expired: list[str] = []
    for session_id, session in _sessions.items():
        if session.process.poll() is not None and now - session.started_epoch > _SESSION_RETENTION_SECONDS:
            expired.append(session_id)
    for session_id in expired:
        session = _sessions.pop(session_id)
        if session._log_handle is not None:
            try:
                session._log_handle.close()
            except OSError:
                pass


def launch_atlas_desktop(
    *,
    owner_id: int,
    python_executable: object = None,
    yaml_path: str | None = None,
    workspace_directory: str | None = None,
) -> dict[str, Any]:
    try:
        runtime = probe_atlas_desktop(python_executable)
    except AtlasDesktopError:
        if str(python_executable or "").strip() or os.environ.get("DAGFLOW_ATLAS_PYTHON"):
            raise
        runtime = _prepare_managed_atlas_runtime()
    watch_directory = _default_watch_directory(yaml_path, workspace_directory)
    started_epoch = time.time()
    started_at = datetime.now(app_timezone())
    initial_files = _yaml_snapshot(watch_directory)
    session_id = uuid4().hex
    log_handle = None
    try:
        logs_dir = Path(settings.logs_dir).expanduser()
        logs_dir.mkdir(parents=True, exist_ok=True)
        log_path = logs_dir / f"atlas-ui-{session_id[:12]}.log"
        log_handle = log_path.open("a", encoding="utf-8", buffering=1)
        process = subprocess.Popen(
            [runtime["python_executable"], "-c", _atlas_launch_script()],
            cwd=str(watch_directory),
            stdin=subprocess.DEVNULL,
            stdout=log_handle,
            stderr=subprocess.STDOUT,
            env=_clean_gui_environment(),
            close_fds=os.name != "nt",
            **_subprocess_window_options(),
        )
    except OSError as exc:
        if log_handle is not None:
            try:
                log_handle.close()
            except OSError:
                pass
        raise AtlasDesktopError(f"No se pudo abrir la interfaz de Atlas: {exc}") from exc

    session = AtlasDesktopSession(
        session_id=session_id,
        owner_id=int(owner_id),
        process=process,
        python_executable=runtime["python_executable"],
        watch_directory=watch_directory,
        started_at=started_at,
        started_epoch=started_epoch,
        initial_files=initial_files,
        log_path=log_path,
        _log_handle=log_handle,
    )
    with _sessions_lock:
        _cleanup_sessions(started_epoch)
        _sessions[session_id] = session
    return _serialize_session(session, runtime=runtime)


def _serialize_session(
    session: AtlasDesktopSession,
    *,
    runtime: dict[str, str] | None = None,
) -> dict[str, Any]:
    current_files = _yaml_snapshot(session.watch_directory)
    candidates: list[dict[str, Any]] = []
    for path, state in current_files.items():
        previous = session.initial_files.get(path)
        if previous == state:
            continue
        try:
            stat = Path(path).stat()
        except OSError:
            continue
        candidates.append(
            {
                "path": path,
                "modified_at": datetime.fromtimestamp(stat.st_mtime, tz=app_timezone()).isoformat(),
                "bytes": int(stat.st_size),
                "created": previous is None,
            }
        )
    candidates.sort(key=lambda item: item["modified_at"], reverse=True)
    return_code = session.process.poll()
    if return_code is not None and session._log_handle is not None:
        log_handle = session._log_handle
        session._log_handle = None
        try:
            if log_handle is not None:
                log_handle.close()
        except OSError:
            pass
    payload: dict[str, Any] = {
        "session_id": session.session_id,
        "pid": int(session.process.pid),
        "running": return_code is None,
        "return_code": return_code,
        "error": (
            f"Atlas no pudo continuar (código {return_code}). "
            "Revisa la instalación de Atlas/PyQt6 en el Python seleccionado."
            if return_code not in (None, 0) else None
        ),
        "started_at": session.started_at.isoformat(),
        "watch_directory": str(session.watch_directory),
        "yaml_candidates": candidates,
        "log_path": str(session.log_path) if session.log_path else None,
    }
    if runtime:
        payload.update(
            atlas_version=runtime.get("version"),
            qt_version=runtime.get("qt_version"),
            pyqt_version=runtime.get("pyqt_version"),
        )
    return payload


def atlas_desktop_status(session_id: str, *, owner_id: int) -> dict[str, Any]:
    with _sessions_lock:
        _cleanup_sessions(time.time())
        session = _sessions.get(str(session_id))
        if session is None or int(session.owner_id) != int(owner_id):
            raise AtlasDesktopError("La sesión de Atlas no existe o ya expiró.")
    # Filesystem/UNC paths may be slow. Never hold the global session lock
    # while scanning a directory belonging to an independent Atlas process.
    return _serialize_session(session)
