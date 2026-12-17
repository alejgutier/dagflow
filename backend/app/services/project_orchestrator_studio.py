from __future__ import annotations

import ast
import hashlib
import io
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import zipfile
from pathlib import Path
from typing import Iterable, Optional

import yaml

try:
    import tomllib
except ModuleNotFoundError:  # Python 3.9 corporate runtime
    import tomli as tomllib

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..engine.project_environment import is_python_launcher, resolve_venv, venv_python
from ..models.execution import Execution, NodeExecution
from ..models.node import Node, node_type_value
from ..models.project import Project
from ..models.workflow import Workflow
from ..schemas.project_orchestrator import (
    ProjectOrchestratorExecutionPlan,
    ProjectOrchestratorFileRead,
    ProjectOrchestratorLatestRun,
    ProjectOrchestratorPlanStep,
    ProjectRecoveryReadiness,
    ProjectOrchestratorSourceRead,
    ProjectOrchestratorSourceValidation,
    ProjectOrchestratorSqlFragment,
    ProjectOrchestratorStudio,
    ProjectOrchestratorTreeMutationRead,
    ProjectOrchestratorTreeEntry,
    ProjectOrchestratorTreeFileRead,
    ProjectOrchestratorTreeRead,
    ProjectOrchestratorUsage,
)
from . import project_orchestrator


MAX_SOURCE_BYTES = 5 * 1024 * 1024
MAX_TREE_ENTRIES = 5_000
# Dagflow-owned mutations invalidate this cache synchronously. A longer TTL
# therefore protects the API from repeatedly walking large corporate project
# trees while the explicit refresh action still discovers external changes on
# demand.
PROJECT_TREE_CACHE_TTL_SECONDS = 120.0
_PROJECT_TREE_CACHE_LOCK = threading.RLock()
_PROJECT_TREE_CACHE: dict[str, tuple[float, ProjectOrchestratorTreeRead]] = {}
TREE_IGNORED_DIRS = {
    ".git",
    ".idea",
    ".mypy_cache",
    ".pytest_cache",
    ".ruff_cache",
    ".tox",
    ".venv",
    ".vscode",
    "__pycache__",
    "build",
    "dist",
    "env",
    "node_modules",
    "sample-data",
    "sample_data",
    "sampledata",
    "venv",
}
TREE_IGNORED_FILES = {".ds_store"}
TREE_SENSITIVE_SUFFIXES = {".key", ".pem", ".p12", ".pfx"}
TREE_SENSITIVE_NAMES = {
    ".env",
    "credentials.json",
    "secrets.json",
    "secrets.yaml",
    "secrets.yml",
}
TREE_LANGUAGE_BY_SUFFIX = {
    ".bat": "shell",
    ".cfg": "text",
    ".conf": "text",
    ".csv": "text",
    ".ini": "text",
    ".json": "json",
    ".md": "markdown",
    ".ps1": "shell",
    ".py": "python",
    ".sh": "shell",
    ".sql": "sql",
    ".toml": "toml",
    ".tsv": "text",
    ".txt": "text",
    ".yaml": "yaml",
    ".yml": "yaml",
}
TREE_TEXT_FILENAMES = {
    ".dagflowignore",
    ".gitignore",
    "dockerfile",
    "makefile",
    "manifest.in",
    "requirements.txt",
}
TREE_WINDOWS_RESERVED_NAMES = {
    "aux",
    "clock$",
    "con",
    "nul",
    "prn",
    *(f"com{index}" for index in range(1, 10)),
    *(f"lpt{index}" for index in range(1, 10)),
}
SQL_START_RE = re.compile(
    r"^\s*(?:(?:--[^\n]*\n)|(?:/\*.*?\*/))*\s*"
    r"(WITH|SELECT|INSERT|UPDATE|DELETE|MERGE|CREATE|ALTER|DROP|TRUNCATE|SHOW|DESCRIBE|EXPLAIN)\b",
    re.IGNORECASE | re.DOTALL,
)
TABLE_READ_RE = re.compile(r"\b(?:FROM|JOIN)\s+([`\w.-]+)", re.IGNORECASE)
CTE_NAME_RE = re.compile(r"(?:\bWITH|,)\s*([`\w.-]+)\s+AS\s*\(", re.IGNORECASE)
TABLE_WRITE_RE = re.compile(
    r"\b(?:INSERT\s+(?:INTO|OVERWRITE(?:\s+TABLE)?)|UPDATE|MERGE\s+INTO|DELETE\s+FROM|"
    r"CREATE\s+(?:OR\s+REPLACE\s+)?(?:TABLE|VIEW))\s+([`\w.-]+)",
    re.IGNORECASE,
)
PARAMETER_RE = re.compile(r"(?:\$[A-Za-z_À-ÿ][\wÀ-ÿ]*|\{\{\s*[^{}]+?\s*\}\})")


def read_studio(
    project: Project,
    db: Session,
    owner_id: int,
    *,
    args_override: Optional[str] = None,
) -> ProjectOrchestratorStudio:
    orchestration = project_orchestrator.read_orchestrator(project)
    if not orchestration.available:
        raise HTTPException(status_code=404, detail="El proyecto no tiene un orquestador disponible.")
    layout = project_orchestrator._resolve_layout(project)
    fragments: list[ProjectOrchestratorSqlFragment] = []
    plan_steps: list[ProjectOrchestratorPlanStep] = []
    sql_root = layout.package_path / "static" / "sql" if layout.package_path else None
    for step in sorted(orchestration.steps, key=lambda item: item.order):
        source_path = _step_path(project, step.name)
        step_fragments = _analyze_step_sql(
            layout.root,
            step.name,
            source_path,
            sql_root=sql_root,
        )
        fragments.extend(step_fragments)
        warnings: list[str] = []
        if not source_path.exists():
            warnings.append("El archivo Python todavía no existe.")
        else:
            validation = validate_python(source_path.read_text(encoding="utf-8"))
            if not validation.ok:
                warnings.append(validation.message)
        plan_steps.append(
            ProjectOrchestratorPlanStep(
                name=step.name,
                order=step.order,
                enabled=step.enabled,
                relative_path=_relative(layout.root, source_path),
                file_exists=source_path.exists(),
                sql_count=len(step_fragments),
                task_count=len(step.tasks),
                warnings=warnings,
            )
        )

    usages = _project_usages(db, owner_id, project.id)
    latest_runs = [usage.latest_run for usage in usages if usage.latest_run]
    latest_run = max(latest_runs, key=lambda item: item.execution_id) if latest_runs else None
    return ProjectOrchestratorStudio(
        project_id=project.id,
        project_name=project.name,
        root_label=layout.root.name,
        impact_count=len(usages),
        usages=usages,
        latest_run=latest_run,
        plan=_execution_plan(
            project,
            orchestration.package_name,
            layout.root,
            plan_steps,
            args_override=args_override,
        ),
        sql_fragments=fragments,
        recovery_readiness=_recovery_readiness(layout, orchestration.steps, fragments),
        warnings=list(orchestration.warnings),
    )


