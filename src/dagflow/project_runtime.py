"""CLI runtime for Dagflow Project Format.

The exported project is both a source-controlled representation and a small
runtime surface. This module keeps local execution intentionally explicit:
supported adapters run for real, corporate/backend-only nodes fail with a clear
diagnostic unless the user asks to skip unsupported nodes.
"""
from __future__ import annotations

import argparse
import calendar
import csv
import email.message
import hashlib
import json
import mimetypes
import os
import re
import shlex
import smtplib
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
import zipfile
from collections import defaultdict, deque
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from random import random
from threading import RLock
from typing import Any, Callable, Mapping
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import yaml

from .external_python import is_packaged as is_packaged_runtime
from .external_python import resolve as resolve_external_python
from .harbor_runtime import ensure_harbor_python
from .shell_runtime import batch_file_names, interpreter_command, native_shell_result_code, shell_interpreter, shell_mode


PROJECT_KIND = "dagflow_project"
LATEST_PROJECT_FORMAT_VERSION = "1.4"
SUPPORTED_PROJECT_FORMATS = {"1.3", "1.4"}
RESOURCE_PLACEHOLDER_RE = re.compile(r"^\$\{(project|connection|secret):([A-Za-z0-9_.-]+)\}$")
SECRET_PLACEHOLDER_RE = re.compile(r"^\$\{secret:([A-Za-z0-9_.-]+)\}$")
WORKFLOW_PARAMETER_RE = re.compile(r"\$([^\W\d][\w.-]*)", re.UNICODE)
DATE_OFFSET_PARAMETER_TYPE = "date_offset"
SYSTEM_DATE_PARAMETER_FORMATS = {
    "año": "yyyy",
    "mes": "mm",
    "dia": "dd",
    "añomes": "yyyyMM",
    "fechahoy": "yyyyMMdd",
}
ETL_NODE_TYPES = {
    "etl_read_csv",
    "etl_read_excel",
    "etl_read_parquet",
    "etl_select_columns",
    "etl_rename_columns",
    "etl_filter_rows",
    "etl_sort_rows",
    "etl_cast_types",
    "etl_add_column",
    "etl_drop_duplicates",
    "etl_join",
    "etl_union",
    "etl_group_by",
    "etl_write_csv",
    "etl_write_excel",
    "etl_write_parquet",
    "etl_table_preview",
}
SUPPORTED_LOCAL_EXECUTION_TYPES = {
    "wait",
    "shell_command",
    "python_script",
    "python_project",
    "http_request",
    "query_lz",
    "atlas_generator_yaml",
    "send_email",
    "sparky",
    "harbor",
    "run_cdp_job",
    *ETL_NODE_TYPES,
}
BACKEND_RUNTIME_TYPES = {
    "sub_workflow",
    "sensor",
    "sensor_control",
    "email_trigger",
}
EXTERNAL_CLI_ADAPTERS = {
    "sparky": {
        "label": "Sparky",
        "env": "DAGFLOW_SPARKY_CLI",
        "default": [sys.executable, "-m", "dagflow.runners.sparky"],
        "xcom": "sparky",
    },
    "harbor": {
        "label": "Harbor",
        "env": "DAGFLOW_HARBOR_CLI",
        "default": [sys.executable, "-m", "dagflow.runners.harbor"],
        "xcom": "harbor",
    },
    "run_cdp_job": {
        "label": "CDP Job",
        "env": "DAGFLOW_CDP_JOB_CLI",
        "default": [sys.executable, "-m", "dagflow.runners.cdp_job"],
        "xcom": "run_cdp_job",
    },
}
EMAIL_ATTACHMENT_SAFE_DOMAINS = frozenset(
    {"bancolombia.com.co", "bam.com.gt", "bancoagricola.com.sv"}
)
EMAIL_ATTACHMENT_TOTAL_LIMIT_BYTES = 20 * 1024 * 1024
BLOCKED_EMAIL_ATTACHMENT_EXTENSIONS = frozenset(
    {
        ".app", ".bat", ".bash", ".bin", ".cmd", ".com", ".cpl", ".dll",
        ".dmg", ".exe", ".fish", ".gadget", ".hta", ".img", ".inf", ".ins",
        ".iso", ".jar", ".js", ".jse", ".lnk", ".macho", ".msi", ".msp",
        ".pif", ".pkg", ".ps1", ".ps1xml", ".ps2", ".ps2xml", ".psc1",
        ".psc2", ".psd1", ".psm1", ".py", ".pyc", ".pyo", ".pyw", ".reg",
        ".scr", ".sh", ".sys", ".url", ".vb", ".vbe", ".vbs", ".ws", ".wsc",
        ".wsf", ".wsh", ".xll", ".zsh", ".docm", ".dotm", ".xlsb", ".xlsm",
        ".xltm", ".xlam", ".pptm", ".potm", ".ppam", ".ppsm", ".sldm",
    }
)
EXECUTABLE_EMAIL_ATTACHMENT_PREFIXES = (
    b"MZ",
    b"\x7fELF",
    b"\xfe\xed\xfa\xce",
    b"\xfe\xed\xfa\xcf",
    b"\xce\xfa\xed\xfe",
    b"\xcf\xfa\xed\xfe",
)
EMAIL_ATTACHMENT_XCOM_KEYS = (
    "html_path",
    "html_paths",
    "report_path",
    "report_paths",
    "output_path",
    "output_paths",
    "attachment_path",
    "attachment_paths",
)


@dataclass(frozen=True)
class ProjectStep:
    path: Path
    payload: dict[str, Any]

    @property
    def step_id(self) -> str:
        return str(self.payload.get("step") or self.path.stem)

    @property
    def node_key(self) -> str:
        return str(self.payload.get("node_key") or "")

    @property
    def name(self) -> str:
        return str(self.payload.get("name") or self.node_key)

    @property
    def node_type(self) -> str:
        return str(self.payload.get("type") or "")

    @property
    def enabled(self) -> bool:
        return self.payload.get("enabled") is not False


@dataclass(frozen=True)
class RunPaths:
    run_id: str
    root: Path
    run_dir: Path
    logs_dir: Path
    xcom_dir: Path
    artifacts_dir: Path
    status_path: Path


@dataclass
class RunContext:
    root: Path
    profile_name: str
    profile: dict[str, Any]
    resources: dict[str, Any]
    parameters: dict[str, Any]
    paths: RunPaths
    status: dict[str, Any]
    current_step: ProjectStep | None = None
    lock: Any = field(default_factory=RLock)

    def log(self, stream: str, message: str, *, step: ProjectStep | None = None) -> None:
        line = str(message).rstrip("\n")
        timestamp = datetime.utcnow().isoformat(timespec="milliseconds") + "Z"
        rendered = f"[{timestamp}] [{stream}] {line}"
        active_step = step or self.current_step
        with self.lock:
            print(line)
            self.paths.logs_dir.mkdir(parents=True, exist_ok=True)
            with (self.paths.logs_dir / "all.log").open("a", encoding="utf-8") as handle:
                handle.write(rendered + "\n")
            if active_step:
                node_log = self.paths.logs_dir / f"{_safe_name(active_step.node_key or active_step.step_id)}.log"
                with node_log.open("a", encoding="utf-8") as handle:
                    handle.write(rendered + "\n")

    def write_xcom(self, node_key: str, key: str, value: Any) -> Path:
        node_dir = self.paths.xcom_dir / _safe_name(node_key)
        node_dir.mkdir(parents=True, exist_ok=True)
        path = node_dir / f"{_safe_name(key)}.json"
        with self.lock:
            path.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")
        return path


Adapter = Callable[[RunContext, ProjectStep], int]


def _safe_name(value: str) -> str:
    return re.sub(r"[^A-Za-z0-9_.-]+", "_", str(value or "item")).strip("_") or "item"


def _utc_now() -> str:
    return datetime.utcnow().isoformat(timespec="milliseconds") + "Z"


def _runtime_today(now: datetime | None = None) -> date:
    timezone_name = str(os.getenv("DAGFLOW_TIMEZONE") or "America/Bogota").strip()
    try:
        runtime_timezone = ZoneInfo(timezone_name)
    except ZoneInfoNotFoundError:
        runtime_timezone = timezone(timedelta(hours=-5))
    current = now or datetime.now(runtime_timezone)
    if current.tzinfo is None:
        current = current.replace(tzinfo=runtime_timezone)
    return current.astimezone(runtime_timezone).date()


def _add_parameter_months(value: date, months: int) -> date:
    month_index = value.month - 1 + months
    year = value.year + month_index // 12
    month = month_index % 12 + 1
    return date(year, month, min(value.day, calendar.monthrange(year, month)[1]))


def _add_parameter_years(value: date, years: int) -> date:
    year = value.year + years
    return date(year, value.month, min(value.day, calendar.monthrange(year, value.month)[1]))


def _offset_parameter_date(value: date, amount: int, unit: str) -> date:
    normalized = unit.strip().lower()
    if normalized in {"day", "days", "día", "días"}:
        return value + timedelta(days=amount)
    if normalized in {"month", "months", "mes", "meses"}:
        return _add_parameter_months(value, amount)
    if normalized in {"year", "years", "año", "años"}:
        return _add_parameter_years(value, amount)
    return value


def _format_parameter_date(value: date, fmt: str) -> str:
    normalized = (fmt or "yyyyMMdd").strip()
    if normalized == "yyyyMMdd":
        return f"{value.year:04d}{value.month:02d}{value.day:02d}"
    if normalized == "yyyyMM":
        return f"{value.year:04d}{value.month:02d}"
    if normalized == "yyyy":
        return f"{value.year:04d}"
    if normalized == "mm":
        return f"{value.month:02d}"
    if normalized == "dd":
        return f"{value.day:02d}"
    return (
        normalized.replace("yyyy", f"{value.year:04d}")
        .replace("mm", f"{value.month:02d}")
        .replace("dd", f"{value.day:02d}")
    )


def _effective_project_parameters(
    parameters: Mapping[str, Any] | None,
    *,
    today: date | None = None,
) -> dict[str, Any]:
    current = today or _runtime_today()
    effective: dict[str, Any] = {
        key: _format_parameter_date(current, fmt)
        for key, fmt in SYSTEM_DATE_PARAMETER_FORMATS.items()
    }
    for key, value in (parameters or {}).items():
        if isinstance(value, Mapping) and value.get("__dagflow_param_type") == DATE_OFFSET_PARAMETER_TYPE:
            effective[str(key)] = _format_parameter_date(
                _offset_parameter_date(
                    current,
                    int(value.get("amount") or 0),
                    str(value.get("unit") or "days"),
                ),
                str(value.get("format") or "yyyyMMdd"),
            )
        else:
            effective[str(key)] = value
    return effective


def _resolve_project_parameter_tokens(value: Any, parameters: Mapping[str, Any]) -> Any:
    if isinstance(value, str):
        full = WORKFLOW_PARAMETER_RE.fullmatch(value.strip())
        if full and full.group(1) in parameters:
            return parameters[full.group(1)]

        def replace(match: re.Match[str]) -> str:
            key = match.group(1)
            return str(parameters[key]) if key in parameters else match.group(0)

        return WORKFLOW_PARAMETER_RE.sub(replace, value)
    if isinstance(value, Mapping):
        return {str(key): _resolve_project_parameter_tokens(item, parameters) for key, item in value.items()}
    if isinstance(value, list):
        return [_resolve_project_parameter_tokens(item, parameters) for item in value]
    return value


def _stable_checksum(payload: Any) -> str:
    raw = json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _load_yaml(path: Path) -> dict[str, Any]:
    if not path.is_file():
        raise SystemExit(f"No existe {path}")
    loaded = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    if not isinstance(loaded, dict):
        raise SystemExit(f"{path} debe contener un objeto YAML.")
    return loaded


def _migrate_manifest(manifest: Mapping[str, Any]) -> dict[str, Any]:
    migrated = dict(manifest)
    version = str(migrated.get("format_version") or "")
    if version not in SUPPORTED_PROJECT_FORMATS:
        raise SystemExit(
            f"Formato de Proyecto Dagflow no soportado: {version}. "
            f"Soportados: {', '.join(sorted(SUPPORTED_PROJECT_FORMATS))}."
        )
    return migrated


