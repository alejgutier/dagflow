"""Storage and HTTP access for a Windows user's local Dagflow instance."""
from __future__ import annotations

import ctypes
from dataclasses import dataclass, field
import errno
import hmac
from http.client import HTTPConnection, HTTPException
import json
import os
from pathlib import Path
import re
import secrets
import socket
import tempfile
import time
from uuid import UUID


DESKTOP_HOST = "127.0.0.1"
DESKTOP_STATE = "desktop-instance.json"
_TOKEN = re.compile(r"[0-9a-f]{64}")
_STREAM_PATH = re.compile(r"/api/(?:executions/[0-9]+/stream|workflows/[0-9]+/presence/graph-stream)")


def windows_profile() -> Path:
    """Resolve FOLDERID_Profile from the current Windows token."""
    shell32 = ctypes.WinDLL("shell32")
    ole32 = ctypes.WinDLL("ole32")
    folder_id = (ctypes.c_ubyte * 16).from_buffer_copy(
        UUID("5e6c858f-0e22-4760-9afe-ea3317b67173").bytes_le
    )
    path = ctypes.c_wchar_p()
    get_folder = shell32.SHGetKnownFolderPath
    get_folder.argtypes = (ctypes.c_void_p, ctypes.c_uint32, ctypes.c_void_p, ctypes.POINTER(ctypes.c_wchar_p))
    get_folder.restype = ctypes.c_long
    ole32.CoTaskMemFree.argtypes = (ctypes.c_void_p,)
    ole32.CoTaskMemFree.restype = None
    try:
        if get_folder(ctypes.byref(folder_id), 0, None, ctypes.byref(path)) != 0 or not path.value:
            raise RuntimeError("Windows no pudo identificar el perfil de la cuenta que ejecuta Dagflow.")
        return Path(path.value).resolve()
    finally:
        ole32.CoTaskMemFree(path)


def windows_data_home(configured_home: str | None) -> Path:
    profile = windows_profile()
    home = (Path(configured_home).expanduser() if configured_home else profile / ".dagflow").resolve()
    if home == profile or not home.is_relative_to(profile):
        raise ValueError("El directorio de Dagflow debe estar dentro del perfil de la cuenta de Windows actual.")
    return home


def private_path(home: Path, *parts: str) -> Path:
    path = home.joinpath(*parts)
    if not path.resolve().is_relative_to(home):
        raise ValueError(f"La ruta de Dagflow {path} sale del directorio privado de esta cuenta.")
    return path


class WindowsProfileLock:
    """Serialize use of one data directory across Windows sessions."""

    def __init__(self, home: Path) -> None:
        import msvcrt

        path = private_path(home, ".desktop.lock")
        path.parent.mkdir(parents=True, exist_ok=True)
        self._file = path.open("a+b")
        try:
            self._file.seek(0)
            msvcrt.locking(self._file.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError as exc:
            self._file.close()
            if exc.errno not in {errno.EACCES, errno.EAGAIN}:
                raise
            self.is_primary = False
        else:
            self.is_primary = True

    def close(self) -> None:
        self._file.close()


def bind_desktop_socket(preferred_port: int) -> socket.socket:
    listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            listener.bind((DESKTOP_HOST, preferred_port))
        except OSError as exc:
            if exc.winerror not in {10013, 10048}:
                raise
            listener.bind((DESKTOP_HOST, 0))
        return listener
    except BaseException:
        listener.close()
        raise


def _proof(token: str, context: str) -> str:
    return hmac.digest(bytes.fromhex(token), context.encode("ascii"), "sha256").hex()


@dataclass(frozen=True)
class DesktopEndpoint:
    port: int
    token: str = field(repr=False)

    @property
    def url(self) -> str:
        return f"http://{DESKTOP_HOST}:{self.port}"

    @property
    def stream_token(self) -> str:
        return _proof(self.token, "stream")

    @property
    def browser_url(self) -> str:
        return f"{self.url}/#dagflow-desktop={self.token}.{self.stream_token}"

    def publish(self, home: Path) -> None:
        destination = private_path(home, DESKTOP_STATE)
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=home, delete=False) as stream:
            temporary = Path(stream.name)
            try:
                json.dump({"port": self.port, "token": self.token}, stream)
                stream.close()
                temporary.replace(destination)
            finally:
                temporary.unlink(missing_ok=True)

    @classmethod
    def read(cls, home: Path) -> DesktopEndpoint:
        metadata = json.loads(private_path(home, DESKTOP_STATE).read_text(encoding="utf-8"))
        port, token = metadata["port"], metadata["token"]
        if type(port) is not int or not 1 <= port <= 65535 or not _TOKEN.fullmatch(token):
            raise ValueError("El registro de la instancia de Dagflow es inválido.")
        return cls(port, token)

    def is_ready(self) -> bool:
        challenge = secrets.token_hex(32)
        conn = HTTPConnection(DESKTOP_HOST, self.port, timeout=0.75)
        try:
            conn.request("GET", "/__dagflow_desktop_ready", headers={"X-Dagflow-Challenge": challenge})
            with conn.getresponse() as response:
                return response.status == 200 and hmac.compare_digest(
                    response.read(65), _proof(self.token, f"ready:{challenge}").encode("ascii")
                )
        except (OSError, HTTPException):
            return False
        finally:
            conn.close()


