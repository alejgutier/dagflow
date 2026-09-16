"""In-process execution pool slot manager."""
from __future__ import annotations

import threading
import time
from dataclasses import dataclass
from typing import Callable

from sqlalchemy.orm import Session

from ..models.execution_pool import ExecutionPool


class PoolAcquireCancelled(RuntimeError):
    pass


class PoolAcquireError(RuntimeError):
    pass


@dataclass(frozen=True)
class PoolLease:
    pool_id: int
    pool_name: str
    slots: int


class ExecutionPoolManager:
    def __init__(self) -> None:
        self._condition = threading.Condition()
        self._used_slots: dict[int, int] = {}

    def used_slots(self, pool_id: int) -> int:
        with self._condition:
            return self._used_slots.get(pool_id, 0)

    def acquire(
        self,
        *,
        db: Session,
        pool_id: int,
        requested_slots: int,
        cancel_event,
        log: Callable[[str, str], None],
    ) -> PoolLease:
        slots = max(1, int(requested_slots or 1))
        last_wait_log = 0.0
        with self._condition:
            while True:
                if cancel_event.is_set():
                    raise PoolAcquireCancelled("cancelled while waiting for pool slots")

                db.expire_all()
                pool = db.get(ExecutionPool, pool_id)
                if not pool or not pool.is_active:
                    raise PoolAcquireError(f"execution pool id={pool_id} not found or inactive")
                capacity = max(1, int(pool.slots or 1))
                if slots > capacity:
                    raise PoolAcquireError(
                        f"node requests {slots} slot(s), but pool '{pool.name}' has {capacity}"
                    )

                used = self._used_slots.get(pool_id, 0)
                available = capacity - used
                if available >= slots:
                    self._used_slots[pool_id] = used + slots
                    log(
                        "system",
                        f"[dagflow] Pool '{pool.name}': acquired {slots}/{capacity} slot(s)",
                    )
                    return PoolLease(pool_id=pool_id, pool_name=pool.name, slots=slots)

                now = time.monotonic()
                if now - last_wait_log >= 10:
                    log(
                        "system",
                        f"[dagflow] Pool '{pool.name}': waiting for {slots} slot(s) "
                        f"({available}/{capacity} available)",
                    )
                    last_wait_log = now
                self._condition.wait(timeout=0.5)

    def release(self, lease: PoolLease, log: Callable[[str, str], None] | None = None) -> None:
        with self._condition:
            current = self._used_slots.get(lease.pool_id, 0)
            next_value = max(0, current - lease.slots)
            if next_value:
                self._used_slots[lease.pool_id] = next_value
            else:
                self._used_slots.pop(lease.pool_id, None)
            self._condition.notify_all()
        if log:
            log(
                "system",
                f"[dagflow] Pool '{lease.pool_name}': released {lease.slots} slot(s)",
            )


execution_pool_manager = ExecutionPoolManager()
