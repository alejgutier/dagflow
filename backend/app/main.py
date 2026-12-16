"""Dagflow FastAPI application entry point."""
from __future__ import annotations

from contextlib import asynccontextmanager
from contextlib import suppress
import asyncio
import html
import logging
from pathlib import Path
import time
from typing import Optional

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text

from . import __version__
from .config import settings
from .database import SessionLocal, init_db, start_sqlite_maintenance, stop_sqlite_maintenance
from .engine.queue_manager import execution_queue_manager
from .engine.scheduler import dagflow_scheduler
from .engine.sensor_watcher import sensor_watcher_manager
from .services.audit import write_audit_log
from .services.execution_recovery import recover_abandoned_executions
from .services.failed_execution_recovery import recovery_coordinator
from .services.human_approval import human_approval_coordinator
from .services.semantic_monitor import semantic_monitor_coordinator
from .routers import mimic, mimic_studio, nexo, paradox, semantic_context, semantic_enterprise
from .services.api_performance import api_performance_collector
from .routers import (
    atlas_yaml,
    cdp,
    collaboration,
    dashboard,
    development_nodes,
    etl,
    executions,
    execution_pools,
    execution_queues,
    execution_platform,
    global_variables,
    integration_connections,
    projects,
    resource_configuration,
    schedules,
    secrets,
    settings as settings_router,
    system,
    streaming,
    ui_bootstrap,
    workflow_permissions,
    workflow_templates,
    workflow_triggers,
    workflows,
)

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Initialize tables on startup
    init_db()
    recover_abandoned_executions(reason="api startup", include_embedded=True)
    # Keep SQLite resilient for Python-only enterprise installs.
    start_sqlite_maintenance()
    # Start the scheduler and re-add every active Schedule from the DB
    dagflow_scheduler.start()
    # Start root sensor watchers for active workflows
    sensor_watcher_manager.start()
    recovery_coordinator.start()
    human_approval_coordinator.start()
    semantic_monitor_coordinator.start()
    yield
    # Graceful shutdown
    sensor_watcher_manager.shutdown()
    recovery_coordinator.shutdown()
    human_approval_coordinator.shutdown()
    semantic_monitor_coordinator.shutdown()
    execution_queue_manager.shutdown()
    dagflow_scheduler.shutdown()
    stop_sqlite_maintenance()


app = FastAPI(
    title=settings.app_name,
    description="Dagflow",
    version=__version__,
    lifespan=lifespan,
    docs_url="/docs" if settings.api_docs_enabled else None,
    redoc_url="/redoc" if settings.api_docs_enabled else None,
    openapi_url="/openapi.json" if settings.api_docs_enabled else None,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_origin_regex=settings.cors_origin_regex,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Accept", "Origin", "X-Requested-With", "X-Dagflow-Import-Azure-Pat"],
    expose_headers=["Content-Disposition", "Server-Timing", "X-Dagflow-Duration-Ms"],
    max_age=600,
)
app.add_middleware(GZipMiddleware, minimum_size=1024)


@app.middleware("http")
async def api_timing(request: Request, call_next):
    started = time.perf_counter()
    response = await call_next(request)
    elapsed_ms = (time.perf_counter() - started) * 1000
    if request.url.path.startswith("/api/"):
        # Application queries manage their own versioned caches. HTTP proxies
        # and browser caches must not silently replay mutable execution state.
        response.headers["Cache-Control"] = "no-store, private, max-age=0"
        response.headers["Pragma"] = "no-cache"
        api_performance_collector.record(request.method, request.url.path, elapsed_ms)
        duration = f"{elapsed_ms:.1f}"
        response.headers["X-Dagflow-Duration-Ms"] = duration
        response.headers["Server-Timing"] = f"dagflow;dur={duration}"
        warning_threshold_ms = max(0, int(settings.api_timing_warning_threshold_ms or 0))
        debug_threshold_ms = max(0, int(settings.api_timing_debug_threshold_ms or 0))
        if warning_threshold_ms and elapsed_ms >= warning_threshold_ms:
            logger.warning(
                "API request took longer than expected: %s %s completed in %.1f ms",
                request.method,
                request.url.path,
                elapsed_ms,
            )
        elif debug_threshold_ms and elapsed_ms >= debug_threshold_ms:
            logger.debug(
                "API timing: %s %s completed in %.1f ms",
                request.method,
                request.url.path,
                elapsed_ms,
            )
    return response