def wait_for_desktop(home: Path, timeout: float = 45.0, *, stop_event=None) -> DesktopEndpoint | None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if stop_event is not None and stop_event.is_set():
            break
        try:
            endpoint = DesktopEndpoint.read(home)
            if endpoint.is_ready():
                return endpoint
        except (OSError, KeyError, ValueError, TypeError):
            pass
        time.sleep(0.25)
    return None


def protect_desktop_app(app, endpoint: DesktopEndpoint, *, optional: bool = False):
    """Prove desktop launch, with mandatory access protection on Windows."""
    from starlette.datastructures import Headers, QueryParams
    from starlette.responses import JSONResponse, PlainTextResponse

    expected_host = f"{DESKTOP_HOST}:{endpoint.port}"
    api_token = endpoint.token.encode("ascii")
    stream_token = endpoint.stream_token.encode("ascii")
    private_headers = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}

    async def protected(scope, receive, send):
        if scope["type"] == "lifespan":
            await app(scope, receive, send)
            return
        if scope["type"] == "websocket":
            if optional:
                await app(scope, receive, send)
            else:
                await send({"type": "websocket.close", "code": 1008})
            return
        headers = Headers(scope=scope)
        path = scope["path"]
        method = scope["method"]
        origin = headers.get("origin")
        if optional and path != "/__dagflow_desktop_ready":
            host = headers.get("host")
            if (host in (expected_host, f"localhost:{endpoint.port}") and origin in (None, f"http://{host}")
                    and hmac.compare_digest(headers.get("x-dagflow-desktop", "").encode("latin-1"), api_token)):
                scope = {**scope, "state": {**scope.get("state", {}), "desktop_authenticated": True}}
            await app(scope, receive, send)
            return
        if headers.get("host") != expected_host or (origin is not None and origin != endpoint.url):
            response = JSONResponse({"detail": "Origen no autorizado."}, 403, headers=private_headers)
        elif path == "/__dagflow_desktop_ready" and method == "GET":
            challenge = headers.get("x-dagflow-challenge", "")
            if _TOKEN.fullmatch(challenge):
                response = PlainTextResponse(_proof(endpoint.token, f"ready:{challenge}"), headers=private_headers)
            else:
                response = PlainTextResponse("", 400, headers=private_headers)
        elif path == "/api" or path.startswith(("/api/", "/__dagflow_network_check", "/docs", "/redoc", "/openapi.json")):
            authenticated = hmac.compare_digest(headers.get("x-dagflow-desktop", "").encode("latin-1"), api_token)
            if not authenticated and method == "GET" and _STREAM_PATH.fullmatch(path):
                query = QueryParams(scope["query_string"].decode("latin-1"))
                authenticated = hmac.compare_digest(query.get("desktop_stream", "").encode("utf-8"), stream_token)
                if authenticated:
                    query_without_token = QueryParams([(k, v) for k, v in query.multi_items() if k != "desktop_stream"])
                    scope = {**scope, "query_string": str(query_without_token).encode("ascii")}
            if authenticated:
                scope = {**scope, "state": {**scope.get("state", {}), "desktop_authenticated": True}}
                await app(scope, receive, send)
                return
            response = JSONResponse(
                {"detail": "Abre Dagflow desde la aplicación de escritorio para acceder a esta instancia."},
                403,
                headers=private_headers,
            )
        else:
            await app(scope, receive, send)
            return
        await response(scope, receive, send)

    return protected


def _desktop_application(*, optional: bool):
    endpoint = DesktopEndpoint(int(os.environ["DAGFLOW_HTTP_PORT"]), os.environ.pop("DAGFLOW_DESKTOP_TOKEN"))

    from app.main import app

    return protect_desktop_app(app, endpoint, optional=optional)


def desktop_app():
    return _desktop_application(optional=False)


def local_desktop_app():
    return _desktop_application(optional=True)