def _recovery_readiness(
    layout: project_orchestrator.ProjectLayout,
    steps,
    fragments: list[ProjectOrchestratorSqlFragment],
) -> ProjectRecoveryReadiness:
    """Inspect adoption without claiming that an unknown SQL effect is safe."""
    paths = [layout.execution_path] if layout.execution_path else []
    paths.extend(
        layout.package_path / f"{step.name}.py"
        for step in steps
        if layout.package_path
    )
    recovery_enabled = False
    catalog_declared = False
    checkpoint_count = 0
    for path in paths:
        if not path or not path.exists() or not path.is_file():
            continue
        try:
            tree = ast.parse(_read_text(path))
        except (OSError, SyntaxError, UnicodeError):
            continue
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            name = node.func.id if isinstance(node.func, ast.Name) else (
                node.func.attr if isinstance(node.func, ast.Attribute) else ""
            )
            if name == "operation":
                checkpoint_count += 1
            elif name == "declare_operations":
                recovery_enabled = True
                catalog_declared = True
            elif name == "enable_recovery":
                recovery_enabled = True
                if node.args or any(keyword.arg == "operations" for keyword in node.keywords):
                    catalog_declared = True

    read_types = {"SELECT", "WITH", "SHOW", "DESCRIBE", "EXPLAIN"}
    read_sql = sum(
        fragment.statement_type.upper() in read_types
        and not fragment.tables_written
        and fragment.confidence == "exact"
        for fragment in fragments
    )
    dynamic_sql = sum(
        fragment.confidence != "exact" or fragment.source_kind == "dynamic"
        for fragment in fragments
    )
    effectful_sql = max(0, len(fragments) - read_sql - dynamic_sql)
    manual_review_count = effectful_sql + dynamic_sql
    if recovery_enabled and catalog_declared and checkpoint_count:
        status = "catalogued"
        message = (
            "El proyecto ya declara su catálogo interno. Revisa que cada SQL con efecto tenga una "
            "idempotency_key estable antes de habilitar recuperación automática."
            if manual_review_count
            else "El proyecto declara catálogo y checkpoints; está listo para validar con un fallo controlado."
        )
    elif recovery_enabled or checkpoint_count:
        status = "partial"
        message = (
            "La instrumentación es parcial. Declara el catálogo completo al inicio para que Dagflow "
            "también conozca las minioperaciones no iniciadas."
        )
    else:
        status = "not_instrumented"
        message = (
            "Este proyecto aún no expone minioperaciones. Puedes adoptarlas de forma incremental sin "
            "cambiar la ejecución normal."
        )
    starter_snippet = '''from dagflow_recovery import enable_recovery, operation

# Declara el inventario antes de ejecutar trabajo de negocio.
leer_origen = operation("paso/leer_origen", fingerprint=sql_lectura, effect="read")
guardar_salida = operation(
    "paso/guardar_salida",
    idempotency_key=periodo_procesado,  # Debe identificar un lote único.
    fingerprint=sql_escritura,
    effect="write",
)
enable_recovery([leer_origen, guardar_salida])

# Sustituye cada ejecución directa por su checkpoint:
resultado = leer_origen.run(cursor.execute, sql_lectura)
guardar_salida.run(cursor.execute, sql_escritura)
'''
    return ProjectRecoveryReadiness(
        status=status,
        message=message,
        recovery_enabled=recovery_enabled,
        catalog_declared=catalog_declared,
        checkpoint_count=checkpoint_count,
        sql_total=len(fragments),
        read_sql=read_sql,
        effectful_sql=effectful_sql,
        dynamic_sql=dynamic_sql,
        manual_review_count=manual_review_count,
        starter_snippet=starter_snippet,
    )


def read_step_source(project: Project, step_name: str) -> ProjectOrchestratorSourceRead:
    layout = project_orchestrator._resolve_layout(project)
    path = _step_path(project, step_name)
    exists = path.exists()
    content = _read_text(path) if exists else ""
    validation = validate_python(content) if exists else ProjectOrchestratorSourceValidation(
        ok=True,
        message="Archivo nuevo listo para editar.",
    )
    return ProjectOrchestratorSourceRead(
        step_name=step_name,
        relative_path=_relative(layout.root, path),
        content=content,
        sha256=_sha256(content),
        bytes=len(content.encode("utf-8")),
        modified_at=path.stat().st_mtime if exists else None,
        exists=exists,
        syntax_ok=validation.ok,
        syntax_message=None if validation.ok else validation.message,
        syntax_line=validation.line,
        syntax_column=validation.column,
    )


def validate_python(content: str) -> ProjectOrchestratorSourceValidation:
    _assert_size(content)
    try:
        ast.parse(content or "\n")
    except SyntaxError as exc:
        return ProjectOrchestratorSourceValidation(
            ok=False,
            message=exc.msg or "Sintaxis Python inválida.",
            line=exc.lineno,
            column=exc.offset,
        )
    return ProjectOrchestratorSourceValidation(ok=True, message="Sintaxis Python válida.")


def save_step_source(
    project: Project,
    step_name: str,
    content: str,
    expected_sha256: str,
) -> ProjectOrchestratorSourceRead:
    validation = validate_python(content)
    if not validation.ok:
        raise HTTPException(
            status_code=422,
            detail={
                "message": validation.message,
                "line": validation.line,
                "column": validation.column,
            },
        )
    path = _step_path(project, step_name)
    current = _read_text(path) if path.exists() else ""
    _assert_revision(current, expected_sha256)
    _atomic_write(path, content)
    invalidate_project_tree_cache(project)
    return read_step_source(project, step_name)


