"""Dependency-free startup diagnostics for source and packaged Dagflow.

This module intentionally lives outside the FastAPI application: it must keep
working when the backend cannot import, the database cannot open, or endpoint
security blocks one of the packaged files.
"""

from __future__ import annotations

from datetime import datetime, timezone
import ipaddress
import json
import os
from pathlib import Path
import platform
import socket
import subprocess
import sys
import tempfile
from typing import Any
from urllib.parse import urlsplit


REPORT_SCHEMA = 1
_LOOPBACK_NAMES = {"localhost", "127.0.0.1", "::1"}


def _check(
    key: str,
    status: str,
    message: str,
    *,
    detail: dict[str, Any] | None = None,
    actions: list[str] | None = None,
) -> dict[str, Any]:
    return {
        "key": key,
        "status": status,
        "message": message,
        "detail": detail or {},
        "actions": actions or [],
    }


def _safe_proxy(value: str) -> str:
    """Keep proxy topology useful without persisting embedded credentials."""
    raw = str(value or "").strip()
    if not raw:
        return ""
    try:
        parsed = urlsplit(raw if "://" in raw else f"http://{raw}")
        host = parsed.hostname or "configured"
        parsed_port = parsed.port
        scheme = parsed.scheme or "proxy"
    except ValueError:
        return "proxy://configured"
    port = f":{parsed_port}" if parsed_port else ""
    return f"{scheme}://{host}{port}"


def proxy_snapshot(environ: dict[str, str] | None = None) -> dict[str, Any]:
    env = os.environ if environ is None else environ
    configured: dict[str, str] = {}
    for key in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"):
        raw = str(env.get(key) or env.get(key.casefold()) or "").strip()
        if raw:
            configured[key] = _safe_proxy(raw)
    no_proxy = str(env.get("NO_PROXY") or env.get("no_proxy") or "")
    bypass = {item.strip().casefold() for item in no_proxy.split(",") if item.strip()}
    localhost_bypassed = bool(
        bypass.intersection(_LOOPBACK_NAMES | {".localhost"})
        or any(item.startswith("127.") for item in bypass)
    )
    return {
        "configured": configured,
        "no_proxy_configured": bool(no_proxy.strip()),
        "localhost_bypassed": localhost_bypassed or not configured,
    }


def loopback_snapshot(port: int) -> dict[str, Any]:
    try:
        addresses = sorted(
            {
                item[4][0]
                for item in socket.getaddrinfo("localhost", int(port), type=socket.SOCK_STREAM)
                if item[4]
            }
        )
    except OSError as exc:
        return {"ok": False, "addresses": [], "error": str(exc)}
    loopback_addresses: list[str] = []
    for address in addresses:
        try:
            if ipaddress.ip_address(address).is_loopback:
                loopback_addresses.append(address)
        except ValueError:
            continue
    return {
        "ok": bool(loopback_addresses),
        "addresses": addresses,
        "loopback_addresses": loopback_addresses,
    }


def port_bind_snapshot(host: str, port: int) -> dict[str, Any]:
    bind_host = "0.0.0.0" if host in {"0.0.0.0", "::"} else host
    family = socket.AF_INET6 if ":" in bind_host else socket.AF_INET
    try:
        with socket.socket(family, socket.SOCK_STREAM) as probe:
            if os.name == "nt" and hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
                probe.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            probe.bind((bind_host, int(port)))
        return {"ok": True, "host": host, "port": int(port)}
    except OSError as exc:
        return {
            "ok": False,
            "host": host,
            "port": int(port),
            "errno": getattr(exc, "errno", None),
            "winerror": getattr(exc, "winerror", None),
            "error": str(exc),
        }


def write_access_snapshot(path: Path) -> dict[str, Any]:
    resolved = path.expanduser().resolve()
    try:
        resolved.mkdir(parents=True, exist_ok=True)
        descriptor, raw_probe = tempfile.mkstemp(prefix=".dagflow-write-probe-", dir=resolved)
        os.close(descriptor)
        probe = Path(raw_probe)
        probe.write_bytes(b"dagflow")
        probe.unlink()
        return {"ok": True, "path": str(resolved)}
    except OSError as exc:
        return {
            "ok": False,
            "path": str(resolved),
            "errno": getattr(exc, "errno", None),
            "winerror": getattr(exc, "winerror", None),
            "error": str(exc),
        }


