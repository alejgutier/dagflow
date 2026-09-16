"""Small Cloudera AI / CML API client.

Modern Cloudera AI/CML API v2 is called with the same authentication style
documented by Cloudera and curl examples: ``authorization: Bearer <API_KEY>``.
The configured host must be the base workbench URL; callers should not append
``/api/v2`` to it. Legacy v1 Start Job support remains REST-based because that
endpoint is a different API surface.
"""
from __future__ import annotations

import json
import base64
import importlib
import os
import subprocess
import sys
import uuid
from dataclasses import dataclass
from typing import Any, Optional
from urllib import error as urlerror
from urllib import parse, request

from ..engine.external_python import is_packaged_desktop_runtime


@dataclass(frozen=True)
class CmlProject:
    id: str
    name: str


@dataclass(frozen=True)
class CmlJob:
    id: str
    name: str
    project_id: str
    project_name: str
    script: Optional[str] = None
    status: Optional[str] = None


@dataclass(frozen=True)
class CmlProjectFile:
    path: str
    content: str
    encoding: str = "utf-8"


@dataclass(frozen=True)
class CmlLegacyJobRef:
    host: str
    owner: str
    project_name: str
    job_id: str
    start_url: str


class CmlAuthError(RuntimeError):
    """Raised when Cloudera AI/CML rejects the configured API key."""


def normalize_cml_host(raw_host: object) -> str:
    host = str(raw_host or "").strip().rstrip("/")
    if not host:
        raise RuntimeError("CML host is required")
    if not host.startswith(("http://", "https://")):
        host = "https://" + host
    if host.endswith("/api/v2"):
        host = host[: -len("/api/v2")]
    if host.endswith("/api/v1"):
        host = host[: -len("/api/v1")]
    return host


def normalize_cml_api_key(raw_api_key: object) -> str:
    api_key = str(raw_api_key or "").strip().strip('"').strip("'").strip()
    api_key = api_key.replace("\ufeff", "").replace("\u200b", "").replace("\u200c", "").replace("\u200d", "")
    lowered = api_key.lower()
    for prefix in ("authorization:", "x-api-key:", "api-key:", "apikey:"):
        if lowered.startswith(prefix):
            api_key = api_key.split(":", 1)[1].strip()
            lowered = api_key.lower()
            break
    if lowered.startswith("authorization:"):
        api_key = api_key.split(":", 1)[1].strip()
        lowered = api_key.lower()
    for prefix in ("bearer ", "apikey ", "api key "):
        if lowered.startswith(prefix):
            api_key = api_key[len(prefix) :].strip()
            lowered = api_key.lower()
            break
    api_key = api_key.strip().strip('"').strip("'").strip()
    if not api_key:
        raise RuntimeError("CML API key is required")
    return api_key


def _cmlapi_unavailable_error() -> RuntimeError:
    sdk_url = os.getenv("DAGFLOW_CMLAPI_SDK_URL", "https://<dominio-cml>/api/v2/python.tar.gz").strip()
    return RuntimeError(
        "No se pudo importar la librería cmlapi. Para usar Run CDP Job con la "
        "API moderna instala el SDK oficial desde tu workbench de Cloudera AI/CML: "
        f"python -m pip install {sdk_url}. "
        "La URL configurada en Dagflow debe ser el dominio base, sin /api/v2."
    )


def _cmlapi_sdk_url(cml_host: str) -> str:
    override = os.getenv("DAGFLOW_CMLAPI_SDK_URL", "").strip()
    if override:
        return override
    host = normalize_cml_host(cml_host)
    return f"{host}/api/v2/python.tar.gz"


def _install_cmlapi_from_workbench(cml_host: str) -> None:
    """Install the official cmlapi SDK exposed by the target workbench.

    Cloudera ships the Python API client from the workbench itself, usually at
    ``https://<workbench>/api/v2/python.tar.gz``. Keeping it out of
    requirements.txt prevents base installation from failing on networks where
    this package is not published or proxied through PyPI.
    """
    if str(os.getenv("DAGFLOW_CMLAPI_AUTO_INSTALL", "1")).strip().lower() in {
        "0",
        "false",
        "no",
        "off",
    }:
        raise _cmlapi_unavailable_error()

    if is_packaged_desktop_runtime():
        raise RuntimeError(
            "Dagflow.exe no puede instalar cmlapi dentro de su runtime compilado. "
            "Usa la integración REST de CML o genera el ejecutable con el SDK cmlapi "
            "corporativo ya instalado en el entorno de build."
        )

    sdk_url = _cmlapi_sdk_url(cml_host)
    cmd = [
        sys.executable,
        "-m",
        "pip",
        "install",
        "--disable-pip-version-check",
        "--upgrade",
        "--quiet",
        sdk_url,
    ]
    result = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if result.returncode != 0:
        detail = (result.stderr or result.stdout or "").strip()
        raise RuntimeError(
            "No se pudo instalar cmlapi automáticamente desde el workbench. "
            f"Ejecuta manualmente: {sys.executable} -m pip install --upgrade {sdk_url}. "
            f"Detalle: {detail or 'pip finalizó con error sin detalle.'}"
        )
    importlib.invalidate_caches()


def _manual_bearer_cmlapi_client(cmlapi: Any, host: str, key: str) -> Any:
    """Create a cmlapi client with an explicit documented Bearer header."""
    configuration_factory = getattr(cmlapi, "Configuration", None)
    api_client_factory = getattr(cmlapi, "ApiClient", None)
    if configuration_factory is None or api_client_factory is None:
        raise TypeError("cmlapi does not expose Configuration/ApiClient")

    configuration = configuration_factory()
    configuration.host = host
    api_client = api_client_factory(configuration)
    set_default_header = getattr(api_client, "set_default_header", None)
    if callable(set_default_header):
        set_default_header("authorization", f"Bearer {key}")
    else:
        default_headers = getattr(api_client, "default_headers", None)
        if isinstance(default_headers, dict):
            default_headers["authorization"] = f"Bearer {key}"

    for api_name in ("CMLServiceApi", "ApiApi", "DefaultApi"):
        api_factory = getattr(cmlapi, api_name, None)
        if api_factory is not None:
            try:
                return api_factory(api_client)
            except TypeError:
                continue
    raise TypeError("cmlapi does not expose a compatible API client class")


