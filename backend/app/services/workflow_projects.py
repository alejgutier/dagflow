"""Carry Python Project definitions and source between Dagflow installations."""
from __future__ import annotations

import base64
import binascii
from contextlib import contextmanager
from copy import deepcopy
import hashlib
from pathlib import Path, PurePosixPath, PureWindowsPath
import shutil
import stat
import tempfile
from typing import Any, Iterable, Iterator
from urllib.parse import urlsplit, urlunsplit

from git import GitError
from sqlalchemy import select, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from ..config import settings
from ..engine.source_manager import get_project_workdir, prepare_imported_azure_source
from ..models.node import Node, NodeType, node_type_value
from ..models.project import Project, ProjectSource
from ..models.user import User
from ..models.workflow import Workflow
from ..schemas.workflow import NodeIn
from ..schemas.workflow_io import WorkflowImport, WorkflowProjectExport, WorkflowProjectFile
from .project_source_snapshot import _IGNORED_DIRECTORIES, _IGNORED_FILES


MAX_SOURCE_FILES = 25_000
MAX_SOURCE_BYTES = 512 * 1024 * 1024
IGNORED_SOURCE_NAMES = {
    name.casefold() for name in _IGNORED_DIRECTORIES | _IGNORED_FILES | {"build", "dist", "runs"}
}


def source_path(value: str) -> Path:
    path = PurePosixPath(value.replace("\\", "/"))
    if (
        not value or path.is_absolute() or PureWindowsPath(value).drive
        or any(char in value for char in '<>:"|?*\x00')
        or any(part in {"", ".", ".."} or part.endswith((" ", "."))
               or PureWindowsPath(part).is_reserved() for part in path.parts)
    ):
        raise ValueError(f"Ruta de archivo de proyecto no válida: {value!r}.")
    return Path(*path.parts)


def _excluded(path: Path) -> bool:
    name = path.name.casefold()
    return (
        name in IGNORED_SOURCE_NAMES
        or name.endswith((".egg-info", ".dist-info", ".pyc", ".pyo", ".pem", ".key", ".p12", ".pfx"))
        or name == ".env" or name.startswith(".env.") and name not in {".env.example", ".env.sample"}
        or name in {".ssh", ".aws", ".azure", ".git-credentials"}
    )


def _is_virtual_environment(directory: Path) -> bool:
    return (directory / "pyvenv.cfg").is_file() or (directory / "conda-meta").is_dir()


def _source_locations(project: Project) -> tuple[Path, Path | None]:
    try:
        root = get_project_workdir(project).resolve()
    except RuntimeError as exc:
        raise ValueError(f"No se puede exportar '{project.name}': su carpeta local no existe.") from exc
    if not root.is_dir():
        raise ValueError(f"No se puede exportar '{project.name}': su carpeta local no existe.")
    excluded_venv = None
    if project.venv_path:
        configured = Path(project.venv_path).expanduser()
        excluded_venv = (root / configured).resolve()
    return root, excluded_venv


def _automatically_excluded(path: Path, excluded_venv: Path | None) -> bool:
    return (
        _excluded(path)
        or (excluded_venv is not None and path.resolve() == excluded_venv)
        or (path.is_dir() and _is_virtual_environment(path))
    )


def source_entries(project: Project, directory: str = "") -> list[dict[str, Any]]:
    """List one folder without reading source contents or descending into it."""
    root, excluded_venv = _source_locations(project)
    target = root
    if directory:
        relative = source_path(directory)
        for part in relative.parts:
            target = target / part
            if target.is_symlink() or _automatically_excluded(target, excluded_venv):
                raise ValueError("Esta carpeta se omite automáticamente de la exportación.")
    if not target.is_dir():
        raise ValueError("La carpeta seleccionada no existe en el proyecto.")
    entries = []
    for path in sorted(target.iterdir(), key=lambda item: (not item.is_dir(), item.name.casefold())):
        is_directory = path.is_dir()
        entries.append({
            "path": path.relative_to(root).as_posix(), "name": path.name,
            "kind": "directory" if is_directory else "file",
            "bytes": None if is_directory or path.is_symlink() else path.stat().st_size,
            "automatic": _automatically_excluded(path, excluded_venv),
        })
        if len(entries) > MAX_SOURCE_FILES:
            raise ValueError("La carpeta supera 25.000 entradas; organiza el proyecto antes de exportarlo.")
    return entries