def read_project_file(project: Project, file_key: str) -> ProjectOrchestratorFileRead:
    layout = project_orchestrator._resolve_layout(project)
    path, language = _project_file_path(layout, file_key)
    exists = path.exists()
    content = _read_text(path) if exists else ""
    validation = validate_project_file(file_key, content)
    return ProjectOrchestratorFileRead(
        file_key=file_key,
        language=language,
        relative_path=_relative(layout.root, path),
        content=content,
        sha256=_sha256(content),
        bytes=len(content.encode("utf-8")),
        modified_at=path.stat().st_mtime if exists else None,
        exists=exists,
        syntax_ok=validation.ok,
        syntax_message=None if validation.ok else validation.message,
        syntax_line=validation.line,
        syntax_column=validation.column,
    )


def validate_project_file(file_key: str, content: str) -> ProjectOrchestratorSourceValidation:
    if file_key in {"execution", "setup"}:
        return validate_python(content)
    if file_key != "config":
        raise HTTPException(status_code=404, detail="Archivo de orquestador no permitido.")
    _assert_size(content)
    try:
        value = json.loads(content or "{}")
    except json.JSONDecodeError as exc:
        return ProjectOrchestratorSourceValidation(
            ok=False,
            message=exc.msg or "JSON inválido.",
            line=exc.lineno,
            column=exc.colno,
        )
    if not isinstance(value, dict):
        return ProjectOrchestratorSourceValidation(
            ok=False,
            message="La raíz de config.json debe ser un objeto JSON.",
        )
    return ProjectOrchestratorSourceValidation(ok=True, message="JSON válido.")


def save_project_file(
    project: Project,
    file_key: str,
    content: str,
    expected_sha256: str,
) -> ProjectOrchestratorFileRead:
    validation = validate_project_file(file_key, content)
    if not validation.ok:
        raise HTTPException(
            status_code=422,
            detail={
                "message": validation.message,
                "line": validation.line,
                "column": validation.column,
            },
        )
    layout = project_orchestrator._resolve_layout(project)
    path, _ = _project_file_path(layout, file_key)
    current = _read_text(path) if path.exists() else ""
    _assert_revision(current, expected_sha256)
    normalized = content
    if file_key == "config":
        normalized = json.dumps(json.loads(content or "{}"), ensure_ascii=False, indent=2) + "\n"
    _atomic_write(path, normalized)
    _invalidate_project_tree_cache_root(layout.root)
    return read_project_file(project, file_key)


def _project_tree_cache_key(root: Path) -> str:
    return os.path.normcase(str(root.resolve()))


def _invalidate_project_tree_cache_root(root: Path) -> None:
    with _PROJECT_TREE_CACHE_LOCK:
        _PROJECT_TREE_CACHE.pop(_project_tree_cache_key(root), None)


def invalidate_project_tree_cache(project: Project) -> None:
    """Forget a cached tree after a Dagflow-owned filesystem mutation."""
    layout = project_orchestrator._resolve_layout(project)
    _invalidate_project_tree_cache_root(layout.root)


def read_project_tree(
    project: Project,
    *,
    force_refresh: bool = False,
) -> ProjectOrchestratorTreeRead:
    layout = project_orchestrator._resolve_layout(project)
    cache_key = _project_tree_cache_key(layout.root)
    now = time.monotonic()
    if not force_refresh:
        with _PROJECT_TREE_CACHE_LOCK:
            cached = _PROJECT_TREE_CACHE.get(cache_key)
            if cached and cached[0] > now:
                return cached[1]
    state = {"count": 0, "truncated": False}

    def walk(directory: Path) -> list[ProjectOrchestratorTreeEntry]:
        entries: list[ProjectOrchestratorTreeEntry] = []
        try:
            children = sorted(
                directory.iterdir(),
                key=lambda item: (not item.is_dir(), item.name.casefold()),
            )
        except OSError:
            return entries
        for child in children:
            if state["count"] >= MAX_TREE_ENTRIES:
                state["truncated"] = True
                break
            if child.is_symlink() or _tree_path_hidden(child):
                continue
            state["count"] += 1
            relative = _relative(layout.root, child)
            if child.is_dir():
                entries.append(
                    ProjectOrchestratorTreeEntry(
                        path=relative,
                        name=child.name,
                        kind="directory",
                        children=walk(child),
                    )
                )
                continue
            if not child.is_file():
                continue
            language = _tree_file_language(child)
            editable = language is not None and child.stat().st_size <= MAX_SOURCE_BYTES
            entries.append(
                ProjectOrchestratorTreeEntry(
                    path=relative,
                    name=child.name,
                    kind="file",
                    language=language,
                    editable=editable,
                    bytes=child.stat().st_size,
                    modified_at=child.stat().st_mtime,
                )
            )
        return entries

    entries = walk(layout.root)
    total_files = sum(1 for entry in _flatten_tree_entries(entries) if entry.kind == "file")
    result = ProjectOrchestratorTreeRead(
        root_label=layout.root.name,
        entries=entries,
        total_files=total_files,
        truncated=bool(state["truncated"]),
    )
    with _PROJECT_TREE_CACHE_LOCK:
        _PROJECT_TREE_CACHE[cache_key] = (
            time.monotonic() + PROJECT_TREE_CACHE_TTL_SECONDS,
            result,
        )
    return result


def read_project_tree_file(project: Project, relative_path: str) -> ProjectOrchestratorTreeFileRead:
    layout = project_orchestrator._resolve_layout(project)
    path = _tree_file_path(layout.root, relative_path)
    language = _tree_file_language(path)
    if language is None:
        raise HTTPException(status_code=415, detail="El archivo no es texto editable en Dagflow.")
    content = _read_text(path)
    validation = validate_tree_file(relative_path, content)
    return ProjectOrchestratorTreeFileRead(
        path=_relative(layout.root, path),
        name=path.name,
        language=language,
        content=content,
        sha256=_sha256(content),
        bytes=len(content.encode("utf-8")),
        modified_at=path.stat().st_mtime,
        editable=True,
        syntax_ok=validation.ok,
        syntax_message=None if validation.ok else validation.message,
        syntax_line=validation.line,
        syntax_column=validation.column,
    )


