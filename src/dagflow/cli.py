"""Console launcher for the local Dagflow library."""

from __future__ import annotations

import argparse
import base64
import json
import os
import re
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import threading
import time
import webbrowser
from contextlib import ExitStack
from importlib import resources
from pathlib import Path
from urllib import error as urlerror
from urllib import request
from urllib.parse import urlsplit

REQUIRED_PYTHON = (3, 9, 12)
ANSI_RESET = "\033[0m"
ANSI_BOLD = "\033[1m"
ANSI_DIM = "\033[2m"
ANSI_COPPER = "\033[33m"
ANSI_GREEN = "\033[32m"
ANSI_BLUE = "\033[34m"
ANSI_WHITE = "\033[37m"
ANSI_LOGO_GOLD = "\033[33m"
ANSI_PATTERN = re.compile(r"\x1b\[[0-9;]*m")
_WINDOWS_VT_ENABLED: bool | None = None

def _default_home() -> Path:
    raw = os.environ.get("DAGFLOW_HOME")
    if raw:
        return Path(raw).expanduser().resolve()
    return (Path.home() / ".dagflow").resolve()


def _project_root() -> Path:
    return Path(__file__).resolve().parents[2]


def _candidate_frontend_dirs() -> list[Path]:
    candidates: list[Path] = []
    env_dist = os.environ.get("FRONTEND_DIST_DIR")
    if env_dist:
        candidates.append(Path(env_dist).expanduser())
    candidates.append(_project_root() / "frontend" / "dist")
    try:
        candidates.append(Path(resources.files("dagflow") / "static"))
    except Exception:
        pass
    candidates.append(Path(sys.prefix) / "dagflow" / "frontend" / "dist")
    return candidates


def _frontend_dist_dir() -> Path:
    for candidate in _candidate_frontend_dirs():
        path = candidate.resolve()
        if (path / "index.html").is_file():
            return path
    checked = "\n".join(f"  - {path}" for path in _candidate_frontend_dirs())
    raise SystemExit(
        "No encontré frontend/dist/index.html para servir Dagflow.\n"
        "Ejecuta `cd frontend && npm run build` antes de instalar el paquete, "
        "o define FRONTEND_DIST_DIR.\n"
        f"Rutas revisadas:\n{checked}"
    )


def _secret_file(path: Path, factory) -> str:
    if path.is_file():
        value = path.read_text(encoding="utf-8").strip()
        if value:
            return value
    value = factory()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(value + "\n", encoding="utf-8")
    try:
        path.chmod(0o600)
    except OSError:
        pass
    return value


def _ensure_python_version() -> None:
    current = sys.version_info[:3]
    if current == REQUIRED_PYTHON:
        return
    required = ".".join(str(part) for part in REQUIRED_PYTHON)
    found = ".".join(str(part) for part in current)
    raise SystemExit(
        f"Dagflow local debe ejecutarse exactamente con Python {required}; "
        f"este intérprete es Python {found}.\n"
        "Crea la venv con un binario python3.9.12 y vuelve a instalar el paquete."
    )