@app.middleware("http")
async def audit_mutations(request: Request, call_next):
    try:
        response = await call_next(request)
    except Exception:
        write_audit_log(request, 500)
        raise
    write_audit_log(request, response.status_code)
    return response


# Routers
if settings.admin_module_enabled:
    from .routers import admin, user_requests

    app.include_router(admin.router)
    app.include_router(user_requests.router)
if settings.auth_enabled:
    from .routers import auth as auth_router
else:
    from .routers import local_auth as auth_router

app.include_router(atlas_yaml.router)
app.include_router(auth_router.router)
app.include_router(cdp.router)
app.include_router(collaboration.router)
app.include_router(integration_connections.router)
app.include_router(projects.router)
app.include_router(resource_configuration.router)
app.include_router(secrets.router)
app.include_router(settings_router.router)
app.include_router(system.router)
app.include_router(workflows.router)
app.include_router(workflow_permissions.router)
app.include_router(workflow_templates.router)
app.include_router(workflow_triggers.router)
app.include_router(schedules.router)
app.include_router(executions.router)
app.include_router(execution_pools.router)
app.include_router(execution_queues.router)
app.include_router(execution_platform.router)
app.include_router(global_variables.router)
app.include_router(streaming.router)
app.include_router(dashboard.router)
app.include_router(development_nodes.router)
app.include_router(semantic_enterprise.router)
app.include_router(semantic_context.router)
app.include_router(mimic.router)
app.include_router(mimic_studio.router)
app.include_router(nexo.router)
app.include_router(paradox.router)
app.include_router(etl.router)
app.include_router(ui_bootstrap.router)


def _frontend_dist_dir() -> Path:
    return settings.frontend_dist_path


def _frontend_index() -> Path:
    return _frontend_dist_dir() / "index.html"


def _frontend_available() -> bool:
    return settings.serve_frontend and _frontend_index().is_file()


def _frontend_file(path: str) -> Optional[Path]:
    dist_dir = _frontend_dist_dir()
    candidate = (dist_dir / path).resolve()
    try:
        candidate.relative_to(dist_dir)
    except ValueError:
        return None
    if candidate.is_file():
        return candidate
    return None


FRONTEND_IMMUTABLE_CACHE = "public, max-age=31536000, immutable"
FRONTEND_STABLE_CACHE = "public, max-age=86400, stale-while-revalidate=604800"
FRONTEND_NO_STORE_CACHE = "no-store, no-cache, must-revalidate, max-age=0"
STABLE_FRONTEND_FILES = {
    "favicon.png",
    "dagflow-fox-head.png",
    "brand/dagflow-circuit-bolt.png",
    "brand/dagflow-favicon-bolt-circuit.svg",
    "brand/dagflow-favicon-bolt-core.svg",
    "brand/dagflow-favicon-bolt-outline.svg",
}


def _frontend_response(path: Path, *, immutable: bool = False, stable: bool = False) -> FileResponse:
    cache_control = FRONTEND_NO_STORE_CACHE
    if immutable:
        cache_control = FRONTEND_IMMUTABLE_CACHE
    elif stable:
        cache_control = FRONTEND_STABLE_CACHE
    headers = {
        "Cache-Control": cache_control
    }
    return FileResponse(path, headers=headers)


class CachedStaticFiles(StaticFiles):
    def file_response(self, full_path, stat_result, scope, status_code=200):  # type: ignore[override]
        response = super().file_response(full_path, stat_result, scope, status_code)
        response.headers.setdefault("Cache-Control", "public, max-age=31536000, immutable")
        return response


frontend_assets_dir = _frontend_dist_dir() / "assets"
if settings.serve_frontend and frontend_assets_dir.is_dir():
    app.mount(
        "/assets",
        CachedStaticFiles(directory=str(frontend_assets_dir)),
        name="frontend-assets",
    )


@app.get("/api/health", tags=["health"])
def health():
    db_status = "ok"
    try:
        with SessionLocal() as db:
            db.execute(text("SELECT 1"))
    except Exception:
        db_status = "error"
    payload = {
        "status": "ok" if db_status == "ok" else "degraded",
        "app": settings.app_name,
        "version": __version__,
        "database": db_status,
    }
    if db_status != "ok":
        return JSONResponse(payload, status_code=503)
    return payload


