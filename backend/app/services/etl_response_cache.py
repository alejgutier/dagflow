"""Short-lived response caches for expensive ETL inspection endpoints."""
from __future__ import annotations

from copy import deepcopy
from threading import RLock
import time
from typing import Any, Callable, Hashable


CacheKey = tuple[Hashable, ...]


class TtlResponseCache:
    """Tiny in-process TTL cache for idempotent API responses.

    The cache stores deep copies so FastAPI serialization or callers cannot
    mutate the shared value. It is intentionally bounded and process-local:
    this is a latency smoother, not a source of truth.
    """

    def __init__(self, *, max_entries: int = 256) -> None:
        self._lock = RLock()
        self._max_entries = max(1, max_entries)
        self._items: dict[CacheKey, tuple[float, Any]] = {}

    def get(self, key: CacheKey) -> Any | None:
        now = time.monotonic()
        with self._lock:
            item = self._items.get(key)
            if item is None:
                return None
            expires_at, value = item
            if expires_at <= now:
                self._items.pop(key, None)
                return None
            return deepcopy(value)

    def set(self, key: CacheKey, value: Any, ttl_seconds: float) -> Any:
        ttl = float(ttl_seconds or 0)
        if ttl <= 0:
            return value
        expires_at = time.monotonic() + ttl
        with self._lock:
            self._purge_expired_locked()
            if len(self._items) >= self._max_entries:
                oldest_key = min(self._items, key=lambda item_key: self._items[item_key][0])
                self._items.pop(oldest_key, None)
            self._items[key] = (expires_at, deepcopy(value))
        return value

    def clear(self, predicate: Callable[[CacheKey], bool] | None = None) -> None:
        with self._lock:
            if predicate is None:
                self._items.clear()
                return
            for key in list(self._items):
                if predicate(key):
                    self._items.pop(key, None)

    def _purge_expired_locked(self) -> None:
        now = time.monotonic()
        for key, (expires_at, _value) in list(self._items.items()):
            if expires_at <= now:
                self._items.pop(key, None)


etl_inventory_response_cache = TtlResponseCache(max_entries=128)
etl_schema_response_cache = TtlResponseCache(max_entries=512)
etl_preview_response_cache = TtlResponseCache(max_entries=128)


def clear_etl_response_caches(workflow_id: int | None = None) -> None:
    """Invalidate cached ETL inspection responses after cache/runtime changes."""

    if workflow_id is None:
        etl_inventory_response_cache.clear()
        etl_schema_response_cache.clear()
        etl_preview_response_cache.clear()
        return

    def matches_workflow(key: CacheKey) -> bool:
        kind = key[0] if key else None
        if kind == "inventory":
            return True
        return len(key) > 1 and key[1] == workflow_id

    etl_inventory_response_cache.clear(matches_workflow)
    etl_schema_response_cache.clear(matches_workflow)
    etl_preview_response_cache.clear(matches_workflow)