def _configure_environment(
    home: Path,
    frontend_dist: Path,
    *,
    host: str = "127.0.0.1",
    port: int = 8000,
    private_profile: bool = False,
) -> None:
    data_dir = home / "data"
    workspaces_dir = home / "workspaces"
    logs_dir = home / "logs"
    backups_dir = home / "backups"
    secrets_dir = home / "secrets"
    if private_profile:
        from .windows_local import private_path

        for parts in (
            ("data", "dagflow.db"), ("data", "dagflow.db-wal"), ("data", "dagflow.db-shm"),
            ("workspaces", "etl_cache"), ("logs",), ("backups",), ("secrets", "jwt_secret"),
            ("secrets", "secret_vault_key"), ("runtimes", "sparky"), ("runtimes", "model-scoring"),
        ):
            private_path(home, *parts)
    for path in (data_dir, workspaces_dir, logs_dir, backups_dir, secrets_dir):
        path.mkdir(parents=True, exist_ok=True)

    jwt_secret = _secret_file(secrets_dir / "jwt_secret", lambda: secrets.token_urlsafe(48))
    vault_key = _secret_file(
        secrets_dir / "secret_vault_key",
        lambda: base64.urlsafe_b64encode(os.urandom(32)).decode("ascii"),
    )

    defaults = {
        "DAGFLOW_LOCAL_MODE": "true",
        "AUTH_ENABLED": "false",
        "DAGFLOW_ENABLE_ADMIN_MODULE": "false",
        "SERVE_FRONTEND": "true",
        "FRONTEND_DIST_DIR": str(frontend_dist),
        "DATABASE_URL": f"sqlite:///{data_dir / 'dagflow.db'}",
        "WORKSPACES_DIR": str(workspaces_dir),
        "LOGS_DIR": str(logs_dir),
        "SQLITE_BACKUP_DIR": str(backups_dir),
        "SQLITE_BACKUP_ENABLED": "true",
        "EXECUTION_NODE_CONCURRENCY": "8",
        "API_DOCS_ENABLED": "false",
        "JWT_SECRET": jwt_secret,
        "SECRET_VAULT_KEYS": vault_key,
        "SECRET_VAULT_ALLOW_LEGACY_DECRYPT": "true",
    }
    for key, value in defaults.items():
        os.environ.setdefault(key, value)
    if private_profile:
        os.environ.update({
            **{key: defaults[key] for key in (
                "DATABASE_URL", "WORKSPACES_DIR",
                "LOGS_DIR", "SQLITE_BACKUP_DIR", "JWT_SECRET", "SECRET_VAULT_KEYS",
            )},
            "DAGFLOW_HOME": str(home),
            "DAGFLOW_DESKTOP_DATA_HOME": str(home),
            "DAGFLOW_SPARKY_RUNTIME_ROOT": str(home / "runtimes" / "sparky"),
            "DAGFLOW_MODEL_SCORING_RUNTIME_ROOT": str(home / "runtimes" / "model-scoring"),
        })
    # Keep a user-managed CORS policy intact, but update the launcher-generated
    # localhost policy when the desktop control center restarts on another port.
    origins = os.environ.get("CORS_ORIGINS", "").strip()
    launcher_origins = re.fullmatch(
        r"http://localhost:\d+,http://127\.0\.0\.1:\d+",
        origins,
    )
    if not origins or launcher_origins:
        os.environ["CORS_ORIGINS"] = (
            f"http://localhost:{port},http://127.0.0.1:{port}"
        )
    os.environ["DAGFLOW_HTTP_PORT"] = str(port)
    os.environ["DAGFLOW_HTTP_HOST"] = str(host)


def _http_port(value: str | int) -> int:
    try:
        port = int(str(value).strip())
    except (TypeError, ValueError) as exc:
        raise argparse.ArgumentTypeError("El puerto debe ser un número entre 1 y 65535.") from exc
    if not 1 <= port <= 65535:
        raise argparse.ArgumentTypeError("El puerto debe estar entre 1 y 65535.")
    return port


def _wait_for_http_ready(
    url: str,
    timeout_seconds: float = 45.0,
    *,
    stop_event: threading.Event | None = None,
) -> bool:
    deadline = time.monotonic() + timeout_seconds
    ready_url = f"{url.rstrip('/')}/"
    while time.monotonic() < deadline:
        if stop_event is not None and stop_event.is_set():
            return False
        try:
            with request.urlopen(ready_url, timeout=0.75) as response:
                if 200 <= int(getattr(response, "status", 200)) < 500:
                    return True
        except (OSError, urlerror.URLError):
            pass
        time.sleep(0.25)
    return False


def _local_service_is_listening(url: str) -> bool:
    """Return whether the configured TCP endpoint is already occupied."""

    parsed = urlsplit(url)
    host = parsed.hostname or "127.0.0.1"
    port = parsed.port or 80
    try:
        with socket.create_connection((host, port), timeout=0.35):
            return True
    except OSError:
        return False