@app.get("/__dagflow_network_check", include_in_schema=False)
def network_check(request: Request):
    """Tiny no-JS page to diagnose LAN/VPN reachability before loading React."""
    frontend_index = _frontend_index()
    client_host = request.client.host if request.client else "unknown"
    origin = request.headers.get("origin") or "(sin Origin header)"
    forwarded_for = request.headers.get("x-forwarded-for") or "(no aplica)"
    host = request.headers.get("host") or "(sin Host header)"
    rows = [
        ("Estado backend", "OK"),
        ("Host recibido", host),
        ("Cliente", client_host),
        ("X-Forwarded-For", forwarded_for),
        ("Origin", origin),
        ("Frontend servido", "si" if _frontend_available() else "no"),
        ("Ruta frontend", str(frontend_index)),
        ("Frontend existe", "si" if frontend_index.is_file() else "no"),
        ("CORS origins", ", ".join(settings.cors_origins) or "(vacío)"),
        ("CORS regex", settings.cors_origin_regex or "(vacío)"),
    ]
    table = "".join(
        f"<tr><th>{html.escape(str(label))}</th><td>{html.escape(str(value))}</td></tr>"
        for label, value in rows
    )
    return HTMLResponse(
        f"""<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Dagflow network check</title>
  <style>
    body {{
      margin: 0;
      min-height: 100vh;
      background: #080d16;
      color: #e6edf7;
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      display: grid;
      place-items: center;
      padding: 32px;
    }}
    main {{
      width: min(860px, 100%);
      border: 1px solid rgba(148, 163, 184, .28);
      border-radius: 18px;
      background: #101723;
      box-shadow: 0 24px 80px rgba(0, 0, 0, .35);
      overflow: hidden;
    }}
    header {{
      padding: 24px 28px;
      border-bottom: 1px solid rgba(148, 163, 184, .2);
      background: linear-gradient(135deg, rgba(174, 105, 42, .18), rgba(16, 23, 35, 0));
    }}
    h1 {{ margin: 0; font-size: 24px; }}
    p {{ margin: 8px 0 0; color: #9aa7b8; }}
    table {{ width: 100%; border-collapse: collapse; }}
    th, td {{
      padding: 13px 28px;
      border-bottom: 1px solid rgba(148, 163, 184, .14);
      text-align: left;
      vertical-align: top;
      font-size: 14px;
    }}
    th {{ width: 220px; color: #9aa7b8; font-weight: 700; }}
    td {{ font-family: ui-monospace, SFMono-Regular, Consolas, monospace; word-break: break-word; }}
    .actions {{ display: flex; gap: 12px; padding: 20px 28px 24px; flex-wrap: wrap; }}
    a {{
      color: #f8fbff;
      text-decoration: none;
      border: 1px solid rgba(148, 163, 184, .28);
      border-radius: 10px;
      padding: 10px 14px;
      background: rgba(255, 255, 255, .04);
    }}
    a.primary {{ background: #2f9968; border-color: #45c18a; }}
  </style>
</head>
<body>
  <main>
    <header>
      <h1>Dagflow está respondiendo por red</h1>
      <p>Si tus compañeros ven esta pantalla, el puerto llega. Si no la ven, el bloqueo está en VPN, firewall o ruta de red.</p>
    </header>
    <table>{table}</table>
    <div class="actions">
      <a class="primary" href="/">Abrir Dagflow</a>
      <a href="/api/health">Ver health JSON</a>
    </div>
  </main>
</body>
</html>"""
    )


@app.get("/", tags=["health"])
def root():
    if _frontend_available():
        return _frontend_response(_frontend_index())
    return {
        "message": "Dagflow backend is running.",
        "docs": "/docs" if settings.api_docs_enabled else None,
        "health": "/api/health",
    }


@app.get("/{full_path:path}", include_in_schema=False)
def frontend_spa(full_path: str):
    """Serve the compiled React app when Dagflow runs in Python-only mode."""
    if full_path.startswith(("api/", "docs", "redoc")) or full_path == "openapi.json":
        return JSONResponse({"detail": "Not Found"}, status_code=404)

    static_file = _frontend_file(full_path)
    if static_file:
        return _frontend_response(
            static_file,
            immutable=full_path.startswith(("assets/", "brand/")),
            stable=full_path in STABLE_FRONTEND_FILES,
        )

    if Path(full_path).suffix:
        return JSONResponse({"detail": "Not Found"}, status_code=404)

    if _frontend_available():
        return _frontend_response(_frontend_index())

    return JSONResponse(
        {
            "detail": "Frontend dist not found. Build it with `npm run build` "
            "or set SERVE_FRONTEND=false for API-only mode."
        },
        status_code=404,
    )
