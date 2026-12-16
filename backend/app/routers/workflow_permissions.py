from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..crud import workflow_permissions as crud_permissions
from ..crud import workflows as crud_workflows
from ..database import get_db
from ..models.user import User
from ..models.workflow_permission import WorkflowPermission
from ..services.development_nodes import require_production_workflow
from ..schemas.workflow_permission import (
    WorkflowPermissionCreate,
    WorkflowPermissionRead,
    WorkflowPermissionUpdate,
)

router = APIRouter(
    prefix="/api/workflows/{workflow_id}/permissions",
    tags=["workflow-permissions"],
)


def _read(permission: WorkflowPermission) -> WorkflowPermissionRead:
    return WorkflowPermissionRead(
        id=permission.id,
        workflow_id=permission.workflow_id,
        user_id=permission.user_id,
        user_email=permission.user.email,
        username=permission.user.username,
        user_full_name=permission.user.full_name,
        permission=permission.permission,
        created_at=permission.created_at,
    )


def _get_owned_workflow(workflow_id: int, db: Session, user: User):
    workflow = crud_workflows.get_workflow(
        db,
        workflow_id,
        owner_id=user.id,
        min_permission="manage",
    )
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    return workflow


@router.get("", response_model=list[WorkflowPermissionRead])
def list_permissions(
    workflow_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    _get_owned_workflow(workflow_id, db, user)
    return [_read(p) for p in crud_permissions.list_permissions(db, workflow_id)]


@router.post("", response_model=WorkflowPermissionRead, status_code=status.HTTP_201_CREATED)
def create_permission(
    workflow_id: int,
    payload: WorkflowPermissionCreate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = _get_owned_workflow(workflow_id, db, user)
    require_production_workflow(workflow)
    target_user = crud_permissions.get_user_by_username(db, payload.username)
    if not target_user:
        raise HTTPException(status_code=404, detail="User not found")
    if target_user.id == workflow.owner_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The workflow owner already has full access",
        )
    permission = crud_permissions.upsert_permission(
        db,
        workflow_id=workflow_id,
        user_id=target_user.id,
        permission=payload.permission,
    )
    permission = crud_permissions.get_permission(db, workflow_id, permission.id) or permission
    return _read(permission)


@router.patch("/{permission_id}", response_model=WorkflowPermissionRead)
def update_permission(
    workflow_id: int,
    permission_id: int,
    payload: WorkflowPermissionUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    _get_owned_workflow(workflow_id, db, user)
    permission = crud_permissions.get_permission(db, workflow_id, permission_id)
    if not permission:
        raise HTTPException(status_code=404, detail="Permission not found")
    permission = crud_permissions.upsert_permission(
        db,
        workflow_id=workflow_id,
        user_id=permission.user_id,
        permission=payload.permission,
    )
    permission = crud_permissions.get_permission(db, workflow_id, permission.id) or permission
    return _read(permission)


@router.delete("/{permission_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_permission(
    workflow_id: int,
    permission_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    _get_owned_workflow(workflow_id, db, user)
    permission = crud_permissions.get_permission(db, workflow_id, permission_id)
    if not permission:
        raise HTTPException(status_code=404, detail="Permission not found")
    crud_permissions.delete_permission(db, permission)
    return None
