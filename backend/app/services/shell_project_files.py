"""Export configured batch files and restore them within the import transaction."""
from __future__ import annotations

from contextlib import contextmanager
from pathlib import Path
import shutil
import tempfile
from typing import Any, Iterable, Iterator, Mapping

from dagflow.shell_runtime import batch_file_names

from ..config import settings
from ..models.node import node_type_value
from ..schemas.workflow_io import WorkflowImport
from .runtime_security import RuntimeSecurityError
from .shell_execution import batch_paths
from .workflow_projects import MAX_SOURCE_BYTES, MAX_SOURCE_FILES, source_path


def batch_configs(nodes: Iterable[Any]) -> Iterator[dict[str, Any]]:
    for node in nodes:
        kind = node.get("type") if isinstance(node, dict) else node.type
        config = node.get("config") if isinstance(node, dict) else node.config
        if not isinstance(config, dict):
            continue
        if node_type_value(kind) == "shell_command" and config.get("shell_mode") == "batch":
            yield config
        elif node_type_value(kind) == "super_node":
            children = config.get("internal_nodes")
            if isinstance(children, list):
                yield from batch_configs(child for child in children if isinstance(child, dict))


def export_batch_files(
    nodes: Iterable[Any], source_files: dict[str, bytes], *, owner_id: int | None,
) -> None:
    directories: dict[Path, str] = {}
    by_path: dict[Path, str] = {}
    total = 0
    used_names: set[str] = set()
    for config in batch_configs(nodes):
        refs: list[str] = []
        try:
            paths = batch_paths(config, owner_id=owner_id)
        except RuntimeSecurityError as exc:
            raise ValueError(str(exc)) from exc
        for path in paths:
            relative = by_path.get(path)
            if relative is None:
                folder = directories.setdefault(path.parent, f"batch_{len(directories) + 1:04d}")
                relative = f"shell/{folder}/{path.name}"
                _portable_batch_path(relative)
                if relative.casefold() in used_names:
                    raise ValueError(f"Hay archivos .bat con nombres incompatibles en Windows: {path.name}.")
                used_names.add(relative.casefold())
                if len(by_path) >= MAX_SOURCE_FILES or path.stat().st_size > MAX_SOURCE_BYTES - total:
                    raise ValueError("Los archivos .bat superan el tamaño permitido para un Proyecto Dagflow.")
                with path.open("rb") as handle:
                    content = handle.read(MAX_SOURCE_BYTES - total + 1)
                total += len(content)
                if total > MAX_SOURCE_BYTES:
                    raise ValueError("Los archivos .bat superan el tamaño permitido para un Proyecto Dagflow.")
                source_files[relative] = content
                by_path[path] = relative
            refs.append(relative)
        config["batch_files"] = refs


def _portable_batch_path(value: str) -> Path:
    if "\\" in value or any(ord(character) < 32 for character in value):
        raise ValueError("Ruta de archivo .bat inválida en el Proyecto Dagflow.")
    path = source_path(value)
    if (len(path.parts) != 3 or path.parts[0] != "shell" or not path.parts[1].startswith("batch_")
            or not path.parts[1][len("batch_"):].isdigit() or path.suffix.casefold() != ".bat"
            or path.as_posix() != value):
        raise ValueError(f"El archivo .bat debe estar incluido en el Proyecto Dagflow: {value}")
    return path


def imported_batch_files(nodes: Iterable[Any], files: Mapping[str, str | bytes]) -> dict[str, bytes]:
    included: dict[str, bytes] = {}
    used_names: set[str] = set()
    total = 0
    for config in batch_configs(nodes):
        for name in batch_file_names(config):
            _portable_batch_path(name)
            if name in included:
                continue
            if name not in files or name.casefold() in used_names:
                raise ValueError(f"Falta el archivo .bat o hay un nombre duplicado en el proyecto: {name}")
            raw = files[name]
            content = raw if isinstance(raw, bytes) else raw.encode("utf-8")
            total += len(content)
            if total > MAX_SOURCE_BYTES or len(included) >= MAX_SOURCE_FILES:
                raise ValueError("Los archivos .bat superan el tamaño permitido para un Proyecto Dagflow.")
            included[name] = content
            used_names.add(name.casefold())
    return included


@contextmanager
def restore_batch_files(payload: WorkflowImport, owner_id: int) -> Iterator[WorkflowImport]:
    if not payload._batch_file_contents:
        yield payload
        return
    root = settings.workspaces_dir / "imported_batch_files" / str(owner_id)
    root.mkdir(parents=True, exist_ok=True)
    target = Path(tempfile.mkdtemp(prefix="workflow_", dir=root))
    try:
        restored = payload.model_copy(deep=True)
        for name, content in payload._batch_file_contents.items():
            path = target / _portable_batch_path(name)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content)
        nodes = [*restored.nodes]
        for version in restored.versions:
            nodes.extend(version.graph_snapshot.get("nodes") or [])
        for config in batch_configs(nodes):
            config["batch_files"] = [str((target / _portable_batch_path(name)).resolve())
                                     for name in batch_file_names(config)]
        yield restored
    except BaseException:
        shutil.rmtree(target, ignore_errors=True)
        raise
