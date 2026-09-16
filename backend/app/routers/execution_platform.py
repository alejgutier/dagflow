"""Control-plane APIs for agents, datasets, capsules and telemetry."""
from __future__ import annotations

import json

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..crud import executions as crud_executions
from ..database import get_db
from ..models.execution_platform import ExecutionCapsule
from ..models.user import User
from ..services.dataset_handles import execution_dataset_handles
from ..services.execution_agents import execution_agents_payload
from ..services.execution_capsules import capsule_payload, create_execution_capsule, finalize_execution_capsule
from ..services.execution_telemetry import execution_telemetry_payload


router = APIRouter(prefix="/api/platform", tags=["execution-platform"])


def _authorized_execution(db: Session, execution_id: int, user: User):
    execution = crud_executions.get_execution(db, execution_id, owner_id=user.id)
    if not execution:
        raise HTTPException(status_code=404, detail="Execution not found")
    return execution


@router.get("/agents")
def list_execution_agents(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    del user
    return execution_agents_payload(db)


@router.get("/executions/{execution_id}/datasets")
def execution_datasets(
    execution_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    _authorized_execution(db, execution_id, user)
    return {
        "contract": "dagflow.execution_datasets",
        "version": "1.0",
        "execution_id": execution_id,
        "datasets": execution_dataset_handles(db, execution_id),
    }


@router.get("/executions/{execution_id}/capsule")
def execution_capsule(
    execution_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    execution = _authorized_execution(db, execution_id, user)
    capsule = db.scalar(select(ExecutionCapsule).where(ExecutionCapsule.execution_id == execution_id))
    if capsule is None:
        capsule = create_execution_capsule(db, execution_id)
    if capsule and execution.finished_at and capsule.status != "finalized":
        capsule = finalize_execution_capsule(db, execution_id)
    if not capsule:
        raise HTTPException(status_code=404, detail="Execution capsule not found")
    return capsule_payload(capsule)


@router.get("/executions/{execution_id}/capsule/download")
def download_execution_capsule(
    execution_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    execution = _authorized_execution(db, execution_id, user)
    capsule = db.scalar(select(ExecutionCapsule).where(ExecutionCapsule.execution_id == execution_id))
    capsule = capsule or create_execution_capsule(db, execution_id)
    if capsule and execution.finished_at and capsule.status != "finalized":
        capsule = finalize_execution_capsule(db, execution_id)
    if not capsule:
        raise HTTPException(status_code=404, detail="Execution capsule not found")
    payload = json.dumps(capsule_payload(capsule), ensure_ascii=False, indent=2, default=str)
    return Response(
        payload,
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="dagflow-execution-{execution_id}-capsule.json"'},
    )


@router.get("/executions/{execution_id}/telemetry")
def execution_telemetry(
    execution_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    _authorized_execution(db, execution_id, user)
    payload = execution_telemetry_payload(db, execution_id)
    if payload is None:
        raise HTTPException(status_code=404, detail="Execution telemetry not found")
    return payload
