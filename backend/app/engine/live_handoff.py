"""Small handshake between manual HTTP launches and their live SSE observer.

The embedded worker shares the API process. A CPU-heavy first node can briefly
starve the event loop if it starts before the browser has opened its execution
stream. Waiting a bounded amount for the observer keeps persisted state as the
source of truth while letting the canvas see RUNNING from the first transition.
"""
from __future__ import annotations

import threading
import time


_lock = threading.Lock()
_observer_ready: dict[int, threading.Event] = {}
_first_transition_yield: set[int] = set()


def prepare_execution_stream_handoff(execution_id: int) -> None:
    with _lock:
        _observer_ready.setdefault(int(execution_id), threading.Event())


def mark_execution_stream_observer_ready(execution_id: int) -> None:
    with _lock:
        event = _observer_ready.get(int(execution_id))
    if event is not None:
        event.set()


def await_execution_stream_handoff(execution_id: int, timeout_seconds: float) -> bool:
    execution_id = int(execution_id)
    with _lock:
        event = _observer_ready.get(execution_id)
    if event is None:
        return False
    try:
        observed = event.wait(max(0.0, float(timeout_seconds or 0.0)))
        if observed:
            with _lock:
                _first_transition_yield.add(execution_id)
        return observed
    finally:
        with _lock:
            if _observer_ready.get(execution_id) is event:
                _observer_ready.pop(execution_id, None)


def yield_first_transition_to_live_observer(
    execution_id: int,
    delay_seconds: float = 0.35,
) -> bool:
    """Give the event loop one polling turn after the first RUNNING commit.

    Some native dataframe/model operations hold the interpreter long enough to
    delay SSE polling for the whole node. This one-time cooperative yield is
    enabled only when an authenticated observer completed the launch handshake.
    """
    execution_id = int(execution_id)
    with _lock:
        if execution_id not in _first_transition_yield:
            return False
        _first_transition_yield.remove(execution_id)
    time.sleep(max(0.0, float(delay_seconds or 0.0)))
    return True