def validate_tree_file(relative_path: str, content: str) -> ProjectOrchestratorSourceValidation:
    _assert_size(content)
    language = _tree_language_for_name(Path(relative_path).name)
    if language == "python":
        return validate_python(content)
    if language == "sql":
        # The extension is the source of truth for standalone SQL files.  A
        # prefix heuristic cannot validate every engine dialect and used to
        # reject valid scripts beginning with SET, USE or vendor directives.
        return ProjectOrchestratorSourceValidation(
            ok=True,
            message="Archivo SQL listo para edición.",
        )
    if language == "json":
        try:
            json.loads(content)
        except json.JSONDecodeError as exc:
            return ProjectOrchestratorSourceValidation(
                ok=False,
                message=exc.msg or "JSON inválido.",
                line=exc.lineno,
                column=exc.colno,
            )
        return ProjectOrchestratorSourceValidation(ok=True, message="JSON válido.")
    if language == "yaml":
        try:
            yaml.safe_load(content)
        except yaml.YAMLError as exc:
            mark = getattr(exc, "problem_mark", None)
            return ProjectOrchestratorSourceValidation(
                ok=False,
                message=str(getattr(exc, "problem", None) or "YAML inválido."),
                line=(mark.line + 1) if mark else None,
                column=(mark.column + 1) if mark else None,
            )
        return ProjectOrchestratorSourceValidation(ok=True, message="YAML válido.")
    if language == "toml":
        try:
            tomllib.loads(content)
        except tomllib.TOMLDecodeError as exc:
            return ProjectOrchestratorSourceValidation(ok=False, message=str(exc))
        return ProjectOrchestratorSourceValidation(ok=True, message="TOML válido.")
    return ProjectOrchestratorSourceValidation(ok=True, message="Archivo de texto válido.")


def save_project_tree_file(
    project: Project,
    relative_path: str,
    content: str,
    expected_sha256: str,
) -> ProjectOrchestratorTreeFileRead:
    layout = project_orchestrator._resolve_layout(project)
    path = _tree_file_path(layout.root, relative_path)
    validation = validate_tree_file(relative_path, content)
    if not validation.ok:
        raise HTTPException(
            status_code=422,
            detail={
                "message": validation.message,
                "line": validation.line,
                "column": validation.column,
            },
        )
    current = _read_text(path)
    _assert_revision(current, expected_sha256)
    _atomic_write(path, content)
    _invalidate_project_tree_cache_root(layout.root)
    return read_project_tree_file(project, relative_path)


def create_project_tree_file(
    project: Project,
    directory: str,
    name: str,
) -> ProjectOrchestratorTreeMutationRead:
    layout = project_orchestrator._resolve_layout(project)
    parent = _tree_directory_path(layout.root, directory, allow_root=True)
    normalized_name = _validate_tree_entry_name(name, kind="file")
    target = _assert_available_tree_target(parent, normalized_name)
    target.write_text(_default_tree_file_content(normalized_name), encoding="utf-8")
    _invalidate_project_tree_cache_root(layout.root)
    return _tree_mutation_result(layout.root, target)


def rename_project_tree_entry(
    project: Project,
    relative_path: str,
    name: str,
) -> ProjectOrchestratorTreeMutationRead:
    layout = project_orchestrator._resolve_layout(project)
    source = _tree_entry_path(layout.root, relative_path)
    kind = "directory" if source.is_dir() else "file"
    normalized_name = _validate_tree_entry_name(name, kind=kind)
    if source.name == normalized_name:
        return _tree_mutation_result(layout.root, source, previous_path=relative_path)
    target = _assert_available_tree_target(source.parent, normalized_name, ignore=source)
    source.rename(target)
    _invalidate_project_tree_cache_root(layout.root)
    return _tree_mutation_result(layout.root, target, previous_path=relative_path)


def duplicate_project_tree_entry(
    project: Project,
    relative_path: str,
) -> ProjectOrchestratorTreeMutationRead:
    layout = project_orchestrator._resolve_layout(project)
    source = _tree_entry_path(layout.root, relative_path)
    target = _next_tree_copy_path(source)
    if source.is_dir():
        _assert_tree_has_no_symlinks(source)
        shutil.copytree(source, target, ignore=_tree_copy_ignore)
    else:
        shutil.copy2(source, target)
    _invalidate_project_tree_cache_root(layout.root)
    return _tree_mutation_result(layout.root, target, previous_path=relative_path)


def delete_project_tree_entry(project: Project, relative_path: str) -> ProjectOrchestratorTreeMutationRead:
    layout = project_orchestrator._resolve_layout(project)
    source = _tree_entry_path(layout.root, relative_path)
    result = _tree_mutation_result(layout.root, source, previous_path=relative_path)
    if source.is_dir():
        shutil.rmtree(source)
    else:
        source.unlink()
    _invalidate_project_tree_cache_root(layout.root)
    return result


def reveal_project_tree_entry(project: Project, relative_path: str = "") -> None:
    layout = project_orchestrator._resolve_layout(project)
    target = (
        layout.root.resolve()
        if not str(relative_path or "").strip()
        else _tree_entry_path(layout.root, relative_path)
    )
    if sys.platform == "darwin":
        command = ["open", str(target)] if target.is_dir() else ["open", "-R", str(target)]
    elif sys.platform == "win32":
        command = (
            ["explorer", str(target)]
            if target.is_dir()
            else ["explorer", "/select,", str(target)]
        )
    else:
        command = ["xdg-open", str(target if target.is_dir() else target.parent)]
    try:
        subprocess.Popen(
            command,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            close_fds=True,
        )
    except OSError as exc:
        raise HTTPException(
            status_code=503,
            detail="No fue posible abrir el explorador de archivos del sistema.",
        ) from exc


def build_project_source_zip(project: Project) -> tuple[bytes, str]:
    layout = project_orchestrator._resolve_layout(project)
    root = layout.root.resolve()
    archive_root = _safe_archive_name(root.name) or "project"
    payload = io.BytesIO()
    total_bytes = 0
    total_entries = 0
    max_archive_bytes = 512 * 1024 * 1024

    with zipfile.ZipFile(payload, mode="w", compression=zipfile.ZIP_DEFLATED) as archive:
        for current_root, directory_names, file_names in os.walk(root, followlinks=False):
            current = Path(current_root)
            directory_names[:] = sorted(
                name
                for name in directory_names
                if not _tree_export_entry_hidden(current / name)
            )
            for name in sorted(file_names):
                source = current / name
                if _tree_export_entry_hidden(source):
                    continue
                try:
                    size = source.stat().st_size
                except OSError as exc:
                    raise HTTPException(
                        status_code=409,
                        detail=f"No fue posible leer '{source.name}' durante la exportación.",
                    ) from exc
                total_entries += 1
                total_bytes += size
                if total_entries > MAX_TREE_ENTRIES or total_bytes > max_archive_bytes:
                    raise HTTPException(
                        status_code=413,
                        detail="El proyecto supera el límite seguro de exportación (5.000 archivos o 512 MB).",
                    )
                relative = source.relative_to(root)
                archive.write(source, (Path(archive_root) / relative).as_posix())

    return payload.getvalue(), f"{archive_root}.zip"


