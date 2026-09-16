"""In-process registry of running executions.

We keep a threading.Event per execution so that a cancellation request from
the API can break the inner subprocess loop cleanly.
"""
from __future__ import annotations

import threading
from typing import Dict, Optional


class ExecutionRegistry:
    def __init__(self) -> None:
        self._events: Dict[int, threading.Event] = {}
        self._lock = threading.Lock()

    def register(self, execution_id: int) -> threading.Event:
        with self._lock:
            existing = self._events.get(execution_id)
            if existing is not None:
                return existing
            event = threading.Event()
            self._events[execution_id] = event
            return event

    def register_once(self, execution_id: int) -> tuple[threading.Event, bool]:
        """Atomically register one orchestrator owner for an execution."""
        with self._lock:
            existing = self._events.get(execution_id)
            if existing is not None:
                return existing, False
            event = threading.Event()
            self._events[execution_id] = event
            return event, True

    def get(self, execution_id: int) -> Optional[threading.Event]:
        with self._lock:
            return self._events.get(execution_id)

    def is_active(self, execution_id: int) -> bool:
        """Return whether the in-process execution still owns runtime resources."""
        with self._lock:
            return execution_id in self._events

    def cancel(self, execution_id: int) -> bool:
        with self._lock:
            event = self._events.get(execution_id)
            if event:
                event.set()
                return True
            return False

    def unregister(self, execution_id: int) -> None:
        with self._lock:
            self._events.pop(execution_id, None)


execution_registry = ExecutionRegistry()
