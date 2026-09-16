from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import get_db
from ..models.user import User
from ..schemas.cdp import (
    CdpCmlJobRead,
    CdpCmlProjectFileRead,
    CdpCmlProjectFileWrite,
    CdpCmlProjectRead,
)
from ..services.cml import (
    download_project_file,
    list_available_jobs,
    list_jobs,
    list_projects,
    upload_project_file,
)
from ..services.secret_resolver import resolve_secret_for_owner
from ..services.variable_resolver import VariableResolutionError, resolve_variables

router = APIRouter(prefix="/api/cdp", tags=["cdp"])
logger = logging.getLogger(__name__)


def _resolve_cml_api_key(
    db: Session,
    *,
    secret_id: int,
    owner_id: int,
    usage: str,
) -> str:
    return resolve_secret_for_owner(
        db,
        secret_id=secret_id,
        owner_id=owner_id,
        usage=usage,
    )


def _resolve_variable_text(value: str | None, *, db: Session, user: User) -> str | None:
    if value is None:
        return None
    try:
        resolved = resolve_variables(value, db=db, owner_id=user.id)
    except VariableResolutionError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return str(resolved)


@router.get("/cml/projects", response_model=list[CdpCmlProjectRead])
def list_cml_projects(
    cml_host: str = Query(..., min_length=1),
    api_key_secret_id: int = Query(...),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    try:
        cml_host = _resolve_variable_text(cml_host, db=db, user=user) or cml_host
        api_key = _resolve_cml_api_key(
            db,
            secret_id=api_key_secret_id,
            owner_id=user.id,
            usage="CDP/CML project discovery",
        )
        projects = list_projects(cml_host, api_key)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        logger.exception("Unexpected error while listing CML projects")
        raise HTTPException(
            status_code=400,
            detail=f"No se pudieron cargar proyectos CML: {exc}",
        )
    return [CdpCmlProjectRead(id=project.id, name=project.name) for project in projects]


@router.get("/cml/project-jobs", response_model=list[CdpCmlJobRead])
def list_cml_project_jobs(
    cml_host: str = Query(..., min_length=1),
    api_key_secret_id: int = Query(...),
    project_id: str = Query(..., min_length=1),
    project_name: str | None = Query(default=None),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    try:
        cml_host = _resolve_variable_text(cml_host, db=db, user=user) or cml_host
        project_id = _resolve_variable_text(project_id, db=db, user=user) or project_id
        project_name = _resolve_variable_text(project_name, db=db, user=user)
        api_key = _resolve_cml_api_key(
            db,
            secret_id=api_key_secret_id,
            owner_id=user.id,
            usage="CDP/CML job discovery by project",
        )
        resolved_project_name = project_name or project_id
        if not project_name:
            for project in list_projects(cml_host, api_key):
                if project.id == project_id:
                    resolved_project_name = project.name
                    break
        jobs = list_jobs(
            cml_host,
            api_key,
            project_id=project_id,
            project_name=resolved_project_name,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        logger.exception("Unexpected error while listing CML project jobs")
        raise HTTPException(
            status_code=400,
            detail=f"No se pudieron cargar jobs CML: {exc}",
        )
    return [
        CdpCmlJobRead(
            id=job.id,
            name=job.name,
            project_id=job.project_id,
            project_name=job.project_name,
            script=job.script,
            status=job.status,
        )
        for job in jobs
    ]


@router.get("/cml/jobs", response_model=list[CdpCmlJobRead])
def list_cml_jobs(
    cml_host: str = Query(..., min_length=1),
    api_key_secret_id: int = Query(...),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    try:
        cml_host = _resolve_variable_text(cml_host, db=db, user=user) or cml_host
        api_key = _resolve_cml_api_key(
            db,
            secret_id=api_key_secret_id,
            owner_id=user.id,
            usage="CDP/CML job discovery",
        )
        jobs = list_available_jobs(cml_host, api_key)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        logger.exception("Unexpected error while listing CML jobs")
        raise HTTPException(
            status_code=400,
            detail=f"No se pudieron cargar jobs CML: {exc}",
        )
    return [
        CdpCmlJobRead(
            id=job.id,
            name=job.name,
            project_id=job.project_id,
            project_name=job.project_name,
            script=job.script,
            status=job.status,
        )
        for job in jobs
    ]


@router.get("/cml/project-file", response_model=CdpCmlProjectFileRead)
def read_cml_project_file(
    cml_host: str = Query(..., min_length=1),
    api_key_secret_id: int = Query(...),
    project_id: str = Query(..., min_length=1),
    file_path: str = Query(..., min_length=1),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    try:
        cml_host = _resolve_variable_text(cml_host, db=db, user=user) or cml_host
        project_id = _resolve_variable_text(project_id, db=db, user=user) or project_id
        file_path = _resolve_variable_text(file_path, db=db, user=user) or file_path
        api_key = _resolve_cml_api_key(
            db,
            secret_id=api_key_secret_id,
            owner_id=user.id,
            usage="CDP/CML project file read",
        )
        file = download_project_file(
            cml_host,
            api_key,
            project_id=project_id,
            file_path=file_path,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        logger.exception("Unexpected error while reading CML project file")
        raise HTTPException(
            status_code=400,
            detail=f"No se pudo leer el archivo CML: {exc}",
        )
    return CdpCmlProjectFileRead(path=file.path, content=file.content, encoding=file.encoding)


@router.put("/cml/project-file", response_model=CdpCmlProjectFileRead)
def save_cml_project_file(
    payload: CdpCmlProjectFileWrite,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    try:
        cml_host = _resolve_variable_text(payload.cml_host, db=db, user=user) or payload.cml_host
        project_id = _resolve_variable_text(payload.project_id, db=db, user=user) or payload.project_id
        file_path = _resolve_variable_text(payload.file_path, db=db, user=user) or payload.file_path
        api_key = _resolve_cml_api_key(
            db,
            secret_id=payload.api_key_secret_id,
            owner_id=user.id,
            usage="CDP/CML project file write",
        )
        file = upload_project_file(
            cml_host,
            api_key,
            project_id=project_id,
            file_path=file_path,
            content=payload.content,
            overwrite=payload.overwrite,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        logger.exception("Unexpected error while saving CML project file")
        raise HTTPException(
            status_code=400,
            detail=f"No se pudo guardar el archivo CML: {exc}",
        )
    return CdpCmlProjectFileRead(path=file.path, content=file.content, encoding=file.encoding)