def save_sql_fragment(
    project: Project,
    fragment_id: str,
    content: str,
    expected_sha256: str,
) -> ProjectOrchestratorSqlFragment:
    layout = project_orchestrator._resolve_layout(project)
    orchestration = project_orchestrator.read_orchestrator(project)
    sql_root = layout.package_path / "static" / "sql" if layout.package_path else None
    for step in orchestration.steps:
        source_path = _step_path(project, step.name)
        fragments = _analyze_step_sql(
            layout.root,
            step.name,
            source_path,
            sql_root=sql_root,
        )
        fragment = next((item for item in fragments if item.id == fragment_id), None)
        if not fragment:
            continue
        if not fragment.editable:
            raise HTTPException(
                status_code=409,
                detail="Este SQL se construye dinámicamente; edítalo desde el archivo Python.",
            )
        if fragment.source_kind != "external_file" and not _statement_type(content):
            raise HTTPException(
                status_code=422,
                detail="El contenido no parece una sentencia SQL válida.",
            )
        host_path = _resolve_relative(layout.root, fragment.relative_path)
        current = _read_text(host_path)
        _assert_revision(current, expected_sha256)
        if fragment.source_kind == "external_file":
            _atomic_write(host_path, content.rstrip() + "\n")
        else:
            _replace_python_sql_literal(host_path, fragment, content)
        _invalidate_project_tree_cache_root(layout.root)
        refreshed = _analyze_step_sql(
            layout.root,
            step.name,
            source_path,
            sql_root=sql_root,
        )
        replacement = next(
            (
                item
                for item in refreshed
                if item.relative_path == fragment.relative_path
                and item.line_start == fragment.line_start
                and item.source_kind == fragment.source_kind
            ),
            None,
        )
        if replacement:
            return replacement
        raise HTTPException(status_code=409, detail="El SQL cambió durante el guardado; actualiza el Studio.")
    raise HTTPException(status_code=404, detail="No se encontró el bloque SQL solicitado.")


def _step_path(project: Project, step_name: str) -> Path:
    orchestration = project_orchestrator.read_orchestrator(project)
    layout = project_orchestrator._resolve_layout(project)
    key = project_orchestrator._step_key(step_name)
    step = next(
        (item for item in orchestration.steps if project_orchestrator._step_key(item.name) == key),
        None,
    )
    if not step:
        raise HTTPException(status_code=404, detail=f"No existe el paso {step_name!r}.")
    path = Path(step.module_path).expanduser() if step.module_path else None
    if path is None:
        if not layout.package_path:
            raise HTTPException(status_code=404, detail="No se pudo resolver el paquete del proyecto.")
        path = layout.package_path / f"{step.name}.py"
    return _assert_within(layout.root, path)


def _project_file_path(
    layout: project_orchestrator.ProjectLayout,
    file_key: str,
) -> tuple[Path, str]:
    if file_key == "config":
        if layout.config_path:
            path = layout.config_path
        elif layout.package_path:
            path = layout.package_path / "static" / "config.json"
        else:
            raise HTTPException(status_code=404, detail="No se pudo resolver config.json.")
        return _assert_within(layout.root, path), "json"
    if file_key == "execution":
        if not layout.execution_path:
            raise HTTPException(status_code=404, detail="No se encontró ejecucion.py.")
        return _assert_within(layout.root, layout.execution_path), "python"
    if file_key == "setup":
        return _assert_within(layout.root, layout.root / "setup.py"), "python"
    raise HTTPException(status_code=404, detail="Archivo de orquestador no permitido.")


def _analyze_step_sql(
    root: Path,
    step_name: str,
    source_path: Path,
    *,
    sql_root: Optional[Path] = None,
) -> list[ProjectOrchestratorSqlFragment]:
    fragments: list[ProjectOrchestratorSqlFragment] = []
    external_paths = set(_conventional_step_sql_paths(root, sql_root, step_name))
    if source_path.exists():
        source = _read_text(source_path)
        try:
            tree = ast.parse(source)
        except SyntaxError:
            tree = None
        if tree is not None:
            parents = {
                child: parent
                for parent in ast.walk(tree)
                for child in ast.iter_child_nodes(parent)
            }
            for node in ast.walk(tree):
                if isinstance(node, ast.Constant) and isinstance(node.value, str):
                    if isinstance(parents.get(node), ast.JoinedStr):
                        continue
                    value = node.value
                    sql_type = _statement_type(value)
                    if sql_type:
                        fragments.append(
                            _sql_fragment(
                                root=root,
                                step_name=step_name,
                                host_path=source_path,
                                content=value,
                                source_kind="python_literal",
                                statement_type=sql_type,
                                line_start=node.lineno,
                                line_end=getattr(node, "end_lineno", node.lineno),
                                editable=True,
                            )
                        )
                    elif value.lower().strip().endswith(".sql"):
                        external = _resolve_sql_reference(root, source_path.parent, value)
                        if external and external.exists():
                            external_paths.add(external)
                elif isinstance(node, ast.JoinedStr):
                    rendered = ast.get_source_segment(source, node) or ""
                    sql_type = _statement_type(_joined_string_text(node))
                    if sql_type:
                        fragments.append(
                            _sql_fragment(
                                root=root,
                                step_name=step_name,
                                host_path=source_path,
                                content=rendered,
                                source_kind="dynamic",
                                statement_type=sql_type,
                                line_start=node.lineno,
                                line_end=getattr(node, "end_lineno", node.lineno),
                                editable=False,
                                confidence="dynamic",
                            )
                        )
    for external in sorted(external_paths):
        content = _read_text(external)
        # A .sql file is part of the step even when its first instruction is
        # not covered by our lightweight statement classifier.  Classification
        # enriches the map; it must never make files disappear from the UI.
        sql_type = _statement_type(content) or "SQL"
        fragments.append(
            _sql_fragment(
                root=root,
                step_name=step_name,
                host_path=external,
                content=content,
                source_kind="external_file",
                statement_type=sql_type,
                line_start=1,
                line_end=max(1, len(content.splitlines())),
                editable=True,
            )
        )
    return sorted(fragments, key=lambda item: (item.relative_path, item.line_start, item.id))


