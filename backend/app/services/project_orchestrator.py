from __future__ import annotations

import ast
import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable, Optional

from fastapi import HTTPException

from ..engine import source_manager
from ..models.project import Project
from ..schemas.project_orchestrator import (
    ProjectOrchestratorArgument,
    ProjectOrchestratorParameter,
    ProjectOrchestratorRead,
    ProjectOrchestratorStep,
    ProjectOrchestratorTask,
    ProjectOrchestratorUpdate,
)


IGNORED_DIRS = {".git", ".venv", "venv", "__pycache__", ".mypy_cache", ".pytest_cache"}
IDENTIFIER_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
STEP_CALL_LINE_RE = re.compile(
    r"^\s*(?:#\s*)?([A-Za-z_][A-Za-z0-9_\.]*)\s*\("
)


@dataclass
class ProjectLayout:
    root: Path
    package_name: Optional[str]
    package_path: Optional[Path]
    config_path: Optional[Path]
    execution_path: Optional[Path]
    warnings: list[str]


@dataclass
class ExecutionInfo:
    steps: list[str]
    declared_steps: list[str]
    steps_declared: bool
    imports: dict[str, str]
    arguments: list[ProjectOrchestratorArgument]
    steps_range: Optional[tuple[int, int]]
    import_lines: dict[str, tuple[int, int]]
    last_import_line: int
    main_line: Optional[int]


@dataclass
class NodeExecutionPlan:
    execution_path: Path
    package_name: Optional[str]
    steps: list[ProjectOrchestratorStep]
    source: str


def read_orchestrator_overview(project: Project, source_status: dict[str, object]) -> dict[str, bool | int]:
    layout = _resolve_layout(project, source_status=source_status)
    if not layout.execution_path:
        return {"available": False, "step_count": 0}
    config, _ = _load_config(layout.config_path) if layout.config_path else ({}, [])
    execution, _ = _parse_execution(layout.execution_path)
    classes = _discover_step_classes(layout.package_path, layout.execution_path)
    steps = _ordered_step_names(config, execution, classes)
    return {"available": bool(layout.package_path and (steps or config)), "step_count": len(steps)}


def read_orchestrator(project: Project) -> ProjectOrchestratorRead:
    try:
        layout = _resolve_layout(project)
    except HTTPException as exc:
        detail = str(exc.detail)
        root = project.local_path or (str(source_manager._project_workdir(project)) if project.id else None)
        return ProjectOrchestratorRead(
            available=False,
            project_id=project.id,
            project_name=project.name,
            project_root=root,
            package_name=None,
            package_path=None,
            config_path=None,
            execution_path=None,
            warnings=[detail],
        )
    if not layout.execution_path:
        return ProjectOrchestratorRead(
            available=False,
            project_id=project.id,
            project_name=project.name,
            project_root=str(layout.root),
            package_name=layout.package_name,
            package_path=str(layout.package_path) if layout.package_path else None,
            config_path=str(layout.config_path) if layout.config_path else None,
            execution_path=str(layout.execution_path) if layout.execution_path else None,
            warnings=layout.warnings,
        )

    config, config_warnings = _load_config(layout.config_path) if layout.config_path else ({}, [])
    execution, execution_warnings = _parse_execution(layout.execution_path)
    warnings = [*layout.warnings, *config_warnings, *execution_warnings]
    steps = _build_steps(config, execution, layout.package_path, layout.execution_path)
    available = bool(layout.package_path and (steps or config))
    return ProjectOrchestratorRead(
        available=available,
        project_id=project.id,
        project_name=project.name,
        project_root=str(layout.root),
        package_name=layout.package_name,
        package_path=str(layout.package_path) if layout.package_path else None,
        config_path=str(layout.config_path),
        execution_path=str(layout.execution_path),
        steps=steps,
        global_parameters=_global_parameters(config),
        arguments=execution.arguments,
        warnings=warnings,
    )


def update_orchestrator(
    project: Project,
    payload: ProjectOrchestratorUpdate,
) -> ProjectOrchestratorRead:
    layout = _resolve_layout(project)
    if not layout.execution_path or not layout.package_path:
        raise HTTPException(
            status_code=404,
            detail="No se encontró ejecucion.py dentro del proyecto.",
        )

    steps = _validated_steps(payload.steps)
    config_path = layout.config_path or layout.package_path / "static" / "config.json"
    config_path.parent.mkdir(parents=True, exist_ok=True)
    config, _ = _load_config(config_path) if config_path.exists() else ({}, [])
    _write_config(config_path, config, payload.global_parameters, steps)
    _ensure_step_files(layout.package_path, steps)
    _write_execution(layout.execution_path, layout.package_name or payload.package_name, steps)
    return read_orchestrator(project)


