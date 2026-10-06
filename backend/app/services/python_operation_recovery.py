"""Crash-safe recovery protocol for minioperations inside Python Projects.

The subprocess emits bounded JSON markers.  Dagflow persists every boundary
immediately and only builds a resume manifest from operations whose outcome is
known.  A write that started but did not commit is deliberately classified as
uncertain and is never retried automatically.
"""
from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Mapping

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.execution import Execution, NodeXCom
from ..models.python_operation_execution import PythonOperationExecution
from .xcom import upsert_node_xcom


PYTHON_OPERATION_CONTRACT = "dagflow.python_operation.v1"
PYTHON_OPERATION_MARKER = "::dagflow:operation "
PYTHON_OPERATION_CONTRACT_XCOM = "python_operation_contract"
PYTHON_OPERATION_CATALOG_XCOM = "python_operation_catalog"
PYTHON_OPERATION_SUMMARY_XCOM = "python_operation_summary"
PYTHON_OPERATION_MANIFESTS_KEY = "dagflow_python_operation_manifests"
MAX_OPERATION_MARKER_BYTES = 16_384
_OPERATION_KEY_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,254}$")
_HASH_RE = re.compile(r"^[a-f0-9]{64}$")
_EFFECTS = {"read", "write", "external", "unknown"}
_EVENTS = {
    "contract",
    "declared",
    "catalog_complete",
    "started",
    "committed",
    "failed",
    "uncertain",
    "skipped",
}
_EFFECTFUL = {"write", "external", "unknown"}


class PythonOperationProtocolError(RuntimeError):
    pass


class PythonProjectRecoveryBlocked(RuntimeError):
    """A Python Project retry was stopped before unsafe work could run."""



@dataclass(frozen=True)
class PythonProjectRecoveryAssessment:
    status: str
    message: str
    confirmed_operations: int
    pending_operations: int
    preserved_operations: int
    rerun_operations: int
    blocked_operations: int
    decision_digest: str
    catalog_complete: bool
    manifest: dict[str, Any]

    @property
    def protected(self) -> bool:
        return self.status == "protected"

    def public_payload(self) -> dict[str, Any]:
        return {
            "status": self.status,
            "message": self.message,
            "confirmed_operations": self.confirmed_operations,
            "pending_operations": self.pending_operations,
            "preserved_operations": self.preserved_operations,
            "rerun_operations": self.rerun_operations,
            "blocked_operations": self.blocked_operations,
            "decision_digest": self.decision_digest,
            "catalog_complete": self.catalog_complete,
        }


