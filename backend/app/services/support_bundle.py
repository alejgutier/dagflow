"""Build a bounded, privacy-preserving diagnostic bundle for support."""
from __future__ import annotations

import io
import json
import os
import platform
import re
import sys
from collections import Counter
from datetime import datetime
from importlib import metadata
from pathlib import Path
from typing import Any
from zipfile import ZIP_DEFLATED, ZipFile

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from .. import __version__
from ..config import settings
from ..models.execution import Execution, ExecutionLog, NodeExecution
from ..models.workflow import Workflow
from .runtime_security import is_sensitive_config_key, sanitize_log_line


SUPPORT_BUNDLE_SCHEMA = 1
MAX_BUNDLE_BYTES = 6 * 1024 * 1024
MAX_LOG_FILE_BYTES = 96 * 1024
MAX_DATABASE_LOG_ROWS = 500
MAX_EXECUTIONS = 50
_EMAIL_RE = re.compile(r"(?i)\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b")
_WINDOWS_USER_RE = re.compile(r"(?i)\b([A-Z]:\\Users\\)[^\\\s\"']+")
_POSIX_USER_RE = re.compile(r"(?<![A-Za-z0-9])/(?:Users|home)/[^/\s\"']+")


def sanitize_support_text(value: object) -> str:
    """Redact secrets and workstation identity from support-facing text."""
    sanitized = sanitize_log_line(str(value or "").replace("\x00", ""))
    home = str(Path.home())
    if home and home not in {"/", "."}:
        sanitized = sanitized.replace(home, "<HOME>")
        sanitized = sanitized.replace(home.replace("/", "\\"), "<HOME>")
    sanitized = _WINDOWS_USER_RE.sub(r"\1<USER>", sanitized)
    sanitized = _POSIX_USER_RE.sub("/<USER_HOME>", sanitized)
    return _EMAIL_RE.sub("<EMAIL>", sanitized)


def _safe_json_value(value: Any, *, key: str = "") -> Any:
    if value is None or isinstance(value, (bool, int, float)):
        return value
    if key and is_sensitive_config_key(key):
        return "***"
    if isinstance(value, dict):
        return {str(item_key): _safe_json_value(item, key=str(item_key)) for item_key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_safe_json_value(item) for item in value]
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, (str, Path)):
        return sanitize_support_text(value)
    return sanitize_support_text(value)


def _json_bytes(payload: Any) -> bytes:
    return json.dumps(_safe_json_value(payload), ensure_ascii=False, indent=2, sort_keys=True).encode("utf-8")


def _package_versions() -> dict[str, str]:
    versions: dict[str, str] = {}
    for package in ("fastapi", "sqlalchemy", "pydantic", "uvicorn", "numpy", "pandas", "polars", "pyarrow"):
        try:
            versions[package] = metadata.version(package)
        except metadata.PackageNotFoundError:
            versions[package] = "not-installed"
    return versions


def _database_integrity(db: Session) -> dict[str, str]:
    dialect = db.get_bind().dialect.name
    try:
        if dialect == "sqlite":
            result = str(db.execute(text("PRAGMA quick_check")).scalar_one())
            return {"status": "ok" if result.lower() == "ok" else "error", "result": result}
        db.execute(text("SELECT 1"))
        return {"status": "ok", "result": "connectivity-check"}
    except Exception as exc:  # The bundle must still be downloadable during incidents.
        db.rollback()
        return {"status": "error", "result": sanitize_support_text(exc)}


def _recent_executions(db: Session) -> tuple[list[dict[str, Any]], list[int]]:
    rows = db.scalars(select(Execution).order_by(Execution.created_at.desc()).limit(MAX_EXECUTIONS)).all()
    execution_ids = [row.id for row in rows]
    node_counts: dict[int, Counter[str]] = {execution_id: Counter() for execution_id in execution_ids}
    if execution_ids:
        grouped = db.execute(
            select(NodeExecution.execution_id, NodeExecution.status, func.count(NodeExecution.id))
            .where(NodeExecution.execution_id.in_(execution_ids))
            .group_by(NodeExecution.execution_id, NodeExecution.status)
        ).all()
        for execution_id, status_value, count in grouped:
            status_text = status_value.value if hasattr(status_value, "value") else str(status_value)
            node_counts[int(execution_id)][status_text] = int(count)
    result = []
    for row in rows:
        status_text = row.status.value if hasattr(row.status, "value") else str(row.status)
        result.append(
            {
                "id": row.id,
                "workflow": f"workflow-{row.workflow_id}",
                "status": status_text,
                "trigger": row.trigger,
                "state_version": row.state_version,
                "created_at": row.created_at,
                "started_at": row.started_at,
                "finished_at": row.finished_at,
                "recovery_attempt": row.recovery_attempt,
                "error": sanitize_support_text(row.error_message) if row.error_message else None,
                "node_status_counts": dict(node_counts[row.id]),
            }
        )
    return result, execution_ids