def _existing_service_is_dagflow(url: str, timeout_seconds: float = 3.0) -> bool:
    """Identify an already-running Dagflow instead of trusting any HTTP page."""

    deadline = time.monotonic() + max(0.1, timeout_seconds)
    info_url = f"{url.rstrip('/')}/api/system/info"
    while time.monotonic() < deadline:
        try:
            with request.urlopen(info_url, timeout=0.75) as response:
                payload = json.loads(response.read().decode("utf-8"))
                if (
                    isinstance(payload, dict)
                    and str(payload.get("app", "")).strip().casefold() == "dagflow"
                ):
                    return True
        except (OSError, ValueError, urlerror.URLError):
            pass
        time.sleep(0.15)
    return False


def _desktop_restart_command(raw_argv: list[str]) -> list[str]:
    """Return a restart command that works both packaged and from source."""

    if os.environ.get("DAGFLOW_DESKTOP_PACKAGED") == "1":
        return [sys.executable, *raw_argv]
    return [sys.executable, "-m", "dagflow.cli", *raw_argv]


def _argv_with_port(raw_argv: list[str], port: int) -> list[str]:
    """Return launcher arguments with exactly one canonical ``--port``."""

    normalized: list[str] = []
    index = 0
    while index < len(raw_argv):
        argument = raw_argv[index]
        if argument == "--port":
            index += 2
            continue
        if argument.startswith("--port="):
            index += 1
            continue
        normalized.append(argument)
        index += 1
    return [*normalized, "--port", str(_http_port(port))]


def _launch_desktop_replacement(raw_argv: list[str]) -> None:
    subprocess.Popen(  # noqa: S603 - arguments are an internal, parsed command.
        _desktop_restart_command(raw_argv),
        close_fds=True,
    )


def _enable_windows_vt_mode() -> bool:
    global _WINDOWS_VT_ENABLED
    if _WINDOWS_VT_ENABLED is not None:
        return _WINDOWS_VT_ENABLED
    if os.name != "nt":
        _WINDOWS_VT_ENABLED = True
        return True
    try:
        import ctypes

        kernel32 = ctypes.windll.kernel32
        handle = kernel32.GetStdHandle(-11)
        mode = ctypes.c_uint32()
        if handle == -1 or not kernel32.GetConsoleMode(handle, ctypes.byref(mode)):
            _WINDOWS_VT_ENABLED = False
            return False
        _WINDOWS_VT_ENABLED = bool(kernel32.SetConsoleMode(handle, mode.value | 0x0004))
    except Exception:
        _WINDOWS_VT_ENABLED = False
    return _WINDOWS_VT_ENABLED


def _supports_ansi() -> bool:
    if not sys.stdout.isatty() or os.environ.get("NO_COLOR") is not None:
        return False
    if os.environ.get("TERM") == "dumb":
        return False
    return _enable_windows_vt_mode()


def _supports_unicode_blocks() -> bool:
    if os.environ.get("DAGFLOW_ASCII_ONLY") == "1":
        return False
    encoding = (sys.stdout.encoding or "").lower()
    return "utf" in encoding


def _style(value: str, *codes: str) -> str:
    if not _supports_ansi():
        return value
    return "".join(codes) + value + ANSI_RESET


def _visible_len(value: str) -> int:
    return len(ANSI_PATTERN.sub("", value))


