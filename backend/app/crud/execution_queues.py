from __future__ import annotations

from typing import Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.execution_queue import ExecutionQueue
from ..schemas.execution_queue import ExecutionQueueCreate, ExecutionQueueUpdate


def list_queues(db: Session, owner_id: int) -> list[ExecutionQueue]:
    return list(
        db.scalars(
            select(ExecutionQueue)
            .where(ExecutionQueue.owner_id == owner_id)
            .order_by(ExecutionQueue.name.asc())
        ).all()
    )


def get_queue(db: Session, queue_id: int, owner_id: int) -> Optional[ExecutionQueue]:
    return db.scalar(
        select(ExecutionQueue)
        .where(ExecutionQueue.id == queue_id)
        .where(ExecutionQueue.owner_id == owner_id)
    )


def get_queue_by_name(db: Session, name: str, owner_id: int) -> Optional[ExecutionQueue]:
    return db.scalar(
        select(ExecutionQueue)
        .where(ExecutionQueue.name == name)
        .where(ExecutionQueue.owner_id == owner_id)
    )


def create_queue(db: Session, payload: ExecutionQueueCreate, owner_id: int) -> ExecutionQueue:
    queue = ExecutionQueue(owner_id=owner_id, **payload.model_dump())
    db.add(queue)
    db.commit()
    db.refresh(queue)
    return queue


def update_queue(
    db: Session,
    queue: ExecutionQueue,
    payload: ExecutionQueueUpdate,
) -> ExecutionQueue:
    data = payload.model_dump(exclude_unset=True)
    for key, value in data.items():
        setattr(queue, key, value)
    db.add(queue)
    db.commit()
    db.refresh(queue)
    return queue


def delete_queue(db: Session, queue: ExecutionQueue) -> None:
    db.delete(queue)
    db.commit()
