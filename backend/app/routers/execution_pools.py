from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..crud import execution_pools as crud_pools
from ..database import get_db
from ..engine.pool_manager import execution_pool_manager
from ..models.execution_pool import ExecutionPool
from ..models.user import User
from ..schemas.execution_pool import (
    ExecutionPoolCreate,
    ExecutionPoolRead,
    ExecutionPoolUpdate,
)

router = APIRouter(prefix="/api/execution-pools", tags=["execution-pools"])


def _read_pool(pool: ExecutionPool) -> ExecutionPoolRead:
    data = ExecutionPoolRead.model_validate(pool)
    data.used_slots = execution_pool_manager.used_slots(pool.id)
    return data


@router.get("", response_model=list[ExecutionPoolRead])
def list_pools(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    return [_read_pool(pool) for pool in crud_pools.list_pools(db, owner_id=user.id)]


@router.post("", response_model=ExecutionPoolRead, status_code=status.HTTP_201_CREATED)
def create_pool(
    payload: ExecutionPoolCreate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if crud_pools.get_pool_by_name(db, payload.name, owner_id=user.id):
        raise HTTPException(status_code=409, detail="Pool name already exists")
    try:
        return _read_pool(crud_pools.create_pool(db, payload, owner_id=user.id))
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Pool name already exists")


@router.patch("/{pool_id}", response_model=ExecutionPoolRead)
def update_pool(
    pool_id: int,
    payload: ExecutionPoolUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    pool = crud_pools.get_pool(db, pool_id, owner_id=user.id)
    if not pool:
        raise HTTPException(status_code=404, detail="Pool not found")
    if payload.name and payload.name != pool.name:
        existing = crud_pools.get_pool_by_name(db, payload.name, owner_id=user.id)
        if existing and existing.id != pool.id:
            raise HTTPException(status_code=409, detail="Pool name already exists")
    try:
        return _read_pool(crud_pools.update_pool(db, pool, payload))
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Pool name already exists")


@router.delete("/{pool_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_pool(
    pool_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    pool = crud_pools.get_pool(db, pool_id, owner_id=user.id)
    if not pool:
        raise HTTPException(status_code=404, detail="Pool not found")
    if execution_pool_manager.used_slots(pool.id) > 0:
        raise HTTPException(status_code=409, detail="Pool is currently in use")
    crud_pools.delete_pool(db, pool)
    return None