def capture_source(project: Project, excluded_paths: list[str] | None = None) -> list[WorkflowProjectFile]:
    root, excluded_venv = _source_locations(project)
    exclusions = set(excluded_paths or [])
    files = []
    total = 0
    pending = [root]
    while pending:
        directory = pending.pop()
        for path in sorted(directory.iterdir()):
            relative_path = path.relative_to(root)
            relative = relative_path.as_posix()
            if relative in exclusions or any(parent.as_posix() in exclusions for parent in relative_path.parents):
                continue
            if _automatically_excluded(path, excluded_venv):
                continue
            if path.is_symlink():
                raise ValueError(f"El proyecto '{project.name}' contiene un enlace: {relative}. Usa archivos locales.")
            if path.is_dir():
                pending.append(path)
                continue
            if not path.is_file():
                continue
            source_path(relative)
            total += path.stat().st_size
            if total > MAX_SOURCE_BYTES or len(files) >= MAX_SOURCE_FILES:
                raise ValueError(f"El proyecto '{project.name}' supera 512 MB o 25.000 archivos.")
            content = path.read_bytes()
            files.append(WorkflowProjectFile(
                path=relative, content=base64.b64encode(content).decode("ascii"),
                sha256=hashlib.sha256(content).hexdigest(),
                executable=bool(path.stat().st_mode & stat.S_IXUSR),
            ))
    if not files:
        if exclusions:
            raise ValueError(
                f"No se puede exportar '{project.name}': la selección no incluye archivos para compartir. "
                "Marca al menos un archivo o una carpeta con contenido del proyecto."
            )
        raise ValueError(f"El proyecto '{project.name}' no contiene archivos para compartir.")
    return sorted(files, key=lambda item: item.path)


def project_definition(project: Project) -> dict[str, Any]:
    definition = {
        key: getattr(project, key)
        for key in WorkflowProjectExport.model_fields
        if key not in {"alias", "source_id", "files", "azure_pat"}
    }
    definition["local_path"] = None
    if project.repo_url:
        parsed = urlsplit(project.repo_url)
        host = parsed.netloc.rsplit("@", 1)[-1]
        definition["repo_url"] = urlunsplit(parsed._replace(netloc=host, query="", fragment=""))
    return definition


def _python_project_configs(nodes: Iterable[Node | NodeIn | dict]) -> Iterator[tuple[str, dict]]:
    for node in nodes:
        if isinstance(node, dict):
            kind, name, config = node.get("type"), node.get("name"), node.get("config")
        else:
            kind, name, config = node.type, node.name, node.config
        if not isinstance(config, dict):
            continue
        kind = node_type_value(kind)
        if kind == NodeType.PYTHON_PROJECT.value:
            yield name or "Python Project", config
        elif kind == NodeType.SUPER_NODE.value and isinstance(config.get("internal_nodes"), list):
            yield from _python_project_configs(child for child in config["internal_nodes"] if isinstance(child, dict))


def referenced_projects(db: Session, nodes: list[Any], *, owner_id: int | None) -> list[Project]:
    ids = set()
    for name, config in _python_project_configs(nodes):
        raw = config.get("project_id")
        if raw not in (None, ""):
            try:
                ids.add(int(raw))
            except (ValueError, TypeError) as exc:
                raise ValueError(f"El nodo '{name}' no tiene un proyecto válido.") from exc
    projects = []
    for project_id in sorted(ids):
        project = db.get(Project, project_id)
        if project is None or project.owner_id not in {None, owner_id}:
            raise ValueError(f"No se puede compartir el proyecto {project_id}: no está disponible para el dueño del flujo.")
        projects.append(project)
    return projects


