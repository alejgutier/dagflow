from __future__ import annotations

from typing import List, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.project import Project
from ..schemas.project import ProjectCreate, ProjectUpdate

EXECUTION_ENTRY_SUFFIX = ".ejecucion"


def _normalize_execution_entry_point(value: Optional[str], run_as_module: bool) -> Optional[str]:
    text = str(value or "").strip()
    if not text or not run_as_module:
        return text or None
    while text.endswith(f"{EXECUTION_ENTRY_SUFFIX}{EXECUTION_ENTRY_SUFFIX}"):
        text = text[: -len(EXECUTION_ENTRY_SUFFIX)]
    if not text.endswith(EXECUTION_ENTRY_SUFFIX):
        text = f"{text}{EXECUTION_ENTRY_SUFFIX}"
    return text


def _normalize_dependency_runtime(data: dict, project: Project | None = None) -> None:
    effective_venv_path = data.get("venv_path", project.venv_path if project is not None else None)
    if str(effective_venv_path or "").strip():
        data["install_requirements"] = False
    elif "venv_path" in data and "install_requirements" not in data:
        data["install_requirements"] = True


def list_projects(db: Session, owner_id: Optional[int] = None) -> List[Project]:
    stmt = select(Project).execution_options(populate_existing=True).order_by(Project.id.desc())
    if owner_id is not None:
        stmt = stmt.where(Project.owner_id == owner_id)
    return list(db.scalars(stmt).all())


def get_project(
    db: Session, project_id: int, owner_id: Optional[int] = None
) -> Optional[Project]:
    project = db.get(Project, project_id, populate_existing=True)
    if project is None:
        return None
    if owner_id is not None and project.owner_id != owner_id:
        return None
    return project


def get_project_by_name(
    db: Session, name: str, owner_id: Optional[int] = None
) -> Optional[Project]:
    stmt = select(Project).execution_options(populate_existing=True).where(Project.name == name)
    if owner_id is not None:
        stmt = stmt.where(Project.owner_id == owner_id)
    return db.scalar(stmt)


def create_project(
    db: Session, payload: ProjectCreate, owner_id: Optional[int] = None
) -> Project:
    data = payload.model_dump()
    data["entry_point"] = _normalize_execution_entry_point(data.get("entry_point"), bool(data.get("run_as_module", True)))
    _normalize_dependency_runtime(data)
    project = Project(**data, owner_id=owner_id)
    db.add(project)
    db.commit()
    db.refresh(project)
    return project


def update_project(db: Session, project: Project, payload: ProjectUpdate) -> Project:
    data = payload.model_dump(exclude_unset=True)
    run_as_module = bool(data.get("run_as_module", project.run_as_module))
    if "entry_point" in data or "run_as_module" in data:
        data["entry_point"] = _normalize_execution_entry_point(data.get("entry_point", project.entry_point), run_as_module)
    _normalize_dependency_runtime(data, project)
    for key, value in data.items():
        setattr(project, key, value)
    db.add(project)
    db.commit()
    db.refresh(project)
    return project


def delete_project(db: Session, project: Project) -> None:
    db.delete(project)
    db.commit()