def _cmlapi_client(cml_host: str, api_key: str):
    try:
        import cmlapi  # type: ignore
    except ImportError as exc:
        try:
            _install_cmlapi_from_workbench(cml_host)
            import cmlapi  # type: ignore
        except Exception as install_exc:
            raise RuntimeError(str(install_exc)) from exc

    host = normalize_cml_host(cml_host)
    key = normalize_cml_api_key(api_key)
    try:
        return cmlapi.default_client(url=host + "/", cml_api_key=key)
    except TypeError:
        try:
            return cmlapi.default_client(url=host, cml_api_key=key)
        except TypeError:
            return _manual_bearer_cmlapi_client(cmlapi, host, key)
    except Exception as exc:
        try:
            return _manual_bearer_cmlapi_client(cmlapi, host, key)
        except Exception:
            raise RuntimeError(f"No se pudo crear cliente cmlapi para {host}: {exc}") from exc


def _call_cml(method: Any, *args: Any, **kwargs: Any) -> Any:
    """Call cmlapi while tolerating minor SDK naming differences."""
    attempts: list[tuple[tuple[Any, ...], dict[str, Any]]] = [(args, kwargs)]
    translated = dict(kwargs)
    translations = {
        "page_token": "pageToken",
        "page_size": "pageSize",
        "search_filter": "searchFilter",
    }
    for snake, camel in translations.items():
        if snake in translated:
            translated[camel] = translated.pop(snake)
    if translated != kwargs:
        attempts.append((args, translated))

    last_exc: Optional[Exception] = None
    for call_args, call_kwargs in attempts:
        try:
            return method(*call_args, **call_kwargs)
        except TypeError as exc:
            last_exc = exc
            continue
        except Exception as exc:
            if _looks_like_cml_auth_error(exc):
                _raise_cml_auth_error(401, str(exc), ["cmlapi SDK"])
            raise RuntimeError(f"CDP/CML API request failed: {exc}") from exc
    raise RuntimeError(f"CDP/CML API method signature was not accepted: {last_exc}")


def _get_value(obj: Any, *names: str) -> Any:
    if obj is None:
        return None
    for name in names:
        if isinstance(obj, dict) and name in obj:
            return obj.get(name)
        if hasattr(obj, name):
            return getattr(obj, name)
    return None


def _items_from_response(response: Any, *names: str) -> list[Any]:
    if response is None:
        return []
    if isinstance(response, list):
        return response
    for name in names:
        value = _get_value(response, name)
        if isinstance(value, list):
            return value
    if isinstance(response, dict):
        for alias in ("items", "results", "result", "data", "resources"):
            value = response.get(alias)
            if isinstance(value, list):
                return value
    return []


def _next_page_token(response: Any) -> str:
    value = _get_value(response, "next_page_token", "nextPageToken")
    return str(value or "")


def _object_id(obj: Any, *extra_names: str) -> str:
    names = (
        *extra_names,
        "id",
        "identifier",
        "uuid",
        "crn",
        "project_id",
        "projectId",
        "job_id",
        "jobId",
        "run_id",
        "runId",
        "job_run_id",
        "jobRunId",
    )
    for name in names:
        value = _get_value(obj, name)
        if value:
            return str(value)
    return ""


def _object_name(obj: Any, fallback: str) -> str:
    for name in ("name", "title", "display_name", "displayName", "project_name", "job_name"):
        value = _get_value(obj, name)
        if value:
            return str(value)
    return fallback


def _object_status(obj: Any) -> str:
    for name in ("status", "state", "lifecycle_stage", "lifecycleStage"):
        value = _get_value(obj, name)
        if value:
            return str(value).lower()
    return ""


def _assign_request_value(target: Any, snake_name: str, camel_name: str, value: Any) -> None:
    if value is None or value == "" or value == {} or value == []:
        return
    if isinstance(target, dict):
        target[snake_name] = value
        return
    for name in (snake_name, camel_name):
        try:
            setattr(target, name, value)
            return
        except Exception:
            continue


def _new_create_job_run_request(
    *,
    arguments: Optional[str] = None,
    environment: Optional[dict[str, Any]] = None,
) -> Any:
    try:
        import cmlapi  # type: ignore
    except ImportError as exc:
        raise _cmlapi_unavailable_error() from exc
    factory_names = (
        "CreateJobRunRequest",
        "CreateJobRunRequestBody",
        "CreateJobRun",
    )
    for name in factory_names:
        factory = getattr(cmlapi, name, None)
        if factory is not None:
            try:
                body = factory()
                _assign_request_value(body, "arguments", "arguments", arguments)
                _assign_request_value(body, "environment", "environment", environment)
                return body
            except Exception:
                continue
    body: dict[str, Any] = {}
    if arguments:
        body["arguments"] = arguments
    if environment:
        body["environment"] = environment
    return body


def _to_plain(value: Any) -> Any:
    """Convert cmlapi generated models into regular Python dict/list values."""
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, dict):
        return {str(key): _to_plain(item) for key, item in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_to_plain(item) for item in value]
    to_dict = getattr(value, "to_dict", None)
    if callable(to_dict):
        try:
            return _to_plain(to_dict())
        except Exception:
            pass
    swagger_types = getattr(value, "swagger_types", None)
    if isinstance(swagger_types, dict):
        return {
            name: _to_plain(getattr(value, name, None))
            for name in swagger_types
            if not name.startswith("_")
        }
    if hasattr(value, "__dict__"):
        return {
            name: _to_plain(item)
            for name, item in vars(value).items()
            if not name.startswith("_")
        }
    return str(value)