def _center_visible(value: str, width: int) -> str:
    visible = _visible_len(value)
    left = max(0, (width - visible) // 2)
    right = max(0, width - visible - left)
    return f"{' ' * left}{value}{' ' * right}"


def _pad_right_visible(value: str, width: int) -> str:
    return value + (" " * max(0, width - _visible_len(value)))


def _style_logo_icon_line(value: str, gold_start: int | None = None) -> str:
    if gold_start is None:
        return _style(value, ANSI_WHITE, ANSI_BOLD)
    return _style(value[:gold_start], ANSI_WHITE, ANSI_BOLD) + _style(value[gold_start:], ANSI_LOGO_GOLD, ANSI_BOLD)


def _dagflow_console_wordmark() -> list[str]:
    """Render one coherent upright wordmark with a conventional lowercase ``a``."""
    return [
        r" ____               __ _",
        "|  _ \\  __ _  __ _ / _| | _____      __",
        "| | | |/ _` |/ _` | |_| |/ _ \\ \\ /\\ / /",
        r"| |_| | (_| | (_| |  _| | (_) \ V  V /",
        r"|____/ \__,_|\__, |_| |_|\___/ \_/\_/",
        r"             |___/",
    ]


def _dagflow_console_mark() -> list[str]:
    unicode_blocks = _supports_unicode_blocks()
    if unicode_blocks:
        raw_icon = [
            ("       ⢀⣄  ⢀⣴⡄", None),
            ("      ⢠⣿⣿⣷⡴⢿⣿⣿⡄", None),
            ("     ⢀⣿⠿⠟⠋ ⣿⣿⣿⠇", None),
            ("   ⣀⡴⠋ ⠤⠖  ⠈⠙⢿⡀          ⣀⣤⣶⡾⠁", 20),
            (" ⠶⣯⣭⣀⣠⣤⣤⣤⣤⣤⣀ ⠈⣷     ⣀⣤⢴⣾⣏⡋⣸⠟", 24),
            ("   ⠉⠉⠉⢉⣽⣿⣿⣿⣿⣷⣴⡏   ⠐⢿⡿⠢⢨⣶⣉⣽⠋", 23),
            ("     ⢰⣿⣿⣿⣿⣿⣿⠟⠁⠙⢦⡀  ⠈⠻⣏⡀⡉⢿⣥⣤", 23),
            ("      ⣿⣿⣿⣿⡿⠁    ⠙⠳⣄ ⣼⣛⣧⡀⣫⠟⠁", 23),
            ("      ⠁⠻⣿⣿⠁⢀⡴⠚⠉⠉⠂ ⠙⣿⠃⠘⢩⡿⠋", 23),
            ("        ⢸⡇ ⣿       ⢹⣔⣴⠋", 20),
            ("        ⡿  ⣙⣦⣀    ⢀⣿⠟⠁", 20),
            ("     ⢰⣿⣭⣥⣤⣿⣥⣤⣤⣤⣤⣤⣤⠟⠁", None),
        ]
        icon = [_style_logo_icon_line(line, gold_start) for line, gold_start in raw_icon]
    else:
        icon = [
            r"       /\_/\       /",
            r"    __/ o o \__   /",
            r" __/     ^     \ / ",
            r"/__  /\___/\  \/  ",
            r"  \_/       \_/   ",
        ]
    word = _dagflow_console_wordmark()
    icon_width = max(_visible_len(line) for line in icon)
    word_width = max(len(line) for line in word)
    logo_width = max(icon_width, word_width)

    def center_block_line(value: str, block_width: int) -> str:
        left = max(0, (logo_width - block_width) // 2)
        return (" " * left) + _pad_right_visible(value, block_width)

    return [
        *[
            center_block_line(line if unicode_blocks else _style(line, ANSI_WHITE, ANSI_BOLD), icon_width)
            for line in icon
        ],
        "",
        *[center_block_line(_style(line.ljust(word_width), ANSI_WHITE, ANSI_BOLD), word_width) for line in word],
    ]


def _print_startup_splash(url: str, *, reload: bool = False) -> None:
    width = shutil.get_terminal_size((100, 24)).columns
    status = "Recargando en modo desarrollo" if reload else "Iniciando espacio de trabajo local"
    mode = "Recarga de desarrollo" if reload else "Motor local"
    inner_width = min(max(width - 4, 44), 78)

    def row(value: str = "", *, center: bool = False) -> str:
        visible = _visible_len(value)
        if center:
            left = max(0, (inner_width - visible) // 2)
            return f"{' ' * left}{value}"
        return value

    print()
    print(_style("-" * inner_width, ANSI_DIM))
    print(row())
    for logo_line in _dagflow_console_mark():
        print(row(logo_line, center=True))
    print(row())
    print(_style("-" * inner_width, ANSI_DIM))
    print(row(_style(status, ANSI_BOLD), center=True))
    print(row(f"{mode} - {_style(url, ANSI_BLUE, ANSI_BOLD)}", center=True))
    print(_style("-" * inner_width, ANSI_DIM))
    print()


def _print_ready(url: str, *, opened_browser: bool) -> None:
    action = "Abriendo navegador" if opened_browser else "Disponible"
    print(f"{_style('[OK]', ANSI_GREEN, ANSI_BOLD)} Dagflow listo - {action} - {_style(url, ANSI_BLUE, ANSI_BOLD)}")


def _print_existing_instance(url: str, *, opened_browser: bool) -> None:
    action = "Abriendo la instancia existente" if opened_browser else "Instancia existente disponible"
    print(
        f"{_style('[OK]', ANSI_GREEN, ANSI_BOLD)} Dagflow ya estaba activo - "
        f"{action} - {_style(url, ANSI_BLUE, ANSI_BOLD)}"
    )


def _print_startup_warning(url: str) -> None:
    print(f"{_style('[!]', ANSI_COPPER, ANSI_BOLD)} Dagflow sigue iniciando - abre {url} en unos segundos.")


def _print_shutdown_requested(url: str) -> None:
    line_width = min(max(shutil.get_terminal_size((100, 24)).columns - 4, 44), 78)
    print()
    print(_style("-" * line_width, ANSI_DIM))
    print(
        f"{_style('[STOP]', ANSI_COPPER, ANSI_BOLD)} "
        f"Ctrl+C recibido - cerrando Dagflow en {_style(url, ANSI_BLUE, ANSI_BOLD)}"
    )
    print(_style("       Apagando motor local y liberando el puerto...", ANSI_DIM))


def _print_shutdown_complete() -> None:
    line_width = min(max(shutil.get_terminal_size((100, 24)).columns - 4, 44), 78)
    print(f"{_style('[OK]', ANSI_GREEN, ANSI_BOLD)} Dagflow terminado correctamente. Vuelve cuando quieras con `dagflow`.")
    print(_style("-" * line_width, ANSI_DIM))
    print()


def _print_shutdown_forced() -> None:
    line_width = min(max(shutil.get_terminal_size((100, 24)).columns - 4, 44), 78)
    print(f"{_style('[!]', ANSI_COPPER, ANSI_BOLD)} Dagflow tardó en cerrar; se solicitó salida forzada del motor local.")
    print(_style("-" * line_width, ANSI_DIM))
    print()


def _signal_names_for_shutdown() -> tuple[str, ...]:
    names = ["SIGINT", "SIGTERM"]
    if os.name == "nt":
        names.append("SIGBREAK")
    return tuple(name for name in names if hasattr(signal, name))


def _request_uvicorn_shutdown(server: object, *, force: bool = False) -> None:
    setattr(server, "should_exit", True)
    if force and hasattr(server, "force_exit"):
        setattr(server, "force_exit", True)


def _wait_for_uvicorn_thread(
    server: object,
    server_thread: threading.Thread,
    url: str,
    *,
    external_shutdown_event: threading.Event | None = None,
) -> None:
    shutdown_event = threading.Event()
    shutdown_count = 0
    shutdown_announced = False
    external_shutdown_started: float | None = None
    previous_handlers: dict[int, object] = {}

    def request_shutdown(force: bool = False) -> None:
        _request_uvicorn_shutdown(server, force=force)
        shutdown_event.set()

    def handle_shutdown_signal(signum: int, _frame: object) -> None:
        nonlocal shutdown_count
        shutdown_count += 1
        request_shutdown(force=shutdown_count > 1)

    for name in _signal_names_for_shutdown():
        signum = getattr(signal, name)
        try:
            previous_handlers[signum] = signal.getsignal(signum)
            signal.signal(signum, handle_shutdown_signal)
        except (OSError, RuntimeError, ValueError):
            previous_handlers.pop(signum, None)

    try:
        while server_thread.is_alive():
            try:
                server_thread.join(timeout=0.25)
            except KeyboardInterrupt:
                shutdown_count += 1
                request_shutdown(force=shutdown_count > 1)

            if shutdown_event.is_set() and not shutdown_announced:
                _print_shutdown_requested(url)
                shutdown_announced = True

            if external_shutdown_event is not None and external_shutdown_event.is_set():
                if external_shutdown_started is None:
                    external_shutdown_started = time.monotonic()
                    _request_uvicorn_shutdown(server)
                elapsed = time.monotonic() - external_shutdown_started
                if elapsed >= 12.0:
                    _request_uvicorn_shutdown(server, force=True)
                if elapsed >= 20.0:
                    _print_shutdown_forced()
                    break

        if shutdown_announced:
            _print_shutdown_complete()
    finally:
        for signum, handler in previous_handlers.items():
            try:
                signal.signal(signum, handler)
            except (OSError, RuntimeError, ValueError):
                pass


def main(argv: list[str] | None = None) -> None:
    _ensure_python_version()
    raw_argv = list(sys.argv[1:] if argv is None else argv)
    if raw_argv and raw_argv[0] == "project":
        from .project_runtime import main as project_main

        project_main(raw_argv[1:])
        return
    parser = argparse.ArgumentParser(
        prog="dagflow",
        description="Abre Dagflow como librería local de Python en localhost.",
    )
    parser.add_argument("--host", default="127.0.0.1", help="Host HTTP. Default: 127.0.0.1")
    parser.add_argument("--port", type=_http_port, default=8000, help="Puerto HTTP. Default: 8000")
    parser.add_argument("--home", default=None, help="Directorio de datos local. Default: ~/.dagflow")
    parser.add_argument("--no-browser", action="store_true", help="No abrir el navegador automáticamente.")
    parser.add_argument("--reload", action="store_true", help="Activar reload de Uvicorn para desarrollo.")
    parser.add_argument("--verbose", action="store_true", help="Mostrar logs técnicos del servidor.")
    parser.add_argument(
        "--diagnose-startup",
        action="store_true",
        help="Validar puerto, loopback, proxy, permisos y seguridad de Windows sin iniciar Dagflow.",
    )
    args = parser.parse_args(raw_argv)

    windows = os.name == "nt"
    if windows:
        from .windows_local import DESKTOP_HOST, windows_data_home

        try:
            home = windows_data_home(args.home or os.environ.get("DAGFLOW_HOME"))
        except ValueError:
            if args.home:
                raise
            home = windows_data_home(None)
            print(f"DAGFLOW_HOME apunta fuera del perfil de Windows. Dagflow usará {home}.")
        if args.host not in {DESKTOP_HOST, "localhost"}:
            parser.error("En Windows, Dagflow de escritorio solo escucha en 127.0.0.1.")
        args.host = DESKTOP_HOST
    else:
        home = Path(args.home).expanduser().resolve() if args.home else _default_home()
    os.environ["DAGFLOW_STARTUP_HOME"] = str(home)
    os.environ["DAGFLOW_HTTP_HOST"] = str(args.host)
    os.environ["DAGFLOW_HTTP_PORT"] = str(args.port)
    try:
        frontend_dist = _frontend_dist_dir()
        frontend_error: BaseException | None = None
        os.environ["DAGFLOW_STARTUP_FRONTEND"] = str(frontend_dist)
    except BaseException as exc:  # noqa: BLE001 - diagnostic mode must report missing assets.
        if not args.diagnose_startup:
            raise
        frontend_dist = None
        frontend_error = exc

    if args.diagnose_startup:
        from .startup_diagnostics import write_startup_diagnostic_report

        report_path = write_startup_diagnostic_report(
            home=home,
            frontend_dist=frontend_dist,
            host=args.host,
            port=args.port,
            error=frontend_error,
        )
        print(f"Diagnóstico de arranque guardado en: {report_path}")
        return

    assert frontend_dist is not None
    with ExitStack() as lifetime:
        _run_local_server(args, raw_argv, home, frontend_dist, lifetime, windows=windows)


def _run_local_server(
    args: argparse.Namespace,
    raw_argv: list[str],
    home: Path,
    frontend_dist: Path,
    lifetime: ExitStack,
    *,
    windows: bool,
) -> None:
    url = f"http://localhost:{args.port}"
    ready_host = "127.0.0.1" if args.host in {"0.0.0.0", "127.0.0.1", "localhost", "::"} else args.host
    ready_url = f"http://{ready_host}:{args.port}"
    browser_url = url
    application = "app.main:app"
    listener = None
    endpoint = None

    if windows:
        from .windows_desktop import dismiss_nuitka_bootstrap_splash
        from .windows_local import DESKTOP_STATE, DesktopEndpoint, WindowsProfileLock, bind_desktop_socket
        from .windows_local import private_path, wait_for_desktop

        profile_lock = WindowsProfileLock(home)
        lifetime.callback(profile_lock.close)
        if not profile_lock.is_primary:
            dismiss_nuitka_bootstrap_splash()
            existing = wait_for_desktop(home)
            if existing is None:
                raise RuntimeError("No se pudo verificar la instancia activa en el perfil de esta cuenta.")
            _print_existing_instance(existing.url, opened_browser=not args.no_browser)
            if not args.no_browser:
                webbrowser.open(existing.browser_url)
            return

        state_path = private_path(home, DESKTOP_STATE)
        state_path.unlink(missing_ok=True)
        listener = lifetime.enter_context(bind_desktop_socket(args.port))
        args.port = listener.getsockname()[1]
        endpoint = DesktopEndpoint(args.port, secrets.token_hex(32))
        endpoint.publish(home)
        lifetime.callback(state_path.unlink, missing_ok=True)
        os.environ["DAGFLOW_DESKTOP_TOKEN"] = endpoint.token
        lifetime.callback(os.environ.pop, "DAGFLOW_DESKTOP_TOKEN", None)
        url = ready_url = endpoint.url
        browser_url = endpoint.browser_url
        application = "dagflow.windows_local:desktop_app"

    _configure_environment(home, frontend_dist, host=args.host, port=args.port, private_profile=windows)

    if not windows and _local_service_is_listening(ready_url):
        if _existing_service_is_dagflow(ready_url):
            _print_existing_instance(url, opened_browser=not args.no_browser)
            if not args.no_browser:
                webbrowser.open(url)
            return
        raise SystemExit(
            f"No se pudo iniciar Dagflow: el puerto {args.port} ya está siendo usado "
            "por otra aplicación. Cierra esa aplicación o ejecuta `dagflow --port OTRO_PUERTO`."
        )

    import uvicorn

    _print_startup_splash(url, reload=args.reload)
    log_level = "info" if args.verbose else "warning"
    access_log = bool(args.verbose) and not windows

    if args.reload and not windows:
        try:
            uvicorn.run(
                "app.main:app",
                host=args.host,
                port=int(args.port),
                reload=True,
                log_level=log_level,
                access_log=access_log,
            )
        except KeyboardInterrupt:
            _print_shutdown_requested(url)
            _print_shutdown_complete()
        return

    development_gate = windows or args.host in {"localhost", "127.0.0.1"}
    if development_gate:
        os.environ["DAGFLOW_DESKTOP_DEVELOPMENT_PASSWORD_GATE"] = "true"
    if development_gate and not windows:
        from .windows_local import DesktopEndpoint

        endpoint = DesktopEndpoint(args.port, secrets.token_hex(32))
        os.environ["DAGFLOW_DESKTOP_TOKEN"] = endpoint.token
        lifetime.callback(os.environ.pop, "DAGFLOW_DESKTOP_TOKEN", None)
        browser_url = endpoint.browser_url.replace(endpoint.url, url, 1)
        application = "dagflow.windows_local:local_desktop_app"

    config = uvicorn.Config(
        application,
        host=args.host,
        port=int(args.port),
        reload=args.reload,
        factory=endpoint is not None,
        log_level=log_level,
        access_log=access_log,
        proxy_headers=not development_gate,
    )
    server = uvicorn.Server(config)
    if args.reload:
        from uvicorn.supervisors import ChangeReload

        ChangeReload(config, target=server.run, sockets=[listener]).run()
        return
    server_errors: list[BaseException] = []
    server_stopped = threading.Event()
    restart_requested = threading.Event()
    desktop_exit_requested = threading.Event()
    restart_port: int | None = None
    tray = None

    def run_server() -> None:
        try:
            if listener is None:
                server.run()
            else:
                server.run(sockets=[listener])
        except BaseException as exc:  # noqa: BLE001 - re-raised on the main thread.
            server_errors.append(exc)
        finally:
            server_stopped.set()

    server_thread = threading.Thread(target=run_server, name="dagflow-uvicorn", daemon=True)

    def request_desktop_exit(restart: bool) -> None:
        if restart:
            restart_requested.set()
        desktop_exit_requested.set()
        _request_uvicorn_shutdown(server)

        # Uvicorn normally closes almost immediately. This bounded watchdog
        # prevents a stuck worker from leaving a console-less process behind.
        def force_shutdown_if_needed() -> None:
            if not server_stopped.wait(12.0):
                _request_uvicorn_shutdown(server, force=True)

        threading.Thread(
            target=force_shutdown_if_needed,
            name="dagflow-shutdown-watchdog",
            daemon=True,
        ).start()

    def request_desktop_port_change(next_port: int) -> str | None:
        nonlocal restart_port
        next_port = _http_port(next_port)
        if next_port == args.port:
            return None
        next_url = f"http://127.0.0.1:{next_port}"
        if _local_service_is_listening(next_url):
            return f"El puerto {next_port} ya está ocupado. Elige otro puerto."
        restart_port = next_port
        request_desktop_exit(True)
        return None

    try:
        if windows:
            from .windows_desktop import WindowsTray

            tray = WindowsTray(
                on_open=lambda: webbrowser.open(browser_url),
                on_exit=request_desktop_exit,
                on_change_port=request_desktop_port_change,
                port=args.port,
                splash_image=Path(__file__).resolve().parent / "static" / "dagflow-splash.bmp",
            )
            tray.start()
            tray.update_status(
                "Iniciando el motor local",
                "Preparando servicios, configuración y base de datos…",
            )
        server_thread.start()

        if tray is not None:
            tray.update_status(
                "Comprobando servicios",
                f"Esperando respuesta segura en {ready_url}…",
            )
        ready = (
            wait_for_desktop(home, stop_event=server_stopped) is not None
            if windows else _wait_for_http_ready(ready_url, stop_event=server_stopped)
        )
        if ready:
            _print_ready(url, opened_browser=not args.no_browser)
            if tray is not None:
                tray.update_status("Abriendo Dagflow", "El motor local ya está disponible…")
            if not args.no_browser:
                webbrowser.open(browser_url)
            if tray is not None:
                tray.mark_ready()
        elif server_errors:
            if tray is not None:
                tray.show_error("El motor local devolvió un error durante el arranque.")
            raise RuntimeError("El motor local de Dagflow no pudo iniciar.") from server_errors[0]
        elif server_stopped.is_set():
            if tray is not None:
                tray.show_error("El motor local se detuvo antes de quedar disponible.")
            raise RuntimeError("El motor local de Dagflow se detuvo durante el arranque.")
        else:
            _print_startup_warning(url)
            if tray is not None:
                tray.show_error(f"No fue posible confirmar el servicio en {ready_url}.")
        _wait_for_uvicorn_thread(
            server,
            server_thread,
            url,
            external_shutdown_event=desktop_exit_requested,
        )
        if server_errors and not desktop_exit_requested.is_set():
            if tray is not None:
                tray.show_error("Dagflow se detuvo inesperadamente.")
            raise RuntimeError("El motor local de Dagflow terminó inesperadamente.") from server_errors[0]
    except KeyboardInterrupt:
        _print_shutdown_requested(url)
        _request_uvicorn_shutdown(server, force=True)
        server_thread.join(timeout=10)
        if server_thread.is_alive():
            _print_shutdown_forced()
        else:
            _print_shutdown_complete()
    finally:
        if tray is not None and (desktop_exit_requested.is_set() or server_thread.is_alive()):
            tray.update_status("Cerrando Dagflow", "Finalizando servicios locales…")
        if server_thread.is_alive():
            _request_uvicorn_shutdown(server)
            server_thread.join(timeout=12)
        if server_thread.is_alive():
            _request_uvicorn_shutdown(server, force=True)
            server_thread.join(timeout=5)
        if tray is not None:
            tray.stop()

    if restart_requested.is_set():
        restart_argv = (
            _argv_with_port(raw_argv, restart_port)
            if restart_port is not None
            else raw_argv
        )
        lifetime.close()
        _launch_desktop_replacement(restart_argv)


if __name__ == "__main__":
    main()
