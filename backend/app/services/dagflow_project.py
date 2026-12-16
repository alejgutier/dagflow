"""Dagflow Project Format helpers.

The project format is the source-controlled representation of a workflow. It is
intentionally separate from the legacy portable JSON export: JSON remains the
fast snapshot format, while a Dagflow Project is a folder/zip that can live in a
repo, be reviewed in pull requests, and be imported back without carrying
secrets.
"""
from __future__ import annotations

import base64
import hashlib
import io
import json
import re
import shutil
import tempfile
from copy import deepcopy
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any, Iterable, Mapping
from zipfile import ZIP_DEFLATED, ZipFile

import yaml
from git import GitCommandError, Repo
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import __version__
from ..config import settings
from ..crud import workflow_versions as crud_versions
from ..engine import source_manager
from ..engine.graph import topological_order
from ..engine.node_contracts import node_contract_manifest
from ..models.edge import Edge
from ..models.integration_connection import IntegrationConnection
from ..models.node import Node
from ..models.project import Project
from ..models.secret import Secret
from ..models.user import User
from ..models.workflow import Workflow
from ..schemas.workflow import CanvasNoteIn, EdgeIn, NodeIn
from ..schemas.workflow_io import WorkflowImport, WorkflowMeta, WorkflowProjectExport, WorkflowProjectFile
from .admin_requests import detect_mesh_changes
from .development_nodes import DEVELOPMENT_NODES
from .runtime_security import is_sensitive_config_key
from . import shell_project_files, workflow_projects


PROJECT_FORMAT_VERSION = "1.4"
SUPPORTED_PROJECT_FORMATS = {"1.3", "1.4"}
PROJECT_EXPORT_KIND = "dagflow_project"
RESOURCE_PLACEHOLDER_RE = re.compile(r"^\$\{(project|connection|secret):([A-Za-z0-9_.-]+)\}$")
PYTHON_PASSWORD_KEY = "password_secret_id"
IGNORED_PROJECT_DIRS = {".git", ".dagflow", "__pycache__", "node_modules", ".venv", "venv", "dist", "build", "runs"}
IGNORED_PROJECT_SUFFIXES = (".pyc", ".pkl", ".parquet", ".feather", ".xlsx", ".zip", ".png", ".jpg", ".jpeg")


@dataclass(frozen=True)
class DagflowProjectBundle:
    filename: str
    content: bytes
    checksum: str


@dataclass(frozen=True)
class DagflowProjectPublishResult:
    ok: bool
    repo_url: str
    branch: str
    project_path: str
    commit: str | None
    files_written: int
    message: str


@dataclass(frozen=True)
class DagflowProjectAzureSyncResult:
    ok: bool
    repo_url: str
    branch: str
    project_path: str
    commit: str | None
    files_written: int
    changed_files: list[str]
    pushed: bool
    message: str


def slugify(value: str, fallback: str = "workflow") -> str:
    text = (value or "").strip().lower()
    text = (
        text.replace("á", "a")
        .replace("é", "e")
        .replace("í", "i")
        .replace("ó", "o")
        .replace("ú", "u")
        .replace("ñ", "n")
    )
    text = re.sub(r"[^a-z0-9]+", "_", text).strip("_")
    return text or fallback


def _safe_dump_yaml(payload: Any) -> str:
    return yaml.safe_dump(
        payload,
        allow_unicode=True,
        sort_keys=False,
        default_flow_style=False,
        width=120,
    )


def _normalised_dir_key(name: str) -> str:
    return re.sub(r"[\s_-]+", "", str(name or "").strip().lower())


def _is_sample_data_dir_name(name: str) -> bool:
    return _normalised_dir_key(name) == "sampledata"


def should_skip_project_file(path: str) -> bool:
    normalized = str(path or "").replace("\\", "/").strip("/")
    if not normalized:
        return True
    parts = [part for part in normalized.split("/") if part]
    if any(part in IGNORED_PROJECT_DIRS for part in parts):
        return True
    if any(part == "projects" and parts[index + 1].startswith("project_")
           for index, part in enumerate(parts[:-2])):
        return False
    if any(_is_sample_data_dir_name(part) for part in parts):
        return True
    return normalized.lower().endswith(IGNORED_PROJECT_SUFFIXES)


def _stable_checksum(payload: Any) -> str:
    raw = json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _migrate_manifest(manifest: Mapping[str, Any]) -> dict[str, Any]:
    migrated = dict(manifest)
    version = str(migrated.get("format_version") or "")
    if version not in SUPPORTED_PROJECT_FORMATS:
        raise ValueError(
            f"Formato de Proyecto Dagflow no soportado: {version}. "
            f"Soportados: {', '.join(sorted(SUPPORTED_PROJECT_FORMATS))}."
        )
    return migrated


def _node_type_value(value: Any) -> str:
    return str(getattr(value, "value", value) or "")


def _config_key_kind(key: str) -> str | None:
    key_text = str(key)
    if key_text == "project_id":
        return "project"
    if key_text == "connection_id" or key_text.endswith("_connection_id"):
        return "connection"
    if key_text == "secret_id" or key_text.endswith("_secret_id"):
        return "secret"
    return None


def _looks_sensitive_key(key: str) -> bool:
    return is_sensitive_config_key(key)


def _resource_alias(kind: str, raw_id: Any, name: str | None = None) -> str:
    base = slugify(name or f"{kind}_{raw_id}", fallback=f"{kind}_{raw_id}")
    return f"{kind}_{base}"


def _collect_resource_ids(value: Any, ids: dict[str, set[int]], *, key: str = "") -> None:
    if isinstance(value, Mapping):
        for item_key, item_value in value.items():
            _collect_resource_ids(item_value, ids, key=str(item_key))
        return
    if isinstance(value, list):
        for item in value:
            _collect_resource_ids(item, ids, key=key)
        return
    kind = _config_key_kind(key)
    if kind in ids and str(value or "").isdigit():
        ids[kind].add(int(value))


def _project_resource_payload(project: WorkflowProjectExport) -> dict[str, Any]:
    return {
        **project.model_dump(mode="json", exclude={"alias", "files", "azure_pat"}),
        "alias": _resource_alias("project", project.source_id, project.name),
        "required_by": [],
        "resolve_with": ["existing_project", "azure_repo", "local_path"],
    }


def _connection_resource_payload(connection: IntegrationConnection) -> dict[str, Any]:
    provider = connection.provider.value if hasattr(connection.provider, "value") else str(connection.provider)
    return {
        "alias": _resource_alias("connection", connection.id, connection.name),
        "name": connection.name,
        "provider": provider,
        "required_by": [],
        "resolve_with": ["existing_connection", "new_connection"],
    }


def _secret_resource_payload(secret: Secret) -> dict[str, Any]:
    return {
        "alias": _resource_alias("secret", secret.id, secret.name),
        "name": secret.name,
        "required_by": [],
        "providers": ["dagflow_vault", "env", "dotenv", "azure_key_vault", "os_keyring"],
    }


def _python_password_alias(value: Any) -> str | None:
    if str(value or "").isdigit():
        return f"secret_python_password__{int(value)}"
    if isinstance(value, str):
        match = RESOURCE_PLACEHOLDER_RE.fullmatch(value.strip())
        if match and match[1] == "secret":
            return match[2]
    return None


