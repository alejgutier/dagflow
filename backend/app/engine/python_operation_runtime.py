"""Standalone runtime copied beside a Python Project before execution.

This module intentionally imports only Python's standard library because the
project virtual environment does not need Dagflow installed.  Public projects
import the copied module as ``dagflow_recovery``.
"""
from __future__ import annotations

import functools
import hashlib
import json
import os
from pathlib import Path
from typing import Any, Callable, Iterable


CONTRACT = "dagflow.python_operation.v1"
MARKER = "::dagflow:operation "
_EFFECTS = {"read", "write", "external", "unknown"}
_EFFECTFUL = {"write", "external", "unknown"}
_ENABLED = False


class RecoveryConflict(RuntimeError):
    """The current operation no longer matches its durable checkpoint."""


def _attempt() -> int:
    try:
        return max(1, int(os.environ.get("DAGFLOW_OPERATION_ATTEMPT", "1")))
    except ValueError:
        return 1


def _hash_text(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _stable_value(value: Any) -> str:
    if isinstance(value, bytes):
        return value.decode("utf-8", errors="replace")
    if isinstance(value, str):
        return value
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)


def _emit(event: str, **payload: Any) -> None:
    message = {
        "contract": CONTRACT,
        "event": event,
        "attempt": _attempt(),
        **payload,
    }
    print(MARKER + json.dumps(message, ensure_ascii=False, separators=(",", ":")), flush=True)


def _manifest() -> dict[str, Any]:
    path = os.environ.get("DAGFLOW_OPERATION_MANIFEST", "").strip()
    if not path:
        return {}
    try:
        value = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    return value if isinstance(value, dict) else {}


def _catalog_digest(operations: list["_Operation"]) -> str:
    entries = sorted(
        (operation._payload() for operation in operations),
        key=lambda payload: (payload["identity_hash"], payload["operation"]),
    )
    return _hash_text(json.dumps(entries, sort_keys=True, separators=(",", ":"), ensure_ascii=False))


def declare_operations(operations: Iterable["_Operation"]) -> None:
    """Declare the complete minioperation catalog before business work starts.

    Declaring a catalog lets Dagflow distinguish an operation that never
    started from one that the process simply failed to report.  It is optional
    for backwards compatibility, but strongly recommended for new projects.
    """
    if not _ENABLED:
        raise RuntimeError("Llama enable_recovery() antes de declarar el catálogo.")
    declared = list(operations)
    seen: set[str] = set()
    for item in declared:
        if not isinstance(item, _Operation):
            raise TypeError("El catálogo solo acepta objetos creados con operation().")
        if item.identity_hash in seen:
            raise ValueError(f"La minioperación '{item.key}' está repetida en el catálogo.")
        seen.add(item.identity_hash)
        _emit("declared", **item._payload())
    _emit("catalog_complete", count=len(declared), catalog_digest=_catalog_digest(declared))


def enable_recovery(operations: Iterable["_Operation"] | None = None) -> None:
    """Enable strict checkpoints and optionally declare their full catalog."""
    global _ENABLED
    if not _ENABLED:
        _ENABLED = True
        _emit("contract", strict=True)
    if operations is not None:
        declare_operations(operations)


class _Operation:
    def __init__(
        self,
        key: str,
        *,
        idempotency_key: Any = None,
        fingerprint: Any = None,
        effect: str = "unknown",
    ) -> None:
        self.key = str(key or "").strip()
        self.effect = str(effect or "unknown").strip().lower()
        if self.effect not in _EFFECTS:
            raise ValueError("effect debe ser read, write, external o unknown")
        self._raw_idempotency = "" if idempotency_key is None else _stable_value(idempotency_key)
        self._raw_fingerprint = fingerprint
        self.idempotency_key_hash = _hash_text(self._raw_idempotency) if self._raw_idempotency else None
        self.fingerprint = _hash_text(_stable_value(fingerprint)) if fingerprint is not None else None
        self.identity_hash = _hash_text(f"{self.key}\0{self.idempotency_key_hash or ''}")
        self.resumable = self.effect not in _EFFECTFUL or bool(
            self.idempotency_key_hash and self.fingerprint
        )
        self.should_run = True
        self._started = False
        self._source_operation_id: int | None = None

    def _payload(self) -> dict[str, Any]:
        return {
            "operation": self.key,
            "identity_hash": self.identity_hash,
            "idempotency_key_hash": self.idempotency_key_hash,
            "fingerprint": self.fingerprint,
            "effect": self.effect,
            "resumable": self.resumable,
        }

    def __enter__(self) -> "_Operation":
        if not _ENABLED:
            raise RuntimeError("Llama enable_recovery() antes de declarar minioperaciones.")
        operations = _manifest().get("operations") or {}
        source = operations.get(self.identity_hash) if isinstance(operations, dict) else None
        if isinstance(source, dict) and self.effect in _EFFECTFUL:
            source_fingerprint = source.get("fingerprint")
            if source_fingerprint != self.fingerprint:
                raise RecoveryConflict(
                    f"La minioperación '{self.key}' cambió después de ser confirmada. "
                    "Usa una nueva idempotency_key o inicia una ejecución completa."
                )
            self.should_run = False
            self._source_operation_id = int(source["source_operation_id"])
            _emit("skipped", **self._payload(), source_operation_id=self._source_operation_id)
            return self
        _emit("started", **self._payload())
        self._started = True
        return self

    def __exit__(self, exc_type, exc, _tb) -> bool:
        if not self._started:
            return False
        if exc is None:
            _emit("committed", **self._payload())
            return False
        event = "uncertain" if self.effect in _EFFECTFUL else "failed"
        # Exception messages can contain SQL literals or credentials.  The
        # regular process log already reports the error through Dagflow's log
        # sanitizer; the durable ledger stores only the exception class.
        error = getattr(exc_type, "__name__", "Exception")
        _emit(event, **self._payload(), error=error)
        return False

    def __call__(self, function: Callable[..., Any]) -> Callable[..., Any]:
        @functools.wraps(function)
        def wrapped(*args: Any, **kwargs: Any) -> Any:
            checkpoint = _Operation(
                self.key,
                idempotency_key=self._raw_idempotency or None,
                fingerprint=self._raw_fingerprint,
                effect=self.effect,
            )
            with checkpoint as active:
                if not active.should_run:
                    return None
                return function(*args, **kwargs)
        return wrapped

    def run(self, function: Callable[..., Any], *args: Any, **kwargs: Any) -> Any:
        """Run a callable behind this checkpoint with minimal adoption code."""
        checkpoint = _Operation(
            self.key,
            idempotency_key=self._raw_idempotency or None,
            fingerprint=self._raw_fingerprint,
            effect=self.effect,
        )
        with checkpoint as active:
            if not active.should_run:
                return None
            return function(*args, **kwargs)


def operation(
    key: str,
    *,
    idempotency_key: Any = None,
    fingerprint: Any = None,
    effect: str = "unknown",
) -> _Operation:
    """Create a durable minioperation checkpoint.

    Effectful operations are recoverable only when both ``idempotency_key``
    and ``fingerprint`` are present.  The raw values never leave the process;
    only SHA-256 hashes are emitted.
    """
    return _Operation(
        key,
        idempotency_key=idempotency_key,
        fingerprint=fingerprint,
        effect=effect,
    )