def build_node_execution_plan(
    project: Project,
    root: Path,
    snapshots: Any,
) -> NodeExecutionPlan:
    """Render a node-specific steps list without modifying the shared project."""
    layout = _resolve_layout_for_root(project, root)
    if not layout.execution_path:
        raise RuntimeError("No se encontró ejecucion.py para aplicar el plan independiente del nodo.")
    config, _ = _load_config(layout.config_path) if layout.config_path else ({}, [])
    execution, warnings = _parse_execution(layout.execution_path)
    if warnings:
        raise RuntimeError(warnings[0])
    project_steps = _build_steps(config, execution, layout.package_path, layout.execution_path)
    steps = reconcile_node_steps(project_steps, snapshots)
    return NodeExecutionPlan(
        execution_path=layout.execution_path,
        package_name=layout.package_name,
        steps=steps,
        source=_render_execution_steps(layout.execution_path, steps),
    )


def resolve_project_execution_module(project: Project, root: Path) -> Optional[str]:
    """Return the importable module that owns the project's ejecucion.py."""
    layout = _resolve_layout_for_root(project, root)
    if not layout.execution_path or not layout.package_name:
        return None
    return f"{layout.package_name}.{layout.execution_path.stem}"


def infer_execution_module(entry_point: Optional[str], execution_module: Optional[str]) -> Optional[str]:
    """Accept either ``package`` or ``package.ejecucion`` for an orchestrated project."""
    configured = str(entry_point or "").strip()
    resolved = str(execution_module or "").strip()
    if not configured or not resolved:
        return None
    package_name, separator, _ = resolved.rpartition(".")
    if not separator or not package_name:
        return None
    return resolved if configured in {package_name, resolved} else None


def reconcile_node_steps(
    project_steps: list[ProjectOrchestratorStep],
    snapshots: Any,
) -> list[ProjectOrchestratorStep]:
    """Keep a node's saved plan and append newly discovered project steps."""
    ordered_project_steps = sorted(project_steps, key=lambda step: step.order)
    project_by_key = {_step_key(step.name): step for step in ordered_project_steps}
    parsed: list[tuple[int, int, str, bool]] = []
    seen: set[str] = set()
    if isinstance(snapshots, list):
        for source_index, item in enumerate(snapshots):
            if not isinstance(item, dict):
                continue
            name = str(item.get("name") or "").strip()
            key = _step_key(name)
            if not name or not key or key in seen or key not in project_by_key:
                continue
            seen.add(key)
            raw_order = item.get("order")
            order = raw_order if isinstance(raw_order, int) and not isinstance(raw_order, bool) and raw_order >= 0 else source_index
            project_step = project_by_key[key]
            enabled = item.get("enabled") if isinstance(item.get("enabled"), bool) else project_step.enabled
            parsed.append((order, source_index, key, enabled))

    reconciled: list[ProjectOrchestratorStep] = []
    for _, _, key, enabled in sorted(parsed):
        project_step = project_by_key[key]
        reconciled.append(project_step.model_copy(update={"enabled": enabled, "order": len(reconciled)}))
    for project_step in ordered_project_steps:
        if _step_key(project_step.name) in seen:
            continue
        reconciled.append(project_step.model_copy(update={"order": len(reconciled)}))
    return reconciled


def _resolve_layout(project: Project, *, source_status: dict[str, object] | None = None) -> ProjectLayout:
    warnings: list[str] = []
    status = source_status if source_status is not None else source_manager.get_project_source_status(project)
    if not status.get("prepared"):
        detail = status.get("error") or (
            "El repositorio Azure DevOps aún no está clonado. "
            "Usa el botón 'Clonar repo' en Proyectos antes de abrir el orquestador."
        )
        raise HTTPException(status_code=400, detail=str(detail))
    root = Path(str(status["path"]))

    return _resolve_layout_for_root(project, root, warnings)