def _conventional_step_sql_paths(
    root: Path,
    sql_root: Optional[Path],
    step_name: str,
) -> list[Path]:
    """Discover SQL owned by a step without relying on Python string references."""
    if sql_root is None:
        return []
    safe_sql_root = _assert_within(root, sql_root)
    if not safe_sql_root.is_dir():
        return []
    expected_key = project_orchestrator._step_key(step_name)
    matches: list[Path] = []
    for candidate in safe_sql_root.iterdir():
        if not candidate.is_dir():
            continue
        folder_name = candidate.name
        numbered = re.match(r"^\d+[_\-\s]+(.+)$", folder_name)
        semantic_name = numbered.group(1) if numbered else folder_name
        if project_orchestrator._step_key(semantic_name) != expected_key:
            continue
        matches.extend(
            _assert_within(root, path)
            for path in candidate.rglob("*")
            if path.is_file() and path.suffix.casefold() == ".sql"
        )
    return sorted(set(matches))


def _sql_fragment(
    *,
    root: Path,
    step_name: str,
    host_path: Path,
    content: str,
    source_kind: str,
    statement_type: str,
    line_start: int,
    line_end: int,
    editable: bool,
    confidence: str = "exact",
) -> ProjectOrchestratorSqlFragment:
    relative = _relative(root, host_path)
    fragment_id = hashlib.sha1(
        f"{step_name}:{relative}:{line_start}:{source_kind}".encode("utf-8")
    ).hexdigest()[:20]
    return ProjectOrchestratorSqlFragment(
        id=fragment_id,
        step_name=step_name,
        relative_path=relative,
        source_kind=source_kind,
        statement_type=statement_type,
        content=content,
        line_start=line_start,
        line_end=line_end,
        editable=editable,
        confidence=confidence,
        tables_read=_table_reads(content),
        tables_written=_unique(match.strip("`") for match in TABLE_WRITE_RE.findall(content)),
        parameters=_unique(PARAMETER_RE.findall(content)),
        host_sha256=_sha256(_read_text(host_path)),
    )


def _replace_python_sql_literal(
    path: Path,
    fragment: ProjectOrchestratorSqlFragment,
    sql: str,
) -> None:
    source = _read_text(path)
    tree = ast.parse(source)
    target: Optional[ast.Constant] = None
    for node in ast.walk(tree):
        if (
            isinstance(node, ast.Constant)
            and isinstance(node.value, str)
            and node.lineno == fragment.line_start
            and _statement_type(node.value)
        ):
            target = node
            break
    if target is None or target.end_lineno is None or target.end_col_offset is None:
        raise HTTPException(status_code=409, detail="No se pudo localizar el literal SQL original.")
    start = _absolute_offset(source, target.lineno, target.col_offset)
    end = _absolute_offset(source, target.end_lineno, target.end_col_offset)
    original_literal = source[start:end]
    replacement = _python_literal(sql, original_literal)
    updated = source[:start] + replacement + source[end:]
    validation = validate_python(updated)
    if not validation.ok:
        raise HTTPException(status_code=422, detail=validation.message)
    _atomic_write(path, updated)


def _python_literal(value: str, original: str) -> str:
    match = re.match(r"(?is)^([rubf]*)('''|\"\"\")", original.strip())
    if not match or "f" in match.group(1).lower():
        return repr(value)
    quote = match.group(2)
    escaped = value.replace("\\", "\\\\").replace(quote, "\\" + quote)
    return f"{quote}{escaped}{quote}"


def _execution_plan(
    project: Project,
    package_name: Optional[str],
    root: Path,
    steps: list[ProjectOrchestratorPlanStep],
    *,
    args_override: Optional[str] = None,
) -> ProjectOrchestratorExecutionPlan:
    runtime = "Python de Dagflow"
    python = project.python_executable or "python"
    venv, explicit_venv = resolve_venv(root, project.venv_path)
    if explicit_venv:
        python = str(venv_python(venv))
        runtime = f"Ambiente asignado: {project.venv_path}"
    elif project.python_executable:
        runtime = f"Python asignado: {project.python_executable}"
    entry_point = project.entry_point or package_name
    command: list[str] = []
    if entry_point:
        execution_module = f"{package_name}.ejecucion" if package_name else None
        inferred_execution_module = project_orchestrator.infer_execution_module(
            entry_point,
            execution_module,
        )
        if project.run_as_module:
            command = [python, "-m", inferred_execution_module or entry_point]
        elif inferred_execution_module:
            command = [python, "-m", inferred_execution_module]
        else:
            entrypoint_parts = shlex.split(entry_point, posix=os.name != "nt")
            if entrypoint_parts:
                if explicit_venv and is_python_launcher(entrypoint_parts[0]):
                    entrypoint_parts[0] = python
                executable = Path(entrypoint_parts[0]).expanduser()
                if not executable.is_absolute():
                    local_executable = root / executable
                    if local_executable.exists():
                        entrypoint_parts[0] = str(local_executable)
                command = (
                    [python, *entrypoint_parts]
                    if Path(entrypoint_parts[0]).suffix.lower() == ".py"
                    else entrypoint_parts
                )
    effective_args = str(args_override or "").strip()
    arguments_source = "node_override" if effective_args else "project_default"
    if not effective_args:
        effective_args = str(project.default_args or "").strip()
    if effective_args:
        command.extend(shlex.split(effective_args, posix=os.name != "nt"))
    return ProjectOrchestratorExecutionPlan(
        command=command,
        command_display=shlex.join(command),
        working_directory=str(root),
        runtime=runtime,
        entry_point=entry_point,
        arguments_source=arguments_source,
        steps=steps,
    )


def _project_usages(db: Session, owner_id: int, project_id: int) -> list[ProjectOrchestratorUsage]:
    rows = (
        db.query(Node, Workflow)
        .join(Workflow, Workflow.id == Node.workflow_id)
        .filter(Workflow.owner_id == owner_id)
        .order_by(Workflow.name.asc(), Node.name.asc())
        .all()
    )
    usages: list[ProjectOrchestratorUsage] = []
    for node, workflow in rows:
        if node_type_value(node.type) != "python_project":
            continue
        try:
            configured_project_id = int((node.config or {}).get("project_id"))
        except (TypeError, ValueError):
            continue
        if configured_project_id != int(project_id):
            continue
        latest = (
            db.query(NodeExecution, Execution)
            .join(Execution, Execution.id == NodeExecution.execution_id)
            .filter(
                Execution.workflow_id == workflow.id,
                NodeExecution.node_key == node.node_key,
            )
            .order_by(Execution.id.desc(), NodeExecution.id.desc())
            .first()
        )
        latest_run = _latest_run(latest, workflow, node) if latest else None
        usages.append(
            ProjectOrchestratorUsage(
                workflow_id=workflow.id,
                workflow_name=workflow.name,
                node_key=node.node_key,
                node_name=node.name,
                latest_run=latest_run,
            )
        )
    return usages