def _dump_yaml(path: Path, payload: Mapping[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        yaml.safe_dump(
            dict(payload),
            allow_unicode=True,
            sort_keys=False,
            default_flow_style=False,
            width=120,
        ),
        encoding="utf-8",
    )


def _project_root(raw: str | None) -> Path:
    root = Path(raw or ".").expanduser().resolve()
    if not (root / "dagflow.yaml").is_file():
        raise SystemExit(f"No encontré dagflow.yaml en {root}")
    return root


def _load_project(root: Path) -> tuple[dict[str, Any], list[ProjectStep], dict[str, Any]]:
    manifest = _migrate_manifest(_load_yaml(root / "dagflow.yaml"))
    if manifest.get("format") != PROJECT_KIND:
        raise SystemExit("Este directorio no parece ser un Proyecto Dagflow.")
    steps = [
        ProjectStep(root / str(path), _load_yaml(root / str(path)))
        for path in manifest.get("steps") or []
    ]
    resources_path = root / str(manifest.get("resources") or "conf/resources.yaml")
    resources = _load_yaml(resources_path) if resources_path.is_file() else {}
    resources = {
        "projects": list(resources.get("projects") or []),
        "connections": list(resources.get("connections") or []),
        "secrets": list(resources.get("secrets") or []),
    }
    secrets_path = root / str(manifest.get("secrets") or "secrets.resolve.yaml")
    if secrets_path.is_file():
        secret_resolution = _load_yaml(secrets_path)
        resources["secrets"] = list(secret_resolution.get("secrets") or [])
    return manifest, steps, resources


def _load_profile(root: Path, profile: str) -> dict[str, Any]:
    path = root / "profiles" / f"{profile}.yaml"
    payload = _load_yaml(path) if path.is_file() else {"profile": profile}
    manifest_path = root / "dagflow.yaml"
    if not manifest_path.is_file():
        return payload
    try:
        manifest = _migrate_manifest(_load_yaml(manifest_path))
    except SystemExit:
        return payload
    secrets_path = root / str(manifest.get("secrets") or payload.get("secret_resolution") or "secrets.resolve.yaml")
    if not secrets_path.is_file():
        return payload
    secret_resolution = _load_yaml(secrets_path)
    defaults: dict[str, dict[str, str]] = {}
    for item in secret_resolution.get("secrets") or []:
        if not isinstance(item, Mapping):
            continue
        alias = str(item.get("alias") or "").strip()
        if not alias:
            continue
        defaults[alias] = {
            "provider": str(item.get("provider") or "env"),
            "name": str(item.get("env") or item.get("name") or alias.upper()),
        }
    current = payload.get("secrets") if isinstance(payload.get("secrets"), Mapping) else {}
    payload["secrets"] = {**defaults, **dict(current)}
    return payload


def _save_profile(root: Path, profile: str, payload: Mapping[str, Any]) -> None:
    _dump_yaml(root / "profiles" / f"{profile}.yaml", payload)


def _topological_steps(steps: list[ProjectStep]) -> list[ProjectStep]:
    by_key = {step.node_key: step for step in steps if step.node_key}
    indegree = {key: 0 for key in by_key}
    children: dict[str, list[str]] = defaultdict(list)
    for step in steps:
        for dep in step.payload.get("depends_on") or []:
            parent = str(dep.get("node_key") or "").strip()
            if parent in by_key and step.node_key in by_key:
                indegree[step.node_key] += 1
                children[parent].append(step.node_key)
    queue = deque([key for key, degree in indegree.items() if degree == 0])
    ordered: list[ProjectStep] = []
    while queue:
        key = queue.popleft()
        ordered.append(by_key[key])
        for child in children[key]:
            indegree[child] -= 1
            if indegree[child] == 0:
                queue.append(child)
    if len(ordered) != len(by_key):
        raise SystemExit("El Proyecto Dagflow tiene un ciclo o dependencias inválidas.")
    return ordered


def _target_tokens(raw_targets: list[str] | None) -> list[str]:
    tokens: list[str] = []
    for raw in raw_targets or []:
        tokens.extend(item.strip() for item in str(raw).split(",") if item.strip())
    return tokens


def _matches_target(step: ProjectStep, target: str, index: int) -> bool:
    raw = str(target or "").strip()
    if not raw:
        return False
    lowered = raw.casefold()
    if raw.isdigit():
        numeric = int(raw)
        if numeric == index:
            return True
        if step.step_id.startswith(f"{numeric:03d}_") or step.path.stem.startswith(f"{numeric:03d}_"):
            return True
    options = {step.step_id, step.node_key, step.name, step.path.name, step.path.stem}
    return any(str(option).casefold() == lowered for option in options if option)


def _resolve_target_steps(ordered: list[ProjectStep], targets: list[str]) -> tuple[list[ProjectStep], list[str]]:
    selected: dict[Path, ProjectStep] = {}
    missing: list[str] = []
    for target in _target_tokens(targets):
        matches = [step for index, step in enumerate(ordered, start=1) if _matches_target(step, target, index)]
        if not matches:
            missing.append(target)
            continue
        for step in matches:
            selected[step.path] = step
    return list(selected.values()), missing


def _skip_node_keys(ordered: list[ProjectStep], skip_targets: list[str] | None) -> set[str]:
    targets = _target_tokens(skip_targets)
    if not targets:
        return set()
    selected, missing = _resolve_target_steps(ordered, targets)
    if missing:
        raise SystemExit("[dagflow] No encontré paso(s) para --skip: " + ", ".join(missing))
    return {step.node_key for step in selected if step.node_key}


def _step_config(step: ProjectStep, ctx: RunContext | None = None) -> dict[str, Any]:
    config = step.payload.get("config")
    payload = dict(config) if isinstance(config, Mapping) else {}
    if ctx is None:
        return payload

    def resolve(value: Any) -> Any:
        if isinstance(value, str):
            match = SECRET_PLACEHOLDER_RE.match(value.strip())
            if match:
                resolved = _resolve_secret_alias(ctx.root, ctx.profile, match.group(1))
                if resolved is None:
                    raise RuntimeError(f"No se pudo resolver secret:{match.group(1)} para {step.node_key}.")
                return resolved
            return value
        if isinstance(value, Mapping):
            return {str(key): resolve(item) for key, item in value.items()}
        if isinstance(value, list):
            return [resolve(item) for item in value]
        return value

    return _resolve_project_parameter_tokens(resolve(payload), ctx.parameters)


def _resource_items(resources: Mapping[str, Any], kind: str) -> list[dict[str, Any]]:
    key = {"project": "projects", "connection": "connections", "secret": "secrets"}.get(kind, kind)
    return [dict(item) for item in resources.get(key) or [] if isinstance(item, Mapping)]


def _extract_placeholder_alias(value: Any, expected_kind: str) -> str | None:
    if not isinstance(value, str):
        return None
    match = RESOURCE_PLACEHOLDER_RE.match(value.strip())
    if not match:
        return None
    kind, alias = match.groups()
    return alias if kind == expected_kind else None


def _env_file_values(path: Path) -> dict[str, str]:
    if not path.is_file():
        return {}
    values: dict[str, str] = {}
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        values[key.strip()] = value.strip().strip('"').strip("'")
    return values


def _collect_secret_aliases(value: Any, aliases: set[str]) -> None:
    if isinstance(value, str):
        match = SECRET_PLACEHOLDER_RE.match(value.strip())
        if match:
            aliases.add(match.group(1))
        return
    if isinstance(value, Mapping):
        for item in value.values():
            _collect_secret_aliases(item, aliases)
        return
    if isinstance(value, list):
        for item in value:
            _collect_secret_aliases(item, aliases)


def _collect_resource_aliases(value: Any, expected_kind: str, aliases: set[str]) -> None:
    if isinstance(value, str):
        match = RESOURCE_PLACEHOLDER_RE.match(value.strip())
        if match and match.group(1) == expected_kind:
            aliases.add(match.group(2))
        return
    if isinstance(value, Mapping):
        for item in value.values():
            _collect_resource_aliases(item, expected_kind, aliases)
        return
    if isinstance(value, list):
        for item in value:
            _collect_resource_aliases(item, expected_kind, aliases)


def _required_secret_aliases(steps: list[ProjectStep], *, skip_node_keys: set[str] | None = None) -> set[str]:
    skip_node_keys = skip_node_keys or set()
    aliases: set[str] = set()
    for step in steps:
        if not step.enabled or step.node_key in skip_node_keys:
            continue
        _collect_secret_aliases(step.payload.get("config"), aliases)
    return aliases


def _required_resource_aliases(
    steps: list[ProjectStep],
    kind: str,
    *,
    skip_node_keys: set[str] | None = None,
) -> set[str]:
    skip_node_keys = skip_node_keys or set()
    aliases: set[str] = set()
    for step in steps:
        if not step.enabled or step.node_key in skip_node_keys:
            continue
        _collect_resource_aliases(step.payload.get("config"), kind, aliases)
    return aliases


def _secret_references(ctx: RunContext, value: Any) -> dict[str, dict[str, str]]:
    aliases: set[str] = set()
    _collect_secret_aliases(value, aliases)
    profile_secrets = ctx.profile.get("secrets") if isinstance(ctx.profile.get("secrets"), Mapping) else {}
    references: dict[str, dict[str, str]] = {}
    for alias in sorted(aliases):
        resolver = profile_secrets.get(alias) if isinstance(profile_secrets, Mapping) else None
        resolver = resolver if isinstance(resolver, Mapping) else {"provider": "env", "name": alias.upper()}
        provider = str(resolver.get("provider") or "env")
        item: dict[str, str] = {"provider": provider}
        for key in ("name", "env", "key", "vault", "secret_name"):
            if resolver.get(key) not in (None, ""):
                item[key] = str(resolver[key])
        if provider == "env" and "name" not in item:
            item["name"] = alias.upper()
        references[alias] = item
    return references


def _resolve_secret_alias(root: Path, profile: Mapping[str, Any], alias: str) -> str | None:
    profile_secrets = profile.get("secrets") if isinstance(profile.get("secrets"), Mapping) else {}
    resolver = profile_secrets.get(alias) if isinstance(profile_secrets, Mapping) else None
    resolver = resolver if isinstance(resolver, Mapping) else {"provider": "env", "name": alias.upper()}
    provider = str(resolver.get("provider") or "env")
    name = str(resolver.get("name") or alias.upper())
    if provider == "env":
        return os.environ.get(name)
    if provider == "dotenv":
        return _env_file_values(root / ".env.local").get(name)
    return None


def _secret_resolution_errors(
    root: Path,
    resources: Mapping[str, Any],
    profile: Mapping[str, Any],
    *,
    required_aliases: set[str] | None = None,
) -> list[str]:
    profile_secrets = profile.get("secrets") if isinstance(profile.get("secrets"), Mapping) else {}
    dotenv = _env_file_values(root / ".env.local")
    errors: list[str] = []
    for secret in _resource_items(resources, "secret"):
        alias = str(secret.get("alias") or "").strip()
        if not alias:
            continue
        if required_aliases is not None and alias not in required_aliases:
            continue
        resolver = profile_secrets.get(alias) if isinstance(profile_secrets, Mapping) else None
        resolver = resolver if isinstance(resolver, Mapping) else {"provider": "env", "name": alias.upper()}
        provider = str(resolver.get("provider") or "env")
        name = str(resolver.get("name") or alias.upper())
        if provider == "env" and not os.environ.get(name):
            errors.append(f"{alias}: falta variable de entorno {name}")
        elif provider == "dotenv" and not dotenv.get(name):
            errors.append(f"{alias}: falta {name} en .env.local")
        elif provider not in {"env", "dotenv", "dagflow_vault", "azure_key_vault", "os_keyring"}:
            errors.append(f"{alias}: provider no soportado en CLI local: {provider}")
    return errors


def _connection_resolution_error(alias: str, binding: Any) -> str | None:
    if not isinstance(binding, Mapping):
        return f"connection:{alias} no tiene binding en el perfil."
    if binding.get("dsn"):
        return None
    if binding.get("env"):
        env_name = str(binding["env"])
        if os.environ.get(env_name):
            return None
        return f"connection:{alias} usa env {env_name}, pero la variable no existe."
    if binding.get("name") and binding.get("resolve") in {"dsn", "odbc", "local"}:
        return None
    return f"connection:{alias} no resuelve a DSN local. Usa: dagflow project bind connection {alias} --dsn MI_DSN"


def _project_resolution_error(root: Path, alias: str, binding: Any) -> str | None:
    if not isinstance(binding, Mapping):
        return f"project:{alias} no tiene binding en el perfil."
    raw_path = binding.get("path")
    if raw_path in (None, ""):
        return f"project:{alias} no tiene path local. Usa: dagflow project bind project {alias} --path /ruta --entry-point modulo"
    path = _resolved_path(root, raw_path)
    if not path.exists():
        return f"project:{alias} apunta a una ruta que no existe: {path}"
    return None


def _resource_resolution_errors(
    root: Path,
    profile: Mapping[str, Any],
    *,
    required: Mapping[str, set[str]],
) -> list[str]:
    errors: list[str] = []
    for kind in ("connection", "project"):
        bindings = profile.get(f"{kind}s") if isinstance(profile.get(f"{kind}s"), Mapping) else {}
        for alias in sorted(required.get(kind) or set()):
            binding = bindings.get(alias) if isinstance(bindings, Mapping) else None
            if kind == "connection":
                message = _connection_resolution_error(alias, binding)
            else:
                message = _project_resolution_error(root, alias, binding)
            if message:
                errors.append(message)
    return errors


def _connection_dsn(ctx: RunContext, config: Mapping[str, Any]) -> str:
    raw = config.get("connection_id") or config.get("dsn") or config.get("connection")
    alias = _extract_placeholder_alias(raw, "connection")
    if alias:
        profile_connections = ctx.profile.get("connections") if isinstance(ctx.profile.get("connections"), Mapping) else {}
        resolver = profile_connections.get(alias) if isinstance(profile_connections, Mapping) else None
        resolver = resolver if isinstance(resolver, Mapping) else {}
        if resolver.get("dsn"):
            return str(resolver["dsn"])
        if resolver.get("env"):
            value = os.environ.get(str(resolver["env"]))
            if value:
                return value
        if resolver.get("name") and resolver.get("resolve") in {"dsn", "odbc", "local"}:
            return str(resolver["name"])
        raise RuntimeError(f"connection:{alias} no tiene DSN local. Usa: dagflow project bind connection {alias} --dsn MI_DSN")
    if raw not in (None, ""):
        return str(raw)
    raise RuntimeError("Nodo requiere conexión/DSN local.")


def _project_binding(ctx: RunContext, config: Mapping[str, Any]) -> dict[str, Any]:
    raw = config.get("project_id") or config.get("project")
    alias = _extract_placeholder_alias(raw, "project")
    if alias:
        profile_projects = ctx.profile.get("projects") if isinstance(ctx.profile.get("projects"), Mapping) else {}
        resolver = profile_projects.get(alias) if isinstance(profile_projects, Mapping) else None
        if isinstance(resolver, Mapping):
            return dict(resolver)
        raise RuntimeError(f"project:{alias} no tiene ruta local. Usa: dagflow project bind project {alias} --path /ruta --entry-point modulo")
    return {
        "path": config.get("project_path") or config.get("path") or ".",
        "entry_point": config.get("entry_point"),
        "run_as_module": config.get("run_as_module", True),
        "python_executable": config.get("python_executable"),
    }


def _resolved_path(root: Path, raw: Any, *, base: Path | None = None) -> Path:
    path = Path(str(raw or "")).expanduser()
    if not path.is_absolute():
        path = (base or root) / path
    return path.resolve()


def validate_project(root: Path, profile: str, *, skip_targets: list[str] | None = None) -> int:
    manifest, steps, resources = _load_project(root)
    selected_profile = _load_profile(root, profile)
    if not steps:
        print("[dagflow] Proyecto sin pasos.")
        return 1
    ordered = _topological_steps(steps)
    skip_node_keys = _skip_node_keys(ordered, skip_targets)
    required_aliases = _required_secret_aliases(steps, skip_node_keys=skip_node_keys)
    required_resources = {
        "connection": _required_resource_aliases(steps, "connection", skip_node_keys=skip_node_keys),
        "project": _required_resource_aliases(steps, "project", skip_node_keys=skip_node_keys),
    }
    missing = _secret_resolution_errors(root, resources, selected_profile, required_aliases=required_aliases)
    missing.extend(_resource_resolution_errors(root, selected_profile, required=required_resources))
    print(f"[dagflow] Proyecto: {manifest.get('workflow', {}).get('name') or root.name}")
    enabled_count = sum(1 for step in steps if step.enabled and step.node_key not in skip_node_keys)
    print(f"[dagflow] Pasos: {len(steps)} ({enabled_count} habilitados)")
    if skip_node_keys:
        print(f"[dagflow] Saltos temporales: {len(skip_node_keys)}")
    print(f"[dagflow] Secretos usados por pasos activos: {len(required_aliases)}")
    print(
        "[dagflow] Recursos usados por pasos activos: "
        f"{len(required_resources['connection'])} conexión(es), {len(required_resources['project'])} proyecto(s)"
    )
    if missing:
        print("[dagflow] Recursos/secretos pendientes:")
        for item in missing:
            print(f"  - {item}")
        return 2
    print("[dagflow] Validación OK.")
    return 0


def _lint_issue(severity: str, code: str, message: str, *, step: ProjectStep | None = None) -> dict[str, Any]:
    payload = {"severity": severity, "code": code, "message": message}
    if step:
        payload.update({"node_key": step.node_key, "step": step.step_id, "type": step.node_type})
    return payload


def _project_lint_issues(root: Path, profile: str, *, skip_targets: list[str] | None = None) -> list[dict[str, Any]]:
    issues: list[dict[str, Any]] = []
    try:
        manifest, steps, resources = _load_project(root)
    except SystemExit as exc:
        return [_lint_issue("error", "manifest", str(exc))]
    version = str(manifest.get("format_version") or "1.0")
    if version not in SUPPORTED_PROJECT_FORMATS:
        issues.append(_lint_issue("error", "format_version", f"format_version no soportado: {version}"))
    if version != LATEST_PROJECT_FORMAT_VERSION:
        issues.append(
            _lint_issue(
                "warning",
                "format_version_legacy",
                f"Proyecto en formato {version}; exporta nuevamente para usar {LATEST_PROJECT_FORMAT_VERSION}.",
            )
        )
    if not steps:
        issues.append(_lint_issue("error", "empty_project", "El proyecto no tiene pasos."))
        return issues

    by_key: dict[str, ProjectStep] = {}
    duplicate_keys: set[str] = set()
    for step in steps:
        if not step.node_key:
            issues.append(_lint_issue("error", "node_key_missing", "Paso sin node_key.", step=step))
            continue
        if step.node_key in by_key:
            duplicate_keys.add(step.node_key)
        by_key[step.node_key] = step
    for key in sorted(duplicate_keys):
        issues.append(_lint_issue("error", "node_key_duplicate", f"node_key duplicado: {key}"))

    for step in steps:
        for dep in step.payload.get("depends_on") or []:
            parent = str(dep.get("node_key") or "").strip() if isinstance(dep, Mapping) else ""
            if parent and parent not in by_key:
                issues.append(_lint_issue("error", "dependency_missing", f"Dependencia inexistente: {parent}", step=step))
    try:
        ordered = _topological_steps(steps)
    except SystemExit as exc:
        issues.append(_lint_issue("error", "dependency_cycle", str(exc)))
        ordered = steps

    try:
        skip_node_keys = _skip_node_keys(ordered, skip_targets)
    except SystemExit as exc:
        issues.append(_lint_issue("error", "skip_target_missing", str(exc)))
        skip_node_keys = set()

    selected_profile = _load_profile(root, profile)
    required_aliases = _required_secret_aliases(steps, skip_node_keys=skip_node_keys)
    for missing in _secret_resolution_errors(root, resources, selected_profile, required_aliases=required_aliases):
        issues.append(_lint_issue("error", "secret_unresolved", missing))
    required_resources = {
        "connection": _required_resource_aliases(steps, "connection", skip_node_keys=skip_node_keys),
        "project": _required_resource_aliases(steps, "project", skip_node_keys=skip_node_keys),
    }
    for missing in _resource_resolution_errors(root, selected_profile, required=required_resources):
        issues.append(_lint_issue("error", "resource_unresolved", missing))

    for kind in ("project", "connection"):
        bindings = selected_profile.get(f"{kind}s") if isinstance(selected_profile.get(f"{kind}s"), Mapping) else {}
        required_kind_aliases = required_resources.get(kind) or set()
        for item in _resource_items(resources, kind):
            alias = str(item.get("alias") or "").strip()
            if alias and alias not in bindings and alias not in required_kind_aliases:
                issues.append(_lint_issue("warning", f"{kind}_unbound", f"{kind}:{alias} no tiene binding en profile {profile}."))

    contracts_path = str(manifest.get("contracts") or "contracts/manifest.yaml")
    if not (root / contracts_path).is_file():
        issues.append(_lint_issue("warning", "contracts_missing", f"No existe {contracts_path}; reexporta para fijar contratos."))

    for step in steps:
        if not step.enabled or step.node_key in skip_node_keys:
            continue
        config = _step_config(step)
        if step.node_type not in SUPPORTED_LOCAL_EXECUTION_TYPES and step.node_type not in BACKEND_RUNTIME_TYPES:
            issues.append(_lint_issue("warning", "adapter_unknown", "No hay adapter local conocido para este tipo de nodo.", step=step))
        if step.node_type in BACKEND_RUNTIME_TYPES:
            issues.append(_lint_issue("info", "backend_runtime", "Este nodo requiere el runtime completo de Dagflow.", step=step))
        if step.node_type == "shell_command":
            try:
                if shell_mode(config) == "batch":
                    for name in batch_file_names(config):
                        _project_batch_file(root, name)
                elif not str(config.get("command") or "").strip():
                    raise ValueError("shell_command requiere config.command.")
            except ValueError as exc:
                issues.append(_lint_issue("error", "config_required", str(exc), step=step))
        elif step.node_type == "python_project" and not (config.get("entry_point") or _extract_placeholder_alias(config.get("project_id") or config.get("project"), "project")):
            issues.append(_lint_issue("error", "config_required", "python_project requiere entry_point o project binding.", step=step))
        elif step.node_type == "python_script" and not (config.get("scripts") or config.get("script_path") or config.get("path")):
            issues.append(_lint_issue("error", "config_required", "python_script requiere scripts o script_path.", step=step))
        elif step.node_type == "http_request" and not str(config.get("url") or "").strip():
            issues.append(_lint_issue("error", "config_required", "http_request requiere config.url.", step=step))
        elif step.node_type == "query_lz" and not str(config.get("sql") or "").strip():
            issues.append(_lint_issue("error", "config_required", "query_lz requiere config.sql.", step=step))
        elif step.node_type == "atlas_generator_yaml" and not (config.get("yaml_path") or config.get("yaml_text_override")):
            issues.append(_lint_issue("error", "config_required", "atlas_generator_yaml requiere yaml_path o yaml_text_override.", step=step))
        elif step.node_type == "send_email" and not (config.get("to") or config.get("recipients")):
            issues.append(_lint_issue("error", "config_required", "send_email requiere config.to.", step=step))
        elif step.node_type in EXTERNAL_CLI_ADAPTERS and not _external_adapter_command(config, step.node_type):
            env_name = str(EXTERNAL_CLI_ADAPTERS[step.node_type]["env"])
            issues.append(
                _lint_issue(
                    "warning",
                    "external_cli_unbound",
                    f"Falta config.cli_command/config.command o variable {env_name} para ejecutar este adapter fuera de Dagflow.",
                    step=step,
                )
            )
        elif step.node_type in {"etl_read_csv", "etl_read_excel", "etl_read_parquet"} and not (config.get("path") or config.get("file_path")):
            issues.append(_lint_issue("error", "config_required", f"{step.node_type} requiere path/file_path.", step=step))
        elif step.node_type in {"etl_write_csv", "etl_write_excel", "etl_write_parquet"} and not config.get("output_path"):
            issues.append(_lint_issue("error", "config_required", f"{step.node_type} requiere output_path.", step=step))
    return issues


def lint_project(root: Path, profile: str, *, skip_targets: list[str] | None = None, json_output: bool = False) -> int:
    issues = _project_lint_issues(root, profile, skip_targets=skip_targets)
    if json_output:
        print(json.dumps({"issues": issues}, ensure_ascii=False, indent=2))
    else:
        if not issues:
            print("[dagflow] Linter OK: no encontré problemas.")
        else:
            print("[dagflow] Linter del Proyecto Dagflow")
            for item in issues:
                prefix = str(item["severity"]).upper()
                step = f" · {item.get('node_key')}" if item.get("node_key") else ""
                print(f"  - [{prefix}] {item['code']}{step}: {item['message']}")
    return 2 if any(item["severity"] == "error" for item in issues) else 1 if issues else 0


def plan_project(root: Path, *, skip_targets: list[str] | None = None) -> int:
    _manifest, steps, _resources = _load_project(root)
    ordered = _topological_steps(steps)
    skip_node_keys = _skip_node_keys(ordered, skip_targets)
    for index, step in enumerate(ordered, start=1):
        adapter = "local" if step.node_type in SUPPORTED_LOCAL_EXECUTION_TYPES else "backend"
        status = "skipped (--skip)" if step.node_key in skip_node_keys else "enabled" if step.enabled else "disabled"
        print(f"{index:03d}. {step.node_key} · {step.name} · {step.node_type} · {status} · {adapter}")
    return 0


def update_steps_enabled(root: Path, *, targets: list[str], mode: str) -> int:
    _manifest, steps, _resources = _load_project(root)
    ordered = _topological_steps(steps)
    tokens = _target_tokens(targets)
    if not tokens:
        print("[dagflow] Indica al menos un paso. Ejemplo: dagflow project disable 3")
        return 1
    selected, missing = _resolve_target_steps(ordered, tokens)
    if missing:
        print("[dagflow] No encontré paso(s):")
        for item in missing:
            print(f"  - {item}")
        return 2
    for step in selected:
        payload = dict(step.payload)
        next_enabled = not step.enabled if mode == "toggle" else mode == "enable"
        payload["enabled"] = next_enabled
        _dump_yaml(step.path, payload)
        status = "enabled" if next_enabled else "disabled"
        print(f"[dagflow] {step.step_id} · {step.node_key} · {status}")
    return 0


def resources_project(root: Path, profile: str) -> int:
    _manifest, _steps, resources = _load_project(root)
    selected_profile = _load_profile(root, profile)
    for kind in ("project", "connection", "secret"):
        print(f"[dagflow] {kind}s")
        items = _resource_items(resources, kind)
        if not items:
            print("  - ninguno")
            continue
        bindings = selected_profile.get(f"{kind}s") if isinstance(selected_profile.get(f"{kind}s"), Mapping) else {}
        for item in items:
            alias = str(item.get("alias") or "")
            binding = bindings.get(alias) if isinstance(bindings, Mapping) else None
            detail = str(item.get("name") or "")
            if kind == "secret":
                status = "resolved" if _resolve_secret_alias(root, selected_profile, alias) else "missing"
            elif kind == "connection":
                error = _connection_resolution_error(alias, binding)
                status = "ready" if error is None else "pending"
                if error:
                    detail = f"{detail} · {error}".strip(" ·")
            elif kind == "project":
                error = _project_resolution_error(root, alias, binding)
                status = "ready" if error is None else "pending"
                if error:
                    detail = f"{detail} · {error}".strip(" ·")
            else:
                status = "bound" if binding else "pending"
            print(f"  - {alias} · {status} · {detail}")
    return 0


def doctor_project(root: Path, profile: str) -> int:
    manifest, steps, resources = _load_project(root)
    selected_profile = _load_profile(root, profile)
    ordered = _topological_steps(steps)
    print(f"[dagflow] Doctor: {manifest.get('workflow', {}).get('name') or root.name}")
    rc = validate_project(root, profile)
    for step in ordered:
        adapter = "ok" if step.node_type in SUPPORTED_LOCAL_EXECUTION_TYPES else "backend-required"
        if step.node_type in BACKEND_RUNTIME_TYPES:
            adapter = "backend-required"
        print(f"  - {step.node_key}: {step.node_type} · adapter={adapter}")
    resources_project(root, profile)
    missing_resources = 0
    for kind in ("project", "connection"):
        bindings = selected_profile.get(f"{kind}s") if isinstance(selected_profile.get(f"{kind}s"), Mapping) else {}
        for item in _resource_items(resources, kind):
            if not isinstance(bindings, Mapping) or item.get("alias") not in bindings:
                missing_resources += 1
    if missing_resources:
        print(f"[dagflow] Recursos pendientes: {missing_resources}")
        return max(rc, 2)
    return rc


def bind_resource(
    root: Path,
    profile: str,
    *,
    kind: str,
    alias: str,
    provider: str | None,
    name: str | None,
    dsn: str | None,
    env: str | None,
    path: str | None,
    entry_point: str | None,
) -> int:
    payload = _load_profile(root, profile)
    section = f"{kind}s"
    current = payload.get(section) if isinstance(payload.get(section), Mapping) else {}
    payload[section] = dict(current)
    if kind == "secret":
        payload[section][alias] = {"provider": provider or "env", "name": name or env or alias.upper()}
    elif kind == "connection":
        record: dict[str, Any] = {"provider": provider or "odbc"}
        if dsn:
            record["dsn"] = dsn
        if env:
            record["env"] = env
        if name:
            record["name"] = name
        payload[section][alias] = record
    elif kind == "project":
        if not path:
            print("[dagflow] bind project requiere --path")
            return 1
        payload[section][alias] = {
            "provider": provider or "local_path",
            "path": path,
            "entry_point": entry_point or name or "",
            "run_as_module": True,
        }
    else:
        print("[dagflow] kind debe ser secret, connection o project")
        return 1
    _save_profile(root, profile, payload)
    print(f"[dagflow] {kind}:{alias} vinculado en profile {profile}")
    return 0


def _create_run_context(root: Path, profile: str, manifest: Mapping[str, Any], resources: dict[str, Any]) -> RunContext:
    run_id = datetime.utcnow().strftime("%Y%m%dT%H%M%SZ") + "_" + uuid.uuid4().hex[:8]
    run_dir = root / "runs" / run_id
    paths = RunPaths(
        run_id=run_id,
        root=root,
        run_dir=run_dir,
        logs_dir=run_dir / "logs",
        xcom_dir=run_dir / "xcom",
        artifacts_dir=run_dir / "artifacts",
        status_path=run_dir / "status.json",
    )
    for directory in (paths.logs_dir, paths.xcom_dir, paths.artifacts_dir):
        directory.mkdir(parents=True, exist_ok=True)
    status = {
        "run_id": run_id,
        "workflow": (manifest.get("workflow") or {}).get("name") or root.name,
        "profile": profile,
        "status": "running",
        "started_at": _utc_now(),
        "finished_at": None,
        "nodes": {},
    }
    parameters_path = root / str(manifest.get("parameters") or "conf/parameters.yaml")
    raw_parameters = _load_yaml(parameters_path) if parameters_path.is_file() else {}
    ctx = RunContext(
        root=root,
        profile_name=profile,
        profile=_load_profile(root, profile),
        resources=resources,
        parameters=_effective_project_parameters(raw_parameters),
        paths=paths,
        status=status,
    )
    _write_status(ctx)
    return ctx


def _write_status(ctx: RunContext) -> None:
    with ctx.lock:
        ctx.paths.run_dir.mkdir(parents=True, exist_ok=True)
        ctx.paths.status_path.write_text(json.dumps(ctx.status, ensure_ascii=False, indent=2), encoding="utf-8")


def _set_node_status(ctx: RunContext, step: ProjectStep, status: str, **extra: Any) -> None:
    with ctx.lock:
        node_status = ctx.status.setdefault("nodes", {}).setdefault(
            step.node_key,
            {
                "step": step.step_id,
                "name": step.name,
                "type": step.node_type,
                "status": "pending",
                "started_at": None,
                "finished_at": None,
                "return_code": None,
                "attempts": 0,
            },
        )
        node_status.update({"status": status, **extra})
        if status == "running" and not node_status.get("started_at"):
            node_status["started_at"] = _utc_now()
        if status in {"success", "failed", "skipped"}:
            node_status["finished_at"] = _utc_now()
    _write_status(ctx)


def _run_subprocess(
    ctx: RunContext,
    cmd: list[str] | str,
    *,
    cwd: Path | None = None,
    env: dict[str, str] | None = None,
    shell: bool = False,
    step: ProjectStep | None = None,
    log_command: bool = True,
) -> int:
    if log_command:
        ctx.log("system", "$ " + (cmd if isinstance(cmd, str) else " ".join(shlex.quote(part) for part in cmd)), step=step)
    process = subprocess.Popen(
        cmd,
        cwd=str(cwd or ctx.root),
        env={**os.environ, **(env or {})},
        shell=shell,
        stdin=None if log_command else subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    assert process.stdout is not None
    try:
        for line in process.stdout:
            ctx.log("stdout", line, step=step)
        return process.wait()
    finally:
        process.stdout.close()


def _adapter_wait(ctx: RunContext, step: ProjectStep) -> int:
    config = _step_config(step, ctx)
    seconds = float(config.get("seconds") or step.payload.get("seconds") or 0)
    if seconds > 0:
        time.sleep(seconds)
    return 0


def _project_batch_file(root: Path, name: str) -> Path:
    path = (root / name).resolve()
    if not path.is_relative_to(root.resolve() / "shell") or path.suffix.lower() != ".bat" or not path.is_file():
        raise ValueError(f"No se encontró el archivo .bat dentro del proyecto: {name}.")
    return path


def _adapter_shell(ctx: RunContext, step: ProjectStep) -> int:
    config = _step_config(step, ctx)
    command = str(config.get("command") or "").strip()
    mode = shell_mode(config)
    if mode != "batch" and not command:
        raise RuntimeError("shell_command sin config.command")
    cwd = _resolved_path(ctx.root, config.get("cwd"), base=ctx.root) if config.get("cwd") else ctx.root
    if mode == "protected":
        return _run_subprocess(ctx, command, cwd=cwd, shell=True, step=step)

    executable = shell_interpreter(mode)
    scripts = [_project_batch_file(ctx.root, name) for name in batch_file_names(config)] if mode == "batch" else [None]
    for script in scripts:
        ctx.log("system", f"Shell: {script.name if script else mode}", step=step)
        with interpreter_command(mode, executable, command=command, batch_file=script) as (invocation, env):
            code = _run_subprocess(ctx, invocation, cwd=script.parent if script else cwd,
                                   env=env, step=step, log_command=False)
        exit_code = native_shell_result_code(mode, command, code)
        if exit_code != code:
            ctx.log("system", f"Robocopy terminó correctamente con código {code}.", step=step)
        if exit_code:
            return exit_code
    return 0


def _adapter_python_script(ctx: RunContext, step: ProjectStep) -> int:
    config = _step_config(step, ctx)
    scripts = config.get("scripts")
    entries: list[dict[str, Any]] = []
    if isinstance(scripts, list):
        for index, item in enumerate(scripts):
            if isinstance(item, Mapping) and item.get("enabled") is not False:
                path = str(item.get("path") or item.get("script_path") or "").strip()
                if path:
                    entries.append({"path": path, "args": str(item.get("args") or config.get("args") or ""), "index": index})
    if not entries:
        script_path = str(config.get("script_path") or config.get("path") or "").strip()
        if script_path:
            entries.append({"path": script_path, "args": str(config.get("args") or ""), "index": 0})
    if not entries:
        raise RuntimeError("python_script sin scripts activos")
    cwd = _resolved_path(ctx.root, config.get("cwd"), base=ctx.root) if config.get("cwd") else ctx.root
    python = resolve_external_python(config.get("python_executable"))
    for entry in entries:
        path = _resolved_path(ctx.root, entry["path"], base=cwd)
        cmd = [python, str(path), *shlex.split(str(entry.get("args") or ""))]
        rc = _run_subprocess(ctx, cmd, cwd=cwd, step=step)
        if rc:
            return rc
    return 0


def _adapter_python_project(ctx: RunContext, step: ProjectStep) -> int:
    config = _step_config(step, ctx)
    binding = _project_binding(ctx, config)
    project_path = _resolved_path(ctx.root, binding.get("path") or ".", base=ctx.root)
    entry_point = str(binding.get("entry_point") or config.get("entry_point") or "").strip()
    if not entry_point:
        raise RuntimeError("python_project requiere entry_point en profile.projects o config.")
    python = resolve_external_python(
        binding.get("python_executable") or config.get("python_executable")
    )
    env = {"PYTHONUNBUFFERED": "1", "PYTHONUTF8": "1", "PYTHONPATH": os.pathsep.join([str(project_path / "src"), str(project_path)])}
    if binding.get("install_editable") is True:
        rc = _run_subprocess(ctx, [python, "-m", "pip", "install", "-e", "."], cwd=project_path, env=env, step=step)
        if rc:
            return rc
    run_as_module = binding.get("run_as_module", True) is not False
    cmd = [python, "-m", entry_point] if run_as_module else shlex.split(entry_point)
    args = str(config.get("args") or binding.get("args") or "").strip()
    if args:
        cmd.extend(shlex.split(args))
    return _run_subprocess(ctx, cmd, cwd=project_path, env=env, step=step)


def _adapter_http_request(ctx: RunContext, step: ProjectStep) -> int:
    config = _step_config(step, ctx)
    url = str(config.get("url") or "").strip()
    if not url:
        raise RuntimeError("http_request requiere config.url")
    method = str(config.get("method") or "GET").upper()
    headers = dict(config.get("headers") or {}) if isinstance(config.get("headers"), Mapping) else {}
    body = config.get("body")
    data = None if body in (None, "") else (body if isinstance(body, bytes) else str(body).encode("utf-8"))
    request = urllib.request.Request(url, data=data, headers={str(k): str(v) for k, v in headers.items()}, method=method)
    try:
        with urllib.request.urlopen(request, timeout=float(config.get("timeout_seconds") or 60)) as response:
            raw = response.read()
            artifact = ctx.paths.artifacts_dir / f"{_safe_name(step.node_key)}_response.txt"
            artifact.write_bytes(raw)
            ctx.write_xcom(step.node_key, "http_response", {"status": response.status, "artifact": str(artifact)})
            ctx.log("system", f"[dagflow] HTTP {response.status}; artifact={artifact}", step=step)
            return 0 if response.status < 400 else 1
    except urllib.error.HTTPError as exc:
        ctx.log("stderr", f"[dagflow] HTTP error {exc.code}: {exc.reason}", step=step)
        return 1


def _split_sql(sql: str) -> list[str]:
    return [part.strip() for part in sql.split(";") if part.strip()]


def _adapter_query_lz(ctx: RunContext, step: ProjectStep) -> int:
    try:
        import pyodbc  # type: ignore
    except Exception as exc:
        raise RuntimeError("query_lz CLI requiere pyodbc instalado en este ambiente.") from exc
    config = _step_config(step, ctx)
    sql = str(config.get("sql") or "").strip()
    if not sql:
        raise RuntimeError("query_lz requiere config.sql")
    dsn = _connection_dsn(ctx, config)
    result_mode = str(config.get("result_mode") or config.get("query_lz_result_mode") or "preview").lower()
    preview_limit = int(config.get("preview_limit") or config.get("query_lz_preview_limit") or 10000)
    batch_size = int(config.get("fetch_batch_size") or config.get("query_lz_fetch_batch_size") or 50000)
    statements = _split_sql(sql)
    ctx.log("system", f"[dagflow] query_lz usando DSN '{dsn}' ({len(statements)} sentencia(s))", step=step)
    total_rows = 0
    artifacts: list[str] = []
    with pyodbc.connect(f"DSN={dsn}", autocommit=True) as conn:
        cursor = conn.cursor()
        for index, statement in enumerate(statements, start=1):
            ctx.log("system", f"[dagflow] SQL {index}/{len(statements)} running", step=step)
            cursor.execute(statement)
            if not cursor.description:
                continue
            columns = [col[0] for col in cursor.description]
            artifact = ctx.paths.artifacts_dir / f"{_safe_name(step.node_key)}_{index:02d}.csv"
            row_count = 0
            with artifact.open("w", encoding="utf-8", newline="") as handle:
                writer = csv.writer(handle)
                writer.writerow(columns)
                while True:
                    if result_mode == "preview" and row_count >= preview_limit:
                        break
                    remaining = preview_limit - row_count if result_mode == "preview" else batch_size
                    rows = cursor.fetchmany(max(1, min(batch_size, remaining)))
                    if not rows:
                        break
                    writer.writerows(rows)
                    row_count += len(rows)
            total_rows += row_count
            artifacts.append(str(artifact))
            ctx.log("system", f"[dagflow] SQL {index} materializó {row_count} fila(s) en {artifact}", step=step)
    ctx.write_xcom(step.node_key, "query_lz", {"result_mode": result_mode, "rows": total_rows, "artifacts": artifacts})
    return 0


def _polars() -> Any:
    try:
        import polars as pl  # type: ignore
    except Exception as exc:
        raise RuntimeError("Los adapters ETL locales requieren polars instalado en este ambiente.") from exc
    return pl


def _string_list(value: Any) -> list[str]:
    if isinstance(value, list):
        return [str(item).strip() for item in value if str(item).strip()]
    if isinstance(value, tuple):
        return [str(item).strip() for item in value if str(item).strip()]
    if value in (None, ""):
        return []
    return [item.strip() for item in re.split(r"[,;\n]", str(value)) if item.strip()]


def _mapping(value: Any) -> dict[str, str]:
    if isinstance(value, Mapping):
        return {str(key): str(item) for key, item in value.items() if str(key).strip()}
    return {}


def _xcom_json(ctx: RunContext, node_key: str, name: str) -> dict[str, Any] | None:
    path = ctx.paths.xcom_dir / _safe_name(node_key) / f"{_safe_name(name)}.json"
    if not path.is_file():
        return None
    try:
        loaded = json.loads(path.read_text(encoding="utf-8"))
        return loaded if isinstance(loaded, dict) else None
    except Exception:
        return None


def _dataset_xcom(ctx: RunContext, node_key: str) -> dict[str, Any] | None:
    return _xcom_json(ctx, node_key, "dataset") or _xcom_json(ctx, node_key, "query_lz")


def _template_node_key(raw: Any) -> str | None:
    match = re.search(r"xcom\.([A-Za-z0-9_.-]+)\.", str(raw or ""))
    return match.group(1) if match else None


def _parent_node_keys(step: ProjectStep) -> list[str]:
    return [
        str(dep.get("node_key") or "").strip()
        for dep in step.payload.get("depends_on") or []
        if str(dep.get("node_key") or "").strip()
    ]


def _resolve_dataset_path(ctx: RunContext, step: ProjectStep, raw: Any = None, *, ordinal: int = 0) -> Path:
    if raw not in (None, ""):
        templated = _template_node_key(raw)
        if templated:
            payload = _dataset_xcom(ctx, templated)
            if payload:
                raw_path = payload.get("dataset_path") or payload.get("output_path") or (payload.get("artifacts") or [None])[0]
                if raw_path:
                    return _resolved_path(ctx.root, raw_path)
        text = str(raw)
        if "{{" not in text and "xcom." not in text:
            return _resolved_path(ctx.root, text)
    config = _step_config(step, ctx)
    explicit_parent = str(config.get("input_node_key") or "").strip()
    parents = [explicit_parent] if explicit_parent else _parent_node_keys(step)
    if ordinal < len(parents):
        payload = _dataset_xcom(ctx, parents[ordinal])
        if payload:
            raw_path = payload.get("dataset_path") or payload.get("output_path") or (payload.get("artifacts") or [None])[0]
            if raw_path:
                return _resolved_path(ctx.root, raw_path)
    raise RuntimeError(f"{step.node_key} no encontró dataset de entrada. Conecta un nodo anterior o configura input_path.")


def _read_frame(ctx: RunContext, step: ProjectStep, raw: Any = None, *, ordinal: int = 0) -> Any:
    pl = _polars()
    path = _resolve_dataset_path(ctx, step, raw, ordinal=ordinal)
    suffix = path.suffix.lower()
    if suffix == ".parquet":
        return pl.read_parquet(path)
    if suffix in {".csv", ".txt"}:
        return pl.read_csv(path)
    if suffix in {".xlsx", ".xls"}:
        try:
            import pandas as pd  # type: ignore
        except Exception as exc:
            raise RuntimeError("Leer Excel requiere pandas/openpyxl en el ambiente local.") from exc
        return pl.from_pandas(pd.read_excel(path))
    raise RuntimeError(f"Formato ETL no soportado para lectura local: {path}")


def _write_dataset(ctx: RunContext, step: ProjectStep, frame: Any, *, output_path: Any = None) -> Path:
    path = _resolved_path(ctx.root, output_path) if output_path else ctx.paths.artifacts_dir / f"{_safe_name(step.node_key)}.parquet"
    path.parent.mkdir(parents=True, exist_ok=True)
    if hasattr(frame, "collect"):
        frame = frame.collect()
    frame.write_parquet(path)
    rows = frame.height if hasattr(frame, "height") else None
    columns = list(frame.columns) if hasattr(frame, "columns") else []
    ctx.write_xcom(step.node_key, "dataset", {"dataset_path": str(path), "output_path": str(path), "format": "parquet", "rows": rows, "columns": columns})
    ctx.log("system", f"[dagflow] ETL dataset: {rows if rows is not None else 'n/a'} fila(s), {len(columns)} columna(s) -> {path}", step=step)
    return path


def _filter_expression(pl: Any, config: Mapping[str, Any]) -> Any:
    filters = config.get("filters")
    if not isinstance(filters, list) or not filters:
        raise RuntimeError("etl_filter_rows requiere config.filters")
    exprs = []
    for item in filters:
        if not isinstance(item, Mapping):
            continue
        column = str(item.get("column") or "").strip()
        op = str(item.get("op") or item.get("operator") or "==").strip().lower()
        value = item.get("value")
        if not column:
            continue
        col = pl.col(column)
        if op in {"=", "==", "eq"}:
            exprs.append(col == value)
        elif op in {"!=", "<>", "ne"}:
            exprs.append(col != value)
        elif op in {">", "gt"}:
            exprs.append(col > value)
        elif op in {">=", "gte"}:
            exprs.append(col >= value)
        elif op in {"<", "lt"}:
            exprs.append(col < value)
        elif op in {"<=", "lte"}:
            exprs.append(col <= value)
        elif op == "contains":
            exprs.append(col.cast(pl.String).str.contains(str(value or ""), literal=True))
        elif op == "is_null":
            exprs.append(col.is_null())
        elif op == "is_not_null":
            exprs.append(col.is_not_null())
        elif op == "in":
            exprs.append(col.is_in(_string_list(value)))
        else:
            raise RuntimeError(f"Operador de filtro no soportado en CLI local: {op}")
    if not exprs:
        raise RuntimeError("etl_filter_rows no tiene filtros válidos")
    expr = exprs[0]
    joiner = str(config.get("combine") or "and").lower()
    for item in exprs[1:]:
        expr = (expr | item) if joiner == "or" else (expr & item)
    return expr


def _cast_dtype(pl: Any, dtype_name: str) -> Any:
    mapping = {
        "string": pl.String,
        "str": pl.String,
        "int": pl.Int64,
        "integer": pl.Int64,
        "int64": pl.Int64,
        "float": pl.Float64,
        "float64": pl.Float64,
        "double": pl.Float64,
        "bool": pl.Boolean,
        "boolean": pl.Boolean,
        "date": pl.Date,
        "datetime": pl.Datetime,
    }
    key = str(dtype_name or "").strip().lower()
    if key not in mapping:
        raise RuntimeError(f"Tipo ETL no soportado en CLI local: {dtype_name}")
    return mapping[key]


def _aggregation_exprs(pl: Any, config: Mapping[str, Any]) -> list[Any]:
    aggregations = config.get("aggregations")
    if not isinstance(aggregations, list) or not aggregations:
        raise RuntimeError("etl_group_by requiere config.aggregations")
    exprs = []
    for item in aggregations:
        if not isinstance(item, Mapping):
            continue
        column = str(item.get("column") or "").strip()
        op = str(item.get("op") or item.get("function") or "count").lower()
        alias = str(item.get("alias") or f"{column or 'rows'}_{op}")
        target = pl.col(column) if column else pl.len()
        if op == "count":
            exprs.append((target.count() if column else pl.len()).alias(alias))
        elif op in {"sum", "mean", "min", "max", "first", "last", "n_unique"}:
            exprs.append(getattr(target, op)().alias(alias))
        elif op == "avg":
            exprs.append(target.mean().alias(alias))
        else:
            raise RuntimeError(f"Agregación no soportada en CLI local: {op}")
    return exprs


def _adapter_etl(ctx: RunContext, step: ProjectStep) -> int:
    pl = _polars()
    config = _step_config(step, ctx)
    node_type = step.node_type
    if node_type == "etl_read_csv":
        path = _resolved_path(ctx.root, config.get("path") or config.get("file_path"))
        frame = pl.read_csv(
            path,
            separator=str(config.get("separator") or ","),
            has_header=config.get("has_header", True) is not False,
            infer_schema_length=int(config.get("infer_schema_length") or 1000),
            ignore_errors=bool(config.get("ignore_errors", False)),
            null_values=_string_list(config.get("null_values")),
        )
        _write_dataset(ctx, step, frame)
        return 0
    if node_type == "etl_read_parquet":
        frame = pl.read_parquet(_resolved_path(ctx.root, config.get("path") or config.get("file_path")))
        _write_dataset(ctx, step, frame)
        return 0
    if node_type == "etl_read_excel":
        try:
            import pandas as pd  # type: ignore
        except Exception as exc:
            raise RuntimeError("etl_read_excel requiere pandas/openpyxl en el ambiente local.") from exc
        frame = pl.from_pandas(pd.read_excel(_resolved_path(ctx.root, config.get("path") or config.get("file_path")), sheet_name=config.get("sheet_name") or 0))
        _write_dataset(ctx, step, frame)
        return 0
    if node_type == "etl_union":
        configured_paths = config.get("input_paths") if isinstance(config.get("input_paths"), list) else []
        frames = [_read_frame(ctx, step, raw, ordinal=index) for index, raw in enumerate(configured_paths)]
        if not frames:
            frames = [_read_frame(ctx, step, ordinal=index) for index, _parent in enumerate(_parent_node_keys(step))]
        _write_dataset(ctx, step, pl.concat(frames, how=str(config.get("how") or "vertical_relaxed")))
        return 0
    if node_type == "etl_join":
        left = _read_frame(ctx, step, config.get("left_path") or config.get("input_path"), ordinal=0)
        right = _read_frame(ctx, step, config.get("right_path"), ordinal=1)
        on = _string_list(config.get("on"))
        left_on = _string_list(config.get("left_on"))
        right_on = _string_list(config.get("right_on"))
        joined = left.join(
            right,
            on=on or None,
            left_on=left_on or None,
            right_on=right_on or None,
            how=str(config.get("how") or "inner"),
            suffix=str(config.get("suffix") or "_right"),
        )
        _write_dataset(ctx, step, joined)
        return 0

    frame = _read_frame(ctx, step, config.get("input_path"))
    if node_type == "etl_select_columns":
        frame = frame.select(_string_list(config.get("columns")))
    elif node_type == "etl_rename_columns":
        frame = frame.rename(_mapping(config.get("columns")))
    elif node_type == "etl_filter_rows":
        frame = frame.filter(_filter_expression(pl, config))
    elif node_type == "etl_sort_rows":
        frame = frame.sort(_string_list(config.get("columns")), descending=bool(config.get("descending", False)))
    elif node_type == "etl_cast_types":
        frame = frame.with_columns([pl.col(column).cast(_cast_dtype(pl, dtype), strict=False).alias(column) for column, dtype in _mapping(config.get("types") or config.get("columns")).items()])
    elif node_type == "etl_add_column":
        name = str(config.get("name") or config.get("column") or "").strip()
        if not name:
            raise RuntimeError("etl_add_column requiere config.name")
        mode = str(config.get("mode") or "literal").lower()
        if mode == "copy":
            frame = frame.with_columns(pl.col(str(config.get("source") or config.get("value") or "")).alias(name))
        elif mode in {"add", "subtract", "multiply", "divide"}:
            left = pl.col(str(config.get("left") or ""))
            right = pl.lit(config.get("right")) if str(config.get("right_kind") or "").lower() == "literal" else pl.col(str(config.get("right") or ""))
            expr = {"add": left + right, "subtract": left - right, "multiply": left * right, "divide": left / right}[mode]
            frame = frame.with_columns(expr.alias(name))
        else:
            frame = frame.with_columns(pl.lit(config.get("value")).alias(name))
    elif node_type == "etl_drop_duplicates":
        frame = frame.unique(subset=_string_list(config.get("subset")) or None, keep=str(config.get("keep") or "first"))
    elif node_type == "etl_group_by":
        keys = _string_list(config.get("keys") or config.get("by"))
        if not keys:
            raise RuntimeError("etl_group_by requiere config.keys")
        frame = frame.group_by(keys).agg(_aggregation_exprs(pl, config))
    elif node_type == "etl_write_csv":
        output = _resolved_path(ctx.root, config.get("output_path"))
        output.parent.mkdir(parents=True, exist_ok=True)
        frame.write_csv(output, separator=str(config.get("separator") or ","))
        ctx.write_xcom(step.node_key, "dataset", {"dataset_path": str(output), "output_path": str(output), "format": "csv", "rows": frame.height, "columns": list(frame.columns)})
        return 0
    elif node_type == "etl_write_parquet":
        _write_dataset(ctx, step, frame, output_path=config.get("output_path"))
        return 0
    elif node_type == "etl_write_excel":
        try:
            import pandas as pd  # type: ignore
        except Exception as exc:
            raise RuntimeError("etl_write_excel requiere pandas/openpyxl en el ambiente local.") from exc
        output = _resolved_path(ctx.root, config.get("output_path"))
        output.parent.mkdir(parents=True, exist_ok=True)
        frame.to_pandas().to_excel(output, index=False, sheet_name=str(config.get("sheet_name") or "data"))
        ctx.write_xcom(step.node_key, "dataset", {"dataset_path": str(output), "output_path": str(output), "format": "excel", "rows": frame.height, "columns": list(frame.columns)})
        return 0
    elif node_type == "etl_table_preview":
        limit = max(0, int(config.get("limit") or 10000))
        artifact = ctx.paths.artifacts_dir / f"{_safe_name(step.node_key)}_preview.json"
        artifact.write_text(json.dumps(frame.head(limit).to_dicts(), ensure_ascii=False, indent=2, default=str), encoding="utf-8")
        _write_dataset(ctx, step, frame)
        ctx.write_xcom(step.node_key, "preview", {"artifact": str(artifact), "rows": min(limit, frame.height)})
        return 0
    else:
        raise RuntimeError(f"Adapter ETL local no soportado: {node_type}")
    _write_dataset(ctx, step, frame)
    return 0


def _split_recipients(value: Any) -> list[str]:
    if isinstance(value, list):
        return [str(item).strip() for item in value if str(item).strip()]
    return [item.strip() for item in re.split(r"[,;\n]", str(value or "")) if item.strip()]


def _recipient_domain(recipient: str) -> str:
    value = str(recipient or "").strip().lower()
    if "@" not in value:
        return ""
    return value.rsplit("@", 1)[-1]


def _external_recipients_with_attachments(recipients: list[str]) -> list[str]:
    return [
        recipient
        for recipient in recipients
        if _recipient_domain(recipient) not in EMAIL_ATTACHMENT_SAFE_DOMAINS
    ]


def _email_attachment_values(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, (list, tuple, set)):
        values: list[str] = []
        for item in value:
            values.extend(_email_attachment_values(item))
        return values
    if isinstance(value, Mapping):
        values: list[str] = []
        for key in ("path", "file_path", "dataset_path", "output_path", "artifact", "artifacts", "name"):
            if value.get(key) not in (None, ""):
                values.extend(_email_attachment_values(value.get(key)))
        if values:
            return values
        for item in value.values():
            values.extend(_email_attachment_values(item))
        return values
    return [item.strip() for item in re.split(r"[,;\n]", str(value or "")) if item.strip()]


def _email_attachment_paths_from_xcom(ctx: RunContext, node_key: str, *, html_only: bool = True) -> list[Path]:
    paths: list[Path] = []
    seen: set[str] = set()
    for key in EMAIL_ATTACHMENT_XCOM_KEYS:
        payload = _xcom_json(ctx, node_key, key)
        if not payload:
            continue
        for raw in _email_attachment_values(payload):
            path = _resolved_path(ctx.root, raw)
            if html_only and path.suffix.lower() not in {".html", ".htm"}:
                continue
            marker = str(path)
            if marker not in seen:
                seen.add(marker)
                paths.append(path)
    return paths


def _email_attachment_paths(ctx: RunContext, step: ProjectStep, config: Mapping[str, Any]) -> list[Path]:
    paths: list[Path] = []
    seen: set[str] = set()

    def add(path: Path) -> None:
        marker = str(path)
        if marker not in seen:
            seen.add(marker)
            paths.append(path)

    for raw in _email_attachment_values(config.get("attachments") or config.get("attachment_paths")):
        add(_resolved_path(ctx.root, raw))

    node_keys = _email_attachment_values(config.get("attachment_node_keys") or config.get("html_attachment_node_keys"))
    for node_key in node_keys:
        for path in _email_attachment_paths_from_xcom(ctx, str(node_key), html_only=True):
            add(path)

    auto_attach = config.get("auto_attach_upstream_html", config.get("auto_attach_flow_html", False))
    if auto_attach is True or str(auto_attach).strip().lower() in {"1", "true", "yes", "on"}:
        for node_key in _parent_node_keys(step):
            for path in _email_attachment_paths_from_xcom(ctx, node_key, html_only=True):
                add(path)

    return paths


def _email_attachment_size_label(value: int) -> str:
    if value < 1024:
        return f"{value} B"
    units = ("KB", "MB", "GB", "TB")
    size = value / 1024
    index = 0
    while size >= 1024 and index < len(units) - 1:
        size /= 1024
        index += 1
    return f"{size:.0f} {units[index]}" if size >= 10 else f"{size:.1f} {units[index]}"


def _email_attachment_name_is_blocked(path_value: Path | str) -> bool:
    name = Path(str(path_value or "").rstrip(" .")).name.lower()
    return any(suffix in BLOCKED_EMAIL_ATTACHMENT_EXTENSIONS for suffix in Path(name).suffixes)


def _ensure_email_attachment_allowed(path: Path) -> None:
    if _email_attachment_name_is_blocked(path):
        raise RuntimeError(f"send_email bloqueado: tipo de adjunto no permitido: {path.name}")
    try:
        with path.open("rb") as handle:
            prefix = handle.read(8)
    except OSError as exc:
        raise RuntimeError(f"send_email no puede leer el adjunto: {path}") from exc
    if prefix.startswith(EXECUTABLE_EMAIL_ATTACHMENT_PREFIXES) or prefix.startswith(b"#!"):
        raise RuntimeError(f"send_email bloqueado: el contenido parece ejecutable o script: {path.name}")
    if not zipfile.is_zipfile(path):
        return
    try:
        with zipfile.ZipFile(path) as archive:
            blocked_member = next(
                (name for name in archive.namelist() if _email_attachment_name_is_blocked(name)),
                None,
            )
    except (OSError, zipfile.BadZipFile) as exc:
        raise RuntimeError(f"send_email no pudo inspeccionar el comprimido: {path.name}") from exc
    if blocked_member:
        raise RuntimeError(
            f"send_email bloqueado: '{path.name}' contiene un archivo no permitido: {blocked_member}"
        )


def _adapter_send_email(ctx: RunContext, step: ProjectStep) -> int:
    config = _step_config(step, ctx)
    recipients = _split_recipients(config.get("to") or config.get("recipients"))
    copy_recipients = _split_recipients(config.get("cc") or config.get("copy_recipients"))
    hidden_recipients = _split_recipients(config.get("hidden_recipients") or config.get("bcc"))
    if not recipients:
        raise RuntimeError("send_email requiere destinatarios en config.to.")
    subject = str(config.get("subject") or "Dagflow Project")
    body = str(config.get("body") or config.get("html_body") or "")
    if not body and isinstance(config.get("html"), str):
        body = str(config.get("html") or "")
    sender = str(config.get("from") or os.environ.get("DAGFLOW_SMTP_FROM") or os.environ.get("SMTP_FROM") or "")
    host = str(config.get("smtp_host") or os.environ.get("DAGFLOW_SMTP_HOST") or os.environ.get("SMTP_HOST") or "")
    if not sender:
        raise RuntimeError("send_email CLI requiere DAGFLOW_SMTP_FROM o config.from.")
    attachments = _email_attachment_paths(ctx, step, config)
    missing_attachments = [str(path) for path in attachments if not path.is_file()]
    if missing_attachments:
        raise RuntimeError("send_email tiene adjuntos que no existen: " + ", ".join(missing_attachments))
    for attachment in attachments:
        _ensure_email_attachment_allowed(attachment)
    total_size = sum(path.stat().st_size for path in attachments)
    if total_size > EMAIL_ATTACHMENT_TOTAL_LIMIT_BYTES:
        raise RuntimeError(
            "send_email bloqueado: los adjuntos suman "
            f"{_email_attachment_size_label(total_size)} y el limite permitido es "
            f"{_email_attachment_size_label(EMAIL_ATTACHMENT_TOTAL_LIMIT_BYTES)}."
        )
    all_recipients = recipients + copy_recipients + hidden_recipients
    blocked_recipients = _external_recipients_with_attachments(all_recipients) if attachments else []
    if blocked_recipients:
        safe_domains = ", ".join(f"@{domain}" for domain in sorted(EMAIL_ATTACHMENT_SAFE_DOMAINS))
        raise RuntimeError(
            "send_email bloqueado por seguridad: hay adjuntos y destinatarios fuera de "
            f"{safe_domains}. Destinatarios externos: {', '.join(blocked_recipients)}"
        )
    message = email.message.EmailMessage()
    message["From"] = sender
    message["To"] = ", ".join(recipients)
    if copy_recipients:
        message["Cc"] = ", ".join(copy_recipients)
    if hidden_recipients:
        message["Bcc"] = ", ".join(hidden_recipients)
    message["Subject"] = subject
    if bool(config.get("is_html") or config.get("html") or config.get("html_body")):
        message.set_content("Este correo contiene HTML.")
        message.add_alternative(body, subtype="html")
    else:
        message.set_content(body)
    for path in attachments:
        mime_type, _encoding = mimetypes.guess_type(str(path))
        main_type, sub_type = (mime_type or "application/octet-stream").split("/", 1)
        message.add_attachment(path.read_bytes(), maintype=main_type, subtype=sub_type, filename=path.name)
    eml_path = ctx.paths.artifacts_dir / f"{_safe_name(step.node_key)}.eml"
    eml_path.write_bytes(message.as_bytes())
    ctx.write_xcom(
        step.node_key,
        "email",
        {
            "recipients": recipients,
            "cc": copy_recipients,
            "bcc": hidden_recipients,
            "attachments": [str(path) for path in attachments],
            "eml": str(eml_path),
        },
    )
    if config.get("dry_run") is True:
        ctx.log("system", f"[dagflow] send_email dry-run: {eml_path}", step=step)
        return 0
    if not host:
        raise RuntimeError("send_email CLI creó el .eml, pero falta DAGFLOW_SMTP_HOST/config.smtp_host para enviar.")
    port = int(config.get("smtp_port") or os.environ.get("DAGFLOW_SMTP_PORT") or os.environ.get("SMTP_PORT") or 587)
    username = str(config.get("smtp_user") or os.environ.get("DAGFLOW_SMTP_USER") or os.environ.get("SMTP_USER") or "")
    password = str(config.get("smtp_password") or os.environ.get("DAGFLOW_SMTP_PASSWORD") or os.environ.get("SMTP_PASSWORD") or "")
    with smtplib.SMTP(host, port, timeout=60) as smtp:
        if config.get("smtp_starttls", True) is not False:
            smtp.starttls()
        if username:
            smtp.login(username, password)
        smtp.send_message(message)
    ctx.log("system", f"[dagflow] send_email enviado a {len(recipients)} destinatario(s)", step=step)
    return 0


def _bridge_command(config: Mapping[str, Any], env_name: str) -> list[str] | None:
    raw_value: Any = None
    for key in ("cli_command", "runtime_command", "command"):
        if config.get(key) not in (None, ""):
            raw_value = config.get(key)
            break
    if raw_value is None:
        raw_value = os.environ.get(env_name)
    if isinstance(raw_value, (list, tuple)):
        command = [str(part) for part in raw_value if str(part).strip()]
        return command or None
    raw = str(raw_value or "").strip()
    return shlex.split(raw) if raw else None


def _external_adapter_command(config: Mapping[str, Any], adapter: str) -> list[str] | None:
    meta = EXTERNAL_CLI_ADAPTERS.get(adapter) or {}
    env_name = str(meta.get("env") or "")
    command = _bridge_command(config, env_name) if env_name else None
    if command:
        return command
    # The default ``python -m dagflow.runners.*`` is valid for the installed
    # library, but Dagflow.exe is not a general Python interpreter. Packaged
    # project runs must bind an explicit corporate CLI instead of recursively
    # opening another desktop process.
    if is_packaged_runtime():
        return None
    default = meta.get("default")
    if isinstance(default, (list, tuple)):
        command = [str(part) for part in default if str(part).strip()]
        return command or None
    return None


def _optional_dataset_path(ctx: RunContext, step: ProjectStep, config: Mapping[str, Any], *keys: str) -> str | None:
    for key in keys:
        if config.get(key) not in (None, ""):
            try:
                return str(_resolve_dataset_path(ctx, step, config.get(key)))
            except RuntimeError:
                return str(_resolved_path(ctx.root, config.get(key)))
    try:
        return str(_resolve_dataset_path(ctx, step))
    except RuntimeError:
        return None


def _optional_connection_dsn(ctx: RunContext, config: Mapping[str, Any], *keys: str) -> str | None:
    for key in keys:
        if config.get(key) in (None, ""):
            continue
        try:
            return _connection_dsn(ctx, {"connection_id": config.get(key)})
        except RuntimeError:
            return None
    return None


def _external_spec_base(ctx: RunContext, step: ProjectStep, *, adapter: str, env_name: str) -> dict[str, Any]:
    config = _step_config(step)
    return {
        "schema": "dagflow.external_adapter.v1",
        "adapter": adapter,
        "command_env": env_name,
        "node_key": step.node_key,
        "step_id": step.step_id,
        "name": step.name,
        "type": step.node_type,
        "run": {
            "run_id": ctx.paths.run_id,
            "profile": ctx.profile_name,
            "project_root": str(ctx.root),
            "run_dir": str(ctx.paths.run_dir),
            "artifacts_dir": str(ctx.paths.artifacts_dir),
            "xcom_dir": str(ctx.paths.xcom_dir),
        },
        "depends_on": step.payload.get("depends_on") or [],
        "next": step.payload.get("next") or [],
        "config": config,
        "secrets": _secret_references(ctx, config),
    }


def _write_external_spec(
    ctx: RunContext,
    step: ProjectStep,
    *,
    adapter: str,
    env_name: str,
    extra: Mapping[str, Any] | None = None,
) -> Path:
    payload = _external_spec_base(ctx, step, adapter=adapter, env_name=env_name)
    if extra:
        payload.update(dict(extra))
    spec_path = ctx.paths.artifacts_dir / f"{_safe_name(step.node_key)}_{adapter}_spec.json"
    spec_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
    return spec_path


def _run_external_cli(
    ctx: RunContext,
    step: ProjectStep,
    *,
    adapter: str,
    env_name: str,
    label: str,
    xcom_key: str,
    extra: Mapping[str, Any] | None = None,
    default_command: list[str] | None = None,
) -> int:
    config = _step_config(step)
    cmd = _bridge_command(config, env_name) or default_command or _external_adapter_command(config, adapter)
    spec_path = _write_external_spec(ctx, step, adapter=adapter, env_name=env_name, extra=extra)
    ctx.write_xcom(step.node_key, xcom_key, {"spec": str(spec_path), "adapter": adapter, "command_env": env_name})
    if not cmd:
        raise RuntimeError(
            f"{label} CLI requiere config.cli_command/config.command o variable {env_name}. "
            f"Dagflow dejó el spec en {spec_path} para que el runtime corporativo lo consuma."
        )
    return _run_subprocess(ctx, [*cmd, str(spec_path)], cwd=ctx.root, step=step)


def _adapter_sparky(ctx: RunContext, step: ProjectStep) -> int:
    config = _step_config(step)
    meta = EXTERNAL_CLI_ADAPTERS["sparky"]
    source_path = _optional_dataset_path(
        ctx,
        step,
        config,
        "input_path",
        "file_path",
        "path",
        "dataset_path",
        "source_path",
    )
    return _run_external_cli(
        ctx,
        step,
        adapter="sparky",
        env_name=str(meta["env"]),
        label=str(meta["label"]),
        xcom_key=str(meta["xcom"]),
        extra={
            "source": {
                "path": source_path,
                "upload_mode": config.get("upload_mode") or config.get("mode") or "dataframe",
            },
            "target": {
                "table": config.get("target_table") or config.get("table") or config.get("nombre_tabla"),
                "mode": config.get("write_mode") or config.get("mode") or "overwrite",
                "partition": config.get("partition") or config.get("partitions"),
            },
            "connection": {
                "dsn": _optional_connection_dsn(ctx, config, "connection_id", "dsn", "connection"),
                "host": config.get("host") or config.get("sparky_host"),
            },
        },
    )


def _adapter_harbor(ctx: RunContext, step: ProjectStep) -> int:
    config = _step_config(step)
    meta = EXTERNAL_CLI_ADAPTERS["harbor"]
    default_command = None
    if not _bridge_command(config, str(meta["env"])) and not is_packaged_runtime():
        python = resolve_external_python(config.get("python_executable"))
        if config.get("install_harbor", True) is not False:
            python = ensure_harbor_python(
                python,
                run=lambda command, cwd: _run_subprocess(ctx, command, cwd=cwd, step=step),
                log=lambda line: ctx.log("system", line, step=step),
            )
        # Load Dagflow's runner as source in the external Python. Installing
        # Dagflow into that environment would reintroduce its pandas pin.
        default_command = [
            python, "-u", "-I", "-X", "utf8", "-c",
            "import runpy, sys; sys.path.insert(0, sys.argv.pop(1)); "
            "runpy.run_module('dagflow.runners.harbor', run_name='__main__', alter_sys=True)",
            str(Path(__file__).resolve().parents[1]),
        ]
    return _run_external_cli(
        ctx,
        step,
        adapter="harbor",
        env_name=str(meta["env"]),
        label=str(meta["label"]),
        xcom_key=str(meta["xcom"]),
        default_command=default_command,
        extra={
            "operation": config.get("operation") or "migrate_to_cdp",
            "source": {
                "table": config.get("source_table"),
                "dsn": _optional_connection_dsn(ctx, config, "source_connection_id", "source_dsn"),
            },
            "target": {
                "table": config.get("target_table"),
                "dsn": _optional_connection_dsn(ctx, config, "target_connection_id", "target_dsn"),
            },
            "partitions": {
                "mode": config.get("partition_mode") or "none",
                "values": config.get("partitions"),
                "by_table": config.get("partitions_by_table"),
            },
        },
    )


def _adapter_run_cdp_job(ctx: RunContext, step: ProjectStep) -> int:
    config = _step_config(step)
    meta = EXTERNAL_CLI_ADAPTERS["run_cdp_job"]
    return _run_external_cli(
        ctx,
        step,
        adapter="run_cdp_job",
        env_name=str(meta["env"]),
        label=str(meta["label"]),
        xcom_key=str(meta["xcom"]),
        extra={
            "cdp": {
                "host": config.get("cml_host"),
                "project_id": config.get("project_id"),
                "project_name": config.get("project_name"),
                "job_id": config.get("job_id"),
                "job_name": config.get("job_name"),
                "job_arguments": config.get("job_arguments") or config.get("arguments"),
                "job_environment": config.get("job_environment"),
                "wait_for_completion": config.get("wait_for_completion", True),
            },
        },
    )


def _adapter_atlas_generator_yaml(ctx: RunContext, step: ProjectStep) -> int:
    config = _step_config(step)
    yaml_text = config.get("yaml_text_override")
    yaml_path = str(config.get("yaml_path") or "").strip()
    if yaml_text:
        runtime_yaml = ctx.paths.artifacts_dir / f"{_safe_name(step.node_key)}_atlas.yaml"
        runtime_yaml.write_text(str(yaml_text), encoding="utf-8")
    elif yaml_path:
        runtime_yaml = _resolved_path(ctx.root, yaml_path, base=ctx.root)
    else:
        raise RuntimeError("atlas_generator_yaml requiere yaml_path o yaml_text_override")
    python = resolve_external_python(config.get("python_executable"))
    if config.get("install_atlas_generator", True) is not False:
        rc = _run_subprocess(ctx, [python, "-m", "pip", "install", "-q", "atlas-generator==1.3.1"], cwd=ctx.root, step=step)
        if rc:
            return rc
    payload = {
        "yaml_path": str(runtime_yaml),
        "frequency": str(config.get("frequency") or "monthly"),
        "forced_date": [item.strip() for item in str(config.get("forced_date") or "").split(",") if item.strip()],
    }
    spec_path = _write_external_spec(
        ctx,
        step,
        adapter="atlas_generator",
        env_name="native",
        extra={"atlas": payload},
    )
    ctx.write_xcom(step.node_key, "atlas_generator", {"spec": str(spec_path), **payload})
    script = (
        "import json\n"
        "import re\n"
        "from importlib import metadata\n"
        "version = metadata.version('atlas-generator')\n"
        "parts = tuple(int(part) for part in re.findall(r'\\d+', version)[:3])\n"
        "if parts < (1, 3, 1) or (parts == (1, 3, 1) and re.search(r'(?:a|b|rc|dev)\\d*$', version)):\n"
        "    raise RuntimeError(f'atlas-generator {version} is lower than required 1.3.1')\n"
        "from atlas_generator.atlas import Atlas\n"
        f"payload = json.loads({json.dumps(json.dumps(payload, ensure_ascii=False))})\n"
        "kwargs = {'frequency': payload['frequency']}\n"
        "if payload['forced_date']:\n"
        "    kwargs['forced_date'] = payload['forced_date']\n"
        "Atlas().run_yaml_prod(payload['yaml_path'], **kwargs)\n"
    )
    return _run_subprocess(ctx, [python, "-c", script], cwd=runtime_yaml.parent, step=step)


ADAPTERS: dict[str, Adapter] = {
    "wait": _adapter_wait,
    "shell_command": _adapter_shell,
    "python_script": _adapter_python_script,
    "python_project": _adapter_python_project,
    "http_request": _adapter_http_request,
    "query_lz": _adapter_query_lz,
    "atlas_generator_yaml": _adapter_atlas_generator_yaml,
    "send_email": _adapter_send_email,
    "sparky": _adapter_sparky,
    "harbor": _adapter_harbor,
    "run_cdp_job": _adapter_run_cdp_job,
}
for _etl_type in ETL_NODE_TYPES:
    ADAPTERS[_etl_type] = _adapter_etl


def _retry_payload(step: ProjectStep) -> dict[str, Any]:
    retry = step.payload.get("retry")
    return dict(retry) if isinstance(retry, Mapping) else {}


def _retry_delay(step: ProjectStep, attempt: int) -> float:
    retry = _retry_payload(step)
    base = float(retry.get("delay_seconds") or 0)
    multiplier = max(1.0, float(retry.get("backoff_multiplier") or 1.0))
    max_delay = float(retry.get("max_delay_seconds") or 0)
    jitter = float(retry.get("jitter_seconds") or 0)
    delay = base * (multiplier ** max(0, attempt - 1))
    if max_delay > 0:
        delay = min(delay, max_delay)
    if jitter > 0:
        delay += random() * jitter
    return max(0.0, delay)


def _run_step_with_retries(ctx: RunContext, step: ProjectStep, *, allow_unsupported: bool) -> int:
    adapter = ADAPTERS.get(step.node_type)
    if adapter is None:
        if allow_unsupported:
            _set_node_status(ctx, step, "skipped", return_code=0, reason="unsupported")
            ctx.log("system", f"[dagflow] --- {step.node_key} unsupported in local CLI, skipped", step=step)
            return 0
        _set_node_status(ctx, step, "failed", return_code=3, reason="unsupported")
        ctx.log(
            "stderr",
            f"[dagflow] Nodo '{step.node_type}' requiere el runtime completo de Dagflow o un adapter CLI dedicado.",
            step=step,
        )
        return 3

    max_retries = max(0, int(_retry_payload(step).get("max_retries") or 0))
    max_attempts = max_retries + 1
    for attempt in range(1, max_attempts + 1):
        _set_node_status(ctx, step, "running", attempts=attempt, return_code=None, error=None)
        retry_suffix = f" attempt {attempt}/{max_attempts}" if max_attempts > 1 else ""
        ctx.log("system", f"[dagflow] >>> {step.node_key} ({step.node_type}) starting{retry_suffix}", step=step)
        try:
            rc = adapter(ctx, step)
        except Exception as exc:
            rc = 1
            _set_node_status(ctx, step, "failed", return_code=rc, attempts=attempt, error=str(exc))
            ctx.log("stderr", f"[dagflow] {type(exc).__name__}: {exc}", step=step)
        else:
            if rc == 0:
                _set_node_status(ctx, step, "success", return_code=0, attempts=attempt)
                ctx.log("system", f"[dagflow] <<< {step.node_key} success", step=step)
                return 0
            _set_node_status(ctx, step, "failed", return_code=rc, attempts=attempt)

        if attempt < max_attempts:
            delay = _retry_delay(step, attempt)
            ctx.log("system", f"[dagflow] {step.node_key} retry in {delay:.1f}s", step=step)
            if delay:
                time.sleep(delay)
    ctx.log("stderr", f"[dagflow] <<< {step.node_key} failed after {max_attempts} attempt(s)", step=step)
    return rc or 1


def _dependency_graph(steps: list[ProjectStep]) -> tuple[dict[str, list[str]], dict[str, set[str]]]:
    by_key = {step.node_key: step for step in steps if step.node_key}
    parents: dict[str, set[str]] = {key: set() for key in by_key}
    children: dict[str, list[str]] = {key: [] for key in by_key}
    for step in steps:
        if not step.node_key:
            continue
        for dep in step.payload.get("depends_on") or []:
            parent = str(dep.get("node_key") or "").strip() if isinstance(dep, Mapping) else ""
            if parent in by_key:
                parents[step.node_key].add(parent)
                children[parent].append(step.node_key)
    return children, parents


def _skip_downstream(ctx: RunContext, start_keys: list[str], *, by_key: Mapping[str, ProjectStep], children: Mapping[str, list[str]], reason: str) -> set[str]:
    skipped: set[str] = set()
    queue = deque(start_keys)
    while queue:
        key = queue.popleft()
        for child_key in children.get(key, []):
            if child_key in skipped:
                continue
            step = by_key.get(child_key)
            if not step:
                continue
            skipped.add(child_key)
            _set_node_status(ctx, step, "skipped", return_code=0, reason=reason)
            ctx.log("system", f"[dagflow] --- {child_key} skipped ({reason})", step=step)
            queue.append(child_key)
    return skipped


def run_project(
    root: Path,
    *,
    profile: str,
    allow_unsupported: bool = False,
    skip_targets: list[str] | None = None,
    max_workers: int = 3,
) -> int:
    lint_errors = [item for item in _project_lint_issues(root, profile, skip_targets=skip_targets) if item["severity"] == "error"]
    if lint_errors:
        print("[dagflow] Linter encontró errores; no se inicia la ejecución.")
        for item in lint_errors:
            step = f" · {item.get('node_key')}" if item.get("node_key") else ""
            print(f"  - {item['code']}{step}: {item['message']}")
        return 2
    validation = validate_project(root, profile, skip_targets=skip_targets)
    if validation != 0:
        return validation
    manifest, steps, resources = _load_project(root)
    ordered = _topological_steps(steps)
    skip_node_keys = _skip_node_keys(ordered, skip_targets)
    ctx = _create_run_context(root, profile, manifest, resources)
    ctx.log("system", f"[dagflow] Run directory: {ctx.paths.run_dir}")
    ctx.log("system", f"[dagflow] Scheduler: max_workers={max(1, int(max_workers or 1))}")
    final_rc = 0
    by_key = {step.node_key: step for step in ordered if step.node_key}
    children, parents = _dependency_graph(ordered)
    remaining_parents = {key: set(value) for key, value in parents.items()}
    terminal_success: set[str] = set()
    terminal_failed: set[str] = set()
    terminal_skipped: set[str] = set()
    scheduled: set[str] = set()

    def mark_terminal_success(step: ProjectStep, *, reason: str) -> None:
        terminal_success.add(step.node_key)
        terminal_skipped.add(step.node_key)
        _set_node_status(ctx, step, "skipped", return_code=0, reason=reason)
        ctx.log("system", f"[dagflow] --- {step.node_key} skipped ({reason})", step=step)

    for step in ordered:
        if step.node_key in skip_node_keys:
            mark_terminal_success(step, reason="--skip")
        elif not step.enabled:
            mark_terminal_success(step, reason="disabled")

    for key in terminal_success:
        for child_key in children.get(key, []):
            remaining_parents.get(child_key, set()).discard(key)

    ready = deque(
        key
        for key, required in remaining_parents.items()
        if not required and key not in terminal_success and key not in terminal_failed
    )
    try:
        with ThreadPoolExecutor(max_workers=max(1, int(max_workers or 1))) as pool:
            futures: dict[Any, ProjectStep] = {}
            while ready or futures:
                while ready and len(futures) < max(1, int(max_workers or 1)):
                    key = ready.popleft()
                    if key in scheduled or key in terminal_success or key in terminal_failed:
                        continue
                    step = by_key[key]
                    scheduled.add(key)
                    futures[pool.submit(_run_step_with_retries, ctx, step, allow_unsupported=allow_unsupported)] = step
                if not futures:
                    break
                done, _pending = wait(futures, return_when=FIRST_COMPLETED)
                for future in done:
                    step = futures.pop(future)
                    try:
                        rc = int(future.result())
                    except Exception as exc:
                        rc = 1
                        _set_node_status(ctx, step, "failed", return_code=rc, error=str(exc))
                        ctx.log("stderr", f"[dagflow] {type(exc).__name__}: {exc}", step=step)
                    if rc == 0:
                        terminal_success.add(step.node_key)
                        for child_key in children.get(step.node_key, []):
                            remaining_parents.get(child_key, set()).discard(step.node_key)
                            if not remaining_parents.get(child_key) and child_key not in scheduled and child_key not in terminal_success and child_key not in terminal_failed:
                                ready.append(child_key)
                        continue
                    final_rc = final_rc or rc
                    terminal_failed.add(step.node_key)
                    skipped = _skip_downstream(
                        ctx,
                        [step.node_key],
                        by_key=by_key,
                        children=children,
                        reason=f"upstream_failed:{step.node_key}",
                    )
                    terminal_failed.update(skipped)
            blocked = set(by_key) - scheduled - terminal_success - terminal_failed - terminal_skipped
            for key in sorted(blocked):
                step = by_key[key]
                _set_node_status(ctx, step, "skipped", return_code=0, reason="dependencies_not_ready")
                ctx.log("system", f"[dagflow] --- {key} skipped (dependencies_not_ready)", step=step)
            if blocked and final_rc == 0:
                final_rc = 1
    finally:
        ctx.current_step = None
        ctx.status["status"] = "success" if final_rc == 0 else "failed"
        ctx.status["finished_at"] = _utc_now()
        _write_status(ctx)
    return final_rc


def _current_checksums(root: Path) -> dict[str, Any]:
    manifest, steps, resources = _load_project(root)
    return {
        "manifest": _stable_checksum(manifest),
        "resources": _stable_checksum(
            {
                "projects": list(resources.get("projects") or []),
                "connections": list(resources.get("connections") or []),
            }
        ),
        "secrets": _stable_checksum({"secrets": list(resources.get("secrets") or [])}),
        "steps": {step.path.name: _stable_checksum(step.payload) for step in steps},
    }


def diff_project(root: Path) -> int:
    lock_path = root / "dagflow.lock"
    if not lock_path.is_file():
        print("[dagflow] No existe dagflow.lock")
        return 2
    lock = _load_yaml(lock_path)
    expected = lock.get("checksums") if isinstance(lock.get("checksums"), Mapping) else {}
    current = _current_checksums(root)
    changes: list[str] = []
    if expected.get("manifest") != current["manifest"]:
        changes.append("dagflow.yaml")
    if expected.get("resources") != current["resources"]:
        changes.append("conf/resources.yaml")
    if expected.get("secrets") != current["secrets"]:
        changes.append("secrets.resolve.yaml")
    expected_steps = expected.get("steps") if isinstance(expected.get("steps"), Mapping) else {}
    for filename, checksum in current["steps"].items():
        if expected_steps.get(filename) != checksum:
            changes.append(f"steps/{filename}")
    for filename in sorted(set(expected_steps) - set(current["steps"])):
        changes.append(f"steps/{filename} (missing)")
    if not changes:
        print("[dagflow] Sin diferencias contra dagflow.lock.")
        return 0
    print("[dagflow] Diferencias detectadas:")
    for item in changes:
        print(f"  - {item}")
    return 1


def sync_lock(root: Path) -> int:
    lock_path = root / "dagflow.lock"
    lock = _load_yaml(lock_path) if lock_path.is_file() else {"format": PROJECT_KIND}
    checksums = dict(lock.get("checksums") or {})
    checksums.update(_current_checksums(root))
    lock["checksums"] = checksums
    lock["generated_at"] = _utc_now()
    _dump_yaml(lock_path, lock)
    print("[dagflow] dagflow.lock sincronizado.")
    return 0


def contracts_project(root: Path) -> int:
    manifest = root / "contracts" / "manifest.yaml"
    if not manifest.is_file():
        print("[dagflow] Este proyecto no trae contracts/manifest.yaml. Reexporta desde Dagflow.")
        return 1
    print(manifest.read_text(encoding="utf-8"))
    return 0


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="dagflow project")
    parser.add_argument(
        "command",
        choices=[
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
        ],
    )
    parser.add_argument("targets", nargs="*", help="Pasos o recursos según el comando.")
    parser.add_argument("--project", default=".", help="Carpeta del Proyecto Dagflow.")
    parser.add_argument("--profile", default="local", help="Perfil de ambiente. Default: local.")
    parser.add_argument("--allow-unsupported", action="store_true", help="Permite saltar nodos que requieren backend completo.")
    parser.add_argument("--skip", action="append", default=[], help="Salta pasos solo en esta ejecucion. Acepta coma: 2,n_email.")
    parser.add_argument("--max-workers", type=int, default=3, help="Paralelismo local del runner externo.")
    parser.add_argument("--json", action="store_true", help="Salida JSON para comandos que lo soportan.")
    parser.add_argument("--provider", default=None)
    parser.add_argument("--name", default=None)
    parser.add_argument("--dsn", default=None)
    parser.add_argument("--env", default=None)
    parser.add_argument("--path", default=None)
    parser.add_argument("--entry-point", default=None)
    args = parser.parse_args(argv)
    root = _project_root(args.project)
    if args.command == "validate":
        raise SystemExit(validate_project(root, args.profile, skip_targets=args.skip))
    if args.command == "lint":
        raise SystemExit(lint_project(root, args.profile, skip_targets=args.skip, json_output=args.json))
    if args.command == "plan":
        raise SystemExit(plan_project(root, skip_targets=args.skip))
    if args.command in {"enable", "disable", "toggle"}:
        raise SystemExit(update_steps_enabled(root, targets=args.targets, mode=args.command))
    if args.command == "resources":
        raise SystemExit(resources_project(root, args.profile))
    if args.command == "doctor":
        raise SystemExit(doctor_project(root, args.profile))
    if args.command == "bind":
        if len(args.targets) < 2:
            print("[dagflow] Uso: dagflow project bind secret|connection|project alias [opciones]")
            raise SystemExit(1)
        raise SystemExit(
            bind_resource(
                root,
                args.profile,
                kind=args.targets[0],
                alias=args.targets[1],
                provider=args.provider,
                name=args.name,
                dsn=args.dsn,
                env=args.env,
                path=args.path,
                entry_point=args.entry_point,
            )
        )
    if args.command == "diff":
        raise SystemExit(diff_project(root))
    if args.command == "sync-lock":
        raise SystemExit(sync_lock(root))
    if args.command == "contracts":
        raise SystemExit(contracts_project(root))
    raise SystemExit(
        run_project(
            root,
            profile=args.profile,
            allow_unsupported=args.allow_unsupported,
            skip_targets=args.skip,
            max_workers=args.max_workers,
        )
    )