def _resolve_layout_for_root(
    project: Project,
    root: Path,
    warnings: Optional[list[str]] = None,
) -> ProjectLayout:
    warnings = list(warnings or [])

    config_path = _find_config_path(root, project.entry_point)
    if not config_path:
        warnings.append("No se encontró static/config.json dentro del proyecto.")

    execution_path = _find_execution_path(root, project.entry_point, config_path)
    if not execution_path:
        warnings.append("No se encontró ejecucion.py dentro del proyecto.")

    package_path = _infer_package_path(root, config_path, execution_path)
    package_name = _infer_package_name(root, package_path, project.entry_point, execution_path)
    if not package_path:
        warnings.append("No se pudo inferir el paquete Python del orquestador.")
    if not package_name:
        warnings.append("No se pudo inferir el nombre importable del paquete.")

    return ProjectLayout(
        root=root,
        package_name=package_name,
        package_path=package_path,
        config_path=config_path,
        execution_path=execution_path,
        warnings=warnings,
    )


def _find_config_path(root: Path, entry_point: Optional[str]) -> Optional[Path]:
    for candidate in _entry_point_candidates(root, entry_point):
        config = candidate / "static" / "config.json"
        if config.exists():
            return config

    for candidate in _safe_rglob(root, "config.json"):
        if candidate.parent.name == "static":
            return candidate
    return None


def _find_execution_path(
    root: Path,
    entry_point: Optional[str],
    config_path: Optional[Path],
) -> Optional[Path]:
    execution_names = ("ejecucion.py", "ejecución.py")
    if entry_point:
        module_path = Path(*entry_point.split("."))
        for base in (root / "src", root):
            py = base / f"{module_path}.py"
            if py.exists():
                return py
            for execution_name in execution_names:
                package_exec = base / module_path / execution_name
                if package_exec.exists():
                    return package_exec

    if config_path:
        package_dir = config_path.parent.parent
        for execution_name in execution_names:
            py = package_dir / execution_name
            if py.exists():
                return py

    for execution_name in execution_names:
        for candidate in _safe_rglob(root, execution_name):
            return candidate
    return None


def _entry_point_candidates(root: Path, entry_point: Optional[str]) -> Iterable[Path]:
    if not entry_point:
        return []
    parts = [part for part in entry_point.split(".") if part]
    candidates: list[Path] = []
    for length in range(len(parts), 0, -1):
        module_path = Path(*parts[:length])
        candidates.extend([root / "src" / module_path, root / module_path])
    return candidates


def _safe_rglob(root: Path, pattern: str) -> Iterable[Path]:
    for candidate in root.rglob(pattern):
        if any(part in IGNORED_DIRS for part in candidate.parts):
            continue
        yield candidate


def _infer_package_path(
    root: Path,
    config_path: Optional[Path],
    execution_path: Optional[Path],
) -> Optional[Path]:
    if config_path:
        return config_path.parent.parent
    if execution_path:
        return execution_path.parent
    for candidate in root.glob("src/*"):
        if candidate.is_dir() and (candidate / "__init__.py").exists():
            return candidate
    return None


def _infer_package_name(
    root: Path,
    package_path: Optional[Path],
    entry_point: Optional[str],
    execution_path: Optional[Path],
) -> Optional[str]:
    if entry_point:
        parts = [part for part in entry_point.split(".") if part and IDENTIFIER_RE.match(part)]
        if parts:
            if execution_path and execution_path.stem == parts[-1]:
                return ".".join(parts[:-1]) or None
            return ".".join(parts)
    if not package_path:
        return None
    try:
        rel = package_path.relative_to(root / "src")
        return ".".join(rel.parts)
    except ValueError:
        pass
    try:
        rel = package_path.relative_to(root)
        return ".".join(rel.parts)
    except ValueError:
        return package_path.name


def _load_config(path: Path) -> tuple[dict[str, Any], list[str]]:
    try:
        return json.loads(path.read_text(encoding="utf-8")), []
    except json.JSONDecodeError as exc:
        return {}, [f"config.json no es JSON válido: línea {exc.lineno}, columna {exc.colno}."]
    except OSError as exc:
        return {}, [f"No se pudo leer config.json: {exc}."]


