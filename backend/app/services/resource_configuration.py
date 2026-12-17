"""Read-only checks and saved references for a resource owned by the caller."""
from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path
from typing import Any, Iterator, Literal

from git import Repo, GitError
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..crud.workflow_versions import workflow_parameters_from_snapshot
from ..engine.email_messages import MESSAGE_DEFAULTS, RECIPIENT_KEYS, result_message, uses_result_messages, message_enabled
from ..engine.source_manager import get_project_source_status
from ..models.global_variable import GlobalVariable
from ..models.integration_connection import IntegrationConnection, IntegrationProvider
from ..models.node import Node, NodeType, coerce_node_type
from ..models.project import Project, ProjectSource
from ..models.schedule import Schedule
from ..models.secret import Secret
from ..models.workflow import Workflow
from ..models.workflow_version import WorkflowVersion
from .project_source_snapshot import capture_project_source_snapshot, ProjectSourceSnapshotError
from .python_project_diagnostics import inspect_project_environment
from .variable_resolver import global_variable_reference_keys
from .workflow_parameters import SYSTEM_DATE_PARAMETER_FORMATS
from .runtime_security import sanitize_log_line
from .secret_crypto import (
    decrypt_secret, SecretVaultConfigurationError, SecretVaultDecryptionError,
)

ResourceKind = Literal["project", "connection", "variable", "secret"]
RESOURCE_MODELS = {"project": Project, "connection": IntegrationConnection, "variable": GlobalVariable, "secret": Secret}


class ConfigurationCheck(BaseModel):
    field: str
    status: Literal["ok", "warning", "error"]
    label: str
    detail: str
    action: str | None = None
    related_secret_id: int | None = None


class ResourceUsage(BaseModel):
    scope: Literal["node", "schedule", "parameter", "connection"]
    field: str
    workflow_id: int | None = None
    workflow_name: str | None = None
    node_key: str | None = None
    node_name: str | None = None
    super_node_key: str | None = None
    schedule_id: int | None = None
    schedule_name: str | None = None
    version_number: int | None = None
    via_connection_id: int | None = None
    via_connection_name: str | None = None


class ResourceConfiguration(BaseModel):
    checks: list[ConfigurationCheck] = Field(default_factory=list)
    usages: list[ResourceUsage] = Field(default_factory=list)


def _check(
    field: str, status: str, label: str, detail: str, action: str | None = None, *, related_secret_id: int | None = None,
) -> ConfigurationCheck:
    return ConfigurationCheck(field=field, status=status, label=label, detail=sanitize_log_line(detail),
                              action=action, related_secret_id=related_secret_id)