def _latest_run(row, workflow: Workflow, node: Node) -> ProjectOrchestratorLatestRun:
    node_run, execution = row
    duration = None
    if node_run.started_at and node_run.finished_at:
        duration = max(0.0, (node_run.finished_at - node_run.started_at).total_seconds())
    return ProjectOrchestratorLatestRun(
        execution_id=execution.id,
        workflow_id=workflow.id,
        workflow_name=workflow.name,
        node_key=node.node_key,
        node_name=node.name,
        status=str(getattr(node_run.status, "value", node_run.status)),
        trigger=execution.trigger,
        started_at=node_run.started_at.isoformat() if node_run.started_at else None,
        finished_at=node_run.finished_at.isoformat() if node_run.finished_at else None,
        duration_seconds=duration,
    )


def _statement_type(value: str) -> Optional[str]:
    match = SQL_START_RE.match(value or "")
    return match.group(1).upper() if match else None


def _table_reads(content: str) -> list[str]:
    """Return physical read targets without presenting CTE aliases as tables."""
    cte_names = {match.strip("`").lower() for match in CTE_NAME_RE.findall(content)}
    return _unique(
        match.strip("`")
        for match in TABLE_READ_RE.findall(content)
        if match.strip("`").lower() not in cte_names
    )


def _joined_string_text(node: ast.JoinedStr) -> str:
    parts: list[str] = []
    for value in node.values:
        if isinstance(value, ast.Constant) and isinstance(value.value, str):
            parts.append(value.value)
        else:
            parts.append("{{dynamic}}")
    return "".join(parts)


def _resolve_sql_reference(root: Path, parent: Path, raw: str) -> Optional[Path]:
    value = Path(raw.strip()).expanduser()
    candidates = [value] if value.is_absolute() else [parent / value, root / value]
    safe_candidates: list[Path] = []
    for candidate in candidates:
        try:
            safe_candidates.append(_assert_within(root, candidate))
        except HTTPException:
            continue
    return next((candidate for candidate in safe_candidates if candidate.exists()), None)


def _assert_within(root: Path, path: Path) -> Path:
    root_resolved = root.resolve()
    path_resolved = path.resolve()
    if path_resolved != root_resolved and root_resolved not in path_resolved.parents:
        raise HTTPException(status_code=400, detail="La ruta queda fuera del proyecto.")
    return path_resolved


def _resolve_relative(root: Path, relative: str) -> Path:
    return _assert_within(root, root / relative)


def _tree_path_hidden(path: Path) -> bool:
    name = path.name.casefold()
    if path.is_dir():
        return name in TREE_IGNORED_DIRS
    return (
        name in TREE_IGNORED_FILES
        or name in TREE_SENSITIVE_NAMES
        or name.startswith(".env.")
        or path.suffix.casefold() in TREE_SENSITIVE_SUFFIXES
    )


def _tree_export_entry_hidden(path: Path) -> bool:
    return path.is_symlink() or _tree_path_hidden(path)


def _safe_archive_name(value: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "_", str(value or "").strip()).strip("._-")


def _tree_language_for_name(name: str) -> Optional[str]:
    normalized = name.casefold()
    if normalized in TREE_TEXT_FILENAMES:
        return "text"
    return TREE_LANGUAGE_BY_SUFFIX.get(Path(name).suffix.casefold())


def _tree_file_language(path: Path) -> Optional[str]:
    language = _tree_language_for_name(path.name)
    if language:
        return language
    try:
        sample = path.read_bytes()[:8192]
        sample.decode("utf-8")
    except (OSError, UnicodeDecodeError):
        return None
    return "text"


def _validate_tree_entry_name(name: str, *, kind: str) -> str:
    normalized = str(name or "").strip()
    if (
        not normalized
        or normalized in {".", ".."}
        or normalized.endswith((".", " "))
        or any(character in normalized for character in ("/", "\\", "\x00"))
    ):
        raise HTTPException(status_code=422, detail="Usa un nombre válido sin rutas ni caracteres reservados.")
    stem = normalized.split(".", 1)[0].casefold()
    lowered = normalized.casefold()
    if stem in TREE_WINDOWS_RESERVED_NAMES:
        raise HTTPException(status_code=422, detail="Ese nombre está reservado por el sistema operativo.")
    if (
        lowered in TREE_IGNORED_DIRS
        or lowered in TREE_IGNORED_FILES
        or lowered in TREE_SENSITIVE_NAMES
        or lowered.startswith(".env.")
        or Path(normalized).suffix.casefold() in TREE_SENSITIVE_SUFFIXES
    ):
        raise HTTPException(status_code=403, detail="Ese recurso no se expone en el Workbench.")
    if kind == "file" and _tree_language_for_name(normalized) is None:
        raise HTTPException(
            status_code=415,
            detail="Usa una extensión de texto compatible, por ejemplo .py, .sql, .json, .yaml o .txt.",
        )
    return normalized


def _tree_entry_path(root: Path, relative_path: str) -> Path:
    raw = Path(str(relative_path or ""))
    if not relative_path or raw.is_absolute() or ".." in raw.parts:
        raise HTTPException(status_code=400, detail="Ruta de proyecto inválida.")
    unresolved = root / raw
    candidate = unresolved
    while candidate != root:
        if candidate.is_symlink():
            raise HTTPException(status_code=403, detail="No se permiten enlaces simbólicos en el Workbench.")
        candidate = candidate.parent
    path = _assert_within(root, unresolved)
    if not path.exists() or not (path.is_file() or path.is_dir()):
        raise HTTPException(status_code=404, detail="No se encontró el recurso del proyecto.")
    if path == root.resolve():
        raise HTTPException(status_code=403, detail="La raíz del proyecto no se puede modificar.")
    for part in path.relative_to(root.resolve()).parts:
        lowered = part.casefold()
        if (
            lowered in TREE_IGNORED_DIRS
            or lowered in TREE_IGNORED_FILES
            or lowered in TREE_SENSITIVE_NAMES
            or lowered.startswith(".env.")
            or Path(part).suffix.casefold() in TREE_SENSITIVE_SUFFIXES
        ):
            raise HTTPException(status_code=403, detail="Ese recurso no se expone en el Workbench.")
    if _tree_path_hidden(path):
        raise HTTPException(status_code=403, detail="Ese recurso no se expone en el Workbench.")
    if path.is_file() and _tree_language_for_name(path.name) is None:
        raise HTTPException(status_code=415, detail="Ese archivo no admite operaciones desde el Workbench.")
    return path