def _sdk_method(client: Any, *names: str) -> Any:
    for name in names:
        method = getattr(client, name, None)
        if callable(method):
            return method
    raise RuntimeError(
        "La librería cmlapi instalada no expone el método esperado: "
        + ", ".join(names)
        + ". Actualiza cmlapi en el entorno Python de Dagflow."
    )


def _run_sdk_attempts(label: str, attempts: list[tuple[tuple[Any, ...], dict[str, Any]]], method: Any) -> Any:
    last_type_error: Optional[TypeError] = None
    for args, kwargs in attempts:
        try:
            return _call_cml(method, *args, **kwargs)
        except RuntimeError as exc:
            cause = exc.__cause__
            if isinstance(cause, TypeError):
                last_type_error = cause
                continue
            if "method signature was not accepted" in str(exc).lower():
                continue
            raise
        except TypeError as exc:
            last_type_error = exc
            continue
    if last_type_error:
        raise RuntimeError(f"cmlapi no aceptó la firma para {label}: {last_type_error}")
    raise RuntimeError(f"No se pudo ejecutar {label} con cmlapi")


def _json_request_once(
    url: str,
    *,
    method: str,
    headers: dict[str, str],
    data: Optional[bytes],
    timeout: int,
) -> dict:
    req = request.Request(url, data=data, headers=headers, method=method)
    with request.urlopen(req, timeout=timeout) as response:
        raw = response.read()
        if not raw:
            return {}
        return json.loads(raw.decode("utf-8"))


def _is_auth_key_error(code: int, raw: str) -> bool:
    return code in {401, 403} or _looks_like_cml_auth_error(raw)


def _looks_like_cml_auth_error(raw: object) -> bool:
    raw_lower = str(raw or "").lower()
    return (
        "api key not found" in raw_lower
        or "malformed api key" in raw_lower
        or "invalid api key" in raw_lower
        or "unauthorized" in raw_lower
        or "forbidden" in raw_lower
    )


def _raise_cml_auth_error(code: int, raw: str, tried: list[str]) -> None:
    tried_text = ", ".join(tried) or "Authorization: Bearer <token>"
    raw_lower = raw.lower()
    if "malformed api key" in raw_lower:
        detail = "la API key llegó con formato inválido"
    elif "api key not found" in raw_lower:
        detail = "Cloudera respondió 'api key not found'"
    else:
        detail = f"Cloudera rechazó la autenticación con HTTP {code}"
    raise CmlAuthError(
        f"HTTP {code} from CDP/CML API: {detail}. "
        "Dagflow envía la credencial con el header oficial authorization: Bearer <token>. "
        "En Secrets Vault puedes guardar el token limpio o 'Bearer <token>'; Dagflow lo normaliza. "
        "Valida que el secreto seleccionado sea la API Key moderna del mismo workbench CML, "
        "no la Legacy API Key, no una Model API Key y no una key de otro entorno. "
        f"Formato(s) probado(s): {tried_text}."
    )


def _raise_v2_error(code: int, raw: str, tried: list[str]) -> None:
    raw_lower = raw.lower()
    if "api key not found" in raw_lower:
        _raise_cml_auth_error(code, raw, tried)
    if "malformed api key" in raw_lower:
        _raise_cml_auth_error(code, raw, tried)
    if code in {401, 403}:
        _raise_cml_auth_error(code, raw, tried)
    raise RuntimeError(f"HTTP {code} from CDP/CML API: {raw[:1000]}")


def _sanitize_error(exc: BaseException) -> str:
    text = str(exc).strip()
    if not text:
        return exc.__class__.__name__
    return text[:1200]


def _v2_url(cml_host: str, path: str, query: Optional[dict[str, object]] = None) -> str:
    host = normalize_cml_host(cml_host)
    clean_path = path if path.startswith("/") else f"/{path}"
    url = f"{host}/api/v2{clean_path}"
    if query:
        filtered = {
            key: value
            for key, value in query.items()
            if value is not None and str(value) != ""
        }
        if filtered:
            url += "?" + parse.urlencode(filtered, doseq=True)
    return url


def normalize_project_file_path(raw_path: object) -> str:
    """Normalize a CML project file path relative to /home/cdsw."""
    path = str(raw_path or "").strip().replace("\\", "/").replace("\x00", "")
    if path.startswith("/home/cdsw/"):
        path = path[len("/home/cdsw/") :]
    elif path == "/home/cdsw":
        path = ""
    path = path.lstrip("/")
    parts = [part for part in path.split("/") if part and part != "."]
    if not parts:
        raise RuntimeError("La ruta del archivo del proyecto CML es obligatoria.")
    if any(part == ".." for part in parts):
        raise RuntimeError("La ruta del archivo del proyecto CML no puede contener '..'.")
    return "/".join(parts)


def api_json_request(
    url: str,
    *,
    method: str,
    api_key: str,
    body: Optional[dict] = None,
    timeout: int = 60,
) -> dict:
    data = None
    normalized_api_key = normalize_cml_api_key(api_key)
    if body is not None:
        data = json.dumps(body).encode("utf-8")

    auth_attempts = [
        ("authorization: Bearer <token>", {"authorization": f"Bearer {normalized_api_key}"}),
    ]
    tried: list[str] = []
    last_error: Optional[tuple[int, str]] = None
    for label, auth_headers in auth_attempts:
        headers = {"Accept": "application/json", **auth_headers}
        if body is not None:
            headers["Content-Type"] = "application/json"
        try:
            return _json_request_once(url, method=method, headers=headers, data=data, timeout=timeout)
        except urlerror.HTTPError as exc:
            raw = exc.read().decode("utf-8", errors="replace")
            tried.append(label)
            if _is_auth_key_error(exc.code, raw):
                last_error = (exc.code, raw)
                continue
            raise RuntimeError(f"HTTP {exc.code} from CDP/CML API: {raw[:1000]}")
        except urlerror.URLError as exc:
            raise RuntimeError(f"CDP/CML API request failed: {exc}")
    if last_error:
        _raise_v2_error(last_error[0], last_error[1], tried)
    raise RuntimeError("CDP/CML API request failed before receiving a response")


