from __future__ import annotations

import json
import re
import shutil
import tempfile
from datetime import datetime
from pathlib import Path
from typing import Any

from git import GitCommandError, Repo
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import __version__
from ..config import settings
from ..crud import workflow_versions as crud_versions
from ..database import database_write_lock
from ..engine import source_manager
from ..engine.scheduler import dagflow_scheduler
from ..models.edge import Edge
from ..models.execution_pool import ExecutionPool
from ..models.execution_queue import ExecutionQueue
from ..models.global_variable import GlobalVariable
from ..models.integration_connection import IntegrationConnection, IntegrationProvider
from ..models.node import Node
from ..models.project import Project, ProjectSource
from ..models.schedule import Schedule, ScheduleFrequency
from ..models.user import User
from ..models.user_setting import UserSetting
from ..models.workflow import Workflow
from ..models.workflow_trigger import WorkflowTrigger, WorkflowTriggerStatus
from ..models.workflow_version import WorkflowVersion
from .runtime_security import is_sensitive_config_key


BACKUP_KIND = "dagflow_instance_backup"
BACKUP_FORMAT_VERSION = "1.0"
BACKUP_AZURE_PATH = ".dagflow/operational-handoff.json"

_SECRET_REF_RE = re.compile(r"(^|_)(secret_id|vault_secret_id|password_secret_id|client_secret_secret_id)$", re.IGNORECASE)
_LOCAL_PATH_RE = re.compile(r"^(~|/Users/|/home/|/Volumes/|[A-Za-z]:[\\/]|\\\\)", re.IGNORECASE)


def _enum_value(value: Any) -> str:
    return str(getattr(value, "value", value) or "")