def export_python_passwords(
    db: Session, owner_id: int, nodes: list[Any], secret_resources: dict[int, dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    refs = [
        (name, config, int(config[PYTHON_PASSWORD_KEY]))
        for name, config in workflow_projects.python_project_configs(nodes)
        if str(config.get(PYTHON_PASSWORD_KEY) or "").isdigit()
    ]
    if not refs:
        return []
    ids = {secret_id for _, _, secret_id in refs}
    names = dict(db.execute(select(Secret.id, Secret.name).where(
        Secret.owner_id == owner_id, Secret.id.in_(ids),
    )).all())
    items: dict[int, dict[str, Any]] = {}
    for node_name, config, secret_id in refs:
        item = items.setdefault(secret_id, {
            "alias": _python_password_alias(secret_id),
            "name": names.get(secret_id),
            "required_by": [],
        })
        if node_name not in item["required_by"]:
            item["required_by"].append(node_name)
        config[PYTHON_PASSWORD_KEY] = f"${{secret:{item['alias']}}}"
    if secret_resources is not None:
        secret_resources.update(items)
    return list(items.values())


def _python_password_requirements(
    nodes: list[Any], historical_nodes: list[Any], resources: dict[str, Any],
) -> set[str]:
    """Recognize both exported aliases and sender-local IDs in older files."""
    items = {item["alias"]: item for item in resources["secrets"] if isinstance(item, dict) and item.get("alias")}
    required: set[str] = set()
    for graph, is_current in ((nodes, True), (historical_nodes, False)):
        for name, config in workflow_projects.python_project_configs(graph):
            alias = _python_password_alias(config.get(PYTHON_PASSWORD_KEY))
            if not alias:
                continue
            config[PYTHON_PASSWORD_KEY] = f"${{secret:{alias}}}"
            item = items.get(alias)
            if item is None:
                item = {"alias": alias, "name": None, "required_by": []}
                resources["secrets"].append(item)
                items[alias] = item
            if name not in item["required_by"]:
                item["required_by"].append(name)
            if is_current:
                required.add(alias)
    return required


def _bind_python_passwords(nodes: list[Any], mappings: Mapping[str, int | None]) -> None:
    for _, config in workflow_projects.python_project_configs(nodes):
        alias = _python_password_alias(config.get(PYTHON_PASSWORD_KEY))
        if alias:
            config[PYTHON_PASSWORD_KEY] = mappings.get(alias)


def _resource_maps(
    db: Session, workflow: Workflow, portable_projects: list[WorkflowProjectExport],
) -> dict[str, dict[int, dict[str, Any]]]:
    detected = detect_mesh_changes(db, workflow)
    projects = {project.source_id: _project_resource_payload(project) for project in portable_projects}
    connections: dict[int, dict[str, Any]] = {}
    secrets: dict[int, dict[str, Any]] = {}

    for item in detected.get("connections") or []:
        try:
            connection_id = int(item.get("id"))
        except (TypeError, ValueError):
            continue
        connections[connection_id] = {
            "alias": _resource_alias("connection", connection_id, item.get("name")),
            "name": item.get("name"),
            "provider": item.get("provider"),
            "required_by": [],
            "resolve_with": ["existing_connection", "new_connection"],
        }

    for item in detected.get("secrets") or []:
        try:
            secret_id = int(item.get("id"))
        except (TypeError, ValueError):
            continue
        secrets[secret_id] = {
            "alias": _resource_alias("secret", secret_id, item.get("name")),
            "name": item.get("name"),
            "required_by": [],
            "providers": ["dagflow_vault", "env", "dotenv", "azure_key_vault", "os_keyring"],
        }

    discovered: dict[str, set[int]] = {"connection": set(), "secret": set()}
    for node in workflow.nodes:
        _collect_resource_ids(node.config or {}, discovered)
    aliases: set[str] = set()
    for project_id, item in projects.items():
        while item["alias"] in aliases:
            item["alias"] = f"{item['alias']}_{project_id}"
        aliases.add(item["alias"])

    missing_connection_ids = sorted(discovered["connection"] - set(connections))
    if missing_connection_ids:
        for connection in db.scalars(select(IntegrationConnection).where(IntegrationConnection.id.in_(missing_connection_ids))).all():
            connections[connection.id] = _connection_resource_payload(connection)

    missing_secret_ids = sorted(discovered["secret"] - set(secrets))
    if missing_secret_ids:
        for secret in db.scalars(select(Secret).where(Secret.id.in_(missing_secret_ids))).all():
            secrets[secret.id] = _secret_resource_payload(secret)

    return {"project": projects, "connection": connections, "secret": secrets}


def _redact_config_value(
    value: Any,
    *,
    key: str,
    node_key: str,
    node_name: str,
    resources: dict[str, dict[int, dict[str, Any]]],
    inline_secrets: dict[str, dict[str, Any]],
) -> Any:
    kind = _config_key_kind(key)
    if kind and str(value or "").isdigit():
        resource_id = int(value)
        item = resources.get(kind, {}).get(resource_id)
        if item:
            required_by = item.setdefault("required_by", [])
            if node_key not in required_by:
                required_by.append(node_key)
            return f"${{{kind}:{item['alias']}}}"
        return None

    if _looks_sensitive_key(key) and value not in (None, "", False):
        alias = f"secret_inline_{slugify(node_key)}_{slugify(key)}"
        inline_secrets.setdefault(
            alias,
            {
                "alias": alias,
                "name": key,
                "type": "secret",
                "required_by": [node_key],
                "description": f"Valor sensible usado por {node_name} en config.{key}.",
                "providers": ["dagflow_vault", "env", "dotenv", "azure_key_vault", "os_keyring"],
            },
        )
        return f"${{secret:{alias}}}"

    return value


def _redact_config(
    value: Any,
    *,
    node_key: str,
    node_name: str,
    node_type: str,
    resources: dict[str, dict[int, dict[str, Any]]],
    inline_secrets: dict[str, dict[str, Any]],
    key: str = "",
) -> Any:
    if isinstance(value, Mapping):
        return {
            str(item_key): _redact_config(
                item_value,
                node_key=node_key,
                node_name=node_name,
                node_type=node_type,
                resources=resources,
                inline_secrets=inline_secrets,
                key=str(item_key),
            )
            for item_key, item_value in value.items()
        }
    if isinstance(value, list):
        if node_type == "super_node" and key == "internal_nodes":
            return [
                _redact_config(
                    child,
                    node_key=str(child.get("node_key") or child.get("id") or node_key),
                    node_name=str(child.get("name") or node_name),
                    node_type=_node_type_value(child.get("type")),
                    resources=resources,
                    inline_secrets=inline_secrets,
                ) if isinstance(child, Mapping) else child
                for child in value
            ]
        return [
            _redact_config(
                item,
                node_key=node_key,
                node_name=node_name,
                node_type=node_type,
                resources=resources,
                inline_secrets=inline_secrets,
                key=key,
            )
            for item in value
        ]
    if key == "project_id" and node_type != "python_project":
        return value
    if key == PYTHON_PASSWORD_KEY and node_type == "python_project" and isinstance(value, str):
        if _python_password_alias(value) and not value.isdigit():
            return value
    return _redact_config_value(
        value,
        key=key,
        node_key=node_key,
        node_name=node_name,
        resources=resources,
        inline_secrets=inline_secrets,
    )


def _resource_section(resources: dict[str, dict[int, dict[str, Any]]], inline_secrets: dict[str, dict[str, Any]]) -> dict[str, Any]:
    secrets = [dict(item) for item in resources.get("secret", {}).values()]
    secrets.extend(inline_secrets.values())
    return {
        "projects": sorted(resources.get("project", {}).values(), key=lambda item: item["alias"]),
        "connections": sorted(resources.get("connection", {}).values(), key=lambda item: item["alias"]),
        "secrets": sorted(secrets, key=lambda item: item["alias"]),
    }


def _public_resource_section(resources_payload: Mapping[str, Any]) -> dict[str, Any]:
    return {
        "projects": list(resources_payload.get("projects") or []),
        "connections": list(resources_payload.get("connections") or []),
    }


def _secret_resolution_section(secrets: list[dict[str, Any]], *, exported_at: str) -> dict[str, Any]:
    return {
        "format": "dagflow_secret_resolution",
        "format_version": PROJECT_FORMAT_VERSION,
        "generated_at": exported_at,
        "secrets": [
            {
                "alias": item["alias"],
                "name": item.get("name"),
                "provider": "env",
                "env": str(item["alias"]).upper(),
                "required_by": list(item.get("required_by") or []),
                "description": item.get("description") or "Resolver en el ambiente destino.",
                "providers": list(
                    item.get("providers")
                    or ["env", "dotenv", "dagflow_vault", "azure_key_vault", "os_keyring"]
                ),
            }
            for item in sorted(secrets, key=lambda secret: str(secret.get("alias") or ""))
        ],
    }


def _node_to_step(
    node: NodeIn,
    *,
    index: int,
    incoming: list[EdgeIn],
    outgoing: list[EdgeIn],
    resources: dict[str, dict[int, dict[str, Any]]],
    inline_secrets: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    redacted_config = _redact_config(
        node.config or {},
        node_key=node.node_key,
        node_name=node.name,
        node_type=node.type,
        resources=resources,
        inline_secrets=inline_secrets,
    )
    return {
        "step": f"{index:03d}_{slugify(node.name or node.node_key)}",
        "node_key": node.node_key,
        "name": node.name,
        "type": node.type,
        "enabled": True,
        "description": node.description,
        "position": {"x": node.position_x, "y": node.position_y},
        "retry": {
            "max_retries": node.max_retries,
            "delay_seconds": node.retry_delay_seconds,
            "backoff_multiplier": node.retry_backoff_multiplier,
            "max_delay_seconds": node.retry_max_delay_seconds,
            "jitter_seconds": node.retry_jitter_seconds,
        },
        "runtime": {
            "pool_slots": node.pool_slots,
            "timeout_seconds": node.timeout_seconds,
            "sla_seconds": node.sla_seconds,
            "deadline_seconds": node.deadline_seconds,
        },
        "depends_on": [
            {
                "node_key": edge.source_node_key,
                "condition": edge.condition,
                **({"label": edge.label} if edge.label else {}),
            }
            for edge in incoming
        ],
        "next": [
            {
                "node_key": edge.target_node_key,
                "condition": edge.condition,
                **({"label": edge.label} if edge.label else {}),
            }
            for edge in outgoing
        ],
        "config": redacted_config,
    }


def _ordered_nodes(nodes: list[Node], edges: list[Edge]) -> list[Node]:
    try:
        return topological_order(nodes, edges)
    except ValueError:
        return sorted(nodes, key=lambda item: (item.position_x, item.position_y, item.node_key))


def _readme(workflow: Workflow, slug: str) -> str:
    return f"""# {workflow.name}

Proyecto Dagflow exportado para versionamiento, colaboracion y ejecucion fuera de la UI.

Los Python Project locales incluyen su codigo en `projects/`. Al importar en
Dagflow se crean copias administradas y se enlazan los nodos automaticamente.
Los proyectos Azure conservan repositorio, rama y configuracion de ejecucion;
el receptor proporciona su propio PAT. Los entornos virtuales se preparan en destino.

## Inicio rapido

Desde esta carpeta, instala el paquete en modo editable, valida recursos y
ejecuta el flujo completo:

```bash
python -m pip install -e .
dagflow project doctor --project .
dagflow project validate --project .
dagflow project run --project . --max-workers 3
```

Tambien puedes ejecutar el paquete generado:

```bash
python -m {slug}
```

Cada ejecucion local escribe trazabilidad en `runs/<run-id>/`:

- `logs/all.log` y `logs/<node>.log`
- `xcom/<node>/*.json`
- `artifacts/`
- `status.json`

## Comandos principales

| Comando | Para que sirve |
| --- | --- |
| `validate` | Revisa que el DAG pueda ejecutarse con el perfil seleccionado. |
| `plan` | Muestra el orden de pasos, estado `enabled` y adapter local/backend. |
| `run` | Ejecuta el DAG respetando dependencias, retries y paralelismo. |
| `lint` | Busca problemas accionables antes de correr. |
| `doctor` | Diagnostico amplio: validacion, adapters y recursos. |
| `resources` | Lista conexiones, proyectos y secretos que hay que resolver. |
| `bind` | Vincula un recurso al perfil local sin editar YAML a mano. |
| `disable` / `enable` / `toggle` | Cambia si un paso queda activo en el proyecto. |
| `diff` | Compara `dagflow.yaml` y `steps/` contra `dagflow.lock`. |
| `sync-lock` | Actualiza `dagflow.lock` despues de editar el proyecto. |

## Dependencias corporativas

Al instalar este proyecto, la dependencia `dagflow` instala `atlas-generator==1.2.1`.
El runner de Harbor prepara `harbor-transporter==1.0.4` en un entorno separado
cuando se necesita. Sparky permanece opcional:

```bash
python -m pip install dagflow
python -m pip install sparky-bc==2.11.7
```

- Sparky usa `python -m dagflow.runners.sparky`.
- Harbor usa `python -m dagflow.runners.harbor`.
- Atlas Generator se ejecuta nativamente desde el ambiente de Dagflow.
- CDP Job usa `python -m dagflow.runners.cdp_job`.

Si tu equipo mantiene wrappers propios:

```bash
export DAGFLOW_SPARKY_CLI="python -m mi_empresa.sparky_runner"
export DAGFLOW_HARBOR_CLI="python -m mi_empresa.harbor_runner"
export DAGFLOW_CDP_JOB_CLI="python -m mi_empresa.cdp_job_runner"
```

PowerShell:

```powershell
$env:DAGFLOW_SPARKY_CLI = "python -m mi_empresa.sparky_runner"
$env:DAGFLOW_HARBOR_CLI = "python -m mi_empresa.harbor_runner"
$env:DAGFLOW_CDP_JOB_CLI = "python -m mi_empresa.cdp_job_runner"
```

## Trabajar por pasos

```bash
dagflow project disable 3 --project .
dagflow project enable n_send_email --project .
dagflow project toggle 003_send_email --project .
dagflow project run --project . --skip 3,n_send_email
```

`disable`, `enable` y `toggle` modifican el YAML del paso.
`--skip` solo salta pasos en esa ejecucion; no cambia archivos.

## Resolver recursos

```bash
dagflow project resources --project .
dagflow project bind connection connection_mi_dsn --dsn MI_DSN --project .
dagflow project bind secret secret_mi_token --env MI_TOKEN --project .
dagflow project bind project project_mi_repo --path ../mi_repo --entry-point paquete.jobs --project .
dagflow project doctor --project .
```

Los secretos reales no viajan en este proyecto. Los aliases que hacen falta
estan en `secrets.resolve.yaml`; puedes resolverlos con variables de entorno,
`.env.local`, Dagflow Vault, Azure Key Vault u otro provider compatible.

Ejemplos de variables frecuentes:

```bash
export DAGFLOW_CDP_API_KEY="valor-real"
export DAGFLOW_SPARKY_ONPREM_PASSWORD="valor-real"
export DAGFLOW_HARBOR_ONPREM_PASSWORD="valor-real"
```

PowerShell:

```powershell
$env:DAGFLOW_CDP_API_KEY = "valor-real"
$env:DAGFLOW_SPARKY_ONPREM_PASSWORD = "valor-real"
$env:DAGFLOW_HARBOR_ONPREM_PASSWORD = "valor-real"
```

Regla: no escribas passwords, API keys ni tokens reales en `dagflow.yaml`,
`steps/`, `profiles/` o `conf/`.

## Runners corporativos fuera de Dagflow

El runtime local ejecuta nativamente `wait`, Python, HTTP, Query LZ, ETL,
Send Email y Atlas Generator. Para Sparky, Harbor y CDP Job, los runners
incluidos consumen un contrato JSON estable. Cada spec queda en
`runs/<run-id>/artifacts/<node>_*_spec.json` y contiene:

- `schema`, `adapter`, `node_key`, `step_id` y metadatos de la ejecucion.
- `config` redacted del nodo y referencias a secretos, sin materializar valores sensibles.
- Campos normalizados como `source`, `target`, `connection`, `operation` o `cdp`.

Dependencias esperadas por runner:

- Sparky: `sparky-bc==2.11.7`, `polars`, `pandas`, `pyarrow` y `openpyxl` si lees Excel.
- Harbor: `harbor-transporter==1.0.4`.
- CDP Job: acceso HTTP al API `/api/v2` de CML y API key resuelta por `DAGFLOW_CDP_API_KEY`, `DAGFLOW_CML_API_KEY` o `CML_API_KEY`.

Send Email puede funcionar en `dry_run` creando un `.eml`. Para envio real usa:

```bash
export DAGFLOW_SMTP_FROM="dagflow@empresa.com"
export DAGFLOW_SMTP_HOST="smtp.empresa.com"
export DAGFLOW_SMTP_PORT="587"
```

Los adjuntos solo se permiten si todos los destinatarios pertenecen a
`@bancolombia.com.co`, `@bam.com.gt` o `@bancoagricola.com.sv`.

## Versionamiento

```bash
dagflow project doctor --project .
dagflow project diff --project .
dagflow project sync-lock --project .
git status
git add dagflow.yaml dagflow.lock secrets.resolve.yaml conf contracts graph profiles steps src tests README.md setup.py pyproject.toml MANIFEST.in
git commit -m "Update Dagflow project"
git push
```

No versionar:

- `runs/`
- `.venv/`
- `.env`
- `.env.local`
- caches locales
- archivos temporales de datos sensibles

Usa `dagflow project contracts --project .` cuando quieras inspeccionar los
contratos generados por tipo de nodo.

## Estructura

- `dagflow.yaml`: manifiesto canonico del proyecto.
- `dagflow.lock`: checksums y contratos compilados al exportar.
- `secrets.resolve.yaml`: secretos que deben resolverse en el ambiente destino.
- `steps/`: pasos del DAG, editables y con `enabled: true/false`.
- `contracts/`: contratos formales por tipo de nodo usado.
- `conf/`: parametros y recursos no sensibles.
- `profiles/`: resolucion por ambiente.
- `graph/`: grafo completo y canvas.
- `setup.py`, `pyproject.toml`, `MANIFEST.in`: empaquetado para Artifactory o repos Python.
- `src/{slug}/run.py`: entrypoint local del proyecto.

Nombre tecnico del paquete Python sugerido: `{slug}`.
"""


def _runner_py() -> str:
    return '''from __future__ import annotations

import sys
from pathlib import Path
from dagflow.project_runtime import main


PROJECT_ROOT = Path(__file__).resolve().parents[2]
COMMANDS = {
    "validate",
    "lint",
    "plan",
    "run",
    "enable",
    "disable",
    "toggle",
    "resources",
    "doctor",
    "bind",
    "diff",
    "sync-lock",
    "contracts",
}


def _argv(argv: list[str] | None = None) -> list[str]:
    args = list(sys.argv[1:] if argv is None else argv)
    if args and args[0] in {"-h", "--help"}:
        return args
    if not args or args[0] not in COMMANDS:
        args = ["run", *args]
    if "--project" not in args:
        args.extend(["--project", str(PROJECT_ROOT)])
    return args


def run(argv: list[str] | None = None) -> None:
    main(_argv(argv))


def main_cli() -> None:
    run()


if __name__ == "__main__":
    main_cli()
'''


def _main_py() -> str:
    return '''from __future__ import annotations

from .run import main_cli


if __name__ == "__main__":
    main_cli()
'''


def _setup_py(slug: str, workflow: Workflow) -> str:
    description = (workflow.description or f"Dagflow project for {workflow.name}").replace("\n", " ").replace('"', "'")
    return f'''from __future__ import annotations

from pathlib import Path

from setuptools import find_packages, setup


ROOT = Path(__file__).resolve().parent
PACKAGE_NAME = "{slug}"


def read_text(path: str, fallback: str = "") -> str:
    target = ROOT / path
    return target.read_text(encoding="utf-8") if target.is_file() else fallback


def project_files() -> list[str]:
    roots = ["dagflow.yaml", "dagflow.lock", "secrets.resolve.yaml", "conf", "contracts", "profiles", "graph", "steps", "shell"]
    files: list[str] = []
    for item in roots:
        path = ROOT / item
        if path.is_file():
            files.append(str(path.relative_to(ROOT)))
        elif path.is_dir():
            files.extend(str(child.relative_to(ROOT)) for child in path.rglob("*") if child.is_file())
    return sorted(files)


setup(
    name=PACKAGE_NAME,
    version="0.1.0",
    description="{description}",
    long_description=read_text("README.md"),
    long_description_content_type="text/markdown",
    packages=find_packages(where="src"),
    package_dir={{"": "src"}},
    include_package_data=True,
    package_data={{PACKAGE_NAME: ["py.typed"]}},
    data_files=[(f"dagflow_projects/{{PACKAGE_NAME}}", project_files())],
    install_requires=["dagflow>=1.0.0", "PyYAML>=6"],
    python_requires=">=3.9.12",
    entry_points={{"console_scripts": [f"{{PACKAGE_NAME}}={{PACKAGE_NAME}}.run:main_cli"]}},
)
'''


def _pyproject_toml(slug: str, workflow: Workflow) -> str:
    description = (workflow.description or f"Dagflow project for {workflow.name}").replace("\n", " ").replace('"', "'")
    return f'''[build-system]
requires = ["setuptools>=68", "wheel"]
build-backend = "setuptools.build_meta"

[project]
name = "{slug}"
version = "0.1.0"
description = "{description}"
readme = "README.md"
requires-python = ">=3.9.12"
dependencies = [
  "dagflow>=1.0.0",
  "PyYAML>=6",
]

[project.scripts]
{slug} = "{slug}.run:main_cli"

[tool.setuptools.packages.find]
where = ["src"]

[tool.setuptools.package-data]
{slug} = ["py.typed"]
'''


def _manifest_in(slug: str) -> str:
    return f'''include README.md
include dagflow.yaml
include dagflow.lock
include secrets.resolve.yaml
include .env.example
include .dagflowignore
recursive-include conf *.yaml
recursive-include contracts *.yaml
recursive-include profiles *.yaml
recursive-include graph *.yaml *.json
recursive-include steps *.yaml
recursive-include shell *.[bB][aA][tT]
recursive-include tests *.py
recursive-include src/{slug} *.py *.typed
'''


def _write_bundle_file(archive: ZipFile, root: str, path: str, content: str | bytes) -> None:
    data = content.encode("utf-8") if isinstance(content, str) else content
    archive.writestr(f"{root}/{path}".replace("\\", "/"), data)


def _project_contracts(
    *,
    steps: list[tuple[str, dict[str, Any]]],
    exported_at: str,
) -> tuple[dict[str, Any], dict[str, dict[str, Any]]]:
    all_contracts = node_contract_manifest()
    usage: dict[str, list[dict[str, str]]] = {}
    for filename, step in steps:
        node_type = str(step.get("type") or "")
        if not node_type:
            continue
        usage.setdefault(node_type, []).append(
            {
                "node_key": str(step.get("node_key") or ""),
                "name": str(step.get("name") or ""),
                "step_file": f"steps/{filename}",
            }
        )

    contract_files: dict[str, dict[str, Any]] = {}
    manifest_items: list[dict[str, Any]] = []
    for node_type in sorted(usage):
        filename = f"{slugify(node_type, fallback='node')}.yaml"
        contract = dict(all_contracts.get(node_type) or {})
        contract_payload = {
            "format": "dagflow_node_contract",
            "format_version": PROJECT_FORMAT_VERSION,
            "generated_at": exported_at,
            "node_type": node_type,
            "contract": contract,
            "used_by": usage[node_type],
        }
        contract_files[filename] = contract_payload
        manifest_items.append(
            {
                "node_type": node_type,
                "contract_file": f"contracts/{filename}",
                "used_by": usage[node_type],
                "contract": contract,
            }
        )

    contracts_manifest = {
        "format": "dagflow_node_contracts",
        "format_version": PROJECT_FORMAT_VERSION,
        "generated_at": exported_at,
        "node_types": manifest_items,
    }
    return contracts_manifest, contract_files


def workflow_to_project_bundle(
    db: Session, workflow: Workflow, *, include_versions: bool = False,
    project_exclusions: dict[int, list[str]] | None = None,
) -> DagflowProjectBundle:
    graph_payload = crud_versions.graph_payload_from_workflow(workflow)
    snapshot = crud_versions.snapshot_from_payload(graph_payload)
    graph_checksum = crud_versions.graph_checksum(snapshot)
    versions = crud_versions.list_versions(db, workflow.id) if include_versions else []
    project_nodes = list(graph_payload.nodes)
    for version in versions:
        project_nodes.extend(version.graph_snapshot.get("nodes") or [])
    portable_projects = workflow_projects.export_projects(
        db, project_nodes, owner_id=workflow.owner_id, project_exclusions=project_exclusions,
    )
    resources = _resource_maps(db, workflow, portable_projects)
    source_files: dict[str, bytes] = {}
    local_bindings: dict[str, Any] = {}
    for portable in portable_projects:
        item = resources["project"][portable.source_id]
        if portable.source == "local":
            source_dir = f"projects/{item['alias']}"
            item["source_path"] = source_dir
            item["source_files"] = [file.model_dump(exclude={"content"}) for file in portable.files]
            for file in portable.files:
                source_files[f"{source_dir}/{file.path}"] = base64.b64decode(file.content)
            local_bindings[item["alias"]] = {
                "path": source_dir, "entry_point": portable.entry_point,
                "run_as_module": portable.run_as_module, "args": portable.default_args,
            }
    inline_secrets: dict[str, dict[str, Any]] = {}
    slug = slugify(workflow.name)
    exported_at = datetime.utcnow().replace(microsecond=0).isoformat() + "Z"

    node_models = [
        NodeIn(
            node_key=node.node_key,
            name=node.name,
            type=_node_type_value(node.type),
            config=deepcopy(node.config or {}),
            position_x=node.position_x,
            position_y=node.position_y,
            max_retries=node.max_retries,
            retry_delay_seconds=node.retry_delay_seconds,
            retry_backoff_multiplier=node.retry_backoff_multiplier,
            retry_max_delay_seconds=node.retry_max_delay_seconds,
            retry_jitter_seconds=node.retry_jitter_seconds,
            pool_id=None,
            pool_slots=node.pool_slots,
            queue_id=None,
            timeout_seconds=node.timeout_seconds,
            sla_seconds=node.sla_seconds,
            deadline_seconds=node.deadline_seconds,
            description=node.description,
        )
        for node in _ordered_nodes(list(workflow.nodes), list(workflow.edges))
    ]
    version_snapshots = [deepcopy(version.graph_snapshot) for version in versions]
    batch_nodes = [*node_models, *(node for snapshot in version_snapshots for node in snapshot.get("nodes") or [])]
    export_python_passwords(db, workflow.owner_id, batch_nodes, resources["secret"])
    shell_project_files.export_batch_files(batch_nodes, source_files, owner_id=workflow.owner_id)
    edge_models = [
        EdgeIn(source_node_key=edge.source_node_key, target_node_key=edge.target_node_key, condition=edge.condition, label=edge.label)
        for edge in workflow.edges
    ]
    canvas_notes = [CanvasNoteIn(**note).model_dump(mode="json") for note in workflow.canvas_notes or [] if isinstance(note, dict)]
    incoming_by_key = {node.node_key: [] for node in node_models}
    outgoing_by_key = {node.node_key: [] for node in node_models}
    for edge in edge_models:
        incoming_by_key.setdefault(edge.target_node_key, []).append(edge)
        outgoing_by_key.setdefault(edge.source_node_key, []).append(edge)

    steps: list[tuple[str, dict[str, Any]]] = []
    for index, node in enumerate(node_models, start=1):
        step = _node_to_step(
            node,
            index=index,
            incoming=incoming_by_key.get(node.node_key, []),
            outgoing=outgoing_by_key.get(node.node_key, []),
            resources=resources,
            inline_secrets=inline_secrets,
        )
        filename = f"{index:03d}_{slugify(node.name or node.node_key)}.yaml"
        steps.append((filename, step))

    resources_payload = _resource_section(resources, inline_secrets)
    public_resources_payload = _public_resource_section(resources_payload)
    secret_resolution_payload = _secret_resolution_section(
        list(resources_payload.get("secrets") or []),
        exported_at=exported_at,
    )
    contracts_manifest, contract_files = _project_contracts(steps=steps, exported_at=exported_at)
    manifest = {
        "format": PROJECT_EXPORT_KIND,
        "format_version": PROJECT_FORMAT_VERSION,
        "exported_at": exported_at,
        "dagflow_version": __version__,
        "workflow": {
            "name": workflow.name,
            "description": workflow.description,
            "is_active": workflow.is_active,
            "source_workflow_id": workflow.id,
            "graph_checksum": graph_checksum,
        },
        "runtime": {
            "package": "dagflow",
            "min_version": ">=1.0.0",
            "python": ">=3.9.12",
        },
        "parameters": "conf/parameters.yaml",
        "resources": "conf/resources.yaml",
        "secrets": "secrets.resolve.yaml",
        "contracts": "contracts/manifest.yaml",
        "graph": {
            "workflow": "graph/workflow.yaml",
            "edges": "graph/edges.yaml",
            "canvas": "graph/canvas.json",
        },
        "steps": [f"steps/{filename}" for filename, _step in steps],
        "profiles": ["profiles/local.yaml"],
    }
    graph_yaml = {
        "workflow": manifest["workflow"],
        "nodes": [
            {
                "node_key": step["node_key"],
                "name": step["name"],
                "type": step["type"],
                "enabled": step["enabled"],
                "step_file": f"steps/{filename}",
            }
            for filename, step in steps
        ],
        "edges": [edge.model_dump(mode="json") for edge in edge_models],
    }
    lock = {
        "format": PROJECT_EXPORT_KIND,
        "format_version": PROJECT_FORMAT_VERSION,
        "generated_at": exported_at,
        "dagflow_version": __version__,
        "workflow": {
            "name": workflow.name,
            "graph_checksum": graph_checksum,
        },
        "node_contracts": {key: value for key, value in node_contract_manifest().items() if key not in DEVELOPMENT_NODES},
        "checksums": {
            "graph": graph_checksum,
            "manifest": _stable_checksum(manifest),
            "resources": _stable_checksum(public_resources_payload),
            "secrets": _stable_checksum({"secrets": secret_resolution_payload["secrets"]}),
            "steps": {
                filename: _stable_checksum(step)
                for filename, step in steps
            },
        },
    }
    parameters = workflow.parameters or {}
    env_lines = [
        "# Variables requeridas por perfiles env/dotenv.",
        "# Copia este archivo como .env.local y no lo subas a Git.",
    ]
    for secret in secret_resolution_payload.get("secrets") or []:
        env_lines.append(f"{str(secret.get('env') or secret['alias']).upper()}=")

    root_name = slug
    buffer = io.BytesIO()
    with ZipFile(buffer, "w", compression=ZIP_DEFLATED) as archive:
        _write_bundle_file(archive, root_name, "dagflow.yaml", _safe_dump_yaml(manifest))
        _write_bundle_file(archive, root_name, "dagflow.lock", _safe_dump_yaml(lock))
        _write_bundle_file(archive, root_name, "secrets.resolve.yaml", _safe_dump_yaml(secret_resolution_payload))
        _write_bundle_file(archive, root_name, "README.md", _readme(workflow, slug))
        _write_bundle_file(archive, root_name, ".gitignore", ".env.local\n.dagflow/\nruns/\n__pycache__/\n")
        _write_bundle_file(archive, root_name, ".dagflowignore", ".env.local\n.dagflow/\nruns/\n*.parquet\n*.pkl\n*.xlsx\n")
        _write_bundle_file(archive, root_name, "pyproject.toml", _pyproject_toml(slug, workflow))
        _write_bundle_file(archive, root_name, "setup.py", _setup_py(slug, workflow))
        _write_bundle_file(archive, root_name, "MANIFEST.in", _manifest_in(slug))
        _write_bundle_file(archive, root_name, "requirements.txt", "dagflow>=1.0.0\nPyYAML>=6\n")
        _write_bundle_file(archive, root_name, "conf/parameters.yaml", _safe_dump_yaml(parameters))
        _write_bundle_file(archive, root_name, "conf/resources.yaml", _safe_dump_yaml(public_resources_payload))
        _write_bundle_file(archive, root_name, "conf/connections.example.yaml", _safe_dump_yaml({"connections": public_resources_payload["connections"]}))
        _write_bundle_file(archive, root_name, "contracts/manifest.yaml", _safe_dump_yaml(contracts_manifest))
        for filename, contract_payload in contract_files.items():
            _write_bundle_file(archive, root_name, f"contracts/{filename}", _safe_dump_yaml(contract_payload))
        _write_bundle_file(
            archive,
            root_name,
            "profiles/local.yaml",
            _safe_dump_yaml(
                {
                    "profile": "local",
                    "parameters": "conf/parameters.yaml",
                    "projects": local_bindings,
                    "connections": {
                        item["alias"]: {"provider": item.get("provider"), "name": item.get("name"), "resolve": "dagflow_vault"}
                        for item in public_resources_payload["connections"]
                    },
                    "secret_resolution": "secrets.resolve.yaml",
                }
            ),
        )
        _write_bundle_file(archive, root_name, "graph/workflow.yaml", _safe_dump_yaml(graph_yaml))
        _write_bundle_file(archive, root_name, "graph/edges.yaml", _safe_dump_yaml({"edges": [edge.model_dump(mode="json") for edge in edge_models]}))
        _write_bundle_file(archive, root_name, "graph/canvas.json", json.dumps({"canvas_notes": canvas_notes}, ensure_ascii=False, indent=2))
        _write_bundle_file(archive, root_name, ".env.example", "\n".join(env_lines) + "\n")
        _write_bundle_file(archive, root_name, f"src/{slug}/__init__.py", '"""Generated Dagflow Project package."""\n')
        _write_bundle_file(archive, root_name, f"src/{slug}/__main__.py", _main_py())
        _write_bundle_file(archive, root_name, f"src/{slug}/py.typed", "")
        _write_bundle_file(archive, root_name, f"src/{slug}/run.py", _runner_py())
        _write_bundle_file(
            archive,
            root_name,
            "tests/test_project_contract.py",
            "from pathlib import Path\n\n\ndef test_manifest_exists():\n    assert (Path(__file__).parents[1] / 'dagflow.yaml').is_file()\n",
        )
        for filename, step in steps:
            _write_bundle_file(archive, root_name, f"steps/{filename}", _safe_dump_yaml(step))
        for filename, content in source_files.items():
            _write_bundle_file(archive, root_name, filename, content)
        if include_versions:
            _write_bundle_file(
                archive,
                root_name,
                "graph/versions.json",
                json.dumps(
                    [
                        {
                            "version_number": version.version_number,
                            "saved_at": version.saved_at.isoformat(),
                            "comment": version.comment,
                            "source": version.source,
                            "checksum": version.checksum,
                            "graph_snapshot": snapshot,
                        }
                        for version, snapshot in zip(versions, version_snapshots)
                    ],
                    ensure_ascii=False,
                    indent=2,
                ),
            )

    content = buffer.getvalue()
    return DagflowProjectBundle(
        filename=f"{slug}.zip",
        content=content,
        checksum=hashlib.sha256(content).hexdigest(),
    )


def _zip_root(names: list[str]) -> str:
    roots = {name.split("/", 1)[0] for name in names if "/" in name and not name.startswith("__MACOSX/")}
    if len(roots) == 1:
        return next(iter(roots))
    return ""


def _read_project_zip(content: bytes) -> dict[str, bytes]:
    files: dict[str, bytes] = {}
    with ZipFile(io.BytesIO(content), "r") as archive:
        names = [name for name in archive.namelist() if not name.endswith("/") and not name.startswith("__MACOSX/")]
        root = _zip_root(names)
        for name in names:
            rel = name
            if root and name.startswith(f"{root}/"):
                rel = name[len(root) + 1 :]
            if not rel:
                continue
            if rel in files:
                raise ValueError(f"El ZIP contiene un archivo duplicado: {rel}.")
            files[rel] = archive.read(name)
    return files


def _normalise_project_files(files: Mapping[str, str | bytes]) -> dict[str, str | bytes]:
    clean: dict[str, str | bytes] = {}
    for raw_path, content in files.items():
        path = str(raw_path or "").replace("\\", "/").strip()
        path = re.sub(r"^\./+", "", path).strip("/")
        if not path or path.startswith("__MACOSX/") or "/__MACOSX/" in path:
            continue
        if path.startswith("../") or "/../" in path or path == "..":
            continue
        clean[path] = content
    if "dagflow.yaml" in clean:
        return clean
    roots = sorted({path.split("/", 1)[0] for path in clean if "/" in path})
    for root in roots:
        candidate = f"{root}/dagflow.yaml"
        if candidate in clean:
            return {
                path[len(root) + 1 :]: content
                for path, content in clean.items()
                if path.startswith(f"{root}/") and path[len(root) + 1 :]
            }
    return clean


def _load_yaml_file(files: Mapping[str, str | bytes], path: str) -> dict[str, Any]:
    raw = files.get(path)
    if raw is None:
        raise ValueError(f"El Proyecto Dagflow no contiene {path}.")
    loaded = yaml.safe_load(raw) or {}
    if not isinstance(loaded, dict):
        raise ValueError(f"{path} debe ser un YAML de objeto.")
    return loaded


def _load_project_resources(files: Mapping[str, str | bytes], manifest: Mapping[str, Any]) -> dict[str, Any]:
    resources_path = str(manifest.get("resources") or "conf/resources.yaml")
    resources = _load_yaml_file(files, resources_path) if resources_path in files else {}
    merged = {
        "projects": list(resources.get("projects") or []),
        "connections": list(resources.get("connections") or []),
        "secrets": [],
    }
    secrets_path = str(manifest.get("secrets") or "secrets.resolve.yaml")
    if secrets_path in files:
        secret_resolution = _load_yaml_file(files, secrets_path)
        merged["secrets"] = list(secret_resolution.get("secrets") or [])
    return merged


def _portable_projects(
    files: Mapping[str, str | bytes], resources: Mapping[str, Any],
) -> list[WorkflowProjectExport]:
    projects = []
    for item in resources.get("projects") or []:
        source = item.get("source")
        if source == "local" and not item.get("source_path"):
            continue  # Old bundles carry a reference only.
        if source not in {"local", "azure_devops"}:
            continue
        source_files = []
        if source == "local":
            source_dir = workflow_projects.source_path(str(item["source_path"])).as_posix()
            for record in item.get("source_files") or []:
                relative = workflow_projects.source_path(str(record["path"])).as_posix()
                path = f"{source_dir}/{relative}"
                if path not in files:
                    raise ValueError(f"El proyecto '{item.get('name')}' no incluye {relative}.")
                content = files[path]
                raw = content.encode("utf-8") if isinstance(content, str) else content
                source_files.append(WorkflowProjectFile(
                    path=relative, content=base64.b64encode(raw).decode("ascii"),
                    sha256=record["sha256"], executable=record.get("executable", False),
                ))
        project = WorkflowProjectExport(**item, files=source_files)
        if source == "local" and not source_files:
            raise ValueError(f"El proyecto local '{project.name}' no incluye sus archivos.")
        workflow_projects.decoded_source(project)
        projects.append(project)
    return projects


def _auto_resource_maps(db: Session, user: User, resources: Mapping[str, Any]) -> dict[str, dict[str, int | None]]:
    maps: dict[str, dict[str, int | None]] = {"project": {}, "connection": {}, "secret": {}}
    for item in resources.get("projects") or []:
        alias = str(item.get("alias") or "").strip()
        if not alias:
            continue
        stmt = select(Project).where(Project.name == item.get("name")).where(Project.owner_id == user.id)
        project = db.scalar(stmt)
        maps["project"][alias] = project.id if project else None
    for item in resources.get("connections") or []:
        alias = str(item.get("alias") or "").strip()
        if not alias:
            continue
        stmt = (
            select(IntegrationConnection)
            .where(IntegrationConnection.name == item.get("name"))
            .where((IntegrationConnection.owner_id == user.id) | (IntegrationConnection.owner_id.is_(None)))
        )
        conn = db.scalar(stmt)
        maps["connection"][alias] = conn.id if conn else None
    for item in resources.get("secrets") or []:
        alias = str(item.get("alias") or "").strip()
        if not alias:
            continue
        name = item.get("name")
        stmt = select(Secret).where(Secret.name == name, Secret.owner_id == user.id, Secret.is_active.is_(True))
        secret = db.scalar(stmt) if name else None
        maps["secret"][alias] = secret.id if secret else None
    return maps


def _normalise_resource_mappings(resource_mappings: Mapping[str, Any] | None) -> dict[str, dict[str, int | None]]:
    normalised: dict[str, dict[str, int | None]] = {"project": {}, "connection": {}, "secret": {}}
    if not isinstance(resource_mappings, Mapping):
        return normalised
    aliases = {
        "project": ("project", "projects"),
        "connection": ("connection", "connections"),
        "secret": ("secret", "secrets"),
    }
    for kind, keys in aliases.items():
        for key in keys:
            values = resource_mappings.get(key)
            if not isinstance(values, Mapping):
                continue
            for alias, raw_id in values.items():
                alias_text = str(alias or "").strip()
                if not alias_text:
                    continue
                try:
                    normalised[kind][alias_text] = int(raw_id) if raw_id not in (None, "", False) else None
                except (TypeError, ValueError):
                    normalised[kind][alias_text] = None
    return normalised


def _apply_resource_mappings(
    auto_maps: Mapping[str, Mapping[str, int | None]],
    resource_mappings: Mapping[str, Any] | None,
) -> dict[str, dict[str, int | None]]:
    maps = {kind: dict(values) for kind, values in auto_maps.items()}
    explicit = _normalise_resource_mappings(resource_mappings)
    for kind, values in explicit.items():
        maps.setdefault(kind, {}).update(values)
    return maps


def _resource_options(db: Session, user: User, kind: str) -> list[dict[str, Any]]:
    if kind == "project":
        rows = db.scalars(select(Project).where(Project.owner_id == user.id).order_by(Project.name.asc())).all()
        return [
            {
                "id": item.id,
                "name": item.name,
                "label": item.name,
                "source": item.source.value if hasattr(item.source, "value") else str(item.source),
                "provider": None,
            }
            for item in rows
        ]
    if kind == "connection":
        rows = db.scalars(
            select(IntegrationConnection)
            .where((IntegrationConnection.owner_id == user.id) | (IntegrationConnection.owner_id.is_(None)))
            .order_by(IntegrationConnection.name.asc())
        ).all()
        return [
            {
                "id": item.id,
                "name": item.name,
                "label": f"{item.name} · {item.provider.value if hasattr(item.provider, 'value') else item.provider}",
                "source": None,
                "provider": item.provider.value if hasattr(item.provider, "value") else str(item.provider),
            }
            for item in rows
        ]
    if kind == "secret":
        rows = db.scalars(
            select(Secret).where(Secret.owner_id == user.id, Secret.is_active.is_(True)).order_by(Secret.name.asc())
        ).all()
        return [
            {
                "id": item.id,
                "name": item.name,
                "label": item.name,
                "source": None,
                "provider": "dagflow_vault",
            }
            for item in rows
        ]
    return []


def _resource_requirements(
    db: Session,
    user: User,
    resources: Mapping[str, Any],
    maps: Mapping[str, Mapping[str, int | None]],
    required: set[str],
    portable: Iterable[str] = (),
    explicit_projects: Iterable[str] = (),
) -> list[dict[str, Any]]:
    requirements = []
    for kind, section in (("project", "projects"), ("connection", "connections"), ("secret", "secrets")):
        if not resources.get(section):
            continue
        options = _resource_options(db, user, kind)
        valid_ids = {option["id"] for option in options}
        for item in resources[section]:
            if not isinstance(item, Mapping) or not item.get("alias"):
                continue
            alias = item["alias"]
            resolved_id = maps[kind].get(alias)
            if kind == "secret" and resolved_id not in valid_ids:
                resolved_id = None
            can_restore = kind == "project" and alias in portable
            included = can_restore and alias not in explicit_projects
            requirements.append({
                "kind": kind,
                "alias": alias,
                "name": item.get("name"),
                "provider": item.get("provider") or item.get("source"),
                "required_by": list(item.get("required_by") or []),
                "resolved_id": resolved_id,
                "status": "included" if included else "resolved" if resolved_id else "pending",
                "can_restore": can_restore,
                "required": kind == "secret" and alias in required,
                "options": options,
            })
    return requirements


def _validate_python_password_mappings(
    db: Session, user: User, resources: Mapping[str, Any], required: set[str],
    mappings: Mapping[str, int | None],
) -> dict[str, int | None]:
    ids = {value for value in mappings.values() if value is not None}
    available = set(db.scalars(select(Secret.id).where(
        Secret.id.in_(ids), Secret.owner_id == user.id, Secret.is_active.is_(True),
    ))) if ids else set()
    resolved = {alias: value if value in available else None for alias, value in mappings.items()}
    for item in resources["secrets"]:
        if not isinstance(item, Mapping):
            continue
        alias = item.get("alias")
        if alias in required and not resolved.get(alias):
            names = ", ".join(item.get("required_by") or []) or "Python Project"
            raise ValueError(f"Selecciona un secreto activo de tu Bóveda para la contraseña de {names}.")
    return resolved


def _snapshot_nodes(snapshots: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    return [node for snapshot in snapshots for node in snapshot.get("nodes") or [] if isinstance(node, dict)]


def prepare_json_python_passwords(
    db: Session, user: User, payload: WorkflowImport, *, inspect: bool = False,
) -> list[dict[str, Any]]:
    resources = {"secrets": [item.model_dump() for item in payload.python_password_secrets]}
    history = _snapshot_nodes(version.graph_snapshot for version in payload.versions)
    required = _python_password_requirements(payload.nodes, history, resources)
    if not resources["secrets"]:
        return []
    maps = _apply_resource_mappings(_auto_resource_maps(db, user, resources), {"secrets": payload.secret_mappings})
    if inspect:
        return _resource_requirements(db, user, resources, maps, required)
    mappings = _validate_python_password_mappings(db, user, resources, required, maps["secret"])
    _bind_python_passwords([*payload.nodes, *history], mappings)
    return []


def _project_steps(files: Mapping[str, str | bytes], manifest: Mapping[str, Any]) -> list[dict[str, Any]]:
    return [_load_yaml_file(files, str(path)) for path in manifest.get("steps") or []]


def inspect_project_files(
    db: Session,
    user: User,
    files: Mapping[str, str | bytes],
    *,
    resource_mappings: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    files = _normalise_project_files(files)
    manifest = _migrate_manifest(_load_yaml_file(files, "dagflow.yaml"))
    if manifest.get("format") != PROJECT_EXPORT_KIND:
        raise ValueError("El archivo no es un Proyecto Dagflow valido.")
    resources = _load_project_resources(files, manifest)
    steps = _project_steps(files, manifest)
    versions = json.loads(files.get("graph/versions.json") or "[]")
    history = _snapshot_nodes(version.get("graph_snapshot") or {} for version in versions)
    required = _python_password_requirements(steps, history, resources)
    maps = _apply_resource_mappings(_auto_resource_maps(db, user, resources), resource_mappings)
    portable = {project.alias for project in _portable_projects(files, resources)}
    explicit_projects = _normalise_resource_mappings(resource_mappings)["project"]
    requirements = _resource_requirements(db, user, resources, maps, required, portable, explicit_projects)
    shell_project_files.imported_batch_files(steps, files)
    graph_path = str(((manifest.get("graph") or {}).get("edges")) or "graph/edges.yaml")
    edge_payload = _load_yaml_file(files, graph_path) if graph_path in files else {}
    workflow_meta = manifest.get("workflow") or {}
    pending = sum(1 for item in requirements if item["status"] == "pending")
    return {
        "format": PROJECT_EXPORT_KIND,
        "format_version": str(manifest.get("format_version") or "1.0"),
        "latest_format_version": PROJECT_FORMAT_VERSION,
        "workflow": {
            "name": str(workflow_meta.get("name") or "Proyecto Dagflow importado"),
            "description": workflow_meta.get("description"),
        },
        "summary": {
            "nodes": len(steps),
            "edges": len(edge_payload.get("edges") or []),
            "resources": len(requirements),
            "pending": pending,
        },
        "resources": requirements,
    }


def inspect_project_zip(
    db: Session,
    user: User,
    content: bytes,
    *,
    resource_mappings: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    return inspect_project_files(db, user, _read_project_zip(content), resource_mappings=resource_mappings)


def inspect_project_directory(
    db: Session,
    user: User,
    root: Path,
    *,
    resource_mappings: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    root = root.expanduser().resolve()
    if not root.is_dir():
        raise ValueError(f"No existe la carpeta del Proyecto Dagflow: {root}")
    files: dict[str, str | bytes] = {}
    for path in root.rglob("*"):
        if not path.is_file():
            continue
        rel = path.relative_to(root).as_posix()
        if should_skip_project_file(rel):
            continue
        files[rel] = path.read_bytes()
    return inspect_project_files(db, user, files, resource_mappings=resource_mappings)


def _resolve_placeholders(value: Any, maps: Mapping[str, Mapping[str, int | None]]) -> Any:
    if isinstance(value, str):
        match = RESOURCE_PLACEHOLDER_RE.match(value.strip())
        if not match:
            return value
        kind, alias = match.groups()
        return maps.get(kind, {}).get(alias)
    if isinstance(value, list):
        return [_resolve_placeholders(item, maps) for item in value]
    if isinstance(value, Mapping):
        return {str(key): _resolve_placeholders(item, maps) for key, item in value.items()}
    return value


def workflow_import_from_project_zip(
    db: Session,
    user: User,
    content: bytes,
    *,
    resource_mappings: Mapping[str, Any] | None = None,
) -> WorkflowImport:
    files = _read_project_zip(content)
    return workflow_import_from_project_files(db, user, files, resource_mappings=resource_mappings)


def workflow_import_from_project_directory(
    db: Session,
    user: User,
    root: Path,
    *,
    resource_mappings: Mapping[str, Any] | None = None,
) -> WorkflowImport:
    root = root.expanduser().resolve()
    if not root.is_dir():
        raise ValueError(f"No existe la carpeta del Proyecto Dagflow: {root}")
    files: dict[str, str | bytes] = {}
    for path in root.rglob("*"):
        if not path.is_file():
            continue
        rel = path.relative_to(root).as_posix()
        if should_skip_project_file(rel):
            continue
        files[rel] = path.read_bytes()
    return workflow_import_from_project_files(db, user, files, resource_mappings=resource_mappings)


def workflow_import_from_project_files(
    db: Session,
    user: User,
    files: Mapping[str, str | bytes],
    *,
    resource_mappings: Mapping[str, Any] | None = None,
) -> WorkflowImport:
    files = _normalise_project_files(files)
    manifest = _migrate_manifest(_load_yaml_file(files, "dagflow.yaml"))
    if manifest.get("format") != PROJECT_EXPORT_KIND:
        raise ValueError("El archivo no es un Proyecto Dagflow valido.")
    resources = _load_project_resources(files, manifest)
    steps = _project_steps(files, manifest)
    versions = json.loads(files.get("graph/versions.json") or "[]")
    history = _snapshot_nodes(version.get("graph_snapshot") or {} for version in versions)
    required = _python_password_requirements(steps, history, resources)
    maps = _apply_resource_mappings(_auto_resource_maps(db, user, resources), resource_mappings)
    maps["secret"] = _validate_python_password_mappings(db, user, resources, required, maps["secret"])
    _bind_python_passwords(history, maps["secret"])
    explicit_projects = _normalise_resource_mappings(resource_mappings)["project"]
    projects = []
    for project in _portable_projects(files, resources):
        if project.alias in explicit_projects:
            target_id = explicit_projects[project.alias]
            target = db.get(Project, target_id) if target_id else None
            if target_id and (target is None or target.owner_id != user.id):
                raise ValueError(f"El proyecto elegido para '{project.name}' no está disponible.")
            continue
        # Reuse an existing owned Azure project only when all defaults match.
        expected = project.model_dump(exclude={"alias", "source_id", "files", "azure_pat"})
        current_id = maps["project"].get(project.alias)
        current = db.get(Project, current_id) if current_id else None
        if (project.source == "azure_devops" and current is not None
                and current.owner_id == user.id and workflow_projects.project_definition(current) == expected):
            continue
        # ZIP configs already contain destination IDs or project placeholders.
        # Keep source IDs out of the final pass so they cannot collide with a
        # destination ID selected explicitly by the receiver.
        projects.append(project.model_copy(update={"source_id": None}))
        maps["project"][project.alias] = f"${{project:{project.alias}}}"

    project_references = {f"${{project:{alias}}}": target for alias, target in maps["project"].items()}
    # Older archives stored a sender ID in the nested steps and version snapshots.
    for item in resources.get("projects") or []:
        if item.get("source_id") is not None and item.get("alias") in maps["project"]:
            project_references[str(item["source_id"])] = maps["project"][item["alias"]]

    unresolved_projects: set[str] = set()
    nodes: list[NodeIn] = []
    for step in steps:
        unresolved_projects.update(workflow_projects.remap_project_nodes([step], project_references, clear_unmapped=True))
        retry = step.get("retry") or {}
        runtime = step.get("runtime") or {}
        position = step.get("position") or {}
        nodes.append(
            NodeIn(
                node_key=str(step.get("node_key") or ""),
                name=str(step.get("name") or step.get("node_key") or "Nodo"),
                type=str(step.get("type") or "python_script"),
                config=_resolve_placeholders(step.get("config") or {}, maps),
                position_x=float(position.get("x") or 0),
                position_y=float(position.get("y") or 0),
                max_retries=int(retry.get("max_retries") or 0),
                retry_delay_seconds=int(retry.get("delay_seconds") or 0),
                retry_backoff_multiplier=float(retry.get("backoff_multiplier") or 1.0),
                retry_max_delay_seconds=int(retry.get("max_delay_seconds") or 0),
                retry_jitter_seconds=int(retry.get("jitter_seconds") or 0),
                pool_id=None,
                pool_slots=int(runtime.get("pool_slots") or 1),
                queue_id=None,
                timeout_seconds=int(runtime.get("timeout_seconds") or 0),
                sla_seconds=int(runtime.get("sla_seconds") or 0),
                deadline_seconds=int(runtime.get("deadline_seconds") or 0),
                description=step.get("description"),
            )
        )

    graph_path = str(((manifest.get("graph") or {}).get("edges")) or "graph/edges.yaml")
    edge_payload = _load_yaml_file(files, graph_path) if graph_path in files else {}
    edges = [EdgeIn(**edge) for edge in edge_payload.get("edges") or []]
    canvas_notes: list[CanvasNoteIn] = []
    canvas_path = str(((manifest.get("graph") or {}).get("canvas")) or "graph/canvas.json")
    if canvas_path in files:
        canvas_payload = json.loads(files[canvas_path] or "{}")
        canvas_notes = [
            CanvasNoteIn(**note)
            for note in canvas_payload.get("canvas_notes") or []
            if isinstance(note, dict)
        ]

    for version in versions:
        workflow_projects.remap_project_nodes(
            (version.get("graph_snapshot") or {}).get("nodes") or [], project_references, clear_unmapped=True,
        )

    unresolved = [
        f"{kind}:{alias}"
        for kind, aliases in maps.items()
        for alias, resolved in aliases.items()
        if not resolved
    ]
    unresolved.extend(f"Proyecto sin referencia en «{name}»" for name in sorted(unresolved_projects))
    if unresolved:
        canvas_notes.append(
            CanvasNoteIn(
                id=f"dagflow_project_unresolved_{hashlib.sha1(','.join(unresolved).encode()).hexdigest()[:10]}",
                text=(
                    "Proyecto Dagflow importado con recursos pendientes por resolver.\n\n"
                    + "\n".join(f"- {item}" for item in sorted(unresolved)[:30])
                    + "\n\nMapea conexiones/secrets/proyectos antes de ejecutar."
                ),
                position_x=-360,
                position_y=-360,
                width=440,
                height=260,
                background="#fff7ed",
                text_color="#111827",
                font_size=13,
                z_index=80,
            )
        )

    workflow_meta = manifest.get("workflow") or {}
    parameters_path = str(manifest.get("parameters") or "conf/parameters.yaml")
    parameters = _load_yaml_file(files, parameters_path) if parameters_path in files else {}
    batch_nodes = [*nodes, *(node for version in versions for node in (version.get("graph_snapshot") or {}).get("nodes") or [])]
    batch_files = shell_project_files.imported_batch_files(batch_nodes, files)
    payload = WorkflowImport(
        dagflow_version=str(manifest.get("dagflow_version") or PROJECT_FORMAT_VERSION),
        export_kind=PROJECT_EXPORT_KIND,
        source_workflow_id=workflow_meta.get("source_workflow_id"),
        graph_checksum=workflow_meta.get("graph_checksum"),
        workflow=WorkflowMeta(
            name=str(workflow_meta.get("name") or "Proyecto Dagflow importado"),
            description=workflow_meta.get("description"),
            parameters=parameters,
            is_active=bool(workflow_meta.get("is_active", True)),
        ),
        nodes=nodes,
        edges=edges,
        canvas_notes=canvas_notes,
        projects=projects,
        versions=versions,
    )
    payload._batch_file_contents = batch_files
    return payload


def _safe_repo_project_path(project_path: str, workflow_name: str) -> str:
    cleaned_project_path = str(project_path or "").replace("\\", "/").strip("/")
    safe_project_path = slugify(cleaned_project_path or workflow_name)
    if "/" in cleaned_project_path:
        safe_project_path = "/".join(slugify(part) for part in cleaned_project_path.split("/") if part)
    return safe_project_path


def _write_project_bundle_to_dir(bundle: DagflowProjectBundle, target_dir: Path) -> int:
    with ZipFile(io.BytesIO(bundle.content), "r") as archive:
        names = archive.namelist()
        root = _zip_root([name for name in names if not name.endswith("/")])
        if target_dir.exists():
            shutil.rmtree(target_dir)
        target_dir.mkdir(parents=True, exist_ok=True)
        files_written = 0
        for name in names:
            if name.endswith("/") or name.startswith("__MACOSX/"):
                continue
            rel = name[len(root) + 1 :] if root and name.startswith(f"{root}/") else name
            if not rel:
                continue
            destination = target_dir / rel
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(archive.read(name))
            files_written += 1
    return files_written


def _repo_changed_files(repo: Repo, repo_dir: Path, target_dir: Path) -> list[str]:
    rel = target_dir.relative_to(repo_dir).as_posix()
    output = repo.git.status("--porcelain", "--", rel)
    files: list[str] = []
    for raw in output.splitlines():
        line = raw.strip()
        if not line:
            continue
        files.append(line[3:].strip() if len(line) > 3 else line)
    return sorted(files)


def _azure_pat_or_settings(azure_pat: str | None) -> str | None:
    return str(azure_pat or "").strip() or settings.azure_devops_pat


def _azure_auth_context(repo_url: str, azure_pat: str | None, *, action: str) -> tuple[str, str, str]:
    public_url = source_manager.validate_azure_repo_url(repo_url)
    pat = _azure_pat_or_settings(azure_pat)
    if not pat:
        raise RuntimeError(
            f"Falta Personal Access Token para {action} en Azure DevOps. "
            "Ingresa un PAT para esta operación o configura AZURE_DEVOPS_PAT en el servidor."
        )
    auth_url = source_manager.authenticated_url(public_url, pat)
    return public_url, pat, auth_url


def publish_workflow_project_to_azure(
    db: Session,
    workflow: Workflow,
    *,
    repo_url: str,
    branch: str,
    project_path: str,
    commit_message: str,
    create_branch: bool = True,
    azure_pat: str | None = None,
) -> DagflowProjectPublishResult:
    public_url, pat, auth_url = _azure_auth_context(repo_url, azure_pat, action="publicar")
    branch = source_manager._repo_branch(branch or "master")
    safe_project_path = _safe_repo_project_path(project_path, workflow.name)
    bundle = workflow_to_project_bundle(db, workflow)
    temp_root = Path(tempfile.mkdtemp(prefix="dagflow_project_publish_"))
    try:
        repo_dir = temp_root / "repo"
        repo = Repo.clone_from(auth_url, repo_dir, branch=branch, env=source_manager._git_env())
        target_branch = branch
        if create_branch:
            stamp = datetime.utcnow().strftime("%Y%m%d%H%M%S")
            target_branch = f"dagflow/{slugify(workflow.name)}-{stamp}"
            repo.git.checkout("-B", target_branch)
        else:
            repo.git.checkout(branch)

        target_dir = repo_dir / safe_project_path
        files_written = _write_project_bundle_to_dir(bundle, target_dir)

        repo.git.add(A=True)
        if not repo.is_dirty(untracked_files=True):
            return DagflowProjectPublishResult(
                ok=True,
                repo_url=public_url,
                branch=target_branch,
                project_path=safe_project_path,
                commit=None,
                files_written=0,
                message="No hay cambios para publicar.",
            )
        repo.index.commit(commit_message or f"Update Dagflow project {workflow.name}")
        commit = repo.head.commit.hexsha
        repo.git.push("origin", target_branch)
        return DagflowProjectPublishResult(
            ok=True,
            repo_url=public_url,
            branch=target_branch,
            project_path=safe_project_path,
            commit=commit,
            files_written=files_written,
            message="Proyecto Dagflow publicado en Azure DevOps.",
        )
    except GitCommandError as exc:
        detail = source_manager._sanitize_git_error(exc, pat=pat, auth_url=auth_url, public_url=public_url)
        raise RuntimeError(detail) from exc
    finally:
        shutil.rmtree(temp_root, ignore_errors=True)


def sync_workflow_project_with_azure(
    db: Session,
    workflow: Workflow,
    *,
    repo_url: str,
    branch: str,
    project_path: str,
    commit_message: str,
    dry_run: bool = True,
    push: bool = True,
    azure_pat: str | None = None,
) -> DagflowProjectAzureSyncResult:
    public_url, pat, auth_url = _azure_auth_context(repo_url, azure_pat, action="sincronizar")
    branch = source_manager._repo_branch(branch or "master")
    safe_project_path = _safe_repo_project_path(project_path, workflow.name)
    bundle = workflow_to_project_bundle(db, workflow)
    temp_root = Path(tempfile.mkdtemp(prefix="dagflow_project_sync_"))
    try:
        repo_dir = temp_root / "repo"
        repo = Repo.clone_from(auth_url, repo_dir, branch=branch, env=source_manager._git_env())
        repo.git.checkout(branch)
        target_dir = repo_dir / safe_project_path
        files_written = _write_project_bundle_to_dir(bundle, target_dir)
        changed_files = _repo_changed_files(repo, repo_dir, target_dir)
        if dry_run or not changed_files:
            return DagflowProjectAzureSyncResult(
                ok=True,
                repo_url=public_url,
                branch=branch,
                project_path=safe_project_path,
                commit=None,
                files_written=files_written,
                changed_files=changed_files,
                pushed=False,
                message="Diff calculado; no se hizo commit." if changed_files else "No hay cambios contra Azure.",
            )
        repo.git.add(A=True)
        repo.index.commit(commit_message or f"Sync Dagflow project {workflow.name}")
        commit = repo.head.commit.hexsha
        if push:
            repo.git.push("origin", branch)
        return DagflowProjectAzureSyncResult(
            ok=True,
            repo_url=public_url,
            branch=branch,
            project_path=safe_project_path,
            commit=commit,
            files_written=files_written,
            changed_files=changed_files,
            pushed=push,
            message="Proyecto Dagflow sincronizado con Azure DevOps." if push else "Commit local creado sin push.",
        )
    except GitCommandError as exc:
        detail = source_manager._sanitize_git_error(exc, pat=pat, auth_url=auth_url, public_url=public_url)
        raise RuntimeError(detail) from exc
    finally:
        shutil.rmtree(temp_root, ignore_errors=True)


def import_project_from_azure(
    db: Session,
    user: User,
    *,
    repo_url: str,
    branch: str,
    project_path: str,
    resource_mappings: Mapping[str, Any] | None = None,
    azure_pat: str | None = None,
) -> WorkflowImport:
    public_url, pat, auth_url = _azure_auth_context(repo_url, azure_pat, action="importar")
    branch = source_manager._repo_branch(branch or "master")
    temp_root = Path(tempfile.mkdtemp(prefix="dagflow_project_import_"))
    try:
        repo_dir = temp_root / "repo"
        Repo.clone_from(auth_url, repo_dir, branch=branch, env=source_manager._git_env())
        rel = str(project_path or "").strip().strip("/\\")
        root = repo_dir / rel if rel else repo_dir
        return workflow_import_from_project_directory(db, user, root, resource_mappings=resource_mappings)
    except GitCommandError as exc:
        detail = source_manager._sanitize_git_error(exc, pat=pat, auth_url=auth_url, public_url=public_url)
        raise RuntimeError(detail) from exc
    finally:
        shutil.rmtree(temp_root, ignore_errors=True)


def inspect_project_from_azure(
    db: Session,
    user: User,
    *,
    repo_url: str,
    branch: str,
    project_path: str,
    resource_mappings: Mapping[str, Any] | None = None,
    azure_pat: str | None = None,
) -> dict[str, Any]:
    public_url, pat, auth_url = _azure_auth_context(repo_url, azure_pat, action="inspeccionar")
    branch = source_manager._repo_branch(branch or "master")
    temp_root = Path(tempfile.mkdtemp(prefix="dagflow_project_inspect_"))
    try:
        repo_dir = temp_root / "repo"
        Repo.clone_from(auth_url, repo_dir, branch=branch, env=source_manager._git_env())
        rel = str(project_path or "").strip().strip("/\\")
        root = repo_dir / rel if rel else repo_dir
        preview = inspect_project_directory(db, user, root, resource_mappings=resource_mappings)
        preview["azure"] = {"repo_url": public_url, "branch": branch, "project_path": rel}
        return preview
    except GitCommandError as exc:
        detail = source_manager._sanitize_git_error(exc, pat=pat, auth_url=auth_url, public_url=public_url)
        raise RuntimeError(detail) from exc
    finally:
        shutil.rmtree(temp_root, ignore_errors=True)