def _recent_database_logs(db: Session, execution_ids: list[int]) -> list[dict[str, Any]]:
    if not execution_ids:
        return []
    rows = db.scalars(
        select(ExecutionLog)
        .where(ExecutionLog.execution_id.in_(execution_ids))
        .order_by(ExecutionLog.id.desc())
        .limit(MAX_DATABASE_LOG_ROWS)
    ).all()
    return [
        {
            "id": row.id,
            "execution_id": row.execution_id,
            "node_key": sanitize_support_text(row.node_key) if row.node_key else None,
            "timestamp": row.timestamp,
            "stream": row.stream,
            "line": sanitize_support_text(row.line),
        }
        for row in reversed(rows)
    ]


def _application_log_tails() -> list[tuple[str, bytes]]:
    root = settings.logs_dir.expanduser()
    if not root.is_dir():
        return []
    candidates: list[Path] = []
    for item in root.iterdir():
        if item.is_file() and item.suffix.lower() in {".log", ".txt"}:
            candidates.append(item)
    def modified_at(item: Path) -> float:
        try:
            return item.stat().st_mtime
        except OSError:
            return 0.0

    candidates.sort(key=modified_at, reverse=True)
    result: list[tuple[str, bytes]] = []
    for index, item in enumerate(candidates[:3], start=1):
        try:
            with item.open("rb") as handle:
                handle.seek(0, os.SEEK_END)
                size = handle.tell()
                handle.seek(max(0, size - MAX_LOG_FILE_BYTES))
                raw = handle.read(MAX_LOG_FILE_BYTES)
            text_value = raw.decode("utf-8", errors="replace")
            sanitized = "\n".join(sanitize_support_text(line) for line in text_value.splitlines())
            result.append((f"logs/application-{index}.log", sanitized.encode("utf-8")))
        except OSError:
            continue
    return result


def _latest_startup_diagnostic() -> list[tuple[str, bytes]]:
    root = settings.logs_dir.expanduser()
    if not root.is_dir():
        return []
    candidates = list(root.glob("startup-diagnostic-*.json"))
    try:
        latest = max(candidates, key=lambda item: item.stat().st_mtime)
    except (ValueError, OSError):
        return []
    try:
        payload = json.loads(latest.read_text(encoding="utf-8", errors="replace"))
    except (OSError, json.JSONDecodeError):
        return []
    return [("startup/latest-diagnostic.json", _json_bytes(payload))]


def build_support_bundle(db: Session) -> bytes:
    """Return a compressed support bundle without secrets or business payloads."""
    executions, execution_ids = _recent_executions(db)
    status_counts = Counter(item["status"] for item in executions)
    workflow_count = int(db.scalar(select(func.count(Workflow.id))) or 0)
    execution_count = int(db.scalar(select(func.count(Execution.id))) or 0)
    integrity = _database_integrity(db)
    manifest = {
        "schema": SUPPORT_BUNDLE_SCHEMA,
        "generated_at": datetime.utcnow(),
        "application": {"name": settings.app_name, "version": __version__},
        "runtime": {
            "platform": platform.platform(),
            "architecture": platform.machine(),
            "python": platform.python_version(),
            "packaged": os.environ.get("DAGFLOW_DESKTOP_PACKAGED", "").strip().lower() in {"1", "true", "yes"},
        },
        "privacy": {
            "secrets_included": False,
            "xcoms_included": False,
            "node_configs_included": False,
            "user_identity_included": False,
        },
    }
    diagnostics = {
        "database": {"dialect": db.get_bind().dialect.name, "integrity": integrity},
        "storage": {
            "workspaces_exists": settings.workspaces_dir.is_dir(),
            "workspaces_writable": os.access(settings.workspaces_dir, os.W_OK),
            "logs_exists": settings.logs_dir.is_dir(),
            "logs_writable": os.access(settings.logs_dir, os.W_OK),
        },
        "frontend": {"index_exists": (settings.frontend_dist_path / "index.html").is_file()},
        "engine": {
            "dispatch_mode": settings.normalized_execution_dispatch_mode,
            "node_concurrency": settings.execution_node_concurrency,
        },
        "counts": {
            "workflows": workflow_count,
            "executions": execution_count,
            "recent_statuses": dict(status_counts),
        },
        "packages": _package_versions(),
    }

    entries: list[tuple[str, bytes]] = [
        ("manifest.json", _json_bytes(manifest)),
        ("diagnostics.json", _json_bytes(diagnostics)),
        ("executions/recent.json", _json_bytes(executions)),
        ("logs/execution-tail.json", _json_bytes(_recent_database_logs(db, execution_ids))),
        *_latest_startup_diagnostic(),
        *_application_log_tails(),
    ]
    buffer = io.BytesIO()
    raw_budget = 0
    with ZipFile(buffer, "w", compression=ZIP_DEFLATED, compresslevel=6) as archive:
        for name, content in entries:
            if raw_budget + len(content) > MAX_BUNDLE_BYTES:
                continue
            archive.writestr(name, content)
            raw_budget += len(content)
    content = buffer.getvalue()
    if len(content) > MAX_BUNDLE_BYTES:
        raise RuntimeError("El paquete de soporte excedió el límite seguro de tamaño.")
    return content