def api_bytes_request(
    url: str,
    *,
    method: str,
    api_key: str,
    body: Optional[dict] = None,
    timeout: int = 60,
) -> bytes:
    data = json.dumps(body or {}).encode("utf-8") if body is not None else None
    normalized_api_key = normalize_cml_api_key(api_key)
    headers = {
        "Accept": "application/octet-stream, text/plain, */*",
        "authorization": f"Bearer {normalized_api_key}",
    }
    if body is not None:
        headers["Content-Type"] = "application/json"
    req = request.Request(url, data=data, headers=headers, method=method)
    try:
        with request.urlopen(req, timeout=timeout) as response:
            return response.read()
    except urlerror.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        if _is_auth_key_error(exc.code, raw):
            _raise_v2_error(exc.code, raw, ["authorization: Bearer <token>"])
        raise RuntimeError(f"HTTP {exc.code} from CDP/CML API: {raw[:1000]}")
    except urlerror.URLError as exc:
        raise RuntimeError(f"CDP/CML API request failed: {exc}")


def _multipart_payload(
    *,
    fields: dict[str, object],
    file_field: str,
    filename: str,
    content: str,
    content_type: str = "text/x-python",
) -> tuple[bytes, str]:
    boundary = f"----DagflowCmlBoundary{uuid.uuid4().hex}"
    chunks: list[bytes] = []
    for name, value in fields.items():
        chunks.append(f"--{boundary}\r\n".encode("utf-8"))
        chunks.append(
            f'Content-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode(
                "utf-8",
            ),
        )
    chunks.append(f"--{boundary}\r\n".encode("utf-8"))
    chunks.append(
        (
            f'Content-Disposition: form-data; name="{file_field}"; filename="{filename}"\r\n'
            f"Content-Type: {content_type}; charset=utf-8\r\n\r\n"
        ).encode("utf-8"),
    )
    chunks.append(content.encode("utf-8"))
    chunks.append(b"\r\n")
    chunks.append(f"--{boundary}--\r\n".encode("utf-8"))
    return b"".join(chunks), boundary


def api_multipart_request(
    url: str,
    *,
    method: str,
    api_key: str,
    fields: dict[str, object],
    file_field: str,
    filename: str,
    content: str,
    timeout: int = 60,
) -> dict:
    payload, boundary = _multipart_payload(
        fields=fields,
        file_field=file_field,
        filename=filename,
        content=content,
    )
    normalized_api_key = normalize_cml_api_key(api_key)
    headers = {
        "Accept": "application/json",
        "Content-Type": f"multipart/form-data; boundary={boundary}",
        "authorization": f"Bearer {normalized_api_key}",
    }
    req = request.Request(url, data=payload, headers=headers, method=method)
    try:
        with request.urlopen(req, timeout=timeout) as response:
            return _json_or_text(response.read())
    except urlerror.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        if _is_auth_key_error(exc.code, raw):
            _raise_v2_error(exc.code, raw, ["authorization: Bearer <token>"])
        raise RuntimeError(f"HTTP {exc.code} from CDP/CML API: {raw[:1000]}")
    except urlerror.URLError as exc:
        raise RuntimeError(f"CDP/CML API request failed: {exc}")


def _json_or_text(raw: bytes) -> dict:
    if not raw:
        return {}
    text = raw.decode("utf-8", errors="replace")
    if not text.strip():
        return {}
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        return {"raw": text}


def legacy_api_json_request(
    url: str,
    *,
    method: str,
    api_key: str,
    body: Optional[dict] = None,
    timeout: int = 60,
) -> dict:
    data = json.dumps(body or {}).encode("utf-8") if body is not None else None
    legacy_key = normalize_cml_api_key(api_key)
    basic_token = base64.b64encode(f"{legacy_key}:".encode("utf-8")).decode("ascii")
    auth_attempts = [
        ("Basic legacy", {"Authorization": f"Basic {basic_token}"}),
        ("Bearer legacy", {"Authorization": f"Bearer {legacy_key}"}),
        ("X-API-Key legacy", {"X-API-Key": legacy_key}),
    ]
    tried: list[str] = []
    last_error: Optional[tuple[int, str]] = None
    for label, auth_headers in auth_attempts:
        headers = {"Accept": "application/json", **auth_headers}
        if body is not None:
            headers["Content-Type"] = "application/json"
        req = request.Request(url, data=data, headers=headers, method=method)
        try:
            with request.urlopen(req, timeout=timeout) as response:
                return _json_or_text(response.read())
        except urlerror.HTTPError as exc:
            raw = exc.read().decode("utf-8", errors="replace")
            tried.append(label)
            if _is_auth_key_error(exc.code, raw):
                last_error = (exc.code, raw)
                continue
            raise RuntimeError(f"HTTP {exc.code} from CDP/CML legacy API: {raw[:1000]}")
        except urlerror.URLError as exc:
            raise RuntimeError(f"CDP/CML legacy API request failed: {exc}")
    if last_error:
        raise RuntimeError(
            f"HTTP {last_error[0]} from CDP/CML legacy API: autenticación rechazada. "
            f"Dagflow probó estos formatos: {', '.join(tried)}. "
            "Usa la Legacy API Key del usuario de Cloudera en Secrets Vault, sin "
            "'Bearer', sin comillas y sin texto adicional. También valida que la URL "
            "corresponda al Start Job API v1 y que owner/proyecto/job sean exactos. "
            f"Detalle: {last_error[1][:700]}"
        )
    raise RuntimeError("CDP/CML legacy API request failed before receiving a response")