def _parse_execution(path: Path) -> tuple[ExecutionInfo, list[str]]:
    try:
        source = path.read_text(encoding="utf-8")
        tree = ast.parse(source)
    except SyntaxError as exc:
        return _empty_execution_info(), [f"ejecucion.py no se pudo parsear: línea {exc.lineno}."]
    except OSError as exc:
        return _empty_execution_info(), [f"No se pudo leer ejecucion.py: {exc}."]

    steps: list[str] = []
    steps_declared = False
    imports: dict[str, str] = {}
    import_lines: dict[str, tuple[int, int]] = {}
    arguments: list[ProjectOrchestratorArgument] = []
    steps_range: Optional[tuple[int, int]] = None
    last_import_line = 0
    main_line: Optional[int] = None

    for node in ast.walk(tree):
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            last_import_line = max(last_import_line, getattr(node, "end_lineno", node.lineno))
        if isinstance(node, ast.ImportFrom) and node.module:
            for alias in node.names:
                imported = alias.asname or alias.name
                if IDENTIFIER_RE.match(imported):
                    imports[imported] = node.module
                    import_lines[imported] = (node.lineno, getattr(node, "end_lineno", node.lineno))
        if isinstance(node, ast.Assign) and any(
            isinstance(target, ast.Name) and target.id == "steps"
            for target in node.targets
        ):
            steps_declared = True
            steps_range = (node.lineno, getattr(node, "end_lineno", node.lineno))
            if isinstance(node.value, (ast.List, ast.Tuple)):
                steps = [_call_name(element) for element in node.value.elts]
                steps = [step for step in steps if step]
        if isinstance(node, ast.FunctionDef) and node.name == "main":
            main_line = node.lineno if main_line is None else min(main_line, node.lineno)
        if isinstance(node, ast.Call) and _is_add_argument_call(node):
            arguments.append(_argument_from_call(node))

    return (
        ExecutionInfo(
            steps=steps,
            declared_steps=_declared_steps_from_source(source, steps_range, steps),
            steps_declared=steps_declared,
            imports=imports,
            arguments=arguments,
            steps_range=steps_range,
            import_lines=import_lines,
            last_import_line=last_import_line,
            main_line=main_line,
        ),
        [],
    )


def _empty_execution_info() -> ExecutionInfo:
    return ExecutionInfo(
        steps=[],
        declared_steps=[],
        steps_declared=False,
        imports={},
        arguments=[],
        steps_range=None,
        import_lines={},
        last_import_line=0,
        main_line=None,
    )


def _declared_steps_from_source(
    source: str,
    steps_range: Optional[tuple[int, int]],
    active_steps: list[str],
) -> list[str]:
    """Recover active and commented calls from the managed ``steps`` list."""
    if not steps_range:
        return list(active_steps)
    start, end = steps_range
    declared: list[str] = []
    for line in source.splitlines()[start - 1:end]:
        match = STEP_CALL_LINE_RE.match(line)
        if match:
            declared.append(match.group(1).rsplit(".", 1)[-1])
    return _unique_steps([*declared, *active_steps])


def _call_name(node: ast.AST) -> Optional[str]:
    if isinstance(node, ast.Call):
        name = _name_of(node.func)
        return name.rsplit(".", 1)[-1] if name else None
    return None


def _is_add_argument_call(node: ast.Call) -> bool:
    return isinstance(node.func, ast.Attribute) and node.func.attr == "add_argument"


def _argument_from_call(node: ast.Call) -> ProjectOrchestratorArgument:
    flags = [arg.value for arg in node.args if isinstance(arg, ast.Constant) and isinstance(arg.value, str)]
    kwargs = {kw.arg: kw.value for kw in node.keywords if kw.arg}
    dest = _literal(kwargs.get("dest"))
    if not dest:
        long_flag = next((flag for flag in flags if flag.startswith("--")), None)
        dest = (long_flag or (flags[-1] if flags else "arg")).lstrip("-").replace("-", "_")
    arg_type = _name_of(kwargs.get("type"))
    return ProjectOrchestratorArgument(
        flags=flags,
        dest=str(dest),
        type=arg_type,
        default=_literal(kwargs.get("default")),
        help=_literal(kwargs.get("help")),
    )


def _literal(node: Optional[ast.AST]) -> Any:
    if node is None:
        return None
    try:
        return ast.literal_eval(node)
    except Exception:
        return _name_of(node)


def _name_of(node: Optional[ast.AST]) -> Optional[str]:
    if node is None:
        return None
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        prefix = _name_of(node.value)
        return f"{prefix}.{node.attr}" if prefix else node.attr
    return None


