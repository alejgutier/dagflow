"""Ephemeral application-wide user activity."""
from __future__ import annotations

import threading
from datetime import datetime, timedelta
from typing import Dict

_TTL = timedelta(seconds=45)


class UserActivityManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._last_seen: Dict[int, datetime] = {}

    def heartbeat(self, user_id: int) -> datetime:
        now = datetime.utcnow()
        with self._lock:
            self._last_seen[user_id] = now
            self._purge_locked(now)
        return now

    def online_user_ids(self) -> set[int]:
        now = datetime.utcnow()
        with self._lock:
            self._purge_locked(now)
            return set(self._last_seen)

    def _purge_locked(self, now: datetime) -> None:
        stale = [
            user_id for user_id, last_seen in self._last_seen.items()
            if now - last_seen > _TTL
        ]
        for user_id in stale:
            self._last_seen.pop(user_id, None)


user_activity = UserActivityManager()