def _path_segments(raw_url: str) -> list[str]:
    parsed = parse.urlparse(raw_url)
    path = parsed.path if parsed.scheme or parsed.netloc else raw_url
    return [parse.unquote(part) for part in path.strip("/").split("/") if part]


def _parse_legacy_url(raw_url: str) -> tuple[Optional[str], Optional[str], Optional[str], Optional[str]]:
    if not raw_url:
        return None, None, None, None
    parsed = parse.urlparse(raw_url)
    host = f"{parsed.scheme}://{parsed.netloc}".rstrip("/") if parsed.scheme and parsed.netloc else None
    segments = _path_segments(raw_url)
    lowered = [segment.lower() for segment in segments]

    if "projects" in lowered and "jobs" in lowered:
        projects_index = lowered.index("projects")
        jobs_index = lowered.index("jobs")
        if jobs_index >= projects_index + 3 and len(segments) > jobs_index + 1:
            return (
                host,
                segments[projects_index + 1],
                segments[projects_index + 2],
                segments[jobs_index + 1],
            )

    if "jobs" in lowered:
        jobs_index = lowered.index("jobs")
        if jobs_index >= 2 and len(segments) > jobs_index + 1:
            return host, segments[jobs_index - 2], segments[jobs_index - 1], segments[jobs_index + 1]

    return host, None, None, None


def build_legacy_start_url(host: str, owner: str, project_name: str, job_id: str) -> str:
    return (
        f"{normalize_cml_host(host)}/api/v1/projects/"
        f"{parse.quote(owner, safe='')}/"
        f"{parse.quote(project_name, safe='')}/jobs/"
        f"{parse.quote(job_id, safe='')}/start"
    )


def parse_legacy_job_ref(config: dict) -> CmlLegacyJobRef:
    raw_url = str(config.get("legacy_job_url") or "").strip()
    parsed_host, parsed_owner, parsed_project_name, parsed_job_id = _parse_legacy_url(raw_url)

    host = str(config.get("cml_host") or parsed_host or "").strip()
    owner = str(config.get("legacy_owner") or parsed_owner or "").strip()
    project_name = str(config.get("legacy_project_name") or parsed_project_name or "").strip()
    job_id = str(config.get("legacy_job_id") or parsed_job_id or config.get("job_id") or "").strip()

    missing = []
    if not host:
        missing.append("dominio CML")
    if not owner:
        missing.append("owner/usuario del proyecto")
    if not project_name:
        missing.append("nombre del proyecto")
    if not job_id:
        missing.append("job id")
    if missing:
        raise RuntimeError(
            "run_cdp_job legacy v1 requires: "
            + ", ".join(missing)
            + ". Pega la URL del job de Cloudera o completa esos campos manualmente."
        )

    return CmlLegacyJobRef(
        host=normalize_cml_host(host),
        owner=owner,
        project_name=project_name,
        job_id=job_id,
        start_url=build_legacy_start_url(host, owner, project_name, job_id),
    )


def start_legacy_job(config: dict, api_key: str, *, timeout: int = 60) -> tuple[CmlLegacyJobRef, dict]:
    ref = parse_legacy_job_ref(config)
    payload = legacy_api_json_request(
        ref.start_url,
        method="POST",
        api_key=api_key,
        body={},
        timeout=timeout,
    )
    return ref, payload


def extract_response_id(payload: Any) -> Optional[str]:
    plain = _to_plain(payload)
    if not isinstance(plain, dict):
        return None
    for key in (
        "run_id",
        "job_run_id",
        "runId",
        "jobRunId",
        "job_run_identifier",
        "jobRunIdentifier",
    ):
        value = plain.get(key)
        if value:
            return str(value)
    for key in (
        "job_run",
        "jobRun",
        "run",
        "latest_job_run",
        "latestJobRun",
        "job_run_info",
        "jobRunInfo",
    ):
        nested_value = plain.get(key)
        nested = extract_response_id(nested_value)
        if nested:
            return nested
    for key in ("id", "identifier", "uuid"):
        value = plain.get(key)
        if value:
            return str(value)
    for key, value in plain.items():
        key_lower = key.lower()
        if "run" in key_lower and key_lower.endswith("id") and value:
            return str(value)
    for value in plain.values():
        if isinstance(value, dict):
            nested = extract_response_id(value)
            if nested:
                return nested
    return None


def extract_status(payload: Any) -> str:
    plain = _to_plain(payload)
    if not isinstance(plain, dict):
        return ""
    for key in (
        "status",
        "state",
        "lifecycle_stage",
        "lifecycleStage",
        "job_run_status",
        "jobRunStatus",
        "run_status",
        "runStatus",
        "phase",
        "result",
        "outcome",
        "terminal_state",
        "terminalState",
        "engine_state",
        "engineState",
    ):
        value = plain.get(key)
        if value:
            return str(value).lower()
    for value in plain.values():
        if isinstance(value, dict):
            nested = extract_status(value)
            if nested:
                return nested
    return ""


def _extract_list(payload: object, key: str) -> list[dict]:
    if isinstance(payload, list):
        return [item for item in payload if isinstance(item, dict)]
    if not isinstance(payload, dict):
        return []

    value = payload.get(key)
    if isinstance(value, list):
        return [item for item in value if isinstance(item, dict)]
    if isinstance(value, dict):
        nested = _extract_list(value, key)
        if nested:
            return nested

    for alias in ("items", "results", "result", "data", "resources"):
        value = payload.get(alias)
        if isinstance(value, list):
            return [item for item in value if isinstance(item, dict)]
        if isinstance(value, dict):
            nested = _extract_list(value, key)
            if nested:
                return nested

    for value in payload.values():
        if isinstance(value, (dict, list)):
            nested = _extract_list(value, key)
            if nested:
                return nested
    return []