def _ordered_step_names(config: dict[str, Any], execution: ExecutionInfo, classes: dict[str, Path]) -> list[str]:
    sections = [name for name, value in config.items() if name != "global" and isinstance(value, dict)]
    return _unique_steps([*execution.declared_steps, *sections, *classes])


def _build_steps(
    config: dict[str, Any],
    execution: ExecutionInfo,
    package_path: Optional[Path],
    execution_path: Optional[Path],
) -> list[ProjectOrchestratorStep]:
    class_steps = _discover_step_classes(package_path, execution_path)
    ordered = _ordered_step_names(config, execution, class_steps)
    enabled_keys = {_step_key(name) for name in execution.steps}
    steps: list[ProjectOrchestratorStep] = []
    for index, name in enumerate(ordered):
        section = _config_section_for_step(config, name)
        module_path = _module_path_for_step(name, package_path, execution.imports, class_steps)
        source_enabled = (
            _step_key(name) in enabled_keys
            if execution.steps_declared
            else True
        )
        steps.append(
            ProjectOrchestratorStep(
                name=name,
                enabled=source_enabled,
                source_enabled=source_enabled,
                order=index,
                parameters=_parameters_from_mapping(section.get("parametros")),
                tasks=_tasks_from_config(section.get("tareas")),
                module_path=str(module_path) if module_path else None,
                file_exists=bool(module_path and module_path.exists()),
            )
        )
    return steps


def _module_path_for_step(
    name: str,
    package_path: Optional[Path],
    imports: dict[str, str],
    class_steps: dict[str, Path],
) -> Optional[Path]:
    class_path = _lookup_by_step_key(class_steps, name)
    if class_path:
        return class_path
    if not package_path:
        return None
    module_name = _lookup_by_step_key(imports, name)
    module_leaf = module_name.rsplit(".", 1)[-1] if module_name else name
    return package_path / f"{module_leaf}.py"


def _discover_step_classes(
    package_path: Optional[Path],
    execution_path: Optional[Path],
) -> dict[str, Path]:
    if not package_path or not package_path.exists():
        return {}
    discovered: dict[str, Path] = {}
    for path in sorted(package_path.rglob("*.py")):
        if any(part in IGNORED_DIRS for part in path.parts):
            continue
        if path.name in {"__init__.py", execution_path.name if execution_path else ""}:
            continue
        try:
            tree = ast.parse(path.read_text(encoding="utf-8"))
        except (OSError, SyntaxError, UnicodeDecodeError):
            continue
        for node in tree.body:
            if isinstance(node, ast.ClassDef) and any(_inherits_step(base) for base in node.bases):
                discovered[node.name] = path
    return discovered


def _config_section_for_step(config: dict[str, Any], name: str) -> dict[str, Any]:
    section = _lookup_by_step_key(
        {key: value for key, value in config.items() if isinstance(value, dict)},
        name,
    )
    return section if isinstance(section, dict) else {}


def _lookup_by_step_key(mapping: dict[str, Any], name: str) -> Any:
    if name in mapping:
        return mapping[name]
    key = _step_key(name)
    for candidate, value in mapping.items():
        if _step_key(candidate) == key:
            return value
    return None


