"""In-process execution queues backed by ThreadPoolExecutor workers."""
from __future__ import annotations

import threading
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any, Callable

from sqlalchemy.orm import Session

from ..models.execution_queue import ExecutionQueue


class QueueSubmitError(RuntimeError):
    pass


@dataclass
class _QueueState:
    executor: ThreadPoolExecutor
    workers: int
    active_tasks: int = 0
    queued_tasks: int = 0


class ExecutionQueueManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._states: dict[int, _QueueState] = {}

    def stats(self, queue_id: int) -> tuple[int, int]:
        with self._lock:
            state = self._states.get(queue_id)
            if not state:
                return (0, 0)
            return (state.active_tasks, state.queued_tasks)

    def submit(
        self,
        *,
        db: Session,
        queue_id: int,
        fn: Callable[..., Any],
        args: tuple[Any, ...],
        thread_name_prefix: str,
    ) -> tuple[Future, str]:
        db.expire_all()
        queue = db.get(ExecutionQueue, queue_id)
        if not queue or not queue.is_active:
            raise QueueSubmitError(f"execution queue id={queue_id} not found or inactive")
        workers = max(1, int(queue.workers or 1))
        queue_name = queue.name

        with self._lock:
            state = self._states.get(queue_id)
            if not state or state.workers != workers:
                if state:
                    state.executor.shutdown(wait=False, cancel_futures=False)
                state = _QueueState(
                    executor=ThreadPoolExecutor(
                        max_workers=workers,
                        thread_name_prefix=f"{thread_name_prefix}-queue-{queue_id}",
                    ),
                    workers=workers,
                )
                self._states[queue_id] = state
            state.queued_tasks += 1

        def wrapped():
            with self._lock:
                current = self._states.get(queue_id)
                if current:
                    current.queued_tasks = max(0, current.queued_tasks - 1)
                    current.active_tasks += 1
            try:
                return fn(*args)
            finally:
                with self._lock:
                    current = self._states.get(queue_id)
                    if current:
                        current.active_tasks = max(0, current.active_tasks - 1)

        try:
            return (state.executor.submit(wrapped), queue_name)
        except Exception:
            with self._lock:
                state.queued_tasks = max(0, state.queued_tasks - 1)
            raise

    def shutdown(self) -> None:
        with self._lock:
            states = list(self._states.values())
            self._states.clear()
        for state in states:
            state.executor.shutdown(wait=False, cancel_futures=True)


execution_queue_manager = ExecutionQueueManager()