def _obj_id(obj: dict) -> str:
    for key in ("id", "identifier", "uuid", "crn", "project_id", "projectId", "job_id", "jobId"):
        value = obj.get(key)
        if value:
            return str(value)
    return ""


def _obj_name(obj: dict, fallback: str) -> str:
    for key in ("name", "title", "display_name", "displayName", "project_name", "job_name"):
        value = obj.get(key)
        if value:
            return str(value)
    return fallback


def _rest_list_projects(cml_host: str, api_key: str, *, timeout: int = 60) -> list[CmlProject]:
    projects: list[CmlProject] = []
    page_token = ""
    while True:
        payload = api_json_request(
            _v2_url(
                cml_host,
                "/projects",
                {"page_size": 100, "page_token": page_token},
            ),
            method="GET",
            api_key=api_key,
            timeout=timeout,
        )
        for item in _extract_list(payload, "projects"):
            project_id = _obj_id(item)
            if project_id:
                projects.append(CmlProject(id=project_id, name=_obj_name(item, project_id)))
        page_token = str(
            payload.get("next_page_token")
            or payload.get("nextPageToken")
            or payload.get("next_page")
            or ""
        )
        if not page_token:
            break
    return projects


def _rest_list_jobs(
    cml_host: str,
    api_key: str,
    *,
    project_id: str,
    project_name: str,
    timeout: int = 60,
) -> list[CmlJob]:
    jobs: list[CmlJob] = []
    page_token = ""
    encoded_project_id = parse.quote(str(project_id), safe="")
    while True:
        payload = api_json_request(
            _v2_url(
                cml_host,
                f"/projects/{encoded_project_id}/jobs",
                {"page_size": 100, "page_token": page_token},
            ),
            method="GET",
            api_key=api_key,
            timeout=timeout,
        )
        for item in _extract_list(payload, "jobs"):
            job_id = _obj_id(item)
            if not job_id:
                continue
            jobs.append(
                CmlJob(
                    id=job_id,
                    name=_obj_name(item, job_id),
                    project_id=project_id,
                    project_name=project_name,
                    script=str(
                        item.get("script")
                        or item.get("script_path")
                        or item.get("scriptPath")
                        or ""
                    )
                    or None,
                    status=str(item.get("status") or item.get("state") or "").lower() or None,
                )
            )
        page_token = str(
            payload.get("next_page_token")
            or payload.get("nextPageToken")
            or payload.get("next_page")
            or ""
        )
        if not page_token:
            break
    return jobs


def _rest_start_job_run(
    cml_host: str,
    api_key: str,
    *,
    project_id: str,
    job_id: str,
    arguments: Optional[str] = None,
    environment: Optional[dict[str, Any]] = None,
    timeout: int = 60,
) -> dict:
    encoded_project_id = parse.quote(str(project_id), safe="")
    encoded_job_id = parse.quote(str(job_id), safe="")
    # Cloudera's createJobRun receives project_id/job_id in the path and a
    # CreateJobRunRequest body. Sending the IDs again in the JSON body can be
    # rejected by some workbench versions, so keep the body focused on optional
    # runtime overrides only.
    body: dict[str, Any] = {}
    if arguments:
        body["arguments"] = arguments
    if environment:
        body["environment"] = environment
    payload = api_json_request(
        _v2_url(cml_host, f"/projects/{encoded_project_id}/jobs/{encoded_job_id}/runs"),
        method="POST",
        api_key=api_key,
        body=body,
        timeout=timeout,
    )
    return payload if isinstance(payload, dict) else {"response": payload}


def download_project_file(
    cml_host: str,
    api_key: str,
    *,
    project_id: str,
    file_path: str,
    timeout: int = 60,
) -> CmlProjectFile:
    normalized_path = normalize_project_file_path(file_path)
    encoded_project_id = parse.quote(str(project_id), safe="")
    errors: list[str] = []
    for encoded_path in (
        parse.quote(normalized_path, safe=""),
        parse.quote(normalized_path, safe="/"),
    ):
        try:
            raw = api_bytes_request(
                _v2_url(
                    cml_host,
                    f"/projects/{encoded_project_id}/files/{encoded_path}:download",
                ),
                method="POST",
                api_key=api_key,
                body={},
                timeout=timeout,
            )
            return CmlProjectFile(
                path=normalized_path,
                content=raw.decode("utf-8"),
                encoding="utf-8",
            )
        except UnicodeDecodeError as exc:
            raise RuntimeError(
                "El archivo CML no parece ser texto UTF-8. Dagflow solo edita scripts de texto."
            ) from exc
        except RuntimeError as exc:
            errors.append(str(exc))
            continue
    raise RuntimeError(
        "No se pudo leer el archivo del proyecto CML. "
        f"Ruta: {normalized_path}. Detalle: {' | '.join(errors)[-1000:]}"
    )