def _unique_steps(values: Iterable[str]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for value in values:
        if not value:
            continue
        key = _step_key(value)
        if key in seen:
            continue
        seen.add(key)
        result.append(value)
    return result


def _step_key(value: str) -> str:
    normalized = re.sub(r"(?<!^)(?=[A-Z])", "_", value).lower()
    normalized = normalized.replace("-", "_")
    normalized = re.sub(r"[^a-z0-9_]+", "_", normalized).strip("_")
    return re.sub(r"(_?step)$", "", normalized)


def _inherits_step(base: ast.AST) -> bool:
    name = _name_of(base)
    return bool(name and name.split(".")[-1].lower() == "step")


def _global_parameters(config: dict[str, Any]) -> list[ProjectOrchestratorParameter]:
    raw = config.get("global")
    if not isinstance(raw, dict):
        return []
    if isinstance(raw.get("parametros"), dict):
        return _parameters_from_mapping(raw.get("parametros"))
    return _parameters_from_mapping(raw)


def _parameters_from_mapping(raw: Any) -> list[ProjectOrchestratorParameter]:
    if not isinstance(raw, dict):
        return []
    return [
        ProjectOrchestratorParameter(key=str(key), value=value)
        for key, value in raw.items()
    ]


def _tasks_from_config(raw: Any) -> list[ProjectOrchestratorTask]:
    if not isinstance(raw, list):
        return []
    tasks: list[ProjectOrchestratorTask] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        name = str(item.get("nombre") or item.get("name") or "").strip()
        if not name:
            continue
        tasks.append(
            ProjectOrchestratorTask(
                name=name,
                kwargs=item.get("kwargs", []),
            )
        )
    return tasks


def _validated_steps(steps: list[ProjectOrchestratorStep]) -> list[ProjectOrchestratorStep]:
    seen: set[str] = set()
    validated: list[ProjectOrchestratorStep] = []
    for index, step in enumerate(sorted(steps, key=lambda s: s.order)):
        name = step.name.strip()
        if not IDENTIFIER_RE.match(name):
            raise HTTPException(status_code=400, detail=f"Nombre de paso inválido: {name!r}.")
        if name in seen:
            raise HTTPException(status_code=400, detail=f"Paso duplicado: {name}.")
        seen.add(name)
        step.name = name
        step.order = index
        validated.append(step)
    return validated


def _write_config(
    path: Path,
    original: dict[str, Any],
    global_parameters: list[ProjectOrchestratorParameter],
    steps: list[ProjectOrchestratorStep],
) -> None:
    step_names = {step.name for step in steps}
    next_config: dict[str, Any] = {}
    if "global" in original or global_parameters:
        next_config["global"] = _mapping_from_parameters(global_parameters)

    for step in steps:
        current = original.get(step.name) if isinstance(original.get(step.name), dict) else {}
        section = {k: v for k, v in current.items() if k not in {"parametros", "tareas", "enabled"}}
        section["parametros"] = _mapping_from_parameters(step.parameters)
        section["tareas"] = [
            {"nombre": task.name.strip(), "kwargs": task.kwargs}
            for task in step.tasks
            if task.name.strip()
        ]
        next_config[step.name] = section

    for key, value in original.items():
        if key == "global" or key in step_names:
            continue
        next_config[key] = value

    path.write_text(
        json.dumps(next_config, ensure_ascii=False, indent=4) + "\n",
        encoding="utf-8",
    )


def _mapping_from_parameters(parameters: list[ProjectOrchestratorParameter]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for parameter in parameters:
        key = parameter.key.strip()
        if key:
            result[key] = parameter.value
    return result


def _ensure_step_files(package_path: Path, steps: list[ProjectOrchestratorStep]) -> None:
    for step in steps:
        target = package_path / f"{step.name}.py"
        if target.exists() or not step.create_file:
            continue
        target.write_text(
            '"""Dagflow-managed orchestration step."""\n\n\n'
            f"def {step.name}(**kw):\n"
            f"    \"\"\"Implement the {step.name} step.\"\"\"\n"
            "    return None\n",
            encoding="utf-8",
        )


def _write_execution(
    path: Path,
    package_name: Optional[str],
    steps: list[ProjectOrchestratorStep],
) -> None:
    if not package_name:
        raise HTTPException(status_code=400, detail="No se pudo inferir el paquete importable.")
    info, warnings = _parse_execution(path)
    if warnings:
        raise HTTPException(status_code=400, detail=warnings[0])

    managed_names = set(info.declared_steps) | {step.name for step in steps}
    lines = path.read_text(encoding="utf-8").splitlines(keepends=True)
    remove_ranges = [
        line_range
        for name, line_range in info.import_lines.items()
        if name in managed_names
    ]
    lines = _remove_line_ranges(lines, remove_ranges)

    import_block = [
        _import_line_for_step(package_name, step, info)
        for step in steps
    ]
    insert_at = _line_index_after_imports(lines)
    lines[insert_at:insert_at] = import_block

    source_after_imports = "".join(lines)
    reparsed = ast.parse(source_after_imports)
    new_info, _ = _parse_execution_from_tree(reparsed)
    lines = source_after_imports.splitlines(keepends=True)
    steps_block = _steps_block(steps)
    if new_info.steps_range:
        start, end = new_info.steps_range
        lines[start - 1:end] = steps_block
    else:
        insert_at = (new_info.main_line - 1) if new_info.main_line else len(lines)
        if insert_at > 0 and lines[insert_at - 1].strip():
            steps_block = ["\n", *steps_block]
        lines[insert_at:insert_at] = steps_block

    path.write_text("".join(lines), encoding="utf-8")


def _render_execution_steps(
    path: Path,
    steps: list[ProjectOrchestratorStep],
) -> str:
    """Replace only ``steps`` in memory, preserving imports and every other line."""
    info, warnings = _parse_execution(path)
    if warnings:
        raise RuntimeError(warnings[0])
    lines = path.read_text(encoding="utf-8").splitlines(keepends=True)
    steps_block = _steps_block(steps)
    if info.steps_range:
        start, end = info.steps_range
        lines[start - 1:end] = steps_block
    else:
        insert_at = (info.main_line - 1) if info.main_line else len(lines)
        if insert_at > 0 and lines[insert_at - 1].strip():
            steps_block = ["\n", *steps_block]
        lines[insert_at:insert_at] = steps_block
    return "".join(lines)


def _parse_execution_from_tree(tree: ast.Module) -> tuple[ExecutionInfo, list[str]]:
    steps: list[str] = []
    steps_declared = False
    steps_range: Optional[tuple[int, int]] = None
    last_import_line = 0
    main_line: Optional[int] = None
    import_lines: dict[str, tuple[int, int]] = {}
    imports: dict[str, str] = {}
    arguments: list[ProjectOrchestratorArgument] = []
    for node in ast.walk(tree):
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            last_import_line = max(last_import_line, getattr(node, "end_lineno", node.lineno))
        if isinstance(node, ast.ImportFrom) and node.module:
            for alias in node.names:
                imported = alias.asname or alias.name
                if IDENTIFIER_RE.match(imported):
                    imports[imported] = node.module
                    import_lines[imported] = (node.lineno, getattr(node, "end_lineno", node.lineno))
        if isinstance(node, ast.Assign) and any(
            isinstance(target, ast.Name) and target.id == "steps"
            for target in node.targets
        ):
            steps_declared = True
            steps_range = (node.lineno, getattr(node, "end_lineno", node.lineno))
            if isinstance(node.value, (ast.List, ast.Tuple)):
                steps = [_call_name(element) for element in node.value.elts]
                steps = [step for step in steps if step]
        if isinstance(node, ast.FunctionDef) and node.name == "main":
            main_line = node.lineno if main_line is None else min(main_line, node.lineno)
        if isinstance(node, ast.Call) and _is_add_argument_call(node):
            arguments.append(_argument_from_call(node))
    return (
        ExecutionInfo(
            steps=steps,
            declared_steps=list(steps),
            steps_declared=steps_declared,
            imports=imports,
            arguments=arguments,
            steps_range=steps_range,
            import_lines=import_lines,
            last_import_line=last_import_line,
            main_line=main_line,
        ),
        [],
    )


def _import_line_for_step(
    package_name: str,
    step: ProjectOrchestratorStep,
    info: ExecutionInfo,
) -> str:
    module = info.imports.get(step.name)
    if not module:
        module_leaf = Path(step.module_path).stem if step.module_path else step.name
        module = f"{package_name}.{module_leaf}"
    return f"from {module} import {step.name}\n"


def _remove_line_ranges(
    lines: list[str],
    ranges: list[tuple[int, int]],
) -> list[str]:
    if not ranges:
        return lines
    remove: set[int] = set()
    for start, end in ranges:
        remove.update(range(start - 1, end))
    return [line for index, line in enumerate(lines) if index not in remove]


def _line_index_after_imports(lines: list[str]) -> int:
    try:
        tree = ast.parse("".join(lines))
    except SyntaxError:
        return 0
    last = 0
    for node in tree.body:
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            last = getattr(node, "end_lineno", node.lineno)
            continue
        if isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant) and isinstance(node.value.value, str):
            continue
        break
    return last


def _steps_block(steps: list[ProjectOrchestratorStep]) -> list[str]:
    if not steps:
        return ["steps = []\n"]
    lines = ["steps = [\n"]
    last_enabled_index = max(
        (index for index, step in enumerate(steps) if step.enabled),
        default=-1,
    )
    for index, step in enumerate(steps):
        prefix = "    " if step.enabled else "    # "
        suffix = "," if step.enabled and index < last_enabled_index else ""
        lines.append(f"{prefix}{step.name}(**kw){suffix}\n")
    lines.append("]\n")
    return lines


def _unique(values: Iterable[str]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for value in values:
        if not value or value in seen:
            continue
        seen.add(value)
        result.append(value)
    return result
