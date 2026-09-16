from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..crud import execution_queues as crud_queues
from ..database import get_db
from ..engine.queue_manager import execution_queue_manager
from ..models.execution_queue import ExecutionQueue
from ..models.user import User
from ..schemas.execution_queue import (
    ExecutionQueueCreate,
    ExecutionQueueRead,
    ExecutionQueueUpdate,
)

router = APIRouter(prefix="/api/execution-queues", tags=["execution-queues"])


def _read_queue(queue: ExecutionQueue) -> ExecutionQueueRead:
    data = ExecutionQueueRead.model_validate(queue)
    active, queued = execution_queue_manager.stats(queue.id)
    data.active_tasks = active
    data.queued_tasks = queued
    return data


@router.get("", response_model=list[ExecutionQueueRead])
def list_queues(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    return [_read_queue(queue) for queue in crud_queues.list_queues(db, owner_id=user.id)]


@router.post("", response_model=ExecutionQueueRead, status_code=status.HTTP_201_CREATED)
def create_queue(
    payload: ExecutionQueueCreate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if crud_queues.get_queue_by_name(db, payload.name, owner_id=user.id):
        raise HTTPException(status_code=409, detail="Queue name already exists")
    try:
        return _read_queue(crud_queues.create_queue(db, payload, owner_id=user.id))
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Queue name already exists")


@router.patch("/{queue_id}", response_model=ExecutionQueueRead)
def update_queue(
    queue_id: int,
    payload: ExecutionQueueUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    queue = crud_queues.get_queue(db, queue_id, owner_id=user.id)
    if not queue:
        raise HTTPException(status_code=404, detail="Queue not found")
    if payload.name and payload.name != queue.name:
        existing = crud_queues.get_queue_by_name(db, payload.name, owner_id=user.id)
        if existing and existing.id != queue.id:
            raise HTTPException(status_code=409, detail="Queue name already exists")
    try:
        return _read_queue(crud_queues.update_queue(db, queue, payload))
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Queue name already exists")


@router.delete("/{queue_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_queue(
    queue_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    queue = crud_queues.get_queue(db, queue_id, owner_id=user.id)
    if not queue:
        raise HTTPException(status_code=404, detail="Queue not found")
    active, queued = execution_queue_manager.stats(queue.id)
    if active + queued > 0:
        raise HTTPException(status_code=409, detail="Queue is currently in use")
    crud_queues.delete_queue(db, queue)
    return None