def project_checks(project: Project, *, local_allowed: bool) -> list[ConfigurationCheck]:
    if not local_allowed:
        return [_check("source", "warning", "Comprobación local", "Comprueba el código y Python desde el equipo que ejecuta el proyecto.")]
    source = get_project_source_status(project)
    source_field = "local_path" if project.source == ProjectSource.LOCAL else "repo_url"
    if not source.get("prepared"):
        return [_check(source_field, "warning", "Código no preparado",
                       str(source.get("error") or "Prepara la copia del repositorio para comprobar la revisión y el entorno."))]

    root = Path(str(source["path"]))
    checks = [_check(source_field, "ok", "Carpeta de ejecución", str(root))]
    if project.source == ProjectSource.AZURE_DEVOPS:
        checks.append(_check("repo_branch", "warning" if source.get("error") else "ok", "Rama configurada",
                             str(source.get("branch") or "master"),
                             "Dagflow usa la copia local protegida para ejecutar." if project.preserve_local_source else
                             "Dagflow puede actualizar la copia antes de ejecutar. La huella corresponde a la copia disponible en este equipo."))
        if source.get("error"):
            checks.append(_check("azure_pat", "warning", "Autenticación del repositorio", str(source["error"])))
    try:
        commit = Repo(root).head.commit.hexsha
    except (GitError, ValueError, OSError):
        pass
    else:
        checks.append(_check(source_field, "ok", "Commit de la copia local", commit))
    try:
        snapshot = capture_project_source_snapshot(project, root)
        checks.append(_check(source_field, "ok", "Huella del código disponible", snapshot["fingerprint"]))
    except (OSError, ProjectSourceSnapshotError):
        checks.append(_check(source_field, "warning", "Huella no disponible",
                             "No se pudo calcular la huella de la carpeta. Comprueba el acceso y el tamaño del código."))

    if project.entry_point:
        checks.append(_check("entry_point", "ok", "Punto de entrada configurado", project.entry_point,
                             "Los nodos en modo archivo pueden seleccionar otro punto de entrada."))
    else:
        checks.append(_check("entry_point", "warning", "Sin punto de entrada del proyecto",
                             "El modo orquestado necesita un punto de entrada; los nodos en modo archivo usan su propio .py."))
    try:
        # Remote repositories are inspected as cached copies, just as in workflow preflight.
        environment = inspect_project_environment(project, workdir=root if project.source == ProjectSource.LOCAL else None)
    except (OSError, RuntimeError, ValueError):
        checks.append(_check("venv_path", "warning", "Entorno no comprobado",
                             "Comprueba que el intérprete y las rutas del entorno estén disponibles."))
    else:
        for item in environment:
            field = "venv_path" if item.key.startswith("venv_") else "python_executable" if item.key.startswith("python") else "install_requirements_policy"
            checks.append(_check(field, item.status, item.label, item.message, item.action))
    return checks


def secret_checks(secret: Secret) -> list[ConfigurationCheck]:
    if not secret.is_active:
        return [_check("is_active", "error", "Secreto inactivo", "Actívalo para que los flujos y conexiones puedan leerlo.")]
    try:
        decrypt_secret(secret.encrypted_value)
    except SecretVaultConfigurationError:
        return [_check("value", "error", "Bóveda sin una clave válida", "Configura la clave de Bóveda en este entorno antes de usar este secreto.")]
    except (SecretVaultDecryptionError, ValueError):
        return [_check("value", "error", "Secreto no verificable", "Comprueba las claves de este entorno o rota el secreto con un valor válido.")]
    return [_check("value", "ok", "Secreto utilizable", "La Bóveda pudo autenticar el secreto con las claves de este entorno.")]


def connection_checks(db: Session, connection: IntegrationConnection, *, local_allowed: bool) -> list[ConfigurationCheck]:
    checks = []
    if not connection.is_active:
        checks.append(_check("is_active", "error", "Conexión inactiva", "Actívala para usarla en un flujo."))
    if connection.provider == IntegrationProvider.IMPALA_ODBC:
        dsn = str((connection.config or {}).get("dsn") or connection.tenant_id or "").strip()
        checks.append(_check("dsn", "ok" if dsn else "error", "DSN configurado", dsn or "Selecciona el DSN de Impala."))
        if not local_allowed:
            checks.append(_check("dsn", "warning", "ODBC local", "Ejecuta la prueba desde el equipo donde está registrado el DSN."))
    else:
        mailbox = str(connection.default_mailbox or "").strip()
        checks.append(_check("default_mailbox", "ok" if mailbox else "warning",
                             "Buzón predeterminado", mailbox or "El nodo debe indicar un buzón para el envío."))
        secret_id = _positive_id((connection.config or {}).get("client_secret_secret_id"))
        if secret_id:
            secret = db.get(Secret, secret_id, populate_existing=True)
            if not secret or secret.owner_id != connection.owner_id:
                checks.append(_check("client_secret_secret_id", "error", "Secreto de conexión no disponible",
                                     "Selecciona un secreto de Bóveda que pertenezca a esta cuenta."))
            else:
                credential = secret_checks(secret)[0]
                checks.append(_check("client_secret_secret_id", credential.status, credential.label, credential.detail,
                                     related_secret_id=secret.id))
        elif not connection.client_secret or connection.client_secret == "-vault-":
            checks.append(_check("client_secret_secret_id", "error", "Credencial no configurada", "Selecciona el secreto de aplicación en Bóveda."))
        else:
            checks.append(_check("client_secret_secret_id", "ok", "Credencial guardada", "Usa la prueba de conexión para verificarla."))
    health = connection.last_health_status
    last_result = {
        "ok": ("ok", "Prueba correcta."),
        "failed": ("error", "La prueba falló."),
    }.get(health, ("warning", "Sin una prueba registrada."))
    checks.append(_check("health", last_result[0], "Última prueba de conexión",
                         str(connection.last_health_message or last_result[1])))
    return checks