def upload_project_file(
    cml_host: str,
    api_key: str,
    *,
    project_id: str,
    file_path: str,
    content: str,
    overwrite: bool = False,
    timeout: int = 60,
) -> CmlProjectFile:
    normalized_path = normalize_project_file_path(file_path)
    encoded_project_id = parse.quote(str(project_id), safe="")
    endpoint = _v2_url(cml_host, f"/projects/{encoded_project_id}/files")
    encoded_path_variants = (
        parse.quote(normalized_path, safe=""),
        parse.quote(normalized_path, safe="/"),
    )
    filename_only = normalized_path.rsplit("/", 1)[-1]
    direct_endpoints = [
        _v2_url(cml_host, f"/projects/{encoded_project_id}/files/{encoded_path}")
        for encoded_path in encoded_path_variants
    ]
    errors: list[str] = []

    if overwrite:
        attempts: list[tuple[str, str, str, dict[str, object]]] = [
            # Prefer the direct project-relative path endpoint for overwrites.
            # Some CML versions accept PUT /files with metadata but then create a
            # new root-level file, so nested jobs must target their original path.
            *[("PUT", direct_endpoint, "file", {}) for direct_endpoint in direct_endpoints],
            ("PUT", endpoint, "file", {"path": normalized_path}),
            ("PUT", endpoint, "file", {"file_path": normalized_path}),
            ("PUT", endpoint, "file", {"filePath": normalized_path}),
        ]
    else:
        attempts = [
            ("POST", endpoint, "file", {"path": normalized_path}),
            ("POST", endpoint, "file", {"file_path": normalized_path}),
            ("POST", endpoint, "file", {"filePath": normalized_path}),
        ]

    for method, target_endpoint, file_field, fields in attempts:
        try:
            api_multipart_request(
                target_endpoint,
                method=method,
                api_key=api_key,
                fields=fields,
                file_field=file_field,
                filename=filename_only,
                content=content,
                timeout=timeout,
            )
            return CmlProjectFile(
                path=normalized_path,
                content=content,
                encoding="utf-8",
            )
        except RuntimeError as exc:
            endpoint_hint = target_endpoint.replace(normalize_cml_host(cml_host), "")
            errors.append(f"{method} {endpoint_hint} fields={','.join(fields) or '-'}: {exc}")
            continue
    raise RuntimeError(
        "No se pudo guardar el archivo en el proyecto CML. "
        "Dagflow intentó sobrescribir la ruta original del proyecto usando PUT "
        "con path explícito, sin crear archivos nuevos en Files. "
        f"Ruta: {normalized_path}. Detalle: {' | '.join(errors)[-1200:]}"
    )


def _rest_get_job_run(
    cml_host: str,
    api_key: str,
    *,
    project_id: str,
    job_id: str,
    run_id: str,
    timeout: int = 60,
) -> dict:
    encoded_project_id = parse.quote(str(project_id), safe="")
    encoded_job_id = parse.quote(str(job_id), safe="")
    encoded_run_id = parse.quote(str(run_id), safe="")
    payload = api_json_request(
        _v2_url(
            cml_host,
            f"/projects/{encoded_project_id}/jobs/{encoded_job_id}/runs/{encoded_run_id}",
        ),
        method="GET",
        api_key=api_key,
        timeout=timeout,
    )
    return payload if isinstance(payload, dict) else {"response": payload}


def _rest_stop_job_run(
    cml_host: str,
    api_key: str,
    *,
    project_id: str,
    job_id: str,
    run_id: str,
    timeout: int = 60,
) -> None:
    encoded_project_id = parse.quote(str(project_id), safe="")
    encoded_job_id = parse.quote(str(job_id), safe="")
    encoded_run_id = parse.quote(str(run_id), safe="")
    api_json_request(
        _v2_url(
            cml_host,
            f"/projects/{encoded_project_id}/jobs/{encoded_job_id}/runs/{encoded_run_id}:stop",
        ),
        method="POST",
        api_key=api_key,
        body={},
        timeout=timeout,
    )


def list_projects(cml_host: str, api_key: str, *, timeout: int = 60) -> list[CmlProject]:
    rest_error: Optional[RuntimeError] = None
    try:
        return _rest_list_projects(cml_host, api_key, timeout=timeout)
    except CmlAuthError:
        raise
    except RuntimeError as exc:
        rest_error = exc

    client = _cmlapi_client(cml_host, api_key)
    method = _sdk_method(client, "list_projects")
    projects: list[CmlProject] = []
    page_token = ""
    while True:
        kwargs: dict[str, Any] = {"page_size": 100}
        if page_token:
            kwargs["page_token"] = page_token
        compact_kwargs = {key: value for key, value in kwargs.items() if key != "page_size"}
        response = _run_sdk_attempts(
            "list_projects",
            [
                (("", "", 100, page_token), {}),
                ((), kwargs),
                ((), compact_kwargs),
            ],
            method,
        )
        for item in _items_from_response(response, "projects"):
            project_id = _object_id(item, "project_id", "projectId")
            if project_id:
                projects.append(CmlProject(id=project_id, name=_object_name(item, project_id)))
        page_token = _next_page_token(response)
        if not page_token:
            break
    if not projects and rest_error is not None:
        raise RuntimeError(
            "No se pudieron listar proyectos CML. "
            f"REST v2 falló con: {_sanitize_error(rest_error)}"
        )
    return projects


def list_jobs(
    cml_host: str,
    api_key: str,
    *,
    project_id: str,
    project_name: str,
    timeout: int = 60,
) -> list[CmlJob]:
    rest_error: Optional[RuntimeError] = None
    try:
        return _rest_list_jobs(
            cml_host,
            api_key,
            project_id=project_id,
            project_name=project_name,
            timeout=timeout,
        )
    except CmlAuthError:
        raise
    except RuntimeError as exc:
        rest_error = exc

    client = _cmlapi_client(cml_host, api_key)
    method = _sdk_method(client, "list_jobs")
    jobs: list[CmlJob] = []
    page_token = ""
    while True:
        kwargs: dict[str, Any] = {"page_size": 100}
        if page_token:
            kwargs["page_token"] = page_token
        compact_kwargs = {key: value for key, value in kwargs.items() if key != "page_size"}
        response = _run_sdk_attempts(
            "list_jobs",
            [
                ((project_id, "", "", 100, page_token), {}),
                ((project_id,), kwargs),
                ((), {"project_id": project_id, **kwargs}),
                ((), {"projectId": project_id, **kwargs}),
                ((project_id,), compact_kwargs),
                ((), {"project_id": project_id, **compact_kwargs}),
                ((), {"projectId": project_id, **compact_kwargs}),
            ],
            method,
        )
        for item in _items_from_response(response, "jobs"):
            job_id = _object_id(item, "job_id", "jobId")
            if not job_id:
                continue
            jobs.append(
                CmlJob(
                    id=job_id,
                    name=_object_name(item, job_id),
                    project_id=project_id,
                    project_name=project_name,
                    script=str(_get_value(item, "script", "script_path", "scriptPath") or "") or None,
                    status=_object_status(item) or None,
                )
            )
        page_token = _next_page_token(response)
        if not page_token:
            break
    if not jobs and rest_error is not None:
        raise RuntimeError(
            "No se pudieron listar jobs CML para el proyecto seleccionado. "
            f"REST v2 falló con: {_sanitize_error(rest_error)}"
        )
    return jobs


