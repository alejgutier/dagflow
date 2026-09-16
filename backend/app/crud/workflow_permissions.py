from __future__ import annotations

from typing import List, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..models.user import User
from ..models.workflow_permission import WorkflowPermission, WorkflowPermissionLevel


def list_permissions(db: Session, workflow_id: int) -> List[WorkflowPermission]:
    return list(
        db.scalars(
            select(WorkflowPermission)
            .where(WorkflowPermission.workflow_id == workflow_id)
            .options(selectinload(WorkflowPermission.user))
            .order_by(WorkflowPermission.id.desc())
        ).all()
    )


def get_permission(
    db: Session,
    workflow_id: int,
    permission_id: int,
) -> Optional[WorkflowPermission]:
    return db.scalar(
        select(WorkflowPermission)
        .where(WorkflowPermission.workflow_id == workflow_id)
        .where(WorkflowPermission.id == permission_id)
        .options(selectinload(WorkflowPermission.user))
    )


def get_user_by_username(db: Session, username: str) -> Optional[User]:
    return db.scalar(select(User).where(User.username == username.strip().lower()))


def upsert_permission(
    db: Session,
    workflow_id: int,
    user_id: int,
    permission: WorkflowPermissionLevel,
) -> WorkflowPermission:
    existing = db.scalar(
        select(WorkflowPermission)
        .where(WorkflowPermission.workflow_id == workflow_id)
        .where(WorkflowPermission.user_id == user_id)
    )
    if existing:
        existing.permission = permission
        db.add(existing)
        db.commit()
        db.refresh(existing)
        return existing

    created = WorkflowPermission(
        workflow_id=workflow_id,
        user_id=user_id,
        permission=permission,
    )
    db.add(created)
    db.commit()
    db.refresh(created)
    return created


def delete_permission(db: Session, permission: WorkflowPermission) -> None:
    db.delete(permission)
    db.commit()