def export_projects(
    db: Session, nodes: list[Any], *, owner_id: int | None,
    project_exclusions: dict[int, list[str]] | None = None,
    allow_local: bool = True,
) -> list[WorkflowProjectExport]:
    projects = referenced_projects(db, nodes, owner_id=owner_id)
    if not allow_local:
        local_names = [project.name for project in projects if project.source == ProjectSource.LOCAL]
        if local_names:
            names = ", ".join(f"«{name}»" for name in local_names)
            raise ValueError(f"JSON no admite proyectos locales ({names}). Usa Proyecto Dagflow ZIP.")
    exclusions = project_exclusions or {}
    if exclusions.keys() - {project.id for project in projects}:
        raise ValueError("Las exclusiones contienen un proyecto que no pertenece a este flujo.")
    result = []
    for project in projects:
        result.append(WorkflowProjectExport(
            **project_definition(project), alias=f"project_{project.id}", source_id=project.id,
            files=capture_source(project, exclusions.get(project.id)) if project.source == ProjectSource.LOCAL else [],
        ))
    return result


def decoded_source(project: WorkflowProjectExport) -> list[tuple[Path, bytes, bool]]:
    result = []
    seen = set()
    total = 0
    for item in project.files:
        path = source_path(item.path)
        key = path.as_posix().casefold()
        if key in seen or any(_excluded(Path(part)) for part in path.parts):
            raise ValueError(f"Archivo de proyecto duplicado o reservado: {item.path}.")
        seen.add(key)
        try:
            content = base64.b64decode(item.content, validate=True)
        except (ValueError, binascii.Error) as exc:
            raise ValueError(f"Contenido de proyecto no válido: {item.path}.") from exc
        if hashlib.sha256(content).hexdigest() != item.sha256:
            raise ValueError(f"El archivo del proyecto fue alterado: {item.path}.")
        total += len(content)
        if total > MAX_SOURCE_BYTES or len(result) >= MAX_SOURCE_FILES:
            raise ValueError("Los archivos del proyecto superan 512 MB o 25.000 archivos.")
        result.append((path, content, item.executable))
    return result


def remap_project_nodes(
    nodes: Iterable[Node | NodeIn | dict], references: dict[str, Any], *, clear_unmapped: bool = False,
) -> set[str]:
    unlinked = set()
    for name, config in _python_project_configs(nodes):
        raw = config.get("project_id")
        if raw in (None, ""):
            continue
        reference = str(raw).strip()
        if reference.isascii() and reference.isdecimal():
            reference = reference.lstrip("0") or "0"
        if reference in references:
            config["project_id"] = references[reference]
        elif clear_unmapped:
            # Database IDs from the sender carry no identity on the receiving machine.
            config["project_id"] = None
            unlinked.add(name)
    return unlinked


def prepare_imported_azure_sources(db: Session, workflow: Workflow, import_pat: str) -> list[str]:
    """Prepare the current graph's Azure projects after committing the import."""
    project_ids = set()
    for _, config in _python_project_configs(workflow.nodes):
        raw_id = str(config.get("project_id") or "")
        if raw_id.isascii() and raw_id.isdecimal() and len(raw_id) <= 18:
            project_ids.add(int(raw_id))
    if not project_ids:
        return []
    # Snapshot the definitions and release the read transaction before doing Git I/O.
    projects = db.scalars(select(Project).where(
        Project.id.in_(project_ids), Project.source == ProjectSource.AZURE_DEVOPS,
        Project.owner_id == workflow.owner_id,
    )).all()
    for project in projects:
        db.expunge(project)
    db.rollback()
    warnings = []
    validated_projects = []
    for project in projects:
        try:
            prepare_imported_azure_source(project, import_pat)
        except (GitError, OSError, ValueError):
            warnings.append(f"{project.name}: no se pudo clonar. Revisa acceso, rama y conexión en Proyectos.")
        except RuntimeError as exc:
            warnings.append(f"{project.name}: {exc}")
        else:
            if import_pat and project.azure_pat != import_pat:
                validated_projects.append(project)
    if validated_projects:
        try:
            for project in validated_projects:
                # Do not overwrite a credential or repository changed while Git ran.
                result = db.execute(update(Project).where(
                    Project.id == project.id, Project.owner_id == project.owner_id,
                    Project.repo_url == project.repo_url, Project.repo_branch == project.repo_branch,
                    Project.azure_pat == project.azure_pat,
                ).values(azure_pat=import_pat))
                if result.rowcount != 1:
                    warnings.append(f"{project.name}: el proyecto cambió durante la importación. Revisa su PAT en Proyectos.")
            db.commit()
        except SQLAlchemyError:
            db.rollback()
            warnings.append("Se importó el flujo. Agrega tu PAT desde Proyectos porque Dagflow no pudo guardarlo.")
    return warnings


