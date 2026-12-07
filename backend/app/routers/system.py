from __future__ import annotations

import platform
import socket
import os
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from dagflow.startup_diagnostics import (
    loopback_snapshot,
    proxy_snapshot,
    windows_security_snapshot,
)

from .. import __version__
from ..auth import get_current_user
from ..crud import integration_connections as crud_connections
from ..config import settings
from ..database import SessionLocal, create_sqlite_backup, get_db, sqlite_runtime_info
from ..models.edge import Edge
from ..models.execution import Execution, ExecutionStatus, NodeExecution
from ..models.audit_log import AuditLog
from ..models.node import Node
from ..models.user import User
from ..models.workflow import Workflow
from ..models.workflow_version import WorkflowVersion
from ..schemas.operations import (
    BackupAzureRequest,
    BackupImportResult,
    BackupInspectionRead,
    DiagnosticCheck,
    SystemDiagnosticsRead,
    SystemInfoRead,
)
from ..services.secret_crypto import is_vault_configured, vault_key_count
from ..services.runtime_security import SHELL_MAX_STEPS, available_shell_commands
from ..services.shell_execution import interpreter_modes_enabled
from ..services.support_bundle import build_support_bundle
from ..services.dagflow_backup import (
    export_instance_backup,
    inspect_instance_backup,
    load_instance_backup_from_azure,
    publish_instance_backup_to_azure,
    restore_instance_backup,
)
from ..services.user_settings import etl_cache_root_for_owner
from ..services.api_performance import api_performance_collector
from .admin import require_admin

router = APIRouter(prefix="/api/system", tags=["system"])


def _db_label() -> str:
    return settings.database_url.split(":", 1)[0]


@router.get("/info", response_model=SystemInfoRead)
def system_info(user: User = Depends(get_current_user)):
    del user
    return SystemInfoRead(
        app=settings.app_name,
        version=__version__,
        environment="development" if settings.debug else "production",
        database=_db_label(),
        platform=platform.system() or "unknown",
        timezone=settings.timezone,
        enterprise_mode=settings.enterprise_mode_enabled,
        enterprise_profile=settings.enterprise_profile_name,
        shell_commands_enabled=settings.execution_enable_shell_commands,
        shell_interpreters_enabled=interpreter_modes_enabled(),
        shell_allowed_commands=available_shell_commands(),
        shell_max_steps=SHELL_MAX_STEPS,
    )


@router.get("/performance")
def system_performance(user: User = Depends(get_current_user)):
    del user
    return api_performance_collector.snapshot()


