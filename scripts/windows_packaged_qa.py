#!/usr/bin/env python3
"""Black-box release matrix for a packaged Dagflow.exe on Windows."""
from __future__ import annotations

import argparse
import json
import os
import platform
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from dataclasses import asdict, dataclass
from datetime import datetime
from pathlib import Path
from typing import Any


CREATE_NO_WINDOW = 0x08000000 if os.name == "nt" else 0


@dataclass
class Check:
    name: str
    status: str
    elapsed_seconds: float
    detail: str


def scenario_names(*, include_self_test: bool = True) -> list[str]:
    names = ["platform", "exe", "version_metadata"]
    if include_self_test:
        names.append("packaged_self_test")
    return [
        *names,
        "non_admin",
        "startup_diagnostics",
        "unicode_offline_startup",
        "health_frontend_info",
        "single_instance",
        "profile_isolation",
        "restart_same_profile",
    ]


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _http(
    url: str, *, token: str | None = None, data: dict | None = None,
) -> tuple[int, bytes, str]:
    headers = {"User-Agent": "Dagflow-Windows-QA/1"}
    if token:
        headers["X-Dagflow-Desktop"] = token
    if data is not None:
        headers["Content-Type"] = "application/json"
    request = urllib.request.Request(
        url, headers=headers, data=json.dumps(data).encode("utf-8") if data is not None else None,
    )
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request, timeout=3) as response:
        return int(response.status), response.read(), str(response.headers.get("content-type") or "")


def _desktop_endpoint(home: Path) -> tuple[str, str]:
    record = json.loads((home / "desktop-instance.json").read_text(encoding="utf-8"))
    return f"http://127.0.0.1:{int(record['port'])}", record["token"]


def _wait_ready(home: Path, timeout: float) -> dict[str, Any]:
    deadline = time.monotonic() + timeout
    last_error = "not started"
    while time.monotonic() < deadline:
        try:
            base_url, token = _desktop_endpoint(home)
            status, body, _content_type = _http(f"{base_url}/api/health", token=token)
            if status == 200:
                payload = json.loads(body.decode("utf-8"))
                if str(payload.get("status") or "").lower() in {"ok", "healthy"}:
                    return payload
                last_error = f"health payload={payload!r}"
        except (OSError, urllib.error.URLError, ValueError, json.JSONDecodeError) as exc:
            last_error = str(exc)
        time.sleep(0.25)
    raise TimeoutError(f"Dagflow no respondió para {home}: {last_error}")


def _qa_environment() -> dict[str, str]:
    env = os.environ.copy()
    env.update(
        {
            "DAGFLOW_DESKTOP_HEADLESS_TEST": "1",
            "DAGFLOW_QA_OFFLINE": "1",
            "HTTP_PROXY": "http://127.0.0.1:9",
            "HTTPS_PROXY": "http://127.0.0.1:9",
            "ALL_PROXY": "http://127.0.0.1:9",
            "NO_PROXY": "127.0.0.1,localhost,::1",
        }
    )
    return env


def _launch(exe: Path, *, port: int, home: Path) -> subprocess.Popen:
    home.mkdir(parents=True, exist_ok=True)
    return subprocess.Popen(
        [str(exe), "--host", "127.0.0.1", "--port", str(port), "--home", str(home), "--no-browser"],
        cwd=str(exe.parent),
        env=_qa_environment(),
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=CREATE_NO_WINDOW,
    )


def _stop(process: subprocess.Popen | None) -> None:
    if process is None or process.poll() is not None:
        return
    process.terminate()
    try:
        process.wait(timeout=15)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=10)


def _is_admin() -> bool | None:
    if os.name != "nt":
        return None
    try:
        import ctypes

        return bool(ctypes.windll.shell32.IsUserAnAdmin())
    except Exception:
        return None