@contextmanager
def restore_projects(
    db: Session, user: User, payload: WorkflowImport, *, project_references_prepared: bool = False,
) -> Iterator[WorkflowImport]:
    """Flush projects in the workflow's transaction and clean files on failure."""
    created_dirs: list[Path] = []
    references: dict[str, int] = {}
    try:
        for resource in payload.projects:
            keys = [f"${{project:{resource.alias}}}"]
            if resource.source_id is not None:
                keys.append(str(resource.source_id))
            if any(key in references for key in keys):
                raise ValueError("La exportación contiene referencias de proyecto duplicadas.")
            data = resource.model_dump(exclude={"alias", "source_id", "files", "azure_pat"})
            data["local_path"] = None
            source_files = decoded_source(resource)
            if resource.source == ProjectSource.LOCAL and not source_files:
                raise ValueError(f"El proyecto local '{resource.name}' no incluye sus archivos.")
            if resource.source == ProjectSource.AZURE_DEVOPS:
                if not resource.repo_url:
                    raise ValueError(f"El proyecto Azure '{resource.name}' no incluye su repositorio.")
                data["repo_url"] = project_definition(Project(**data))["repo_url"]
            candidates = db.scalars(select(Project).where(Project.owner_id == user.id, Project.name == resource.name)).all()
            existing = next((project for project in candidates
                             if resource.source == ProjectSource.AZURE_DEVOPS
                             and project_definition(project) == data), None)
            if existing is None:
                if candidates:
                    data["name"] = f"{resource.name[:220]} (importado)"
                project = Project(owner_id=user.id, **data)
                db.add(project)
                db.flush()
                if resource.source == ProjectSource.LOCAL:
                    root = settings.workspaces_dir / "imported_projects"
                    root.mkdir(parents=True, exist_ok=True)
                    destination = Path(tempfile.mkdtemp(prefix=f"project_{project.id}_", dir=root))
                    created_dirs.append(destination)
                    for path, content, executable in source_files:
                        target = destination / path
                        target.parent.mkdir(parents=True, exist_ok=True)
                        target.write_bytes(content)
                        if executable:
                            target.chmod(target.stat().st_mode | stat.S_IXUSR)
                    project.local_path = str(destination.resolve())
                    # Environments belong to the receiving machine.
                    project.python_executable = None
                    project.venv_path = None
                    project.install_requirements = resource.install_requirements or bool(resource.venv_path)
                existing = project
            references.update({key: existing.id for key in keys})
        restored = payload.model_dump()
        remap_project_nodes(restored["nodes"], references, clear_unmapped=not project_references_prepared)
        for version in restored["versions"]:
            snapshot = deepcopy(version["graph_snapshot"])
            remap_project_nodes(snapshot.get("nodes") or [], references, clear_unmapped=not project_references_prepared)
            version["graph_snapshot"] = snapshot
        yield WorkflowImport.model_validate(restored)
    except BaseException:
        db.rollback()
        for directory in created_dirs:
            shutil.rmtree(directory, ignore_errors=True)
        raise
