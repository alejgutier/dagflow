from __future__ import annotations

from typing import Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.execution_pool import ExecutionPool
from ..schemas.execution_pool import ExecutionPoolCreate, ExecutionPoolUpdate


def list_pools(db: Session, owner_id: int) -> list[ExecutionPool]:
    return list(
        db.scalars(
            select(ExecutionPool)
            .where(ExecutionPool.owner_id == owner_id)
            .order_by(ExecutionPool.name.asc())
        ).all()
    )


def get_pool(db: Session, pool_id: int, owner_id: int) -> Optional[ExecutionPool]:
    return db.scalar(
        select(ExecutionPool)
        .where(ExecutionPool.id == pool_id)
        .where(ExecutionPool.owner_id == owner_id)
    )


def get_pool_by_name(db: Session, name: str, owner_id: int) -> Optional[ExecutionPool]:
    return db.scalar(
        select(ExecutionPool)
        .where(ExecutionPool.name == name)
        .where(ExecutionPool.owner_id == owner_id)
    )


def create_pool(db: Session, payload: ExecutionPoolCreate, owner_id: int) -> ExecutionPool:
    pool = ExecutionPool(owner_id=owner_id, **payload.model_dump())
    db.add(pool)
    db.commit()
    db.refresh(pool)
    return pool


def update_pool(
    db: Session,
    pool: ExecutionPool,
    payload: ExecutionPoolUpdate,
) -> ExecutionPool:
    data = payload.model_dump(exclude_unset=True)
    for key, value in data.items():
        setattr(pool, key, value)
    db.add(pool)
    db.commit()
    db.refresh(pool)
    return pool


def delete_pool(db: Session, pool: ExecutionPool) -> None:
    db.delete(pool)
    db.commit()