def _version_metadata(exe: Path) -> dict[str, str]:
    powershell = shutil.which("powershell.exe") or shutil.which("powershell")
    if not powershell:
        raise RuntimeError("PowerShell no está disponible para leer VersionInfo.")
    escaped = str(exe).replace("'", "''")
    command = (
        f"$v=(Get-Item -LiteralPath '{escaped}').VersionInfo; "
        "@{FileVersion=$v.FileVersion;ProductVersion=$v.ProductVersion;"
        "FileDescription=$v.FileDescription;ProductName=$v.ProductName}|ConvertTo-Json -Compress"
    )
    result = subprocess.run(
        [powershell, "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command],
        capture_output=True,
        text=True,
        timeout=30,
        creationflags=CREATE_NO_WINDOW,
    )
    if result.returncode != 0:
        raise RuntimeError(result.stderr.strip() or "No se pudo leer VersionInfo")
    payload = json.loads(result.stdout)
    missing = [key for key in ("FileVersion", "ProductVersion", "FileDescription", "ProductName") if not payload.get(key)]
    if missing:
        raise RuntimeError("VersionInfo incompleto: " + ", ".join(missing))
    return {key: str(value) for key, value in payload.items()}


def _valid_pe_executable(exe: Path) -> bool:
    if not exe.is_file() or exe.suffix.lower() != ".exe":
        return False
    with exe.open("rb") as handle:
        return handle.read(2) == b"MZ"


def run_matrix(
    exe: Path,
    *,
    startup_timeout: float,
    self_test_timeout: float,
    include_self_test: bool,
    require_non_admin: bool,
) -> list[Check]:
    checks: list[Check] = []

    def record(name: str, action) -> Any:
        started = time.monotonic()
        try:
            detail = action()
        except Exception as exc:
            checks.append(Check(name, "failed", round(time.monotonic() - started, 3), str(exc)))
            return None
        checks.append(Check(name, "passed", round(time.monotonic() - started, 3), str(detail)))
        return detail

    record("platform", lambda: platform.platform() if os.name == "nt" else (_ for _ in ()).throw(RuntimeError("La matriz requiere Windows.")))
    if checks[-1].status == "failed":
        return checks
    exe = exe.expanduser().resolve()
    record(
        "exe",
        lambda: f"{exe.name} · {exe.stat().st_size} bytes"
        if _valid_pe_executable(exe)
        else (_ for _ in ()).throw(RuntimeError(f"EXE inválido: {exe}")),
    )
    record("version_metadata", lambda: json.dumps(_version_metadata(exe), ensure_ascii=False, sort_keys=True))
    if include_self_test:
        def packaged_self_test() -> str:
            result = subprocess.run(
                [str(exe), "--packaged-self-test"],
                cwd=str(exe.parent),
                env=_qa_environment(),
                capture_output=True,
                text=True,
                timeout=self_test_timeout,
                creationflags=CREATE_NO_WINDOW,
            )
            output = "\n".join(part.strip() for part in (result.stdout, result.stderr) if part.strip())
            if result.returncode != 0 or "DAGFLOW_SELF_TEST_OK" not in output:
                raise RuntimeError(output[-4000:] or f"self-test rc={result.returncode}")
            return output.splitlines()[-1]

        record("packaged_self_test", packaged_self_test)

    admin = _is_admin()
    if admin is False:
        checks.append(Check("non_admin", "passed", 0.0, "Proceso ejecutado sin elevación."))
    elif require_non_admin:
        checks.append(Check("non_admin", "failed", 0.0, "La matriz debe ejecutarse desde PowerShell no elevado."))
    else:
        checks.append(Check("non_admin", "skipped", 0.0, "Repetir desde PowerShell no elevado antes de publicar."))

    primary: subprocess.Popen | None = None
    with tempfile.TemporaryDirectory(prefix="dagflow-windows-qa-") as raw_temp:
        profile = Path(raw_temp) / "Perfil QA áé 漢字" / ("ruta-larga-" * 4)
        port = free_port()
        def validate_startup_diagnostics() -> str:
            diagnostic_home = profile / "diagnostic"
            result = subprocess.run(
                [
                    str(exe),
                    "--diagnose-startup",
                    "--host",
                    "127.0.0.1",
                    "--port",
                    str(port),
                    "--home",
                    str(diagnostic_home),
                ],
                cwd=str(exe.parent),
                env=_qa_environment(),
                capture_output=True,
                text=True,
                timeout=startup_timeout,
                creationflags=CREATE_NO_WINDOW,
            )
            if result.returncode != 0:
                raise RuntimeError((result.stderr or result.stdout or f"rc={result.returncode}")[-4000:])
            reports = sorted((diagnostic_home / "logs").glob("startup-diagnostic-*.json"))
            if not reports:
                raise RuntimeError("El EXE no generó startup-diagnostic JSON.")
            payload = json.loads(reports[-1].read_text(encoding="utf-8"))
            check_keys = {str(item.get("key")) for item in payload.get("checks", []) if isinstance(item, dict)}
            required = {"storage", "frontend", "loopback", "port_bind", "proxy", "windows_security"}
            missing = sorted(required - check_keys)
            if missing:
                raise RuntimeError("Diagnóstico incompleto: " + ", ".join(missing))
            if int((payload.get("summary") or {}).get("errors") or 0) != 0:
                raise RuntimeError("El preflight del EXE reportó errores: " + json.dumps(payload.get("summary"), ensure_ascii=False))
            return f"Reporte autónomo válido · checks={len(check_keys)}"

        record("startup_diagnostics", validate_startup_diagnostics)
        try:
            def start_unicode_offline() -> str:
                nonlocal primary
                primary = _launch(exe, port=port, home=profile)
                payload = _wait_ready(profile, startup_timeout)
                if primary.poll() is not None:
                    raise RuntimeError(f"Dagflow terminó después de health (rc={primary.returncode}).")
                return json.dumps(payload, ensure_ascii=False, sort_keys=True)

            record("unicode_offline_startup", start_unicode_offline)

            def validate_http() -> str:
                base_url, token = _desktop_endpoint(profile)
                health_status, health_body, _ = _http(f"{base_url}/api/health", token=token)
                root_status, root_body, content_type = _http(f"{base_url}/")
                info_status, info_body, _ = _http(f"{base_url}/api/system/info", token=token)
                if (health_status, root_status, info_status) != (200, 200, 200):
                    raise RuntimeError(f"HTTP inesperado: health={health_status}, root={root_status}, info={info_status}")
                if b"Dagflow" not in root_body or "text/html" not in content_type:
                    raise RuntimeError("El frontend embebido no respondió con HTML Dagflow.")
                info = json.loads(info_body.decode("utf-8"))
                if str(info.get("app") or "").lower() != "dagflow":
                    raise RuntimeError(f"/api/system/info inválido: {info!r}")
                return f"health={len(health_body)}B frontend={len(root_body)}B version={info.get('version')}"

            record("health_frontend_info", validate_http)

            def validate_single_instance() -> str:
                second = _launch(exe, port=port, home=profile)
                try:
                    return_code = second.wait(timeout=60)
                finally:
                    _stop(second)
                if return_code != 0:
                    raise RuntimeError(f"La segunda apertura terminó con rc={return_code}.")
                if primary is None or primary.poll() is not None:
                    raise RuntimeError("La segunda apertura detuvo la instancia primaria.")
                _wait_ready(profile, 10)
                return "Segunda apertura reutilizó la instancia primaria."

            record("single_instance", validate_single_instance)

            def validate_profile_isolation() -> str:
                second_profile = profile.with_name("Perfil QA independiente")
                primary_url, primary_token = _desktop_endpoint(profile)
                conflicting_port = int(primary_url.rsplit(":", 1)[1])
                second = _launch(exe, port=conflicting_port, home=second_profile)
                try:
                    _wait_ready(second_profile, startup_timeout)
                    secondary_url, secondary_token = _desktop_endpoint(second_profile)
                    if (secondary_url == primary_url or secondary_token == primary_token
                            or primary.poll() is not None or second.poll() is not None):
                        raise RuntimeError("Los perfiles no arrancaron como instancias independientes.")
                    for url, token, name in (
                        (primary_url, primary_token, "Flujo privado A"),
                        (secondary_url, secondary_token, "Flujo privado B"),
                    ):
                        _http(f"{url}/api/workflows", token=token, data={"name": name})
                        for unauthorized in (None, secondary_token if token == primary_token else primary_token):
                            try:
                                _http(f"{url}/api/workflows", token=unauthorized)
                            except urllib.error.HTTPError as exc:
                                if exc.code != 403:
                                    raise
                            else:
                                raise RuntimeError("El servicio permitió leer flujos sin la credencial de su instancia.")

                    for url, token, name in (
                        (primary_url, primary_token, "Flujo privado A"),
                        (secondary_url, secondary_token, "Flujo privado B"),
                    ):
                        _, body, _ = _http(f"{url}/api/workflows", token=token)
                        if [workflow["name"] for workflow in json.loads(body)] != [name]:
                            raise RuntimeError("El listado de flujos contiene datos de otro perfil.")
                    return "Dos directorios de datos, dos puertos y acceso independiente a sus flujos."
                finally:
                    _stop(second)

            record("profile_isolation", validate_profile_isolation)
        finally:
            _stop(primary)

        restart_port = free_port()
        restart: subprocess.Popen | None = None
        try:
            def validate_restart() -> str:
                nonlocal restart
                restart = _launch(exe, port=restart_port, home=profile)
                _wait_ready(profile, startup_timeout)
                base_url, token = _desktop_endpoint(profile)
                _, body, _ = _http(f"{base_url}/api/workflows", token=token)
                if "Flujo privado A" not in [workflow["name"] for workflow in json.loads(body)]:
                    raise RuntimeError("El flujo privado no se conservó al reiniciar.")
                database_candidates = list(profile.rglob("dagflow.db"))
                if not database_candidates:
                    raise RuntimeError("El perfil persistente no contiene dagflow.db después del reinicio.")
                return f"Perfil reutilizado · db={database_candidates[0].name}"

            record("restart_same_profile", validate_restart)
        finally:
            _stop(restart)

    return checks


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Valida el Dagflow.exe real antes de publicarlo.")
    parser.add_argument("--exe", type=Path, required=True, help="Ruta al Dagflow.exe candidato.")
    parser.add_argument("--report", type=Path, default=None, help="Ruta del reporte JSON.")
    parser.add_argument("--startup-timeout", type=float, default=180.0)
    parser.add_argument("--self-test-timeout", type=float, default=1200.0)
    parser.add_argument("--skip-self-test", action="store_true", help="Úsalo solo si el empaquetador ya ejecutó el mismo self-test.")
    parser.add_argument("--require-non-admin", action="store_true", help="Falla si PowerShell está elevado.")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    checks = run_matrix(
        args.exe,
        startup_timeout=max(15.0, args.startup_timeout),
        self_test_timeout=max(60.0, args.self_test_timeout),
        include_self_test=not args.skip_self_test,
        require_non_admin=args.require_non_admin,
    )
    report = {
        "schema": 1,
        "generated_at": datetime.utcnow().isoformat(),
        "exe": str(args.exe.expanduser().resolve()),
        "expected_scenarios": scenario_names(include_self_test=not args.skip_self_test),
        "checks": [asdict(check) for check in checks],
        "passed": not any(check.status == "failed" for check in checks),
    }
    output = json.dumps(report, ensure_ascii=False, indent=2)
    print(output, flush=True)
    if args.report:
        args.report.expanduser().resolve().parent.mkdir(parents=True, exist_ok=True)
        args.report.expanduser().resolve().write_text(output + "\n", encoding="utf-8")
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