def _positive_id(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    try:
        number = int(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return number if number > 0 and (not isinstance(value, float) or value == number) else None


def _fields(value: Any, path: str = "") -> Iterator[tuple[str, str, Any]]:
    if isinstance(value, Mapping):
        for key, child in value.items():
            field = f"{path}.{key}" if path else str(key)
            if isinstance(child, (Mapping, list)):
                yield from _fields(child, field)
            else:
                yield field, str(key), child
    elif isinstance(value, list):
        for index, child in enumerate(value):
            field = f"{path}[{index}]"
            if isinstance(child, (Mapping, list)):
                yield from _fields(child, field)
            else:
                yield field, "", child


def _saved_nodes(key: str, name: str, kind: Any, config: Any, root: str | None = None):
    if not isinstance(config, Mapping):
        return
    node_type = coerce_node_type(kind)
    fields = dict(config)
    if node_type == NodeType.SUPER_NODE:
        children = fields.pop("internal_nodes", None)
        fields.pop("internal_edges", None)
        fields.pop("internal_notes", None)
        if isinstance(children, list):
            for ordinal, child in enumerate(children, 1):
                if not isinstance(child, Mapping):
                    continue
                child_key = str(child.get("node_key") or child.get("id") or f"{key}__child_{ordinal}")
                yield from _saved_nodes(child_key, str(child.get("name") or child_key),
                                        child.get("type"), child.get("config"), root or key)
    elif node_type == NodeType.SEND_EMAIL:
        fields.pop("result_messages", None)
        if uses_result_messages(config):
            split_recipients = config.get("share_recipients") is False
            template_fields = MESSAGE_DEFAULTS.keys() | (RECIPIENT_KEYS if split_recipients else set())
            fields = {key: value for key, value in fields.items() if key not in template_fields}
            fields["result_messages"] = {
                outcome: {key: value for key, value in result_message(config, outcome).items() if key in template_fields}
                for outcome in ("success", "failure") if message_enabled(config, outcome)
            }
    yield key, name, node_type, fields, root


def resource_usages(db: Session, owner_id: int, kind: ResourceKind, resource) -> list[ResourceUsage]:
    result: list[ResourceUsage] = []
    conn_by_id = {}
    if kind == "secret":
        for conn in db.scalars(select(IntegrationConnection).where(IntegrationConnection.owner_id == owner_id)):
            if _positive_id((conn.config or {}).get("client_secret_secret_id")) == resource.id:
                conn_by_id[conn.id] = conn
                result.append(ResourceUsage(scope="connection", field="client_secret_secret_id",
                                            via_connection_name=conn.name, via_connection_id=conn.id))
    outlook_choices = []
    if conn_by_id or (kind == "connection" and resource.provider == IntegrationProvider.MICROSOFT_OUTLOOK):
        outlook_choices = list(db.scalars(
            select(IntegrationConnection.id).where(
                IntegrationConnection.owner_id == owner_id, IntegrationConnection.provider == IntegrationProvider.MICROSOFT_OUTLOOK,
                IntegrationConnection.is_active.is_(True),
            ).order_by(IntegrationConnection.id.desc()).limit(2)
        ))

    def matches(fields, parameter_keys=()):
        for path, key, value in _fields(fields):
            if kind == "variable" and resource.key in global_variable_reference_keys(value, parameter_keys=parameter_keys):
                yield path, None
            elif kind == "project" and key == "project_id" and _positive_id(value) == resource.id:
                yield path, None
            elif key == "connection_id" or key.endswith("_connection_id"):
                connection_id = _positive_id(value)
                if kind == "connection" and connection_id == resource.id:
                    yield path, None
                elif connection_id in conn_by_id:
                    yield path, conn_by_id[connection_id]
            elif kind == "secret" and key.endswith("_secret_id") and _positive_id(value) == resource.id:
                yield path, None

    def append(fields, context, parameter_keys=()):
        for field, via in matches(fields, parameter_keys):
            result.append(ResourceUsage(field=field, **context, via_connection_id=via.id if via else None,
                                        via_connection_name=via.name if via else None))

    for node, wf_id, wf_name, parameters in db.execute(
        select(Node, Workflow.id, Workflow.name, Workflow.parameters).join(Workflow, Workflow.id == Node.workflow_id)
        .where(Workflow.owner_id == owner_id).order_by(Workflow.name, Node.name, Node.id)
    ):
        for key, name, node_type, fields, parent in _saved_nodes(node.node_key, node.name, node.type, node.config):
            context = dict(scope="node", workflow_id=wf_id, workflow_name=wf_name, node_key=key,
                           node_name=name, super_node_key=parent)
            if node_type == NodeType.SEND_EMAIL and outlook_choices and not fields.get("connection_id"):
                engine = str(fields.get("mail_engine") or "auto").strip().lower()
                graph_only = engine in {"graph", "microsoft_graph"}
                if graph_only or (engine != "classic" and len(outlook_choices) == 1):
                    append({"connection_id": outlook_choices[0]}, context)
            append(fields, context, set(parameters or {}) | SYSTEM_DATE_PARAMETER_FORMATS.keys())

    for schedule, wf_name, parameters in db.execute(
        select(Schedule, Workflow.name, Workflow.parameters).join(Workflow, Workflow.id == Schedule.workflow_id)
        .where(Workflow.owner_id == owner_id).order_by(Schedule.name, Schedule.id)
    ):
        context = dict(scope="schedule", workflow_id=schedule.workflow_id, workflow_name=wf_name,
                       schedule_id=schedule.id, schedule_name=schedule.name)
        append(schedule.condition_config or {}, context, set(parameters or {}) | SYSTEM_DATE_PARAMETER_FORMATS.keys())
        if schedule.is_active and schedule.workflow_version_id:
            version = db.get(WorkflowVersion, schedule.workflow_version_id)
            if version and version.workflow_id == schedule.workflow_id:
                snapshot = version.graph_snapshot or {}
                for node in snapshot.get("nodes") or []:
                    if not isinstance(node, Mapping):
                        continue
                    node_key = str(node.get("node_key") or node.get("id") or "")
                    for _, name, _, fields, _ in _saved_nodes(node_key, str(node.get("name") or node_key),
                                                              node.get("type"), node.get("config")):
                        append(fields, {**context, "node_name": name, "version_number": version.version_number},
                               set(workflow_parameters_from_snapshot(snapshot, fallback=parameters)) | SYSTEM_DATE_PARAMETER_FORMATS.keys())

    if kind == "variable":
        for wf_id, wf_name, parameters in db.execute(
            select(Workflow.id, Workflow.name, Workflow.parameters).where(Workflow.owner_id == owner_id)
            .order_by(Workflow.name, Workflow.id)
        ):
            append(parameters or {}, dict(scope="parameter", workflow_id=wf_id, workflow_name=wf_name),
                   set(parameters or {}) | SYSTEM_DATE_PARAMETER_FORMATS.keys())
    return result
