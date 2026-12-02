"""Deterministic, secret-safe fingerprints for Python project source trees.

The snapshot stores file names, sizes and content hashes, never file contents.
It is intentionally independent from Git so local folders and prepared remote
workspaces receive the same recovery guarantees.
"""
from __future__ import annotations

from datetime import datetime
import hashlib
import json
from pathlib import Path
import stat
from typing import Any

from sqlalchemy.orm import Session

from ..engine.project_environment import resolve_venv
from ..models.node import NodeType, coerce_node_type
from ..models.project import Project


SOURCE_SNAPSHOT_CONTRACT = "dagflow.project_source_snapshot.v1"
PROJECT_SOURCE_SNAPSHOT_XCOM = "project_source_snapshot"

_IGNORED_DIRECTORIES = {
    ".git",
    ".hg",
    ".svn",
    ".venv",
    "venv",
    "__pycache__",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
    ".tox",
    "node_modules",
    ".dagflow",
    "logs",
}
_IGNORED_FILES = {".DS_Store", ".coverage"}
_MAX_FILES = 25_000
_MAX_BYTES = 512 * 1024 * 1024


class ProjectSourceSnapshotError(RuntimeError):
    pass


def _stable_hash(value: Any) -> str:
    payload = json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _file_digest(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        while chunk := stream.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def capture_project_source_snapshot(project: Project, workdir: Path) -> dict[str, Any]:
    """Capture a deterministic metadata snapshot for the exact source used.

    Symlinks are fingerprinted by target and never followed. Runtime
    environments and caches are excluded because they are not project source.
    """
    root = workdir.expanduser().resolve()
    if not root.exists() or not root.is_dir():
        raise ProjectSourceSnapshotError(f"La carpeta del proyecto no existe: {root}")

    try:
        configured_venv, explicit_venv = resolve_venv(root, getattr(project, "venv_path", None))
    except (OSError, RuntimeError) as exc:
        raise ProjectSourceSnapshotError("No se pudo resolver el ambiente virtual configurado del proyecto.") from exc

    rows: list[dict[str, Any]] = []
    total_bytes = 0
    pending = [root]
    while pending:
        directory = pending.pop()
        try:
            entries = sorted(directory.iterdir(), key=lambda item: item.name.casefold())
        except OSError as exc:
            raise ProjectSourceSnapshotError(f"No se pudo leer {directory}: {exc}") from exc
        for path in entries:
            relative = path.relative_to(root).as_posix()
            try:
                mode = path.lstat().st_mode
            except OSError as exc:
                raise ProjectSourceSnapshotError(f"No se pudo inspeccionar {relative}: {exc}") from exc
            if explicit_venv and (stat.S_ISDIR(mode) or stat.S_ISLNK(mode)):
                try:
                    if path.resolve() == configured_venv:
                        continue
                except (OSError, RuntimeError):
                    # Unrelated broken/looping links keep their existing
                    # literal-target fingerprint, without traversing them.
                    pass
            if stat.S_ISDIR(mode):
                generated_metadata = path.name.endswith((".egg-info", ".dist-info"))
                if path.name in _IGNORED_DIRECTORIES or generated_metadata:
                    continue
                try:
                    if (path / "pyvenv.cfg").is_file() or (path / "conda-meta").is_dir():
                        continue
                except OSError as exc:
                    raise ProjectSourceSnapshotError(f"No se pudo inspeccionar {relative}: {exc}") from exc
                pending.append(path)
                continue
            if path.name in _IGNORED_FILES:
                continue
            if stat.S_ISLNK(mode):
                try:
                    target = path.readlink().as_posix()
                except OSError as exc:
                    raise ProjectSourceSnapshotError(f"No se pudo leer el enlace {relative}: {exc}") from exc
                rows.append({"path": relative, "kind": "symlink", "target": target})
            elif stat.S_ISREG(mode):
                size = int(path.stat().st_size)
                total_bytes += size
                if total_bytes > _MAX_BYTES:
                    raise ProjectSourceSnapshotError(
                        "El código del proyecto supera 512 MB; la recuperación exacta queda protegida."
                    )
                rows.append(
                    {
                        "path": relative,
                        "kind": "file",
                        "bytes": size,
                        "executable": bool(mode & stat.S_IXUSR),
                        "sha256": _file_digest(path),
                    }
                )
            else:
                continue
            if len(rows) > _MAX_FILES:
                raise ProjectSourceSnapshotError(
                    "El proyecto supera 25.000 archivos; la recuperación exacta queda protegida."
                )

    rows.sort(key=lambda item: str(item["path"]))
    identity = {
        "contract": SOURCE_SNAPSHOT_CONTRACT,
        "project_id": int(project.id),
        "source": project.source.value if hasattr(project.source, "value") else str(project.source),
        "entry_point": project.entry_point,
        "run_as_module": bool(project.run_as_module),
        "files": rows,
    }
    return {
        "contract": SOURCE_SNAPSHOT_CONTRACT,
        "project_id": int(project.id),
        "source": identity["source"],
        "entry_point": project.entry_point,
        "run_as_module": bool(project.run_as_module),
        "fingerprint": _stable_hash(identity),
        "file_count": len(rows),
        "total_bytes": total_bytes,
        "captured_at": datetime.utcnow().replace(microsecond=0).isoformat() + "Z",
    }


def capture_workflow_project_snapshots(db: Session, nodes: list[Any]) -> dict[str, dict[str, Any]]:
    """Best-effort snapshot of every Python Project before dispatch.

    A missing snapshot never prevents a normal execution. It does, however,
    keep exact recovery unavailable instead of pretending reproducibility.
    """
    from ..engine.source_manager import get_project_source_status

    result: dict[str, dict[str, Any]] = {}
    by_project: dict[int, dict[str, Any]] = {}
    for node in nodes:
        if coerce_node_type(getattr(node, "type", None)) != NodeType.PYTHON_PROJECT:
            continue
        config = dict(getattr(node, "config", None) or {})
        try:
            project_id = int(config.get("project_id"))
        except (TypeError, ValueError):
            continue
        snapshot = by_project.get(project_id)
        if snapshot is None:
            project = db.get(Project, project_id)
            if project is None:
                continue
            status = get_project_source_status(project)
            path = status.get("path") if status.get("prepared") else None
            if not path:
                continue
            try:
                snapshot = capture_project_source_snapshot(project, Path(str(path)))
            except ProjectSourceSnapshotError:
                continue
            by_project[project_id] = snapshot
        result[str(getattr(node, "node_key", ""))] = snapshot
    return {key: value for key, value in result.items() if key}