def _sha256(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _scoped_xcom_key(key: str, invocation_scope: str) -> str:
    """Keep one contract/catalog per invocation without changing legacy keys."""
    return f"{key}:{_sha256(invocation_scope)}" if invocation_scope else key


def _upsert_protocol_xcom(
    db: Session,
    *,
    execution_id: int,
    node_key: str,
    key: str,
    value: Mapping[str, Any],
    invocation_scope: str,
) -> None:
    payload = {**value, "invocation_scope": invocation_scope} if invocation_scope else dict(value)
    upsert_node_xcom(
        db,
        execution_id=execution_id,
        node_key=node_key,
        key=_scoped_xcom_key(key, invocation_scope),
        value=payload,
    )
    if invocation_scope:
        # The canonical key remains the latest snapshot used by existing UI.
        upsert_node_xcom(
            db,
            execution_id=execution_id,
            node_key=node_key,
            key=key,
            value=payload,
        )


def _stored_identity_hash(protocol_identity_hash: str, invocation_scope: str) -> str:
    return _sha256(protocol_identity_hash + invocation_scope) if invocation_scope else protocol_identity_hash


def _row_invocation_scope(row: PythonOperationExecution) -> str:
    metadata = row.event_metadata if isinstance(row.event_metadata, Mapping) else {}
    return str(metadata.get("invocation_scope") or "")


def _row_protocol_identity_hash(row: PythonOperationExecution) -> str:
    metadata = row.event_metadata if isinstance(row.event_metadata, Mapping) else {}
    return str(metadata.get("protocol_identity_hash") or row.identity_hash)


def _scope_metadata(invocation_scope: str, protocol_identity_hash: str) -> dict[str, str]:
    return (
        {"invocation_scope": invocation_scope, "protocol_identity_hash": protocol_identity_hash}
        if invocation_scope else {}
    )


def parse_python_operation_line(line: str) -> dict[str, Any] | None:
    stripped = str(line or "").strip()
    if not stripped.startswith(PYTHON_OPERATION_MARKER):
        return None
    if len(stripped.encode("utf-8", errors="replace")) > MAX_OPERATION_MARKER_BYTES:
        raise PythonOperationProtocolError("El checkpoint interno supera el tamaño permitido.")
    raw = stripped[len(PYTHON_OPERATION_MARKER):]
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise PythonOperationProtocolError("El checkpoint interno no contiene JSON válido.") from exc
    if not isinstance(payload, dict):
        raise PythonOperationProtocolError("El checkpoint interno debe ser un objeto JSON.")
    if payload.get("contract") != PYTHON_OPERATION_CONTRACT:
        raise PythonOperationProtocolError("Versión de checkpoints internos no soportada.")
    event = str(payload.get("event") or "").strip().lower()
    if event not in _EVENTS:
        raise PythonOperationProtocolError("Evento de checkpoint interno no soportado.")
    payload["event"] = event
    return payload


def _bounded_attempt(payload: Mapping[str, Any], fallback: int) -> int:
    try:
        return max(1, min(10_000, int(payload.get("attempt") or fallback)))
    except (TypeError, ValueError):
        return max(1, int(fallback or 1))


def _validated_hash(payload: Mapping[str, Any], key: str, *, required: bool = False) -> str | None:
    value = str(payload.get(key) or "").strip().lower()
    if not value and not required:
        return None
    if not _HASH_RE.fullmatch(value):
        raise PythonOperationProtocolError(f"El campo interno '{key}' no es una huella válida.")
    return value


def _operation_payload(payload: Mapping[str, Any]) -> tuple[str, str, str | None, str | None, str, bool]:
    operation_key = str(payload.get("operation") or "").strip()
    if not _OPERATION_KEY_RE.fullmatch(operation_key):
        raise PythonOperationProtocolError("El identificador de minioperación no es válido.")
    identity_hash = _validated_hash(payload, "identity_hash", required=True)
    idempotency_hash = _validated_hash(payload, "idempotency_key_hash")
    fingerprint = _validated_hash(payload, "fingerprint")
    effect = str(payload.get("effect") or "unknown").strip().lower()
    if effect not in _EFFECTS:
        raise PythonOperationProtocolError("El tipo de efecto de la minioperación no es válido.")
    expected_identity = _sha256(f"{operation_key}\0{idempotency_hash or ''}")
    if identity_hash != expected_identity:
        raise PythonOperationProtocolError("La identidad de la minioperación no coincide con su contenido.")
    resumable = bool(payload.get("resumable"))
    if resumable and effect in _EFFECTFUL and (not idempotency_hash or not fingerprint):
        raise PythonOperationProtocolError(
            "Una escritura recuperable requiere idempotencia y huella de contenido."
        )
    return operation_key, identity_hash, idempotency_hash, fingerprint, effect, resumable


def _operation_catalog_entry(
    *,
    operation_key: str,
    identity_hash: str,
    idempotency_hash: str | None,
    fingerprint: str | None,
    effect: str,
    resumable: bool,
) -> dict[str, Any]:
    return {
        "operation": operation_key,
        "identity_hash": identity_hash,
        "idempotency_key_hash": idempotency_hash,
        "fingerprint": fingerprint,
        "effect": effect,
        "resumable": bool(resumable),
    }


def _catalog_digest(rows: list[PythonOperationExecution]) -> str:
    entries = sorted(
        (
            _operation_catalog_entry(
                operation_key=row.operation_key,
                identity_hash=_row_protocol_identity_hash(row),
                idempotency_hash=row.idempotency_key_hash,
                fingerprint=row.fingerprint,
                effect=row.effect,
                resumable=row.resumable,
            )
            for row in rows
        ),
        key=lambda payload: (payload["identity_hash"], payload["operation"]),
    )
    return _sha256(json.dumps(entries, sort_keys=True, separators=(",", ":"), ensure_ascii=False))


def _row_matches_operation(
    row: PythonOperationExecution,
    *,
    operation_key: str,
    idempotency_hash: str | None,
    fingerprint: str | None,
    effect: str,
    resumable: bool,
) -> bool:
    return bool(
        row.operation_key == operation_key
        and row.idempotency_key_hash == idempotency_hash
        and row.fingerprint == fingerprint
        and row.effect == effect
        and bool(row.resumable) == bool(resumable)
    )


def _execution_root_id(execution: Execution) -> int:
    return int(execution.root_execution_id or execution.id)


def record_python_operation_event(
    db: Session,
    *,
    execution: Execution,
    node_key: str,
    payload: Mapping[str, Any],
    attempt: int,
    invocation_scope: str = "",
) -> str:
    """Persist one marker before acknowledging it to the subprocess log."""
    event = str(payload.get("event") or "")
    effective_attempt = _bounded_attempt(payload, attempt)
    if effective_attempt != max(1, int(attempt or 1)):
        raise PythonOperationProtocolError("El checkpoint pertenece a otro intento del nodo.")

    if event == "contract":
        if payload.get("strict") is not True:
            raise PythonOperationProtocolError(
                "El proyecto debe declarar que todas sus escrituras están protegidas."
            )
        _upsert_protocol_xcom(
            db,
            execution_id=execution.id,
            node_key=node_key,
            key=PYTHON_OPERATION_CONTRACT_XCOM,
            value={
                "contract": PYTHON_OPERATION_CONTRACT,
                "strict": True,
                "last_attempt": effective_attempt,
            },
            invocation_scope=invocation_scope,
        )
        db.commit()
        return "[dagflow] Protección interna activada para este proyecto Python."

    if event == "catalog_complete":
        try:
            count = int(payload.get("count"))
        except (TypeError, ValueError) as exc:
            raise PythonOperationProtocolError("El catálogo interno no indica una cantidad válida.") from exc
        if count < 0 or count > 100_000:
            raise PythonOperationProtocolError("La cantidad del catálogo interno está fuera de rango.")
        digest = _validated_hash(payload, "catalog_digest", required=True)
        rows = list(db.scalars(
            select(PythonOperationExecution)
            .where(PythonOperationExecution.execution_id == execution.id)
            .where(PythonOperationExecution.node_key == node_key)
        ).all())
        rows = [row for row in rows if _row_invocation_scope(row) == invocation_scope]
        if len(rows) != count or _catalog_digest(rows) != digest:
            raise PythonOperationProtocolError(
                "El catálogo interno no coincide con las minioperaciones declaradas."
            )
        _upsert_protocol_xcom(
            db,
            execution_id=execution.id,
            node_key=node_key,
            key=PYTHON_OPERATION_CATALOG_XCOM,
            value={
                "contract": PYTHON_OPERATION_CONTRACT,
                "complete": True,
                "count": count,
                "catalog_digest": digest,
                "last_attempt": effective_attempt,
            },
            invocation_scope=invocation_scope,
        )
        db.commit()
        return f"[dagflow] Catálogo interno completo: {count} minioperación(es)."

    operation_key, protocol_identity_hash, idempotency_hash, fingerprint, effect, resumable = _operation_payload(payload)
    identity_hash = _stored_identity_hash(protocol_identity_hash, invocation_scope)
    scope_metadata = _scope_metadata(invocation_scope, protocol_identity_hash)
    row = db.scalar(
        select(PythonOperationExecution)
        .where(PythonOperationExecution.execution_id == execution.id)
        .where(PythonOperationExecution.node_key == node_key)
        .where(PythonOperationExecution.identity_hash == identity_hash)
    )
    now = datetime.utcnow()

    if event == "declared":
        if row is None:
            row = PythonOperationExecution(
                execution_id=execution.id,
                root_execution_id=_execution_root_id(execution),
                node_key=node_key,
                operation_key=operation_key,
                identity_hash=identity_hash,
                idempotency_key_hash=idempotency_hash,
                fingerprint=fingerprint,
                effect=effect,
                status="declared",
                resumable=resumable,
                attempt=effective_attempt,
                event_metadata=scope_metadata,
            )
            db.add(row)
        elif not _row_matches_operation(
            row,
            operation_key=operation_key,
            idempotency_hash=idempotency_hash,
            fingerprint=fingerprint,
            effect=effect,
            resumable=resumable,
        ):
            raise PythonOperationProtocolError(
                f"La declaración de '{operation_key}' cambió dentro de la ejecución."
            )
        elif row.status == "declared":
            row.attempt = effective_attempt
        db.commit()
        return f"[dagflow] Minioperación declarada: {operation_key}."

    if event == "started":
        catalog_row = db.scalar(
            select(NodeXCom)
            .where(NodeXCom.execution_id == execution.id)
            .where(NodeXCom.node_key == node_key)
            .where(NodeXCom.key == _scoped_xcom_key(PYTHON_OPERATION_CATALOG_XCOM, invocation_scope))
        )
        catalog = catalog_row.value if catalog_row and isinstance(catalog_row.value, Mapping) else {}
        if catalog.get("complete") is True and row is None:
            raise PythonOperationProtocolError(
                f"La minioperación '{operation_key}' no estaba incluida en el catálogo completo."
            )
        if row is not None and row.status in {"committed", "skipped"} and row.effect == "read":
            if row.fingerprint != fingerprint or effect != "read":
                raise PythonOperationProtocolError(
                    f"La minioperación de lectura '{operation_key}' cambió dentro del mismo intento."
                )
            row.status = "started"
            row.attempt = effective_attempt
            row.started_at = now
            row.finished_at = None
            row.error_message = None
            db.commit()
            return f"[dagflow] Minioperación de lectura reiniciada: {operation_key}."
        if row is not None and row.status in {"committed", "skipped", "uncertain"}:
            raise PythonOperationProtocolError(
                f"La minioperación '{operation_key}' intentó reutilizar una identidad ya cerrada."
            )
        if row is None:
            row = PythonOperationExecution(
                execution_id=execution.id,
                root_execution_id=_execution_root_id(execution),
                node_key=node_key,
                operation_key=operation_key,
                identity_hash=identity_hash,
                idempotency_key_hash=idempotency_hash,
                fingerprint=fingerprint,
                effect=effect,
                status="started",
                resumable=resumable,
                attempt=effective_attempt,
                started_at=now,
                event_metadata=scope_metadata,
            )
            db.add(row)
        else:
            if not _row_matches_operation(
                row,
                operation_key=operation_key,
                idempotency_hash=idempotency_hash,
                fingerprint=fingerprint,
                effect=effect,
                resumable=resumable,
            ):
                raise PythonOperationProtocolError(
                    f"La minioperación '{operation_key}' cambió dentro del mismo intento."
                )
            row.status = "started"
            row.attempt = effective_attempt
            row.started_at = now
            row.finished_at = None
            row.error_message = None
        db.commit()
        return f"[dagflow] Minioperación iniciada: {operation_key}."

    if event == "skipped":
        source_operation_id = payload.get("source_operation_id")
        try:
            source_operation_id = int(source_operation_id)
        except (TypeError, ValueError):
            raise PythonOperationProtocolError("El checkpoint reutilizado no identifica su origen.")
        source = db.get(PythonOperationExecution, source_operation_id)
        if (
            source is None
            or source.root_execution_id != _execution_root_id(execution)
            or source.node_key != node_key
            or _row_invocation_scope(source) != invocation_scope
            or source.identity_hash != identity_hash
            or _row_protocol_identity_hash(source) != protocol_identity_hash
            or source.status not in {"committed", "skipped"}
            or source.fingerprint != fingerprint
        ):
            raise PythonOperationProtocolError("El checkpoint que se intenta reutilizar no es verificable.")
        if row is source:
            metadata = dict(row.event_metadata or {})
            metadata["skip_count"] = int(metadata.get("skip_count") or 0) + 1
            metadata["last_skipped_attempt"] = effective_attempt
            row.event_metadata = metadata
            db.commit()
            return f"[dagflow] Minioperación ya confirmada; se conserva sin repetir: {operation_key}."
        if row is None:
            row = PythonOperationExecution(
                execution_id=execution.id,
                root_execution_id=_execution_root_id(execution),
                node_key=node_key,
                operation_key=operation_key,
                identity_hash=identity_hash,
                idempotency_key_hash=idempotency_hash,
                fingerprint=fingerprint,
                effect=effect,
                status="skipped",
                resumable=True,
                source_operation_id=source.id,
                attempt=effective_attempt,
                started_at=now,
                finished_at=now,
                event_metadata=scope_metadata,
            )
            db.add(row)
        else:
            row.status = "skipped"
            row.source_operation_id = source.id
            row.attempt = effective_attempt
            row.event_metadata = {**dict(row.event_metadata or {}), **scope_metadata}
            row.finished_at = now
        db.commit()
        return f"[dagflow] Minioperación ya confirmada; se conserva sin repetir: {operation_key}."

    if row is None or row.status != "started" or row.attempt != effective_attempt:
        raise PythonOperationProtocolError(
            f"La minioperación '{operation_key}' se cerró sin un inicio durable verificable."
        )
    if row.fingerprint != fingerprint or row.effect != effect:
        raise PythonOperationProtocolError(
            f"La minioperación '{operation_key}' cambió antes de cerrar su checkpoint."
        )

    if event == "committed":
        row.status = "committed"
    elif event == "failed":
        row.status = "uncertain" if effect in _EFFECTFUL else "failed"
    else:
        row.status = "uncertain"
    row.finished_at = now
    error = str(payload.get("error") or "").strip()
    row.error_message = error[:1000] or None
    db.commit()
    if row.status == "committed":
        return f"[dagflow] Minioperación confirmada: {operation_key}."
    if row.status == "uncertain":
        return f"[dagflow] Resultado incierto; Dagflow no repetirá automáticamente: {operation_key}."
    return f"[dagflow] Minioperación de lectura fallida: {operation_key}."


def finalize_python_operation_attempt(
    db: Session,
    *,
    execution_id: int,
    node_key: str,
    attempt: int,
    invocation_scope: str = "",
) -> dict[str, Any]:
    scoped_rows = db.scalars(
        select(PythonOperationExecution)
        .where(PythonOperationExecution.execution_id == execution_id)
        .where(PythonOperationExecution.node_key == node_key)
    ).all()
    scoped_rows = [row for row in scoped_rows if _row_invocation_scope(row) == invocation_scope]
    rows = [row for row in scoped_rows if row.attempt == attempt]
    same_row_skips = [
        row for row in scoped_rows
        if row.attempt != attempt
        and row.status in {"committed", "skipped"}
        and int((row.event_metadata or {}).get("last_skipped_attempt") or 0) == attempt
    ]
    now = datetime.utcnow()
    for row in rows:
        if row.status != "started":
            continue
        row.status = "uncertain" if row.effect in _EFFECTFUL else "failed"
        row.finished_at = now
        row.error_message = row.error_message or "El proceso terminó sin cerrar este checkpoint."
    summary = {
        "contract": PYTHON_OPERATION_CONTRACT,
        "attempt": int(attempt),
        "committed": sum(row.status in {"committed", "skipped"} for row in rows) + len(same_row_skips),
        "failed": sum(row.status == "failed" for row in rows),
        "uncertain": sum(row.status == "uncertain" for row in rows),
        "not_started": sum(row.status == "declared" for row in rows),
    }
    upsert_node_xcom(
        db,
        execution_id=execution_id,
        node_key=node_key,
        key=PYTHON_OPERATION_SUMMARY_XCOM,
        value=summary,
    )
    db.commit()
    return summary


def mark_python_operation_contract_missing(
    db: Session,
    *,
    execution_id: int,
    node_key: str,
    attempt: int,
    invocation_scope: str = "",
) -> None:
    _upsert_protocol_xcom(
        db,
        execution_id=execution_id,
        node_key=node_key,
        key=PYTHON_OPERATION_CONTRACT_XCOM,
        value={
            "contract": PYTHON_OPERATION_CONTRACT,
            "strict": False,
            "last_attempt": int(attempt),
            "reason": "missing_declaration",
        },
        invocation_scope=invocation_scope,
    )
    db.commit()


def current_attempt_declared(
    db: Session,
    *,
    execution_id: int,
    node_key: str,
    attempt: int,
    invocation_scope: str = "",
) -> bool:
    row = db.scalar(
        select(NodeXCom)
        .where(NodeXCom.execution_id == execution_id)
        .where(NodeXCom.node_key == node_key)
        .where(NodeXCom.key == _scoped_xcom_key(PYTHON_OPERATION_CONTRACT_XCOM, invocation_scope))
    )
    value = row.value if row and isinstance(row.value, Mapping) else {}
    return bool(value.get("strict") is True and int(value.get("last_attempt") or 0) == int(attempt))


def _lineage_execution_ids(db: Session, source: Execution) -> list[int]:
    ids: list[int] = []
    seen: set[int] = set()
    current: Execution | None = source
    while current is not None and current.id not in seen:
        ids.append(int(current.id))
        seen.add(int(current.id))
        current = db.get(Execution, current.parent_execution_id) if current.parent_execution_id else None
    ids.reverse()
    return ids


def _latest_protocol_value(
    db: Session,
    *,
    lineage_ids: list[int],
    node_key: str,
    key: str,
    invocation_scope: str,
) -> Mapping[str, Any]:
    lineage_position = {execution_id: index for index, execution_id in enumerate(lineage_ids)}
    rows = db.scalars(
        select(NodeXCom)
        .where(NodeXCom.execution_id.in_(lineage_ids))
        .where(NodeXCom.node_key == node_key)
        .where(NodeXCom.key == _scoped_xcom_key(key, invocation_scope))
    ).all()
    latest = max(
        rows,
        key=lambda row: (lineage_position.get(int(row.execution_id), -1), int(row.id)),
        default=None,
    )
    value = latest.value if latest and isinstance(latest.value, Mapping) else {}
    # The canonical key is also a mirror of the latest scoped invocation.
    # Never use that mirror as the unscoped contract.
    return value if str(value.get("invocation_scope") or "") == invocation_scope else {}


def _latest_canonical_invocation_scope(
    db: Session,
    *,
    lineage_ids: list[int],
    node_key: str,
) -> str | None:
    lineage_position = {execution_id: index for index, execution_id in enumerate(lineage_ids)}
    rows = db.scalars(
        select(NodeXCom)
        .where(NodeXCom.execution_id.in_(lineage_ids))
        .where(NodeXCom.node_key == node_key)
        .where(NodeXCom.key == PYTHON_OPERATION_CONTRACT_XCOM)
    ).all()
    latest = max(
        rows,
        key=lambda row: (lineage_position.get(int(row.execution_id), -1), int(row.id)),
        default=None,
    )
    if latest is None:
        return None
    value = latest.value if isinstance(latest.value, Mapping) else {}
    return str(value.get("invocation_scope") or "")


def _contract_strict_for_scope(
    db: Session,
    *,
    lineage_ids: list[int],
    node_key: str,
    invocation_scope: str,
) -> bool:
    value = _latest_protocol_value(
        db,
        lineage_ids=lineage_ids,
        node_key=node_key,
        key=PYTHON_OPERATION_CONTRACT_XCOM,
        invocation_scope=invocation_scope,
    )
    return value.get("strict") is True


def _latest_python_operation_state(
    db: Session,
    *,
    source_execution: Execution,
    node_key: str,
    invocation_scope: str | None = "",
) -> tuple[bool, list[int], list[PythonOperationExecution]]:
    """Return the contract and latest durable row for every operation identity."""
    lineage_ids = _lineage_execution_ids(db, source_execution)
    lineage_position = {execution_id: index for index, execution_id in enumerate(lineage_ids)}
    rows = db.scalars(
        select(PythonOperationExecution)
        .where(PythonOperationExecution.execution_id.in_(lineage_ids))
        .where(PythonOperationExecution.node_key == node_key)
        .order_by(PythonOperationExecution.id.asc())
    ).all()
    if invocation_scope is not None:
        rows = [row for row in rows if _row_invocation_scope(row) == invocation_scope]
    scopes = {invocation_scope} if invocation_scope is not None else {
        _row_invocation_scope(row) for row in rows
    }
    if invocation_scope is None:
        latest_scope = _latest_canonical_invocation_scope(
            db, lineage_ids=lineage_ids, node_key=node_key
        )
        if latest_scope is not None:
            scopes.add(latest_scope)
    if not scopes:
        scopes = {""}
    strict_contract = all(
        _contract_strict_for_scope(
            db,
            lineage_ids=lineage_ids,
            node_key=node_key,
            invocation_scope=scope,
        )
        for scope in scopes
    )
    latest_by_identity: dict[str, PythonOperationExecution] = {}
    for row in rows:
        current = latest_by_identity.get(row.identity_hash)
        if current is None or (
            lineage_position.get(int(row.execution_id), -1), int(row.id)
        ) > (
            lineage_position.get(int(current.execution_id), -1), int(current.id)
        ):
            latest_by_identity[row.identity_hash] = row
    latest_rows = sorted(
        latest_by_identity.values(),
        key=lambda row: (lineage_position.get(int(row.execution_id), -1), int(row.id)),
    )
    return strict_contract, lineage_ids, latest_rows


def _latest_catalog_complete(
    db: Session,
    *,
    lineage_ids: list[int],
    node_key: str,
    invocation_scope: str | None = "",
    scopes: set[str] | None = None,
) -> bool:
    active_scopes = scopes if scopes is not None else {invocation_scope or ""}
    return bool(active_scopes) and all(
        _latest_protocol_value(
            db,
            lineage_ids=lineage_ids,
            node_key=node_key,
            key=PYTHON_OPERATION_CATALOG_XCOM,
            invocation_scope=scope,
        ).get("complete") is True
        for scope in active_scopes
    )


def _operation_recovery_decision(
    row: PythonOperationExecution,
    *,
    strict_contract: bool,
    execution_live: bool,
) -> tuple[str, str, str]:
    """Classify one row using exactly the same rules used by recovery."""
    if not strict_contract:
        return (
            "block",
            "contract_missing",
            "El proyecto no confirmó que todas sus escrituras usan checkpoints internos.",
        )
    if row.status == "declared":
        return (
            "rerun",
            "operation_not_started",
            "La minioperación estaba declarada, pero el proceso falló antes de iniciarla.",
        )
    if row.status == "started" and execution_live:
        return "running", "operation_running", "La minioperación está en curso."
    if row.effect == "read":
        if row.status in {"committed", "skipped"}:
            return (
                "rerun",
                "read_result_not_persisted",
                "La lectura terminó, pero su resultado vivía en memoria y se calculará nuevamente.",
            )
        if row.status in {"failed", "started", "uncertain"}:
            return (
                "rerun",
                "read_safe_to_repeat",
                "La lectura puede ejecutarse nuevamente sin duplicar efectos externos.",
            )
    if row.status in {"uncertain", "started"} and row.effect in _EFFECTFUL:
        return (
            "block",
            "effect_outcome_uncertain",
            "Dagflow no puede confirmar si el efecto terminó y bloqueó su repetición automática.",
        )
    if row.status in {"committed", "skipped"} and row.effect in _EFFECTFUL:
        if row.resumable and row.idempotency_key_hash and row.fingerprint:
            return (
                "preserve",
                "confirmed_effect_preserved",
                "El efecto fue confirmado y se conservará sin repetirlo.",
            )
        return (
            "block",
            "idempotency_not_verifiable",
            "El efecto terminó, pero no tiene idempotencia y huella verificables.",
        )
    return (
        "block",
        "unsupported_operation_state",
        "El estado de esta minioperación no permite una recuperación automática segura.",
    )


def build_python_operation_map(
    db: Session,
    *,
    source_execution: Execution,
    node_key: str,
    offset: int = 0,
    limit: int = 100,
    invocation_scope: str | None = None,
) -> dict[str, Any]:
    """Build a safe, paginated read model without exposing hashes or raw SQL."""
    strict_contract, lineage_ids, rows = _latest_python_operation_state(
        db,
        source_execution=source_execution,
        node_key=node_key,
        invocation_scope=invocation_scope,
    )
    scopes = {_row_invocation_scope(row) for row in rows}
    if invocation_scope is not None:
        scopes.add(invocation_scope)
    else:
        latest_scope = _latest_canonical_invocation_scope(
            db, lineage_ids=lineage_ids, node_key=node_key
        )
        if latest_scope is not None:
            scopes.add(latest_scope)
    scope_contracts = {
        scope: _contract_strict_for_scope(
            db,
            lineage_ids=lineage_ids,
            node_key=node_key,
            invocation_scope=scope,
        )
        for scope in scopes
    }
    catalog_complete = _latest_catalog_complete(
        db,
        lineage_ids=lineage_ids,
        node_key=node_key,
        invocation_scope=invocation_scope,
        scopes=scopes if scopes else None,
    )
    live_statuses = {"pending", "queued", "running", "paused"}
    execution_status = getattr(source_execution.status, "value", source_execution.status)
    execution_live = str(execution_status or "").lower() in live_statuses
    decisions: list[dict[str, Any]] = []
    digest_rows: list[dict[str, Any]] = []
    source_ids = {int(row.source_operation_id) for row in rows if row.source_operation_id}
    source_rows = {
        row.id: row
        for row in db.scalars(
            select(PythonOperationExecution).where(PythonOperationExecution.id.in_(source_ids))
        ).all()
    } if source_ids else {}

    for row in rows:
        action, reason_code, reason = _operation_recovery_decision(
            row,
            strict_contract=scope_contracts.get(_row_invocation_scope(row), strict_contract),
            execution_live=execution_live and int(row.execution_id) == int(source_execution.id),
        )
        source_row = source_rows.get(int(row.source_operation_id)) if row.source_operation_id else None
        duration_ms = None
        if row.started_at and row.finished_at and row.finished_at >= row.started_at:
            duration_ms = int((row.finished_at - row.started_at).total_seconds() * 1000)
        decisions.append({
            "operation_id": int(row.id),
            "operation_key": row.operation_key,
            "invocation_scope": _row_invocation_scope(row),
            "effect": row.effect,
            "status": row.status,
            "recovery_action": action,
            "reason_code": reason_code,
            "reason": reason,
            "resumable": bool(row.resumable),
            "attempt": int(row.attempt or 1),
            "observed_execution_id": int(row.execution_id),
            "reused_from_execution_id": int(source_row.execution_id) if source_row else None,
            "started_at": row.started_at,
            "finished_at": row.finished_at,
            "duration_ms": duration_ms,
            "error_type": row.error_message,
        })
        digest_rows.append({
            "identity": row.identity_hash,
            "execution_id": int(row.execution_id),
            "attempt": int(row.attempt or 1),
            "status": row.status,
            "effect": row.effect,
            "resumable": bool(row.resumable),
            "idempotency": row.idempotency_key_hash,
            "fingerprint": row.fingerprint,
            "action": action,
        })

    counts = {
        action: sum(item["recovery_action"] == action for item in decisions)
        for action in ("preserve", "rerun", "block", "running")
    }
    if not strict_contract:
        assessment_status = "not_compatible"
        assessment_message = (
            "Este proyecto no confirmó checkpoints internos. Dagflow bloqueó el reintento para evitar "
            "repetir consultas o escrituras ya ejecutadas."
        )
    elif counts["block"]:
        assessment_status = "review_required"
        assessment_message = (
            f"{counts['block']} minioperación(es) requieren revisión. Dagflow no ejecutará nada "
            "automáticamente mientras exista un efecto incierto."
        )
    else:
        assessment_status = "protected"
        assessment_message = (
            f"Dagflow conservará {counts['preserve']} efecto(s) confirmado(s) y ejecutará nuevamente "
            f"{counts['rerun']} operación(es) seguras."
            if decisions
            else "El fallo ocurrió antes del primer efecto observado; el proyecto puede iniciar de forma segura."
        )

    digest = _sha256(json.dumps({
        "contract": PYTHON_OPERATION_CONTRACT,
        "strict": strict_contract,
        "catalog_complete": catalog_complete,
        "lineage": lineage_ids,
        "node_key": node_key,
        "invocation_scope": invocation_scope,
        "operations": digest_rows,
    }, sort_keys=True, separators=(",", ":"), ensure_ascii=False))
    bounded_offset = max(0, int(offset or 0))
    bounded_limit = max(1, min(500, int(limit or 100)))
    return {
        "contract": PYTHON_OPERATION_CONTRACT,
        "execution_id": int(source_execution.id),
        "root_execution_id": _execution_root_id(source_execution),
        "node_key": node_key,
        "invocation_scope": invocation_scope,
        "strict_contract": strict_contract,
        "assessment_status": assessment_status,
        "assessment_message": assessment_message,
        "decision_digest": digest,
        "catalog_complete": catalog_complete,
        "total": len(decisions),
        "preserved_operations": counts["preserve"],
        "rerun_operations": counts["rerun"],
        "blocked_operations": counts["block"],
        "running_operations": counts["running"],
        "offset": bounded_offset,
        "limit": bounded_limit,
        "operations": decisions[bounded_offset:bounded_offset + bounded_limit],
    }


def assess_python_project_recovery(
    db: Session,
    *,
    source_execution: Execution,
    node_key: str,
    invocation_scope: str = "",
) -> PythonProjectRecoveryAssessment:
    operation_map = build_python_operation_map(
        db,
        source_execution=source_execution,
        node_key=node_key,
        limit=500,
        invocation_scope=invocation_scope,
    )
    if not operation_map["strict_contract"]:
        return PythonProjectRecoveryAssessment(
            status="not_compatible",
            message=operation_map["assessment_message"],
            confirmed_operations=0,
            pending_operations=0,
            preserved_operations=0,
            rerun_operations=0,
            blocked_operations=operation_map["blocked_operations"],
            decision_digest=operation_map["decision_digest"],
            catalog_complete=operation_map["catalog_complete"],
            manifest={},
        )

    if operation_map["blocked_operations"]:
        return PythonProjectRecoveryAssessment(
            status="review_required",
            message=operation_map["assessment_message"],
            confirmed_operations=operation_map["preserved_operations"],
            pending_operations=operation_map["rerun_operations"] + operation_map["blocked_operations"],
            preserved_operations=operation_map["preserved_operations"],
            rerun_operations=operation_map["rerun_operations"],
            blocked_operations=operation_map["blocked_operations"],
            decision_digest=operation_map["decision_digest"],
            catalog_complete=operation_map["catalog_complete"],
            manifest={},
        )

    _, _, rows = _latest_python_operation_state(
        db,
        source_execution=source_execution,
        node_key=node_key,
        invocation_scope=invocation_scope,
    )
    # The read model is paginated, while the execution manifest must always
    # include every protected operation.  Classify the complete ledger again
    # here so UI pagination can never change recovery semantics.
    preserved = [
        row
        for row in rows
        if _operation_recovery_decision(
            row,
            strict_contract=True,
            execution_live=False,
        )[0] == "preserve"
    ]
    manifest_operations = {
        _row_protocol_identity_hash(row): {
            "operation": row.operation_key,
            "fingerprint": row.fingerprint,
            "effect": row.effect,
            "source_operation_id": row.id,
        }
        for row in preserved
    }
    return PythonProjectRecoveryAssessment(
        status="protected",
        message=operation_map["assessment_message"],
        confirmed_operations=operation_map["preserved_operations"],
        pending_operations=operation_map["rerun_operations"],
        preserved_operations=operation_map["preserved_operations"],
        rerun_operations=operation_map["rerun_operations"],
        blocked_operations=0,
        decision_digest=operation_map["decision_digest"],
        catalog_complete=operation_map["catalog_complete"],
        manifest={
            "contract": PYTHON_OPERATION_CONTRACT,
            "source_execution_id": source_execution.id,
            "node_key": node_key,
            "operations": manifest_operations,
        },
    )


def recovery_source_for_python_project(
    db: Session,
    *,
    execution: Execution,
    node_key: str,
    retry_attempt: int,
) -> Execution | None:
    run_config = dict(execution.run_config or {})
    if str(run_config.get("dagflow_scope") or "").startswith("recovery_"):
        try:
            source_id = int(run_config.get("dagflow_recovery_source_execution_id"))
        except (TypeError, ValueError):
            return None
        return db.get(Execution, source_id)
    return execution if int(retry_attempt or 1) > 1 else None