def list_available_jobs(cml_host: str, api_key: str, *, timeout: int = 60) -> list[CmlJob]:
    jobs: list[CmlJob] = []
    for project in list_projects(cml_host, api_key, timeout=timeout):
        jobs.extend(
            list_jobs(
                cml_host,
                api_key,
                project_id=project.id,
                project_name=project.name,
                timeout=timeout,
            )
        )
    return sorted(jobs, key=lambda job: (job.project_name.lower(), job.name.lower()))


def start_job_run(
    cml_host: str,
    api_key: str,
    *,
    project_id: str,
    job_id: str,
    arguments: Optional[str] = None,
    environment: Optional[dict[str, Any]] = None,
    timeout: int = 60,
) -> dict:
    rest_error: Optional[RuntimeError] = None
    try:
        return _rest_start_job_run(
            cml_host,
            api_key,
            project_id=project_id,
            job_id=job_id,
            arguments=arguments,
            environment=environment,
            timeout=timeout,
        )
    except CmlAuthError:
        raise
    except RuntimeError as exc:
        rest_error = exc

    client = _cmlapi_client(cml_host, api_key)
    method = _sdk_method(client, "create_job_run", "start_job_run", "run_job")
    body = _new_create_job_run_request(
        arguments=arguments,
        environment=environment,
    )
    response = _run_sdk_attempts(
        "create_job_run",
        [
            ((body, project_id, job_id), {}),
            ((body,), {"project_id": project_id, "job_id": job_id}),
            ((body,), {"projectId": project_id, "jobId": job_id}),
            ((project_id, job_id, body), {}),
            ((project_id, job_id), {}),
            ((), {"project_id": project_id, "job_id": job_id, "body": body}),
            ((), {"project_id": project_id, "job_id": job_id, "create_job_run_request": body}),
            ((), {"project_id": project_id, "job_id": job_id}),
            ((), {"projectId": project_id, "jobId": job_id, "body": body}),
            ((), {"projectId": project_id, "jobId": job_id}),
        ],
        method,
    )
    plain = _to_plain(response)
    if plain is None and rest_error is not None:
        raise RuntimeError(
            "No se pudo lanzar el job CML. "
            f"REST v2 falló con: {_sanitize_error(rest_error)}"
        )
    return plain if isinstance(plain, dict) else {"response": plain}


def get_job_run(
    cml_host: str,
    api_key: str,
    *,
    project_id: str,
    job_id: str,
    run_id: str,
    timeout: int = 60,
) -> dict:
    rest_error: Optional[RuntimeError] = None
    try:
        return _rest_get_job_run(
            cml_host,
            api_key,
            project_id=project_id,
            job_id=job_id,
            run_id=run_id,
            timeout=timeout,
        )
    except CmlAuthError:
        raise
    except RuntimeError as exc:
        rest_error = exc

    client = _cmlapi_client(cml_host, api_key)
    method = _sdk_method(client, "get_job_run", "read_job_run", "describe_job_run")
    response = _run_sdk_attempts(
        "get_job_run",
        [
            ((project_id, job_id, run_id), {}),
            ((), {"project_id": project_id, "job_id": job_id, "run_id": run_id}),
            ((), {"projectId": project_id, "jobId": job_id, "runId": run_id}),
            ((), {"project_id": project_id, "job_id": job_id, "job_run_id": run_id}),
            ((), {"projectId": project_id, "jobId": job_id, "jobRunId": run_id}),
        ],
        method,
    )
    plain = _to_plain(response)
    if plain is None and rest_error is not None:
        raise RuntimeError(
            "No se pudo consultar el run CML. "
            f"REST v2 falló con: {_sanitize_error(rest_error)}"
        )
    return plain if isinstance(plain, dict) else {"response": plain}


def stop_job_run(
    cml_host: str,
    api_key: str,
    *,
    project_id: str,
    job_id: str,
    run_id: str,
    timeout: int = 60,
) -> None:
    try:
        _rest_stop_job_run(
            cml_host,
            api_key,
            project_id=project_id,
            job_id=job_id,
            run_id=run_id,
            timeout=timeout,
        )
        return
    except CmlAuthError:
        raise
    except RuntimeError:
        pass

    client = _cmlapi_client(cml_host, api_key)
    method = _sdk_method(client, "stop_job_run", "delete_job_run", "cancel_job_run")
    _run_sdk_attempts(
        "stop_job_run",
        [
            ((project_id, job_id, run_id), {}),
            ((), {"project_id": project_id, "job_id": job_id, "run_id": run_id}),
            ((), {"projectId": project_id, "jobId": job_id, "runId": run_id}),
            ((), {"project_id": project_id, "job_id": job_id, "job_run_id": run_id}),
            ((), {"projectId": project_id, "jobId": job_id, "jobRunId": run_id}),
        ],
        method,
    )