@router.get("/support-bundle")
def download_support_bundle(
    db: Session = Depends(get_db),
    user: User = Depends(require_admin),
):
    del user
    content = build_support_bundle(db)
    stamp = datetime.utcnow().strftime("%Y%m%d-%H%M%S")
    return Response(
        content=content,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="dagflow-support-{stamp}.zip"',
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


def _check(key: str, status_: str, label: str, message: str, detail: dict[str, Any] | None = None) -> DiagnosticCheck:
    return DiagnosticCheck(
        key=key,
        status=status_,  # type: ignore[arg-type]
        label=label,
        message=message,
        detail=detail or {},
    )


def _is_running_in_container() -> bool:
    return Path("/.dockerenv").exists()


def _detect_lan_ip() -> str | None:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.connect(("10.255.255.255", 1))
            return sock.getsockname()[0]
    except Exception:
        try:
            ip = socket.gethostbyname(socket.gethostname())
            return ip if ip and not ip.startswith("127.") else None
        except Exception:
            return None


def _path_status(path: Path) -> dict[str, Any]:
    resolved = path.expanduser().resolve()
    return {
        "path": str(resolved),
        "exists": resolved.exists(),
        "writable": resolved.exists() and resolved.is_dir() and os.access(resolved, os.W_OK),
    }


def _dir_size_bytes(path: Path) -> int:
    if not path.exists():
        return 0
    total = 0
    for item in path.rglob("*"):
        if item.is_file():
            try:
                total += item.stat().st_size
            except OSError:
                continue
    return total


def _bytes_label(value: int) -> str:
    if value < 1024:
        return f"{value} B"
    units = ("KB", "MB", "GB", "TB")
    size = value / 1024
    index = 0
    while size >= 1024 and index < len(units) - 1:
        size /= 1024
        index += 1
    return f"{size:.0f} {units[index]}" if size >= 10 else f"{size:.1f} {units[index]}"


@router.get("/diagnostics", response_model=SystemDiagnosticsRead)
def system_diagnostics(
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    checks: list[DiagnosticCheck] = []

    try:
        with SessionLocal() as health_db:
            health_db.execute(text("SELECT 1"))
        checks.append(_check("database", "ok", "Base de datos", "La base de datos responde correctamente."))
    except Exception as exc:
        checks.append(_check("database", "error", "Base de datos", f"No se pudo consultar la base de datos: {exc}"))

    sqlite_info = sqlite_runtime_info()
    if sqlite_info.get("enabled"):
        pragmas = sqlite_info.get("pragmas") or {}
        wal_ok = str(pragmas.get("journal_mode", "")).lower() == "wal"
        timeout_ok = int(pragmas.get("busy_timeout") or 0) >= 30000
        backup_ok = bool(sqlite_info.get("backup_enabled"))
        checks.append(
            _check(
                "sqlite_runtime",
                "ok" if wal_ok and timeout_ok and backup_ok else "warning",
                "SQLite concurrencia",
                (
                    "SQLite está configurado con WAL, busy_timeout y backups activos."
                    if wal_ok and timeout_ok and backup_ok
                    else "SQLite está activo, pero conviene revisar WAL, busy_timeout o backups antes de uso multiusuario."
                ),
                sqlite_info,
            )
        )

    host_root = settings.local_projects_host_root
    container_root = settings.local_projects_container_root
    if host_root and container_root:
        exists = Path(container_root).exists()
        checks.append(
            _check(
                "local_project_mapping",
                "ok" if exists else "warning",
                "Rutas locales",
                "El mapeo host/contenedor está configurado." if exists else "El mapeo existe en configuración, pero la ruta contenedor no se ve accesible.",
                {"host_root": host_root, "container_root": container_root, "container_exists": exists},
            )
        )
    elif _is_running_in_container():
        checks.append(
            _check(
                "local_project_mapping",
                "warning",
                "Rutas locales",
                "Estás en contenedor y no hay mapeo LOCAL_PROJECTS_HOST_ROOT/LOCAL_PROJECTS_CONTAINER_ROOT. Los proyectos locales del host pueden no ser visibles.",
                {"mode": "container"},
            )
        )
    else:
        checks.append(
            _check(
                "local_project_mapping",
                "ok",
                "Rutas locales",
                "Ejecución nativa/Python-only: no requiere mapeo Docker. Las rutas locales se leen directamente desde este computador.",
                {"mode": "native", "path_separator": "\\" if platform.system().lower() == "windows" else "/"},
            )
        )

    frontend_index = settings.frontend_dist_path / "index.html"
    if settings.serve_frontend:
        checks.append(
            _check(
                "frontend_dist",
                "ok" if frontend_index.is_file() else "error",
                "Frontend compilado",
                "FastAPI está sirviendo el frontend compilado." if frontend_index.is_file() else "No se encontró frontend/dist/index.html. Genera el paquete Python-only antes de moverlo.",
                {"frontend_dist": str(settings.frontend_dist_path), "index_exists": frontend_index.is_file()},
            )
        )

    paths = {
        "workspaces_dir": _path_status(settings.workspaces_dir),
        "logs_dir": _path_status(settings.logs_dir),
    }
    bad_paths = [name for name, info in paths.items() if not info["exists"] or not info["writable"]]
    checks.append(
        _check(
            "storage_paths",
            "ok" if not bad_paths else "warning",
            "Carpetas de trabajo",
            "Workspaces y logs están disponibles." if not bad_paths else "Revisa permisos de escritura en workspaces/logs.",
            paths,
        )
    )

    connections = crud_connections.list_connections(db, owner_id=user.id)
    failed_connections = [conn for conn in connections if conn.last_health_status == "failed"]
    unchecked_connections = [conn for conn in connections if not conn.last_health_status]
    checks.append(
        _check(
            "connections",
            "error" if failed_connections else "warning" if unchecked_connections else "ok",
            "Conexiones",
            (
                f"{len(failed_connections)} conexión(es) fallando."
                if failed_connections
                else f"{len(unchecked_connections)} conexión(es) sin health check."
                if unchecked_connections
                else "Todas las conexiones revisadas están OK."
            ),
            {
                "total": len(connections),
                "failed": len(failed_connections),
                "unchecked": len(unchecked_connections),
            },
        )
    )

    checks.append(
        _check(
            "vault",
            "ok" if is_vault_configured() else "error",
            "Secrets Vault",
            "Vault configurado con llaves activas." if is_vault_configured() else "Falta configurar SECRET_VAULT_KEYS.",
            {"key_count": vault_key_count()},
        )
    )

    checks.append(
        _check(
            "windows_ready",
            "ok",
            "Compatibilidad Windows",
            "El selector nativo usa PowerShell en Windows y el backend soporta rutas tipo C:\\\\ mediante mapeo de proyecto local.",
            {"platform": platform.system(), "path_separator": "\\" if platform.system().lower() == "windows" else "/"},
        )
    )

    port = request.url.port or (443 if request.url.scheme == "https" else 80)
    configured_host = os.environ.get("DAGFLOW_HTTP_HOST", "").strip() or (request.url.hostname or "127.0.0.1")
    exposed_to_lan = configured_host in {"0.0.0.0", "::", "[::]"}
    lan_ip = _detect_lan_ip()
    checks.append(
        _check(
            "network_access",
            "ok" if exposed_to_lan and lan_ip else "warning",
            "Acceso desde la red",
            (
                "Dagflow escucha en todas las interfaces; valida el acceso desde otro equipo y la regla de firewall."
                if exposed_to_lan and lan_ip
                else "Dagflow solo escucha en este computador. Para acceso remoto usa --host 0.0.0.0 y autoriza el puerto en el firewall corporativo."
                if not exposed_to_lan
                else "Dagflow escucha en todas las interfaces, pero no se pudo detectar una IP LAN."
            ),
            {
                "current_url": str(request.base_url),
                "suggested_lan_url": f"http://{lan_ip}:{port}" if lan_ip else None,
                "configured_host": configured_host,
                "lan_exposed": exposed_to_lan,
                "port": port,
                "cors_origins": settings.cors_origins,
                "cors_origin_regex": settings.cors_origin_regex,
            },
        )
    )

    loopback = loopback_snapshot(port)
    checks.append(
        _check(
            "loopback_resolution",
            "ok" if loopback.get("ok") else "error",
            "Resolución localhost",
            (
                "localhost resuelve correctamente a la interfaz loopback."
                if loopback.get("ok")
                else "localhost no resuelve a 127.0.0.1/::1. Revisa DNS corporativo y el archivo hosts."
            ),
            loopback,
        )
    )

    proxy = proxy_snapshot()
    proxy_risk = bool(proxy.get("configured") and not proxy.get("localhost_bypassed"))
    checks.append(
        _check(
            "proxy_loopback",
            "warning" if proxy_risk else "ok",
            "Proxy y localhost",
            (
                "Hay un proxy configurado sin exclusión explícita para localhost; puede impedir que Edge/Chrome llegue al motor local."
                if proxy_risk
                else "El proxy del proceso no interfiere con localhost."
            ),
            proxy,
        )
    )

    if platform.system().casefold() == "windows":
        security = windows_security_snapshot(port)
        profiles = security.get("firewall_profiles") or []
        if isinstance(profiles, dict):
            profiles = [profiles]
        active_profiles = [item for item in profiles if isinstance(item, dict) and item.get("enabled")]
        allow_count = int(security.get("inbound_tcp_allow_rule_count") or 0)
        firewall_risk = bool(exposed_to_lan and active_profiles and allow_count == 0)
        checks.append(
            _check(
                "windows_firewall",
                "warning" if firewall_risk or not security.get("available") else "ok",
                "Windows Firewall",
                (
                    f"Windows Firewall está activo y no se encontró una regla TCP de entrada para el puerto {port}."
                    if firewall_risk
                    else "Se inventariaron los perfiles de Windows Firewall y la exposición del puerto."
                    if security.get("available")
                    else "No se pudo consultar Windows Firewall. Solicita a TI validar la regla de entrada de Dagflow."
                ),
                {
                    "profiles": profiles,
                    "inbound_tcp_allow_rule_count": allow_count,
                    "port": port,
                    "query_available": security.get("available", False),
                },
            )
        )
        antivirus = security.get("antivirus") or []
        if isinstance(antivirus, dict):
            antivirus = [antivirus]
        mark_of_the_web = bool(security.get("mark_of_the_web"))
        checks.append(
            _check(
                "windows_endpoint_security",
                "warning" if mark_of_the_web or not security.get("available") else "ok",
                "Antivirus y EDR",
                (
                    "Dagflow.exe conserva la marca de archivo descargado; SmartScreen o el EDR pueden bloquearlo. Usa Propiedades > Desbloquear."
                    if mark_of_the_web
                    else "Se detectó el software de seguridad. Su presencia no prueba un bloqueo; revisa cuarentena si el EXE no inicia."
                    if security.get("available")
                    else "Windows Security no permitió inventariar antivirus/EDR; revisa su historial o cuarentena con TI."
                ),
                {
                    "products": antivirus,
                    "mark_of_the_web": mark_of_the_web,
                    "elevated": security.get("elevated"),
                    "query_available": security.get("available", False),
                },
            )
        )

    return SystemDiagnosticsRead(
        app=settings.app_name,
        version=__version__,
        environment="development" if settings.debug else "production",
        platform=platform.platform(),
        timezone=settings.timezone,
        checked_at=datetime.utcnow(),
        checks=checks,
    )


@router.get("/enterprise-readiness")
def enterprise_readiness(
    db: Session = Depends(get_db),
    user: User = Depends(require_admin),
):
    workflow_count = int(db.scalar(select(func.count(Workflow.id))) or 0)
    node_count = int(db.scalar(select(func.count(Node.id))) or 0)
    edge_count = int(db.scalar(select(func.count(Edge.id))) or 0)
    version_count = int(db.scalar(select(func.count(WorkflowVersion.id))) or 0)
    execution_count = int(db.scalar(select(func.count(Execution.id))) or 0)
    since = datetime.utcnow() - timedelta(hours=24)
    failed_last_24h = int(
        db.scalar(
            select(func.count(Execution.id))
            .where(Execution.created_at >= since)
            .where(Execution.status == ExecutionStatus.FAILED)
        )
        or 0
    )
    running_now = int(
        db.scalar(
            select(func.count(Execution.id))
            .where(Execution.status == ExecutionStatus.RUNNING)
        )
        or 0
    )
    node_execution_count = int(db.scalar(select(func.count(NodeExecution.id))) or 0)
    audit_event_count = int(db.scalar(select(func.count(AuditLog.id))) or 0)
    etl_cache_root = etl_cache_root_for_owner(db, user.id)
    etl_cache_bytes = _dir_size_bytes(etl_cache_root)
    sqlite_info = sqlite_runtime_info()
    frontend_index = settings.frontend_dist_path / "index.html"
    logs_status = _path_status(settings.logs_dir)
    checks: list[dict[str, Any]] = []

    def add_check(key: str, ok: bool, label: str, action: str, detail: dict[str, Any] | None = None) -> None:
        checks.append(
            {
                "key": key,
                "status": "ok" if ok else "action",
                "label": label,
                "action": action,
                "detail": detail or {},
            }
        )

    add_check(
        "enterprise_mode",
        bool(settings.enterprise_mode_enabled),
        "Modo empresa",
        "Activa DAGFLOW_ENTERPRISE_MODE=true para operar con checklist empresarial visible.",
        {"enabled": settings.enterprise_mode_enabled, "profile": settings.enterprise_profile_name},
    )
    add_check(
        "authentication",
        bool(settings.auth_enabled),
        "Autenticación",
        "Activa AUTH_ENABLED y, si aplica, SSO_ENABLED para separar usuarios, permisos y auditoría por identidad.",
        {"auth_enabled": settings.auth_enabled, "sso_enabled": settings.sso_enabled},
    )
    add_check(
        "workflow_versioning",
        workflow_count == 0 or version_count >= workflow_count,
        "Versionado de flujos",
        "Guarda versiones/promociones antes de operar flujos críticos.",
        {"workflows": workflow_count, "versions": version_count},
    )
    add_check(
        "sqlite_backup",
        not sqlite_info.get("enabled") or bool(sqlite_info.get("backup_enabled")),
        "Backups SQLite",
        "Activa snapshots automáticos o usa una base administrada con backup corporativo.",
        sqlite_info,
    )
    add_check(
        "secrets_vault",
        is_vault_configured(),
        "Secrets Vault",
        "Configura SECRET_VAULT_KEYS antes de producción.",
        {"key_count": vault_key_count()},
    )
    add_check(
        "audit_trail",
        audit_event_count > 0 or execution_count == 0,
        "Auditoría",
        "Confirma que auditoría registre cambios, ejecuciones y administración antes de producción.",
        {"events": audit_event_count},
    )
    add_check(
        "static_frontend",
        not settings.serve_frontend or frontend_index.is_file(),
        "Frontend estático",
        "Ejecuta build y prepara static antes de mover Dagflow a otro computador.",
        {"serve_frontend": settings.serve_frontend, "index": str(frontend_index), "exists": frontend_index.is_file()},
    )
    add_check(
        "logs_path",
        bool(logs_status.get("exists") and logs_status.get("writable")),
        "Logs operativos",
        "Asegura que la carpeta de logs exista y sea escribible por el usuario de Dagflow.",
        logs_status,
    )
    add_check(
        "execution_health",
        failed_last_24h == 0,
        "Ejecuciones recientes",
        "Revisa fallos recientes antes de promover a producción.",
        {"failed_last_24h": failed_last_24h, "running_now": running_now},
    )
    add_check(
        "etl_cache_budget",
        etl_cache_bytes < 512 * 1024 * 1024 * 1024,
        "Presupuesto cache ETL",
        "Programa limpieza de cache o mueve el cache ETL a almacenamiento administrado.",
        {"bytes": etl_cache_bytes, "label": _bytes_label(etl_cache_bytes), "path": str(etl_cache_root)},
    )
    add_check(
        "graph_coverage",
        node_count == 0 or edge_count > 0 or node_count == workflow_count,
        "Cobertura de grafos",
        "Valida flujos aislados y agrega templates listos para usuarios nuevos.",
        {"nodes": node_count, "edges": edge_count},
    )
    score = max(0, 100 - sum(12 for item in checks if item["status"] != "ok"))
    return {
        "generated_at": datetime.utcnow().isoformat(),
        "score": score,
        "status": "enterprise_ready" if score >= 90 else "needs_attention" if score >= 70 else "not_ready",
        "summary": {
            "workflows": workflow_count,
            "nodes": node_count,
            "edges": edge_count,
            "versions": version_count,
            "executions": execution_count,
            "node_executions": node_execution_count,
            "etl_cache_bytes": etl_cache_bytes,
            "etl_cache_label": _bytes_label(etl_cache_bytes),
            "audit_events": audit_event_count,
            "enterprise_mode": settings.enterprise_mode_enabled,
            "enterprise_profile": settings.enterprise_profile_name,
            "auth_enabled": settings.auth_enabled,
            "sso_enabled": settings.sso_enabled,
            "frontend_static_ready": frontend_index.is_file(),
            "backup_enabled": bool(sqlite_info.get("backup_enabled")),
        },
        "checks": checks,
    }


@router.get("/backup")
def export_backup(
    db: Session = Depends(get_db),
    user: User = Depends(require_admin),
):
    return export_instance_backup(db, user)


@router.post("/backup/inspect", response_model=BackupInspectionRead)
def inspect_backup(
    payload: dict[str, Any],
    user: User = Depends(require_admin),
):
    del user
    try:
        return BackupInspectionRead(**inspect_instance_backup(payload))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post("/backup/azure/publish")
def publish_backup_azure(
    payload: BackupAzureRequest,
    db: Session = Depends(get_db),
    user: User = Depends(require_admin),
):
    try:
        return publish_instance_backup_to_azure(
            db,
            user,
            repo_url=payload.repo_url,
            branch=payload.branch,
            commit_message=payload.commit_message,
            azure_pat=payload.azure_pat,
        )
    except (RuntimeError, ValueError) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post("/backup/azure/inspect", response_model=BackupInspectionRead)
def inspect_backup_azure(
    payload: BackupAzureRequest,
    user: User = Depends(require_admin),
):
    del user
    try:
        backup, azure = load_instance_backup_from_azure(
            repo_url=payload.repo_url,
            branch=payload.branch,
            azure_pat=payload.azure_pat,
        )
        preview = inspect_instance_backup(backup)
        preview["restore_plan"] = {**preview["restore_plan"], "azure": azure}
        return BackupInspectionRead(**preview)
    except (RuntimeError, ValueError) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post("/backup/azure/import", response_model=BackupImportResult, status_code=status.HTTP_201_CREATED)
def import_backup_azure(
    payload: BackupAzureRequest,
    db: Session = Depends(get_db),
    user: User = Depends(require_admin),
):
    try:
        backup, _azure = load_instance_backup_from_azure(
            repo_url=payload.repo_url,
            branch=payload.branch,
            azure_pat=payload.azure_pat,
        )
        return BackupImportResult(**restore_instance_backup(db, backup, user))
    except (RuntimeError, ValueError) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.get("/backup/status")
def backup_status(user: User = Depends(require_admin)):
    del user
    sqlite_info = sqlite_runtime_info()
    backup_dir = settings.sqlite_backup_dir.expanduser().resolve()
    backups = []
    if backup_dir.exists():
        backups = sorted(
            backup_dir.glob("dagflow-*.db"),
            key=lambda item: item.stat().st_mtime,
            reverse=True,
        )
    latest = backups[0] if backups else None
    return {
        "database": _db_label(),
        "sqlite": bool(sqlite_info.get("enabled")),
        "enabled": bool(sqlite_info.get("backup_enabled")),
        "directory": str(backup_dir),
        "directory_exists": backup_dir.exists(),
        "directory_writable": backup_dir.exists() and os.access(backup_dir, os.W_OK),
        "retention": settings.sqlite_backup_retention,
        "interval_minutes": settings.sqlite_backup_interval_minutes,
        "count": len(backups),
        "latest": (
            {
                "name": latest.name,
                "path": str(latest),
                "size_bytes": latest.stat().st_size,
                "modified_at": datetime.utcfromtimestamp(latest.stat().st_mtime).isoformat(),
            }
            if latest
            else None
        ),
    }


@router.post("/backup/snapshot")
def create_backup_snapshot(user: User = Depends(require_admin)):
    del user
    backup_path = create_sqlite_backup(reason="manual")
    if backup_path is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Los snapshots automáticos solo están disponibles cuando Dagflow usa SQLite con backups activos.",
        )
    return {
        "name": backup_path.name,
        "path": str(backup_path),
        "size_bytes": backup_path.stat().st_size,
        "modified_at": datetime.utcfromtimestamp(backup_path.stat().st_mtime).isoformat(),
    }


@router.post("/backup/import", response_model=BackupImportResult, status_code=status.HTTP_201_CREATED)
def import_backup(
    payload: dict[str, Any],
    db: Session = Depends(get_db),
    user: User = Depends(require_admin),
):
    try:
        return BackupImportResult(**restore_instance_backup(db, payload, user))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