def _tree_directory_path(root: Path, relative_path: str, *, allow_root: bool) -> Path:
    if not str(relative_path or "").strip():
        if allow_root:
            return root.resolve()
        raise HTTPException(status_code=400, detail="Ruta de carpeta inválida.")
    path = _tree_entry_path(root, relative_path)
    if not path.is_dir():
        raise HTTPException(status_code=422, detail="El destino debe ser una carpeta.")
    return path


def _assert_available_tree_target(parent: Path, name: str, *, ignore: Optional[Path] = None) -> Path:
    for sibling in parent.iterdir():
        if ignore is not None and sibling == ignore:
            continue
        if sibling.name.casefold() == name.casefold():
            raise HTTPException(status_code=409, detail=f"Ya existe un recurso llamado '{name}' en esa carpeta.")
    return _assert_within(parent, parent / name)


def _next_tree_copy_path(source: Path) -> Path:
    if source.is_file():
        base = source.stem
        suffix = source.suffix
    else:
        base = source.name
        suffix = ""
    index = 1
    while True:
        marker = "_copy" if index == 1 else f"_copy_{index}"
        candidate = source.parent / f"{base}{marker}{suffix}"
        if not any(item.name.casefold() == candidate.name.casefold() for item in source.parent.iterdir()):
            return candidate
        index += 1


def _assert_tree_has_no_symlinks(directory: Path) -> None:
    for current_root, directory_names, file_names in os.walk(directory, followlinks=False):
        current = Path(current_root)
        for name in (*directory_names, *file_names):
            if (current / name).is_symlink():
                raise HTTPException(
                    status_code=403,
                    detail="La carpeta contiene enlaces simbólicos y no se puede duplicar desde el Workbench.",
                )


def _tree_copy_ignore(directory: str, names: list[str]) -> set[str]:
    current = Path(directory)
    return {
        name
        for name in names
        if _tree_path_hidden(current / name) or (current / name).is_symlink()
    }


def _default_tree_file_content(name: str) -> str:
    suffix = Path(name).suffix.casefold()
    if suffix == ".json":
        return "{}\n"
    return ""


def _tree_mutation_result(
    root: Path,
    path: Path,
    *,
    previous_path: Optional[str] = None,
) -> ProjectOrchestratorTreeMutationRead:
    return ProjectOrchestratorTreeMutationRead(
        path=_relative(root, path),
        name=path.name,
        kind="directory" if path.is_dir() else "file",
        previous_path=previous_path,
    )


def _tree_file_path(root: Path, relative_path: str) -> Path:
    raw = Path(str(relative_path or ""))
    if not relative_path or raw.is_absolute() or ".." in raw.parts:
        raise HTTPException(status_code=400, detail="Ruta de archivo inválida.")
    for part in raw.parts:
        lowered = part.casefold()
        if (
            lowered in TREE_IGNORED_DIRS
            or lowered in TREE_IGNORED_FILES
            or lowered in TREE_SENSITIVE_NAMES
            or lowered.startswith(".env.")
        ):
            raise HTTPException(status_code=403, detail="Ese archivo no se expone en el Workbench.")
    unresolved = root / raw
    candidate = unresolved
    while candidate != root:
        if candidate.is_symlink():
            raise HTTPException(status_code=403, detail="No se permiten enlaces simbólicos en el Workbench.")
        candidate = candidate.parent
    path = _assert_within(root, unresolved)
    if not path.exists() or not path.is_file():
        raise HTTPException(status_code=404, detail="No se encontró el archivo del proyecto.")
    if _tree_path_hidden(path):
        raise HTTPException(status_code=403, detail="Ese archivo no se expone en el Workbench.")
    if path.stat().st_size > MAX_SOURCE_BYTES:
        raise HTTPException(status_code=413, detail="El archivo supera el límite de 5 MB del Workbench.")
    return path


def _flatten_tree_entries(
    entries: Iterable[ProjectOrchestratorTreeEntry],
) -> Iterable[ProjectOrchestratorTreeEntry]:
    for entry in entries:
        yield entry
        yield from _flatten_tree_entries(entry.children)


def _relative(root: Path, path: Path) -> str:
    try:
        return path.resolve().relative_to(root.resolve()).as_posix()
    except ValueError:
        raise HTTPException(status_code=400, detail="La ruta queda fuera del proyecto.")


def _read_text(path: Path) -> str:
    try:
        content = path.read_text(encoding="utf-8")
    except UnicodeDecodeError as exc:
        raise HTTPException(status_code=422, detail=f"{path.name} no está codificado en UTF-8.") from exc
    except OSError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    _assert_size(content)
    return content


def _assert_size(content: str) -> None:
    if len(content.encode("utf-8")) > MAX_SOURCE_BYTES:
        raise HTTPException(status_code=413, detail="El archivo supera el límite de 5 MB del Studio.")


def _assert_revision(current: str, expected: str) -> None:
    if _sha256(current) != expected:
        raise HTTPException(
            status_code=409,
            detail="El archivo cambió fuera del Studio. Actualiza antes de volver a guardar.",
        )


def _sha256(content: str) -> str:
    return hashlib.sha256(content.encode("utf-8")).hexdigest()


def _atomic_write(path: Path, content: str, *, preserve_newlines: bool = False) -> None:
    _assert_size(content)
    path.parent.mkdir(parents=True, exist_ok=True)
    previous_mode = path.stat().st_mode if path.exists() else None
    handle = tempfile.NamedTemporaryFile(
        "w", encoding="utf-8", newline="" if preserve_newlines else None, dir=path.parent, delete=False
    )
    temp_path = Path(handle.name)
    try:
        with handle:
            handle.write(content)
            handle.flush()
            os.fsync(handle.fileno())
        if previous_mode is not None:
            os.chmod(temp_path, previous_mode)
        os.replace(temp_path, path)
    finally:
        temp_path.unlink(missing_ok=True)


def _absolute_offset(source: str, line_number: int, byte_column: int) -> int:
    lines = source.splitlines(keepends=True)
    prefix = sum(len(line) for line in lines[: line_number - 1])
    line = lines[line_number - 1]
    char_column = len(line.encode("utf-8")[:byte_column].decode("utf-8"))
    return prefix + char_column


def _unique(values: Iterable[str]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for value in values:
        if value and value not in seen:
            seen.add(value)
            result.append(value)
    return result
