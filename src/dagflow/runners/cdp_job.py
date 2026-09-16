"""Real CDP/CML job runner for exported Dagflow projects."""
from __future__ import annotations

import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Mapping

from .common import as_mapping, bool_value, first_value, main_from_spec, resolve_secret


CDP_RESULT_PREFIX = "__DAGFLOW_CDP_JOB_RESULT__"


def _normalize_host(host: str) -> str:
    clean = str(host or "").strip().rstrip("/")
    if clean.endswith("/api/v2"):
        clean = clean[: -len("/api/v2")]
    if not clean:
        raise RuntimeError("CDP/CML requiere cml_host.")
    return clean


def _v2_url(host: str, path: str) -> str:
    return f"{_normalize_host(host)}/api/v2{path}"


def _api_json_request(
    url: str,
    *,
    method: str,
    api_key: str,
    body: Mapping[str, Any] | None = None,
    timeout: int = 60,
) -> Any:
    data = None if body is None else json.dumps(dict(body), ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(url, data=data, method=method.upper())
    request.add_header("Authorization", f"Bearer {api_key}")
    request.add_header("Content-Type", "application/json")
    request.add_header("Accept", "application/json")
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw = response.read()
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace") if hasattr(exc, "read") else str(exc)
        raise RuntimeError(f"CML API {method} {url} fallo ({exc.code}): {detail}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"No se pudo conectar a CML API {url}: {exc}") from exc
    if not raw:
        return {}
    try:
        return json.loads(raw.decode("utf-8"))
    except json.JSONDecodeError:
        return {"response": raw.decode("utf-8", errors="replace")}


def _api_multipart_request(
    url: str,
    *,
    method: str,
    api_key: str,
    fields: Mapping[str, Any],
    file_field: str,
    filename: str,
    content: str,
    timeout: int = 60,
) -> Any:
    boundary = f"----dagflow-{int(time.time() * 1000)}"
    parts: list[bytes] = []
    for key, value in fields.items():
        parts.append(f"--{boundary}\r\n".encode("utf-8"))
        parts.append(f'Content-Disposition: form-data; name="{key}"\r\n\r\n'.encode("utf-8"))
        parts.append(str(value).encode("utf-8"))
        parts.append(b"\r\n")
    parts.append(f"--{boundary}\r\n".encode("utf-8"))
    parts.append(
        (
            f'Content-Disposition: form-data; name="{file_field}"; filename="{filename}"\r\n'
            "Content-Type: text/plain; charset=utf-8\r\n\r\n"
        ).encode("utf-8")
    )
    parts.append(content.encode("utf-8"))
    parts.append(b"\r\n")
    parts.append(f"--{boundary}--\r\n".encode("utf-8"))
    data = b"".join(parts)
    request = urllib.request.Request(url, data=data, method=method.upper())
    request.add_header("Authorization", f"Bearer {api_key}")
    request.add_header("Content-Type", f"multipart/form-data; boundary={boundary}")
    request.add_header("Accept", "application/json")
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw = response.read()
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace") if hasattr(exc, "read") else str(exc)
        raise RuntimeError(f"CML API multipart {method} {url} fallo ({exc.code}): {detail}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"No se pudo conectar a CML API {url}: {exc}") from exc
    if not raw:
        return {}
    try:
        return json.loads(raw.decode("utf-8"))
    except json.JSONDecodeError:
        return {"response": raw.decode("utf-8", errors="replace")}


def _extract_id(payload: Any) -> str:
    if isinstance(payload, Mapping):
        for key in ("id", "run_id", "job_run_id", "jobRunId", "jobRunID"):
            value = payload.get(key)
            if value not in (None, ""):
                return str(value)
        for key in ("job_run", "jobRun", "run", "response"):
            value = _extract_id(payload.get(key))
            if value:
                return value
    return ""


def _extract_status(payload: Any) -> str:
    if isinstance(payload, Mapping):
        for key in ("status", "state", "phase", "lifecycle_state", "lifecycleState"):
            value = payload.get(key)
            if value not in (None, ""):
                return str(value)
        for key in ("job_run", "jobRun", "run", "response"):
            value = _extract_status(payload.get(key))
            if value:
                return value
    return ""


def _normalize_status(value: Any) -> str:
    status = re.sub(r"[^a-z0-9]+", "_", str(value or "").strip().lower()).strip("_")
    for prefix in ("engine_", "job_", "run_", "session_"):
        if status.startswith(prefix):
            return status[len(prefix):]
    return status


def _classify_status(value: Any) -> str:
    status = _normalize_status(value)
    if not status:
        return ""
    if any(token in status for token in ("succeed", "success", "completed", "finished", "complete")):
        return "success"
    if any(token in status for token in ("fail", "error", "timeout", "timedout", "cancel", "stop", "killed")):
        return "failed"
    if any(token in status for token in ("running", "starting", "queued", "pending", "scheduling", "provision", "submitted")):
        return "running"
    return "unknown"


def _start_job_run(
    host: str,
    api_key: str,
    *,
    project_id: str,
    job_id: str,
    arguments: str | None,
    environment: Mapping[str, Any] | None,
    timeout: int,
) -> Mapping[str, Any]:
    body: dict[str, Any] = {}
    if arguments:
        body["arguments"] = arguments
    if environment:
        body["environment"] = dict(environment)
    encoded_project_id = urllib.parse.quote(str(project_id), safe="")
    encoded_job_id = urllib.parse.quote(str(job_id), safe="")
    payload = _api_json_request(
        _v2_url(host, f"/projects/{encoded_project_id}/jobs/{encoded_job_id}/runs"),
        method="POST",
        api_key=api_key,
        body=body,
        timeout=timeout,
    )
    return payload if isinstance(payload, Mapping) else {"response": payload}


def _get_job_run(host: str, api_key: str, *, project_id: str, job_id: str, run_id: str, timeout: int) -> Mapping[str, Any]:
    encoded_project_id = urllib.parse.quote(str(project_id), safe="")
    encoded_job_id = urllib.parse.quote(str(job_id), safe="")
    encoded_run_id = urllib.parse.quote(str(run_id), safe="")
    payload = _api_json_request(
        _v2_url(host, f"/projects/{encoded_project_id}/jobs/{encoded_job_id}/runs/{encoded_run_id}"),
        method="GET",
        api_key=api_key,
        timeout=timeout,
    )
    return payload if isinstance(payload, Mapping) else {"response": payload}


def _upload_project_file(
    host: str,
    api_key: str,
    *,
    project_id: str,
    file_path: str,
    content: str,
    timeout: int,
) -> None:
    normalized_path = str(file_path or "").strip().lstrip("/")
    if not normalized_path:
        raise RuntimeError("job_script_path vacio.")
    encoded_project_id = urllib.parse.quote(str(project_id), safe="")
    encoded_variants = (
        urllib.parse.quote(normalized_path, safe=""),
        urllib.parse.quote(normalized_path, safe="/"),
    )
    filename = normalized_path.rsplit("/", 1)[-1]
    attempts: list[tuple[str, str, Mapping[str, Any]]] = [
        *[
            ("PUT", _v2_url(host, f"/projects/{encoded_project_id}/files/{encoded_path}"), {})
            for encoded_path in encoded_variants
        ],
        ("PUT", _v2_url(host, f"/projects/{encoded_project_id}/files"), {"path": normalized_path}),
        ("PUT", _v2_url(host, f"/projects/{encoded_project_id}/files"), {"file_path": normalized_path}),
        ("PUT", _v2_url(host, f"/projects/{encoded_project_id}/files"), {"filePath": normalized_path}),
    ]
    errors: list[str] = []
    for method, url, fields in attempts:
        try:
            _api_multipart_request(
                url,
                method=method,
                api_key=api_key,
                fields=fields,
                file_field="file",
                filename=filename,
                content=content,
                timeout=timeout,
            )
            return
        except RuntimeError as exc:
            errors.append(str(exc))
            continue
    raise RuntimeError(
        "No se pudo actualizar el script CML antes de ejecutar. "
        f"Ruta: {normalized_path}. Detalle: {' | '.join(errors)[-1200:]}"
    )


def _job_environment(value: Any) -> Mapping[str, Any] | None:
    if isinstance(value, Mapping):
        return value
    if isinstance(value, str) and value.strip():
        parsed = json.loads(value)
        if isinstance(parsed, Mapping):
            return parsed
    return None


def run(spec: Mapping[str, Any]) -> Mapping[str, Any]:
    config = as_mapping(spec.get("config"))
    cdp = as_mapping(spec.get("cdp"))
    host = str(first_value(cdp.get("host"), config.get("cml_host"), os.environ.get("DAGFLOW_CDP_HOST"), os.environ.get("CML_HOST"), default="")).strip()
    project_id = str(first_value(cdp.get("project_id"), config.get("project_id"), default="")).strip()
    job_id = str(first_value(cdp.get("job_id"), config.get("job_id"), default="")).strip()
    project_name = str(first_value(cdp.get("project_name"), config.get("project_name"), project_id, default="")).strip()
    job_name = str(first_value(cdp.get("job_name"), config.get("job_name"), job_id, default="")).strip()
    if not project_id:
        raise RuntimeError("CDP/CML requiere project_id.")
    if not job_id:
        raise RuntimeError("CDP/CML requiere job_id.")

    api_key = resolve_secret(
        spec,
        first_value(config.get("api_key"), config.get("api_key_secret_id"), cdp.get("api_key"), cdp.get("api_key_secret_id")),
        env_fallbacks=["DAGFLOW_CDP_API_KEY", "DAGFLOW_CML_API_KEY", "CML_API_KEY"],
    )
    if not api_key:
        raise RuntimeError("CDP/CML requiere API key resuelta por secreto o variable de entorno.")

    request_timeout = int(first_value(config.get("request_timeout_seconds"), cdp.get("request_timeout_seconds"), default=60))
    poll_interval = max(2, int(first_value(config.get("poll_interval_seconds"), cdp.get("poll_interval_seconds"), default=15)))
    wait_for_completion = bool_value(first_value(cdp.get("wait_for_completion"), config.get("wait_for_completion"), default=True), True)
    arguments = str(first_value(cdp.get("job_arguments"), config.get("job_arguments"), config.get("arguments"), default="")).strip() or None
    environment = _job_environment(first_value(cdp.get("job_environment"), config.get("job_environment")))

    should_update_script = bool_value(config.get("job_script_apply_before_run"), True)
    script_path = str(first_value(config.get("job_script_path"), config.get("script"), default="")).strip()
    script_content = config.get("job_script_content")
    if should_update_script and script_path and isinstance(script_content, str) and script_content != "":
        print(f"[dagflow] Actualizando script CML antes de ejecutar: {script_path}", flush=True)
        _upload_project_file(
            host,
            api_key,
            project_id=project_id,
            file_path=script_path,
            content=script_content,
            timeout=request_timeout,
        )

    print(f"[dagflow] Lanzando job CDP/CML '{job_name}' en proyecto '{project_name}'", flush=True)
    created = _start_job_run(
        host,
        api_key,
        project_id=project_id,
        job_id=job_id,
        arguments=arguments,
        environment=environment,
        timeout=request_timeout,
    )
    run_id = _extract_id(created)
    status = _extract_status(created)
    if run_id:
        print(f"[dagflow] CDP/CML run creado: {run_id}", flush=True)
    if status:
        print(f"[dagflow] Estado inicial CDP/CML: {_normalize_status(status) or status}", flush=True)

    status_class = _classify_status(status)
    if status_class == "success":
        return {"cdp_run_id": run_id, "cdp_status": "success", "response": created, "progress": 100}
    if status_class == "failed":
        raise RuntimeError(f"CDP/CML finalizo con estado fallido: {status}")
    if not wait_for_completion:
        return {"cdp_run_id": run_id, "cdp_status": _normalize_status(status) or "submitted", "response": created, "detached": True}
    if not run_id:
        raise RuntimeError("CDP/CML no retorno run_id; no se puede hacer polling.")

    last_status = _normalize_status(status)
    while True:
        time.sleep(poll_interval)
        current = _get_job_run(
            host,
            api_key,
            project_id=project_id,
            job_id=job_id,
            run_id=run_id,
            timeout=request_timeout,
        )
        current_status = _extract_status(current)
        normalized = _normalize_status(current_status)
        if normalized and normalized != last_status:
            print(f"[dagflow] Estado CDP/CML: {normalized}", flush=True)
            last_status = normalized
        current_class = _classify_status(current_status)
        if current_class == "success":
            return {"cdp_run_id": run_id, "cdp_status": "success", "response": current, "progress": 100}
        if current_class == "failed":
            raise RuntimeError(f"CDP/CML finalizo con estado fallido: {normalized or current_status}")


def main(argv: list[str] | None = None) -> int:
    return main_from_spec(argv, adapter="cdp_job", marker=CDP_RESULT_PREFIX, run=run, xcom_key="run_cdp_job")


if __name__ == "__main__":
    raise SystemExit(main())