def _run_powershell_json(script: str, *, timeout_seconds: float = 5.0) -> dict[str, Any]:
    if platform.system().casefold() != "windows":
        return {"available": False, "reason": "not-windows"}
    creationflags = int(getattr(subprocess, "CREATE_NO_WINDOW", 0))
    try:
        completed = subprocess.run(  # noqa: S603 - fixed PowerShell executable and internal script.
            [
                "powershell.exe",
                "-NoLogo",
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                script,
            ],
            check=False,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout_seconds,
            creationflags=creationflags,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        return {"available": False, "reason": str(exc)}
    if completed.returncode != 0:
        return {
            "available": False,
            "reason": (completed.stderr or completed.stdout or f"exit-{completed.returncode}").strip()[:500],
        }
    raw = completed.stdout.strip()
    if not raw:
        return {"available": True}
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError:
        return {"available": False, "reason": "invalid-powershell-json"}
    return {"available": True, **(payload if isinstance(payload, dict) else {"result": payload})}


def windows_security_snapshot(port: int, executable: Path | None = None) -> dict[str, Any]:
    if platform.system().casefold() != "windows":
        return {"available": False, "reason": "not-windows"}
    script = rf"""
$antivirus = @()
$profiles = @()
$allowRules = @()
$antivirusError = $null
$firewallError = $null
try {{
  $antivirus = @(
    Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntivirusProduct -ErrorAction Stop |
      ForEach-Object {{ [pscustomobject]@{{ name = $_.displayName; state = $_.productState }} }}
  )
}} catch {{ $antivirusError = $_.Exception.Message }}
try {{
  $profiles = @(
    Get-NetFirewallProfile -ErrorAction Stop |
      ForEach-Object {{ [pscustomobject]@{{ name = $_.Name; enabled = [bool]$_.Enabled; inbound = [string]$_.DefaultInboundAction; outbound = [string]$_.DefaultOutboundAction }} }}
  )
  $allowRules = @(
    Get-NetFirewallRule -Enabled True -Direction Inbound -Action Allow -ErrorAction SilentlyContinue |
      Get-NetFirewallPortFilter -ErrorAction SilentlyContinue |
      Where-Object {{ $_.Protocol -eq 'TCP' -and ($_.LocalPort -eq 'Any' -or @($_.LocalPort) -contains '{int(port)}') }}
  )
}} catch {{ $firewallError = $_.Exception.Message }}
[pscustomobject]@{{ antivirus = $antivirus; antivirus_error = $antivirusError; firewall_profiles = $profiles; firewall_error = $firewallError; inbound_tcp_allow_rule_count = $allowRules.Count }} |
  ConvertTo-Json -Depth 5 -Compress
"""
    result = _run_powershell_json(script)
    executable_path = Path(executable or sys.executable)
    try:
        zone_text = Path(f"{executable_path}:Zone.Identifier").read_text(
            encoding="utf-8", errors="replace"
        )
    except OSError:
        zone_text = ""
    result["mark_of_the_web"] = bool(zone_text.strip())
    result["elevated"] = _windows_is_elevated()
    return result


def _windows_is_elevated() -> bool | None:
    if platform.system().casefold() != "windows":
        return None
    try:
        import ctypes

        return bool(ctypes.windll.shell32.IsUserAnAdmin())
    except Exception:
        return None


def classify_startup_failure(error: BaseException | None) -> list[dict[str, str]]:
    if error is None:
        return []
    chain: list[BaseException] = []
    current: BaseException | None = error
    while current is not None and current not in chain and len(chain) < 8:
        chain.append(current)
        current = current.__cause__ or current.__context__
    text = " | ".join(f"{item.__class__.__name__}: {item}" for item in chain).casefold()
    errno_values = {getattr(item, "errno", None) for item in chain}
    winerrors = {getattr(item, "winerror", None) for item in chain}
    candidates: list[dict[str, str]] = []

    def add(key: str, label: str, evidence: str) -> None:
        if not any(item["key"] == key for item in candidates):
            candidates.append({"key": key, "label": label, "evidence": evidence})

    if (
        10048 in winerrors
        or errno_values.intersection({48, 98})
        or "address already in use" in text
        or "ya está siendo usado" in text
        or "puerto ocupado" in text
    ):
        add("port_in_use", "Puerto ocupado", "El sistema rechazó el bind porque otra aplicación usa el puerto.")
    if winerrors.intersection({5, 10013}) or errno_values.intersection({1, 13}) or "permission denied" in text or "access is denied" in text:
        add("security_or_permissions", "Antivirus/EDR o permisos", "El sistema operativo devolvió acceso denegado.")
    if any(isinstance(item, FileNotFoundError) for item in chain) or "no such file" in text or "cannot find" in text or "frontend/dist" in text:
        add("missing_runtime", "Runtime incompleto o archivo en cuarentena", "Falta un archivo requerido durante el arranque.")
    if isinstance(error, TimeoutError) or "timed out" in text or "timeout" in text:
        add("startup_timeout", "Escaneo de seguridad, disco lento o backend bloqueado", "El arranque excedió el tiempo esperado.")
    if "database is locked" in text or "readonly database" in text:
        add("database", "Base SQLite bloqueada o sin permisos", "SQLite no pudo completar una operación de arranque.")
    if "certificate" in text or "ssl" in text or "proxy" in text:
        add("corporate_network", "Proxy o inspección TLS corporativa", "El error menciona proxy, SSL o certificados.")
    if not candidates:
        add("application", "Fallo interno de inicialización", "La excepción no coincide con una causa de red conocida.")
    return candidates


def collect_startup_diagnostics(
    *,
    home: Path,
    frontend_dist: Path | None,
    host: str,
    port: int,
    error: BaseException | None = None,
) -> dict[str, Any]:
    checks: list[dict[str, Any]] = []
    storage = write_access_snapshot(home)
    checks.append(
        _check(
            "storage",
            "ok" if storage["ok"] else "error",
            "La carpeta de Dagflow admite escritura." if storage["ok"] else "Dagflow no puede escribir en su carpeta de datos.",
            detail=storage,
            actions=[] if storage["ok"] else ["Revisar permisos, Controlled Folder Access y cuarentena del antivirus/EDR."],
        )
    )
    frontend_ok = bool(frontend_dist and (frontend_dist / "index.html").is_file())
    checks.append(
        _check(
            "frontend",
            "ok" if frontend_ok else "error",
            "El frontend embebido está disponible." if frontend_ok else "No se encontró el frontend embebido.",
            detail={"path": str(frontend_dist) if frontend_dist else None},
            actions=[] if frontend_ok else ["Reinstalar Dagflow desde un paquete verificado; revisar cuarentena del antivirus."],
        )
    )
    loopback = loopback_snapshot(port)
    checks.append(
        _check(
            "loopback",
            "ok" if loopback["ok"] else "error",
            "localhost resuelve a loopback." if loopback["ok"] else "localhost no resuelve correctamente a loopback.",
            detail=loopback,
            actions=[] if loopback["ok"] else ["Revisar el archivo hosts y las políticas DNS del equipo."],
        )
    )
    port_state = port_bind_snapshot(host, port)
    checks.append(
        _check(
            "port_bind",
            "ok" if port_state["ok"] else "error",
            f"El puerto {port} puede abrirse." if port_state["ok"] else f"El puerto {port} no puede abrirse.",
            detail=port_state,
            actions=[] if port_state["ok"] else ["Cerrar el proceso que ocupa el puerto o probar otro; revisar firewall/EDR si aparece acceso denegado."],
        )
    )
    proxy = proxy_snapshot()
    proxy_risk = bool(proxy["configured"] and not proxy["localhost_bypassed"])
    checks.append(
        _check(
            "proxy",
            "warning" if proxy_risk else "ok",
            "El proxy no declara bypass para localhost." if proxy_risk else "La configuración de proxy no interfiere con localhost.",
            detail=proxy,
            actions=["Agregar localhost, 127.0.0.1 y ::1 a NO_PROXY y a la lista de exclusión del proxy corporativo."] if proxy_risk else [],
        )
    )
    if platform.system().casefold() == "windows":
        security = windows_security_snapshot(port)
        security_warning = not security.get("available") or bool(security.get("mark_of_the_web"))
        checks.append(
            _check(
                "windows_security",
                "warning" if security_warning else "ok",
                (
                    "El ejecutable conserva marca de descarga o no se pudo consultar Windows Security."
                    if security_warning
                    else "Windows Security y los perfiles de firewall pudieron inventariarse."
                ),
                detail=security,
                actions=(
                    ["Usar Propiedades > Desbloquear sobre Dagflow.exe y solicitar al EDR permitir el hash/editor de Dagflow."]
                    if security.get("mark_of_the_web")
                    else ["Solicitar a TI revisar el historial del antivirus/EDR para Dagflow.exe."]
                    if not security.get("available")
                    else []
                ),
            )
        )
    causes = classify_startup_failure(error)
    errors = sum(item["status"] == "error" for item in checks)
    warnings = sum(item["status"] == "warning" for item in checks)
    return {
        "schema": REPORT_SCHEMA,
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "application": "Dagflow",
        "runtime": {
            "platform": platform.platform(),
            "python": platform.python_version(),
            "packaged": os.environ.get("DAGFLOW_DESKTOP_PACKAGED") == "1",
            "host": host,
            "port": int(port),
        },
        "summary": {"errors": errors, "warnings": warnings, "candidate_causes": causes},
        "failure": {"type": error.__class__.__name__, "message": str(error)} if error else None,
        "checks": checks,
    }


def write_startup_diagnostic_report(
    *,
    home: Path,
    frontend_dist: Path | None,
    host: str,
    port: int,
    error: BaseException | None = None,
) -> Path:
    payload = collect_startup_diagnostics(
        home=home,
        frontend_dist=frontend_dist,
        host=host,
        port=port,
        error=error,
    )
    candidates = (home / "logs", Path(tempfile.gettempdir()) / "Dagflow" / "logs")
    last_error: OSError | None = None
    for directory in candidates:
        try:
            directory.mkdir(parents=True, exist_ok=True)
            target = directory / f"startup-diagnostic-{datetime.now():%Y%m%d-%H%M%S}.json"
            target.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
            return target
        except OSError as exc:
            last_error = exc
    assert last_error is not None
    raise last_error


def startup_failure_message(error: BaseException, report_path: Path) -> str:
    causes = classify_startup_failure(error)
    labels = ", ".join(item["label"] for item in causes[:3])
    return (
        f"{str(error).strip() or error.__class__.__name__}\n\n"
        f"Causas candidatas: {labels}.\n"
        f"Diagnóstico técnico: {report_path}"
    )