def _dt(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


def _int_or_none(value: Any) -> int | None:
    try:
        if value in (None, ""):
            return None
        return int(value)
    except (TypeError, ValueError):
        return None


def _unique_name(existing: set[str], base: str) -> str:
    clean = (base or "importado").strip() or "importado"
    if clean not in existing:
        existing.add(clean)
        return clean
    suffix = 2
    while f"{clean} ({suffix})" in existing:
        suffix += 1
    name = f"{clean} ({suffix})"
    existing.add(name)
    return name


def _looks_like_local_path(value: Any) -> bool:
    if not isinstance(value, str):
        return False
    text = value.strip()
    return bool(text and _LOCAL_PATH_RE.search(text))


def _path_review(plan: dict[str, Any], *, context: str, field: str, value: Any) -> None:
    if _looks_like_local_path(value):
        plan["local_paths_to_review"].append({"context": context, "field": field, "value": value})


def _secret_ref(plan: dict[str, Any], *, context: str, path: str, reason: str) -> None:
    plan["secret_references"].append({"context": context, "path": path, "reason": reason})


def _sanitize_json(value: Any, plan: dict[str, Any], *, context: str, path: str = "") -> Any:
    if isinstance(value, dict):
        output: dict[str, Any] = {}
        for key, child in value.items():
            child_path = f"{path}.{key}" if path else str(key)
            key_text = str(key)
            if _SECRET_REF_RE.search(key_text):
                if child not in (None, "", 0):
                    _secret_ref(plan, context=context, path=child_path, reason="referencia a bóveda removida")
                output[key] = None
                continue
            if is_sensitive_config_key(key_text):
                if child not in (None, "", [], {}):
                    _secret_ref(plan, context=context, path=child_path, reason="valor sensible inline removido")
                output[key] = None
                continue
            output[key] = _sanitize_json(child, plan, context=context, path=child_path)
        return output
    if isinstance(value, list):
        return [_sanitize_json(item, plan, context=context, path=f"{path}[{index}]") for index, item in enumerate(value)]
    _path_review(plan, context=context, field=path or "value", value=value)
    return value


def _sanitize_graph_snapshot(snapshot: dict[str, Any], plan: dict[str, Any], *, context: str) -> dict[str, Any]:
    clean = dict(snapshot or {})
    nodes = []
    for node in clean.get("nodes") or []:
        node_copy = dict(node or {})
        node_context = f"{context} nodo {node_copy.get('node_key') or node_copy.get('name') or '?'}"
        node_copy["config"] = _sanitize_json(node_copy.get("config") or {}, plan, context=node_context)
        nodes.append(node_copy)
    clean["nodes"] = nodes
    clean["edges"] = list(clean.get("edges") or [])
    clean["canvas_notes"] = list(clean.get("canvas_notes") or [])
    return clean


def _sanitize_user_settings(settings: dict[str, Any], plan: dict[str, Any]) -> dict[str, Any]:
    clean = _sanitize_json(settings or {}, plan, context="Preferencias de usuario")
    etl = clean.get("etl")
    if isinstance(etl, dict) and _looks_like_local_path(etl.get("cache_dir")):
        _path_review(plan, context="Preferencias de usuario", field="etl.cache_dir", value=etl.get("cache_dir"))
        etl.pop("cache_dir", None)
        plan["warnings"].append(
            "No se restauró etl.cache_dir porque suele apuntar a carpetas de otro usuario; Dagflow usará el valor por defecto del nuevo equipo."
        )
    return clean


def _sanitized_variable(variable: GlobalVariable, plan: dict[str, Any]) -> dict[str, Any]:
    redacted = is_sensitive_config_key(variable.key)
    if redacted:
        _secret_ref(
            plan,
            context=f"Variable global {variable.key}",
            path="value",
            reason="variable con nombre sensible; valor no exportado",
        )
    return {
        "source_variable_id": variable.id,
        "key": variable.key,
        "value": None if redacted else variable.value,
        "value_redacted": redacted,
        "description": variable.description,
        "is_active": variable.is_active and not redacted,
        "created_at": _dt(variable.created_at),
        "updated_at": _dt(variable.updated_at),
    }


def _workflow_export(workflow: Workflow, plan: dict[str, Any]) -> dict[str, Any]:
    graph_payload = crud_versions.graph_payload_from_workflow(workflow)
    graph_snapshot = _sanitize_graph_snapshot(
        crud_versions.snapshot_from_payload(graph_payload),
        plan,
        context=f"Workflow {workflow.name}",
    )
    versions = [
        {
            "source_version_id": version.id,
            "version_number": version.version_number,
            "saved_at": _dt(version.saved_at),
            "comment": version.comment,
            "source": version.source,
            "graph_snapshot": _sanitize_graph_snapshot(
                version.graph_snapshot or {},
                plan,
                context=f"Workflow {workflow.name} version {version.version_number}",
            ),
        }
        for version in sorted(workflow.versions or [], key=lambda item: item.version_number)
    ]
    return {
        "source_workflow_id": workflow.id,
        "workflow": {
            "name": workflow.name,
            "description": workflow.description,
            "parameters": _sanitize_json(workflow.parameters or {}, plan, context=f"Workflow {workflow.name} parametros"),
            "canvas_notes": _sanitize_json(workflow.canvas_notes or [], plan, context=f"Workflow {workflow.name} notas"),
            "is_active": workflow.is_active,
            "is_pinned": workflow.is_pinned,
        },
        "nodes": graph_snapshot["nodes"],
        "edges": graph_snapshot["edges"],
        "canvas_notes": graph_snapshot["canvas_notes"],
        "versions": versions,
    }


def export_instance_backup(db: Session, user: User) -> dict[str, Any]:
    plan: dict[str, Any] = {
        "secret_references": [],
        "connections_to_validate": [],
        "local_paths_to_review": [],
        "variables_to_resolve": [],
        "projects_to_reconnect": [],
        "schedules_restore_paused": True,
        "warnings": [],
    }

    workflows = [
        workflow
        for workflow in db.scalars(
            select(Workflow)
            .where(Workflow.owner_id == user.id, Workflow.development_mode.is_(False))
            .order_by(Workflow.is_pinned.desc(), Workflow.updated_at.desc(), Workflow.id.desc())
        ).all()
    ]
    workflow_ids = {workflow.id for workflow in workflows}

    settings_row = db.scalar(select(UserSetting).where(UserSetting.owner_id == user.id))
    variables = list(
        db.scalars(select(GlobalVariable).where(GlobalVariable.owner_id == user.id).order_by(GlobalVariable.key.asc())).all()
    )
    projects = list(db.scalars(select(Project).where(Project.owner_id == user.id).order_by(Project.name.asc())).all())
    connections = list(
        db.scalars(select(IntegrationConnection).where(IntegrationConnection.owner_id == user.id).order_by(IntegrationConnection.name.asc())).all()
    )
    pools = list(db.scalars(select(ExecutionPool).where(ExecutionPool.owner_id == user.id).order_by(ExecutionPool.name.asc())).all())
    queues = list(db.scalars(select(ExecutionQueue).where(ExecutionQueue.owner_id == user.id).order_by(ExecutionQueue.name.asc())).all())
    schedules = list(
        db.scalars(select(Schedule).where(Schedule.workflow_id.in_(workflow_ids)).order_by(Schedule.id.asc())).all()
        if workflow_ids
        else []
    )
    triggers = list(
        db.scalars(
            select(WorkflowTrigger)
            .where(WorkflowTrigger.source_workflow_id.in_(workflow_ids))
            .where(WorkflowTrigger.target_workflow_id.in_(workflow_ids))
            .order_by(WorkflowTrigger.id.asc())
        ).all()
        if workflow_ids
        else []
    )

    project_exports = []
    for project in projects:
        context = f"Proyecto {project.name}"
        _path_review(plan, context=context, field="local_path", value=project.local_path)
        _path_review(plan, context=context, field="venv_path", value=project.venv_path)
        if project.source == ProjectSource.AZURE_DEVOPS:
            plan["projects_to_reconnect"].append(
                {
                    "source_project_id": project.id,
                    "name": project.name,
                    "reason": "PAT de Azure no se exporta",
                }
            )
        project_exports.append(
            {
                "source_project_id": project.id,
                "name": project.name,
                "description": project.description,
                "source": _enum_value(project.source),
                "local_path": project.local_path,
                "repo_url": project.repo_url,
                "repo_branch": project.repo_branch,
                "preserve_local_source": project.preserve_local_source,
                "entry_point": project.entry_point,
                "run_as_module": project.run_as_module,
                "python_executable": project.python_executable,
                "venv_path": project.venv_path,
                "default_args": project.default_args,
                "install_requirements": project.install_requirements,
                "install_requirements_policy": project.install_requirements_policy,
                "upgrade_requirements": project.upgrade_requirements,
                "requires_reconnect": project.source == ProjectSource.AZURE_DEVOPS,
            }
        )

    connection_exports = []
    for conn in connections:
        context = f"Conexión {conn.name}"
        config = _sanitize_json(conn.config or {}, plan, context=context)
        needs_secret = conn.provider == IntegrationProvider.MICROSOFT_OUTLOOK
        if needs_secret:
            _secret_ref(plan, context=context, path="client_secret", reason="client_secret no se exporta")
        plan["connections_to_validate"].append(
            {
                "source_connection_id": conn.id,
                "name": conn.name,
                "provider": _enum_value(conn.provider),
                "reason": "validar DSN/credenciales en el nuevo usuario",
            }
        )
        connection_exports.append(
            {
                "source_connection_id": conn.id,
                "name": conn.name,
                "provider": _enum_value(conn.provider),
                "tenant_id": conn.tenant_id,
                "client_id": conn.client_id if not is_sensitive_config_key("client_id") else None,
                "default_mailbox": conn.default_mailbox,
                "config": config,
                "is_active": bool(conn.is_active and conn.provider == IntegrationProvider.IMPALA_ODBC),
                "requires_secret": needs_secret,
            }
        )

    variable_exports = [_sanitized_variable(variable, plan) for variable in variables]
    plan["variables_to_resolve"] = [
        {"key": item["key"], "reason": "valor sensible no exportado"}
        for item in variable_exports
        if item.get("value_redacted")
    ]

    workflow_exports = [_workflow_export(workflow, plan) for workflow in workflows]

    backup = {
        "kind": BACKUP_KIND,
        "format_version": BACKUP_FORMAT_VERSION,
        "dagflow_version": __version__,
        "created_at": datetime.utcnow().replace(microsecond=0).isoformat() + "Z",
        "created_by": {
            "id": user.id,
            "username": user.username,
            "email": user.email,
        },
        "safety": {
            "secret_vault_exported": False,
            "secret_values_exported": False,
            "executions_exported": False,
            "logs_exported": False,
            "cache_exported": False,
            "schedules_restore_active_by_default": False,
        },
        "manifest": {
            "counts": {
                "workflows": len(workflow_exports),
                "nodes": sum(len(item["nodes"]) for item in workflow_exports),
                "edges": sum(len(item["edges"]) for item in workflow_exports),
                "versions": sum(len(item["versions"]) for item in workflow_exports),
                "schedules": len(schedules),
                "triggers": len(triggers),
                "projects": len(project_exports),
                "connections": len(connection_exports),
                "variables": len(variable_exports),
                "pools": len(pools),
                "queues": len(queues),
                "secret_references": len(plan["secret_references"]),
            },
            "omitted": [
                "secret_values",
                "secret_vault",
                "executions",
                "node_logs",
                "xcom_cache",
                "etl_cache_files",
                "azure_personal_access_tokens",
            ],
        },
        "data": {
            "user_settings": _sanitize_user_settings(settings_row.settings if settings_row else {}, plan),
            "variables": variable_exports,
            "projects": project_exports,
            "connections": connection_exports,
            "pools": [
                {
                    "source_pool_id": pool.id,
                    "name": pool.name,
                    "description": pool.description,
                    "slots": pool.slots,
                    "is_active": pool.is_active,
                }
                for pool in pools
            ],
            "queues": [
                {
                    "source_queue_id": queue.id,
                    "name": queue.name,
                    "description": queue.description,
                    "workers": queue.workers,
                    "is_active": queue.is_active,
                }
                for queue in queues
            ],
            "workflows": workflow_exports,
            "workflow_triggers": [
                {
                    "source_trigger_id": trigger.id,
                    "source_workflow_id": trigger.source_workflow_id,
                    "target_workflow_id": trigger.target_workflow_id,
                    "on_status": _enum_value(trigger.on_status),
                    "is_active": trigger.is_active,
                }
                for trigger in triggers
            ],
            "schedules": [
                {
                    "source_schedule_id": schedule.id,
                    "source_workflow_id": schedule.workflow_id,
                    "name": schedule.name,
                    "frequency": _enum_value(schedule.frequency),
                    "run_at_time": schedule.run_at_time,
                    "day_of_week": schedule.day_of_week,
                    "day_of_month": schedule.day_of_month,
                    "cron_expression": schedule.cron_expression,
                    "run_once_at": _dt(schedule.run_once_at),
                    "is_active": schedule.is_active,
                    "catchup_enabled": schedule.catchup_enabled,
                    "catchup_window_days": schedule.catchup_window_days,
                    "catchup_max_runs": schedule.catchup_max_runs,
                    "execution_mode": schedule.execution_mode,
                    "condition_type": schedule.condition_type,
                    "condition_config": _sanitize_json(
                        schedule.condition_config or {},
                        plan,
                        context=f"Calendarización {schedule.name}",
                    ),
                }
                for schedule in schedules
            ],
        },
        "restore_plan": plan,
    }
    backup["manifest"]["counts"]["secret_references"] = len(plan["secret_references"])
    return backup


def _upsert_user_settings(db: Session, owner_id: int, settings: dict[str, Any]) -> bool:
    if not settings:
        return False
    row = db.scalar(select(UserSetting).where(UserSetting.owner_id == owner_id))
    if row is None:
        db.add(UserSetting(owner_id=owner_id, settings=settings))
        return True
    row.settings = _deep_merge(row.settings or {}, settings)
    row.updated_at = datetime.utcnow()
    db.add(row)
    return True


def _project_source(value: Any) -> ProjectSource:
    try:
        return ProjectSource(str(value or ProjectSource.LOCAL.value))
    except ValueError:
        return ProjectSource.LOCAL


def _connection_provider(value: Any) -> IntegrationProvider | None:
    try:
        return IntegrationProvider(str(value or ""))
    except ValueError:
        return None


def _schedule_frequency(value: Any) -> ScheduleFrequency:
    try:
        return ScheduleFrequency(str(value or ScheduleFrequency.DAILY.value))
    except ValueError:
        return ScheduleFrequency.DAILY


def _trigger_status(value: Any) -> WorkflowTriggerStatus:
    try:
        return WorkflowTriggerStatus(str(value or WorkflowTriggerStatus.SUCCESS.value))
    except ValueError:
        return WorkflowTriggerStatus.SUCCESS


def _deep_merge(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    merged = dict(base or {})
    for key, value in (override or {}).items():
        if isinstance(value, dict) and isinstance(merged.get(key), dict):
            merged[key] = _deep_merge(merged[key], value)
        else:
            merged[key] = value
    return merged


def _backup_counts(payload: dict[str, Any]) -> dict[str, int]:
    data = payload.get("data") or {}
    workflows = list(data.get("workflows") or [])
    return {
        "workflows": len(workflows),
        "nodes": sum(len(item.get("nodes") or []) for item in workflows),
        "schedules": len(data.get("schedules") or []),
        "projects": len(data.get("projects") or []),
        "connections": len(data.get("connections") or []),
        "variables": len(data.get("variables") or []),
        "pools": len(data.get("pools") or []),
        "queues": len(data.get("queues") or []),
    }


def _validate_backup_payload(payload: dict[str, Any]) -> None:
    if payload.get("kind") != BACKUP_KIND:
        raise ValueError("El archivo no es una transferencia operativa de Dagflow.")
    version = str(payload.get("format_version") or "")
    if version != BACKUP_FORMAT_VERSION:
        raise ValueError(
            f"La transferencia usa format_version '{version or 'desconocida'}'; "
            f"esta versión de Dagflow admite '{BACKUP_FORMAT_VERSION}'."
        )
    if not isinstance(payload.get("data"), dict):
        raise ValueError("La transferencia no contiene una sección data válida.")
    from .development_nodes import iter_development_nodes

    for workflow in payload["data"].get("workflows") or []:
        groups = [workflow.get("nodes")]
        groups.extend((version.get("graph_snapshot") or {}).get("nodes") for version in workflow.get("versions") or [])
        if any(next(iter_development_nodes(nodes), None) is not None for nodes in groups):
            raise ValueError("La transferencia contiene nodos de desarrollo que requieren un flujo de prueba.")


def inspect_instance_backup(payload: dict[str, Any]) -> dict[str, Any]:
    """Validate a portable handoff and return a safe, actionable preview."""

    _validate_backup_payload(payload)
    plan = dict(payload.get("restore_plan") or {})
    counts = _backup_counts(payload)
    actions = [
        {
            "key": "secrets",
            "label": "Resolver secretos y valores sensibles",
            "count": len(plan.get("secret_references") or []) + len(plan.get("variables_to_resolve") or []),
            "target": "/secrets",
        },
        {
            "key": "connections",
            "label": "Validar conexiones con la identidad receptora",
            "count": len(plan.get("connections_to_validate") or []),
            "target": "/connections",
        },
        {
            "key": "projects",
            "label": "Reconectar proyectos y credenciales de Azure",
            "count": len(plan.get("projects_to_reconnect") or []),
            "target": "/projects",
        },
        {
            "key": "paths",
            "label": "Revisar rutas locales del nuevo perfil",
            "count": len(plan.get("local_paths_to_review") or []),
            "target": "/projects",
        },
        {
            "key": "schedules",
            "label": "Validar y activar calendarizaciones",
            "count": counts["schedules"],
            "target": "/schedules",
        },
    ]
    return {
        "kind": BACKUP_KIND,
        "format_version": BACKUP_FORMAT_VERSION,
        "dagflow_version": str(payload.get("dagflow_version") or ""),
        "created_at": payload.get("created_at"),
        "created_by": dict(payload.get("created_by") or {}),
        "counts": counts,
        "safety": dict(payload.get("safety") or {}),
        "actions": actions,
        "restore_plan": plan,
        "can_restore": True,
        "schedules_restore_paused": True,
    }


def _azure_backup_context(repo_url: str, azure_pat: str | None, *, action: str) -> tuple[str, str, str]:
    public_url = source_manager.validate_azure_repo_url(repo_url)
    pat = str(azure_pat or "").strip() or settings.azure_devops_pat
    if not pat:
        raise RuntimeError(
            f"Falta Personal Access Token para {action} la transferencia en Azure DevOps. "
            "Ingresa un PAT para esta operación o configura AZURE_DEVOPS_PAT."
        )
    return public_url, pat, source_manager.authenticated_url(public_url, pat)


def _clone_azure_backup_repo(repo_url: str, branch: str, azure_pat: str | None, *, action: str):
    public_url, pat, auth_url = _azure_backup_context(repo_url, azure_pat, action=action)
    safe_branch = source_manager._repo_branch(branch or "master")
    temp_root = Path(tempfile.mkdtemp(prefix="dagflow_handoff_"))
    try:
        repo_dir = temp_root / "repo"
        repo = Repo.clone_from(auth_url, repo_dir, branch=safe_branch, env=source_manager._git_env())
        return public_url, pat, auth_url, safe_branch, temp_root, repo_dir, repo
    except GitCommandError as exc:
        shutil.rmtree(temp_root, ignore_errors=True)
        detail = source_manager._sanitize_git_error(exc, pat=pat, auth_url=auth_url, public_url=public_url)
        raise RuntimeError(detail) from exc


def publish_instance_backup_to_azure(
    db: Session,
    user: User,
    *,
    repo_url: str,
    branch: str = "master",
    commit_message: str | None = None,
    azure_pat: str | None = None,
) -> dict[str, Any]:
    context = _clone_azure_backup_repo(repo_url, branch, azure_pat, action="publicar")
    public_url, pat, auth_url, safe_branch, temp_root, repo_dir, repo = context
    try:
        target = repo_dir / BACKUP_AZURE_PATH
        target.parent.mkdir(parents=True, exist_ok=True)
        payload = export_instance_backup(db, user)
        target.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        repo.git.add(BACKUP_AZURE_PATH)
        if not repo.is_dirty(untracked_files=True):
            return {
                "ok": True,
                "repo_url": public_url,
                "branch": safe_branch,
                "path": BACKUP_AZURE_PATH,
                "commit": None,
                "message": "La transferencia de Azure ya está actualizada.",
            }
        repo.index.commit(commit_message or f"Update Dagflow operational handoff for {user.username}")
        commit = repo.head.commit.hexsha
        repo.git.push("origin", safe_branch)
        return {
            "ok": True,
            "repo_url": public_url,
            "branch": safe_branch,
            "path": BACKUP_AZURE_PATH,
            "commit": commit,
            "message": "Transferencia operativa publicada en Azure DevOps.",
        }
    except GitCommandError as exc:
        detail = source_manager._sanitize_git_error(exc, pat=pat, auth_url=auth_url, public_url=public_url)
        raise RuntimeError(detail) from exc
    finally:
        shutil.rmtree(temp_root, ignore_errors=True)


def load_instance_backup_from_azure(
    *,
    repo_url: str,
    branch: str = "master",
    azure_pat: str | None = None,
) -> tuple[dict[str, Any], dict[str, str]]:
    context = _clone_azure_backup_repo(repo_url, branch, azure_pat, action="leer")
    public_url, _pat, _auth_url, safe_branch, temp_root, repo_dir, _repo = context
    try:
        target = repo_dir / BACKUP_AZURE_PATH
        if not target.is_file():
            raise ValueError(
                f"La rama '{safe_branch}' no contiene {BACKUP_AZURE_PATH}. "
                "Primero publica una transferencia operativa desde Dagflow."
            )
        if target.stat().st_size > 100 * 1024 * 1024:
            raise ValueError("La transferencia supera el límite seguro de 100 MB.")
        try:
            payload = json.loads(target.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise ValueError("La transferencia guardada en Azure no es un JSON válido.") from exc
        _validate_backup_payload(payload)
        return payload, {"repo_url": public_url, "branch": safe_branch, "path": BACKUP_AZURE_PATH}
    finally:
        shutil.rmtree(temp_root, ignore_errors=True)


def _remap_config_ids(config: dict[str, Any], maps: dict[str, dict[int, int]], warnings: list[str], context: str) -> dict[str, Any]:
    output = dict(config or {})
    for field, map_name in (("project_id", "projects"), ("connection_id", "connections"), ("pool_id", "pools"), ("queue_id", "queues")):
        old_id = _int_or_none(output.get(field))
        if old_id is None:
            continue
        mapped = maps[map_name].get(old_id)
        if mapped is None:
            output[field] = None
            warnings.append(f"{context}: se limpió {field} porque el recurso no existe en el destino.")
        else:
            output[field] = mapped
    return output


def _remap_snapshot(snapshot: dict[str, Any], maps: dict[str, dict[int, int]], warnings: list[str], context: str) -> dict[str, Any]:
    clean = dict(snapshot or {})
    next_nodes = []
    for raw_node in clean.get("nodes") or []:
        node = dict(raw_node or {})
        node_context = f"{context} nodo {node.get('node_key') or node.get('name') or '?'}"
        node["config"] = _remap_config_ids(node.get("config") or {}, maps, warnings, node_context)
        for field, map_name in (("pool_id", "pools"), ("queue_id", "queues")):
            old_id = _int_or_none(node.get(field))
            if old_id is not None:
                node[field] = maps[map_name].get(old_id)
        next_nodes.append(node)
    clean["nodes"] = next_nodes
    clean["edges"] = list(clean.get("edges") or [])
    clean["canvas_notes"] = list(clean.get("canvas_notes") or [])
    return clean


def restore_instance_backup(db: Session, payload: dict[str, Any], user: User) -> dict[str, Any]:
    _validate_backup_payload(payload)

    data = payload.get("data") or {}
    warnings: list[str] = []
    maps: dict[str, dict[int, int]] = {
        "projects": {},
        "connections": {},
        "workflows": {},
        "pools": {},
        "queues": {},
    }
    counts = {
        "projects_created": 0,
        "projects_reused": 0,
        "connections_created": 0,
        "connections_reused": 0,
        "workflows_created": 0,
        "schedules_created": 0,
        "workflow_triggers_created": 0,
        "variables_created": 0,
        "variables_updated": 0,
        "variables_skipped": 0,
        "pools_created": 0,
        "pools_updated": 0,
        "queues_created": 0,
        "queues_updated": 0,
        "user_settings_updated": 0,
    }

    with database_write_lock():
        if _upsert_user_settings(db, user.id, data.get("user_settings") or {}):
            counts["user_settings_updated"] = 1

        for item in data.get("variables") or []:
            key = str(item.get("key") or "").strip()
            if not key:
                continue
            if item.get("value_redacted"):
                counts["variables_skipped"] += 1
                warnings.append(f"Variable '{key}': valor sensible no restaurado; créala manualmente si aplica.")
                continue
            existing = db.scalar(select(GlobalVariable).where(GlobalVariable.owner_id == user.id).where(GlobalVariable.key == key))
            if existing:
                existing.value = str(item.get("value") or "")
                existing.description = item.get("description")
                existing.is_active = bool(item.get("is_active", True))
                existing.updated_at = datetime.utcnow()
                db.add(existing)
                counts["variables_updated"] += 1
            else:
                db.add(
                    GlobalVariable(
                        owner_id=user.id,
                        key=key,
                        value=str(item.get("value") or ""),
                        description=item.get("description"),
                        is_active=bool(item.get("is_active", True)),
                    )
                )
                counts["variables_created"] += 1

        for item in data.get("pools") or []:
            name = str(item.get("name") or "").strip()
            if not name:
                continue
            existing = db.scalar(select(ExecutionPool).where(ExecutionPool.owner_id == user.id).where(func.lower(ExecutionPool.name) == name.lower()))
            if existing:
                existing.description = item.get("description")
                existing.slots = int(item.get("slots") or existing.slots or 1)
                existing.is_active = bool(item.get("is_active", True))
                existing.updated_at = datetime.utcnow()
                db.add(existing)
                pool = existing
                counts["pools_updated"] += 1
            else:
                pool = ExecutionPool(
                    owner_id=user.id,
                    name=name,
                    description=item.get("description"),
                    slots=int(item.get("slots") or 1),
                    is_active=bool(item.get("is_active", True)),
                )
                db.add(pool)
                db.flush()
                counts["pools_created"] += 1
            source_id = _int_or_none(item.get("source_pool_id"))
            if source_id is not None:
                maps["pools"][source_id] = pool.id

        for item in data.get("queues") or []:
            name = str(item.get("name") or "").strip()
            if not name:
                continue
            existing = db.scalar(select(ExecutionQueue).where(ExecutionQueue.owner_id == user.id).where(func.lower(ExecutionQueue.name) == name.lower()))
            if existing:
                existing.description = item.get("description")
                existing.workers = int(item.get("workers") or existing.workers or 1)
                existing.is_active = bool(item.get("is_active", True))
                existing.updated_at = datetime.utcnow()
                db.add(existing)
                queue = existing
                counts["queues_updated"] += 1
            else:
                queue = ExecutionQueue(
                    owner_id=user.id,
                    name=name,
                    description=item.get("description"),
                    workers=int(item.get("workers") or 1),
                    is_active=bool(item.get("is_active", True)),
                )
                db.add(queue)
                db.flush()
                counts["queues_created"] += 1
            source_id = _int_or_none(item.get("source_queue_id"))
            if source_id is not None:
                maps["queues"][source_id] = queue.id

        for item in data.get("projects") or []:
            name = str(item.get("name") or "").strip() or "Proyecto importado"
            existing = db.scalar(select(Project).where(Project.owner_id == user.id).where(func.lower(Project.name) == name.lower()))
            source = _project_source(item.get("source"))
            if existing:
                project = existing
                counts["projects_reused"] += 1
            else:
                project = Project(owner_id=user.id, name=name)
                db.add(project)
                db.flush()
                counts["projects_created"] += 1
            project.description = item.get("description")
            project.source = source
            project.local_path = item.get("local_path")
            project.repo_url = item.get("repo_url")
            project.repo_branch = item.get("repo_branch") or "master"
            if "preserve_local_source" in item:
                project.preserve_local_source = item["preserve_local_source"] is True
            project.azure_pat = None
            project.entry_point = item.get("entry_point")
            project.run_as_module = bool(item.get("run_as_module", True))
            project.python_executable = item.get("python_executable")
            project.venv_path = item.get("venv_path")
            project.default_args = item.get("default_args")
            project.install_requirements = bool(item.get("install_requirements", True)) and not bool(project.venv_path)
            project.install_requirements_policy = str(item.get("install_requirements_policy") or "missing_only")
            project.upgrade_requirements = bool(item.get("upgrade_requirements", False))
            db.add(project)
            source_id = _int_or_none(item.get("source_project_id"))
            if source_id is not None:
                maps["projects"][source_id] = project.id
            if source == ProjectSource.AZURE_DEVOPS:
                warnings.append(f"Proyecto '{name}': PAT de Azure no se restauró; reconéctalo si lo necesitas.")

        for item in data.get("connections") or []:
            provider = _connection_provider(item.get("provider"))
            if provider is None:
                warnings.append(f"Conexión '{item.get('name') or 'importada'}': proveedor no soportado; se omitió.")
                continue
            name = str(item.get("name") or "").strip() or "Conexión importada"
            existing = db.scalar(
                select(IntegrationConnection)
                .where(IntegrationConnection.owner_id == user.id)
                .where(IntegrationConnection.provider == provider)
                .where(func.lower(IntegrationConnection.name) == name.lower())
            )
            if existing:
                conn = existing
                counts["connections_reused"] += 1
            else:
                conn = IntegrationConnection(
                    owner_id=user.id,
                    name=name,
                    provider=provider,
                    tenant_id="-",
                    client_id="-",
                    client_secret="-",
                    default_mailbox="-",
                    config={},
                    is_active=False,
                )
                db.add(conn)
                db.flush()
                counts["connections_created"] += 1
            conn.tenant_id = item.get("tenant_id") or "-"
            conn.client_id = item.get("client_id") or "-"
            conn.client_secret = "-"
            conn.default_mailbox = item.get("default_mailbox") or "-"
            conn.config = item.get("config") or {}
            conn.is_active = bool(item.get("is_active", False)) and provider == IntegrationProvider.IMPALA_ODBC
            conn.last_health_status = None
            conn.last_health_checked_at = None
            conn.last_health_message = None
            conn.last_health_latency_ms = None
            db.add(conn)
            source_id = _int_or_none(item.get("source_connection_id"))
            if source_id is not None:
                maps["connections"][source_id] = conn.id
            if provider == IntegrationProvider.MICROSOFT_OUTLOOK:
                warnings.append(f"Conexión '{name}': credenciales no restauradas; quedó inactiva.")

        existing_workflow_names = {
            name
            for name in db.scalars(select(Workflow.name).where(Workflow.owner_id == user.id)).all()
        }
        for item in data.get("workflows") or []:
            meta = item.get("workflow") or {}
            name = _unique_name(existing_workflow_names, str(meta.get("name") or "Workflow importado"))
            workflow = Workflow(
                owner_id=user.id,
                name=name,
                description=meta.get("description"),
                parameters=meta.get("parameters") or {},
                canvas_notes=item.get("canvas_notes") or meta.get("canvas_notes") or [],
                is_active=bool(meta.get("is_active", True)),
                is_pinned=bool(meta.get("is_pinned", False)),
            )
            db.add(workflow)
            db.flush()
            for raw_node in item.get("nodes") or []:
                node_data = dict(raw_node or {})
                node_context = f"Workflow '{name}' nodo '{node_data.get('name') or node_data.get('node_key')}'"
                node_data["config"] = _remap_config_ids(node_data.get("config") or {}, maps, warnings, node_context)
                for field, map_name in (("pool_id", "pools"), ("queue_id", "queues")):
                    old_id = _int_or_none(node_data.get(field))
                    if old_id is not None:
                        node_data[field] = maps[map_name].get(old_id)
                db.add(
                    Node(
                        workflow_id=workflow.id,
                        node_key=str(node_data.get("node_key") or ""),
                        name=str(node_data.get("name") or "Nodo"),
                        type=node_data.get("type") or "python_script",
                        config=node_data.get("config") or {},
                        position_x=float(node_data.get("position_x") or 0),
                        position_y=float(node_data.get("position_y") or 0),
                        max_retries=int(node_data.get("max_retries") or 0),
                        retry_delay_seconds=int(node_data.get("retry_delay_seconds") or 0),
                        retry_backoff_multiplier=float(node_data.get("retry_backoff_multiplier") or 1),
                        retry_max_delay_seconds=int(node_data.get("retry_max_delay_seconds") or 0),
                        retry_jitter_seconds=int(node_data.get("retry_jitter_seconds") or 0),
                        pool_id=node_data.get("pool_id"),
                        pool_slots=int(node_data.get("pool_slots") or 1),
                        queue_id=node_data.get("queue_id"),
                        timeout_seconds=int(node_data.get("timeout_seconds") or 0),
                        sla_seconds=int(node_data.get("sla_seconds") or 0),
                        deadline_seconds=int(node_data.get("deadline_seconds") or 0),
                        description=node_data.get("description"),
                    )
                )
            for raw_edge in item.get("edges") or []:
                edge_data = dict(raw_edge or {})
                db.add(
                    Edge(
                        workflow_id=workflow.id,
                        source_node_key=str(edge_data.get("source_node_key") or ""),
                        target_node_key=str(edge_data.get("target_node_key") or ""),
                        condition=str(edge_data.get("condition") or "on_success"),
                        label=edge_data.get("label"),
                    )
                )
            db.flush()
            source_workflow_id = _int_or_none(item.get("source_workflow_id"))
            if source_workflow_id is not None:
                maps["workflows"][source_workflow_id] = workflow.id
            counts["workflows_created"] += 1

            for raw_version in item.get("versions") or []:
                version_number = _int_or_none(raw_version.get("version_number"))
                snapshot = _remap_snapshot(
                    raw_version.get("graph_snapshot") or {},
                    maps,
                    warnings,
                    f"Workflow '{name}' version {version_number or '?'}",
                )
                db.add(
                    WorkflowVersion(
                        workflow_id=workflow.id,
                        version_number=version_number or 1,
                        graph_snapshot=snapshot,
                        saved_by=user.id,
                        saved_at=datetime.utcnow(),
                        comment=raw_version.get("comment"),
                        source=str(raw_version.get("source") or "backup_restore"),
                        checksum=crud_versions.graph_checksum(snapshot),
                    )
                )

        for item in data.get("workflow_triggers") or []:
            source_id = _int_or_none(item.get("source_workflow_id"))
            target_id = _int_or_none(item.get("target_workflow_id"))
            if source_id not in maps["workflows"] or target_id not in maps["workflows"]:
                continue
            db.add(
                WorkflowTrigger(
                    source_workflow_id=maps["workflows"][source_id],
                    target_workflow_id=maps["workflows"][target_id],
                    on_status=_trigger_status(item.get("on_status")),
                    is_active=bool(item.get("is_active", True)),
                )
            )
            counts["workflow_triggers_created"] += 1

        restored_schedules: list[Schedule] = []
        for item in data.get("schedules") or []:
            old_workflow_id = _int_or_none(item.get("source_workflow_id"))
            if old_workflow_id not in maps["workflows"]:
                continue
            condition_config = dict(item.get("condition_config") or {})
            condition_connection_id = _int_or_none(condition_config.get("connection_id"))
            condition_type = item.get("condition_type")
            if condition_connection_id is not None:
                mapped_connection_id = maps["connections"].get(condition_connection_id)
                if mapped_connection_id is None:
                    condition_type = None
                    condition_config = {}
                    warnings.append(f"Calendarización '{item.get('name') or 'importada'}': condición de conexión omitida.")
                else:
                    condition_config["connection_id"] = mapped_connection_id
            schedule = Schedule(
                owner_id=user.id,
                workflow_id=maps["workflows"][old_workflow_id],
                workflow_version_id=None,
                name=str(item.get("name") or "Calendarización importada"),
                frequency=_schedule_frequency(item.get("frequency")),
                run_at_time=item.get("run_at_time"),
                day_of_week=item.get("day_of_week"),
                day_of_month=item.get("day_of_month"),
                cron_expression=item.get("cron_expression"),
                run_once_at=datetime.fromisoformat(item["run_once_at"]) if item.get("run_once_at") else None,
                is_active=False,
                catchup_enabled=bool(item.get("catchup_enabled", False)),
                catchup_window_days=int(item.get("catchup_window_days") or 7),
                catchup_max_runs=int(item.get("catchup_max_runs") or 25),
                execution_mode=str(item.get("execution_mode") or "local"),
                condition_type=condition_type,
                condition_config=condition_config or None,
            )
            db.add(schedule)
            restored_schedules.append(schedule)
            counts["schedules_created"] += 1

        db.commit()

    for schedule in restored_schedules:
        dagflow_scheduler.sync_schedule(schedule)

    if counts["schedules_created"]:
        warnings.append(
            f"{counts['schedules_created']} calendarización(es) se restauraron pausadas; actívalas manualmente tras validar conexiones y secretos."
        )

    restore_plan = payload.get("restore_plan") or {}
    return {
        **counts,
        "warnings": warnings,
        "restore_plan": restore_plan,
    }
