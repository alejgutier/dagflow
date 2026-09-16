"""Ephemeral collaboration presence for workflow editors."""
from __future__ import annotations

import asyncio
import threading
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any, Dict, List, Literal, Tuple

PresenceMode = Literal["viewing", "editing"]

_TTL = timedelta(seconds=35)


@dataclass
class PresenceEntry:
    workflow_id: int
    session_id: str
    user_id: int
    email: str
    full_name: str | None
    mode: PresenceMode
    last_seen: datetime


@dataclass
class GraphEvent:
    workflow_id: int
    session_id: str
    user_id: int
    email: str
    full_name: str | None
    nodes: list[dict[str, Any]]
    edges: list[dict[str, Any]]
    canvas_notes: list[dict[str, Any]] = field(default_factory=list)
    timestamp: datetime = field(default_factory=datetime.utcnow)


class CollaborationPresenceManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._entries: Dict[Tuple[int, str], PresenceEntry] = {}

    def heartbeat(
        self,
        *,
        workflow_id: int,
        session_id: str,
        user_id: int,
        email: str,
        full_name: str | None,
        requested_mode: PresenceMode,
        can_edit: bool,
    ) -> PresenceEntry:
        now = datetime.utcnow()
        with self._lock:
            self._purge_locked(now)
            mode: PresenceMode = "viewing"
            if requested_mode == "editing" and can_edit:
                mode = "editing"

            entry = PresenceEntry(
                workflow_id=workflow_id,
                session_id=session_id,
                user_id=user_id,
                email=email,
                full_name=full_name,
                mode=mode,
                last_seen=now,
            )
            self._entries[(workflow_id, session_id)] = entry
            return entry

    def leave(self, workflow_id: int, session_id: str) -> None:
        with self._lock:
            self._entries.pop((workflow_id, session_id), None)

    def list(self, workflow_id: int) -> List[PresenceEntry]:
        now = datetime.utcnow()
        with self._lock:
            self._purge_locked(now)
            return [
                entry
                for (entry_workflow_id, _session_id), entry in self._entries.items()
                if entry_workflow_id == workflow_id
            ]

    def _purge_locked(self, now: datetime) -> None:
        stale = [
            key for key, entry in self._entries.items()
            if now - entry.last_seen > _TTL
        ]
        for key in stale:
            self._entries.pop(key, None)


class CollaborationGraphManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._subscribers: Dict[int, list[asyncio.Queue[GraphEvent]]] = {}
        self._latest: Dict[int, GraphEvent] = {}

    def publish(self, event: GraphEvent) -> None:
        with self._lock:
            self._latest[event.workflow_id] = event
            subscribers = list(self._subscribers.get(event.workflow_id, []))
        for queue in subscribers:
            if queue.full():
                try:
                    queue.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            queue.put_nowait(event)

    def latest(self, workflow_id: int) -> GraphEvent | None:
        with self._lock:
            return self._latest.get(workflow_id)

    def subscribe(self, workflow_id: int) -> asyncio.Queue[GraphEvent]:
        queue: asyncio.Queue[GraphEvent] = asyncio.Queue(maxsize=100)
        with self._lock:
            self._subscribers.setdefault(workflow_id, []).append(queue)
            latest = self._latest.get(workflow_id)
        if latest:
            queue.put_nowait(latest)
        return queue

    def unsubscribe(self, workflow_id: int, queue: asyncio.Queue[GraphEvent]) -> None:
        with self._lock:
            subscribers = self._subscribers.get(workflow_id)
            if not subscribers:
                return
            self._subscribers[workflow_id] = [item for item in subscribers if item is not queue]
            if not self._subscribers[workflow_id]:
                self._subscribers.pop(workflow_id, None)


collaboration_presence = CollaborationPresenceManager()
collaboration_graphs = CollaborationGraphManager()
