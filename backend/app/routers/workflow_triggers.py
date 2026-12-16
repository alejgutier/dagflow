from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..crud import workflow_triggers as crud_workflow_triggers
from ..crud import workflows as crud_workflows
from ..database import get_db
from ..models.user import User
from ..schemas.workflow_trigger import WorkflowTriggerCreate, WorkflowTriggerRead
from ..services.development_nodes import require_production_workflow

router = APIRouter(prefix="/api/workflow-triggers", tags=["workflow-triggers"])


@router.get("", response_model=list[WorkflowTriggerRead])
def list_workflow_triggers(
    workflow_id: Optional[int] = Query(default=None),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    return crud_workflow_triggers.list_workflow_triggers(
        db,
        owner_id=user.id,
        workflow_id=workflow_id,
    )


@router.post("", response_model=WorkflowTriggerRead, status_code=status.HTTP_201_CREATED)
def create_workflow_trigger(
    payload: WorkflowTriggerCreate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if payload.source_workflow_id == payload.target_workflow_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Source and target workflows must be different",
        )
    source = crud_workflows.get_workflow(
        db, payload.source_workflow_id, owner_id=user.id, min_permission="edit"
    )
    if not source:
        raise HTTPException(status_code=404, detail="Source workflow not found")
    target = crud_workflows.get_workflow(
        db, payload.target_workflow_id, owner_id=user.id, min_permission="edit"
    )
    if not target:
        raise HTTPException(status_code=404, detail="Target workflow not found")
    require_production_workflow(source)
    require_production_workflow(target)
    return crud_workflow_triggers.create_workflow_trigger(db, payload)


@router.delete("/{trigger_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_workflow_trigger(
    trigger_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    trigger = crud_workflow_triggers.get_workflow_trigger(
        db,
        trigger_id,
        owner_id=user.id,
    )
    if not trigger:
        raise HTTPException(status_code=404, detail="Workflow trigger not found")
    crud_workflow_triggers.delete_workflow_trigger(db, trigger)
    return None
