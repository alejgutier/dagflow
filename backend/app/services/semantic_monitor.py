"""Owner-only monitoring of Impala schemas. Nothing here publishes an executable data source."""
from __future__ import annotations

from datetime import datetime, timedelta
import getpass
import hashlib
import json
import logging
import socket
import threading

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import defer

from ..config import settings
from ..database import SessionLocal
from ..models.integration_connection import IntegrationConnection
from ..models.semantic_monitor import SemanticMonitor
from .development_nodes import SEMANTIC_ENTERPRISE_REVISION, active_development_nodes
from .semantic_advisor import _plain, _RELATED, _role, _terms, _topics, exclusion_reason
from .semantic_impala import DISCOVERY_SECONDS, ImpalaScope, _connections, _dsn, discover_impala


class MonitorInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    scope: ImpalaScope
    interval_minutes: int = Field(default=60, ge=5, le=1440)


class MonitorState(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    enabled: bool


_UNAVAILABLE = "Seguimiento de Impala no disponible para esta cuenta y equipo."
_CONNECTION = "Revisa la conexión de Impala. Si cambió el origen, crea un seguimiento nuevo."
_MAX_CHANGES = 100


def _now():
    return datetime.utcnow()


def _iso(instant):
    return instant.isoformat(timespec="seconds") + "Z" if instant else None


def _hash(*items):
    return hashlib.sha256(json.dumps(items).encode("utf-8")).hexdigest()


def _runtime():
    # An exported or restored database must not start checking a same-named DSN on another host.
    return _hash(socket.gethostname(), getpass.getuser(), settings.auth_enabled)


def _configured():
    if not settings.local_library_mode:
        return False
    if settings.auth_enabled:
        return bool(settings.development_admin_email.strip())
    return settings.desktop_development_enabled


def _authorized(db, owner_id):
    return (_configured() and type(owner_id) is int and owner_id > 0
            and SEMANTIC_ENTERPRISE_REVISION in active_development_nodes(db, owner_id).get("semantic", ()))


def _require(db, owner_id):
    if not _authorized(db, owner_id):
        raise ValueError(_UNAVAILABLE)


def _origins(db, owner_id):
    stmt = _connections(owner_id).add_columns(IntegrationConnection.created_at)
    return {r.id: _hash(r.created_at.isoformat(), dsn) for r in db.execute(stmt) if (dsn := _dsn(r.config))}


def _scope(row):
    return ImpalaScope(connection_id=row.connection_id, database=row.database_name, tables=row.tables)


def _owned(owner_id):
    return (SemanticMonitor.owner_id == owner_id, SemanticMonitor.runtime_key == _runtime())


def _load(db, owner_id, monitor_id):
    _require(db, owner_id)
    row = db.scalar(select(SemanticMonitor).where(*_owned(owner_id), SemanticMonitor.id == monitor_id)
                    .execution_options(populate_existing=True))
    if row is None:
        raise ValueError(_UNAVAILABLE)
    return row


def _public(row, origins):
    available = origins.get(row.connection_id) == row.connection_key
    running = row.lease_until and row.lease_until > _now()
    status = ("unavailable" if not available else "paused" if not row.enabled else
              "running" if running else row.status)
    visible = status == "ok"
    return {
        "id": row.id, "enabled": row.enabled, "status": status, "interval_minutes": row.interval_minutes,
        "scope": _scope(row).model_dump() if available else {"connection_id": row.connection_id, "database": "", "tables": []},
        "last_check": _iso(row.last_check), "next_check": _iso(row.next_check) if available else None,
        "failures": row.failures, "changed_at": _iso(row.changed_at) if visible else None,
        "table_count": row.table_count if visible else 0, "column_count": row.column_count if visible else 0,
        "changes": [dict(item, opportunity=_opportunity(item)) for item in row.changes] if visible else [],
        "change_count": row.change_count if visible else 0,
    }


def _result(db, owner_id, monitor_id):
    return _public(_load(db, owner_id, monitor_id), _origins(db, owner_id))


def list_monitors(db, owner_id):
    _require(db, owner_id)
    origins = _origins(db, owner_id)
    rows = db.scalars(select(SemanticMonitor).options(defer(SemanticMonitor.snapshot)).where(*_owned(owner_id))
                      .order_by(SemanticMonitor.id.desc()).execution_options(populate_existing=True))
    return [_public(row, origins) for row in rows]


def create_monitor(db, owner_id, payload: MonitorInput):
    _require(db, owner_id)
    scope = payload.scope
    origin = _origins(db, owner_id).get(scope.connection_id)
    if not origin:
        raise ValueError(_CONNECTION)
    key = _hash(scope.connection_id, scope.database.lower(), sorted(t.lower() for t in scope.tables))
    row = SemanticMonitor(owner_id=owner_id, runtime_key=_runtime(), scope_key=key, connection_key=origin,
                          connection_id=scope.connection_id, database_name=scope.database, tables=scope.tables,
                          interval_minutes=payload.interval_minutes, next_check=_now())
    db.add(row)
    try:
        db.flush()
        identifier = row.id
        db.commit()
    except IntegrityError:
        db.rollback()
        raise ValueError("Revisa si ya existe un seguimiento de esa base y selección de tablas.") from None
    return _result(db, owner_id, identifier)


def _pause():
    return dict(enabled=False, version=SemanticMonitor.version + 1, next_check=None, lease_until=None)


def pause_monitors(db, owner_id):
    """Called inside the transaction revoking the Semantic 5 grant, across all installations."""
    db.execute(update(SemanticMonitor).where(SemanticMonitor.owner_id == owner_id).values(**_pause()))


def _apply(db, owner_id, monitor_id, version, **values):
    result = db.execute(update(SemanticMonitor).where(*_owned(owner_id), SemanticMonitor.id == monitor_id,
                        SemanticMonitor.version == version).values(version=version + 1, **values))
    db.commit()
    return result.rowcount == 1


def set_monitor(db, owner_id, monitor_id, enabled: bool):
    row = _load(db, owner_id, monitor_id)
    if enabled and _origins(db, owner_id).get(row.connection_id) != row.connection_key:
        raise ValueError(_CONNECTION)
    if row.enabled != enabled:
        changed = _apply(db, owner_id, monitor_id, row.version, enabled=enabled, status="pending",
                         lease_until=None, next_check=_now() if enabled else None, failures=0)
        if not changed:
            raise ValueError("El seguimiento cambió. Vuelve a consultar su estado.")
    return _result(db, owner_id, monitor_id)


def delete_monitor(db, owner_id, monitor_id):
    _require(db, owner_id)
    result = db.execute(delete(SemanticMonitor).where(*_owned(owner_id), SemanticMonitor.id == monitor_id))
    db.commit()
    if result.rowcount != 1:
        raise ValueError(_UNAVAILABLE)
    return {"deleted": True}


def _opportunity(change):
    if change["kind"] == "removed":
        return "Comprueba permisos y revisa la dependencia antes de publicar otra versión."
    if change["kind"] == "changed":
        return "Verifica precisión, conversiones y tipos de las claves antes de recalcular."
    column = change["column"]
    role = _role(column, {})
    if role == "entity":
        return "Valida la entidad y la granularidad antes de proponer una nueva relación."
    if role in ("available_at", "observed_through", "cutoff"):
        return "Confirma su función temporal en el diccionario para construir ventanas al corte."
    if role == "target" or _topics(_plain(column)):
        return "Revisa si define un resultado y mantenlo separado de los predictores."
    if exclusion_reason(column, {}, ""):
        return "Revisa su sensibilidad y disponibilidad antes de incluir esta columna."
    terms = _terms(_plain(column))
    goals = [topic.lower() for topic, signals in _RELATED.items() if signals & terms]
    if goals:
        return "Explora su utilidad en " + " o ".join(goals) + " con validación temporal."
    return "Documenta el significado y la fecha de disponibilidad antes de proponer esta variable."


def _changes(previous, current):
    # Only compare complete readings. A missing table might be a permission change.
    if previous is None:
        return []
    changes = []
    for name in sorted(previous.keys() - current.keys()):
        changes.append(dict(kind="removed", table="Tabla fuera de alcance", column="—", before=None, after=None))
    for table in sorted(current):
        old, new = previous.get(table, {}), current[table]
        for key in sorted(old.keys() | new.keys()):
            before, after = old.get(key), new.get(key)
            if before != after:
                kind = "added" if before is None else "removed" if after is None else "changed"
                changes.append(dict(kind=kind, table=table, column=key, before=before, after=after))
    return sorted(changes, key=lambda item: item["kind"] == "added")


def _reading(report, baseline):
    if report["truncated"] or report["skipped"]:
        return {"status": "partial", "failures": 0}
    schema = {s["node"].lower(): {k.lower(): v for k, v in s["schema"].items()} for s in report["sources"]}
    changes = _changes(baseline, schema)
    result = dict(status="ok", failures=0, snapshot=schema, table_count=len(schema),
                  column_count=sum(len(table) for table in schema.values()))
    if changes:
        result.update(changed_at=_now(), change_count=len(changes), changes=changes[:_MAX_CHANGES])
    return result


def _refresh(db, owner_id, monitor_id, *, scheduled):
    row = _load(db, owner_id, monitor_id)
    now = _now()
    if not row.enabled or (scheduled and (not row.next_check or row.next_check > now)):
        return
    if row.lease_until and row.lease_until > now:
        return
    if _origins(db, owner_id).get(row.connection_id) != row.connection_key:
        set_monitor(db, owner_id, monitor_id, False)
        return
    scope, origin, version = _scope(row), row.connection_key, row.version
    interval, baseline, failures = row.interval_minutes, row.snapshot, row.failures
    # The claim commits before ODBC. A crash loses only a short lease. Pausing, deleting
    # or reclaiming the monitor invalidates the version used by the old worker.
    if not _apply(db, owner_id, monitor_id, version, lease_until=now + timedelta(seconds=DISCOVERY_SECONDS + 60)):
        return
    if not _authorized(db, owner_id) or _origins(db, owner_id).get(scope.connection_id) != origin:
        _apply(db, owner_id, monitor_id, version + 1, enabled=False, lease_until=None, next_check=None)
        return
    try:
        values = _reading(discover_impala(db, owner_id, scope), baseline)
    except (ValueError, TimeoutError):
        # Never persist driver exceptions. Three bounded retries, then the regular cadence.
        values = dict(status="error", failures=failures + 1)
        if failures < 3:
            interval = min(interval, 2 ** failures)
    db.rollback()  # Re-read ownership, grants and the DSN after the external call.
    if not _authorized(db, owner_id) or _origins(db, owner_id).get(scope.connection_id) != origin:
        _apply(db, owner_id, monitor_id, version + 1, enabled=False, lease_until=None, next_check=None)
        return
    checked = _now()
    _apply(db, owner_id, monitor_id, version + 1, **values, lease_until=None, last_check=checked,
           next_check=checked + timedelta(minutes=interval))


def refresh_monitor(db, owner_id, monitor_id):
    _refresh(db, owner_id, monitor_id, scheduled=False)
    return _result(db, owner_id, monitor_id)


def tick_monitors():
    """Process at most one due scope. Other processes may safely poll the same database."""
    if not _configured():
        return False
    now = _now()
    with SessionLocal() as db:
        due = db.execute(select(SemanticMonitor.owner_id, SemanticMonitor.id).where(
            SemanticMonitor.runtime_key == _runtime(), SemanticMonitor.enabled.is_(True),
            SemanticMonitor.next_check <= now,
            or_(SemanticMonitor.lease_until.is_(None), SemanticMonitor.lease_until <= now),
        ).order_by(SemanticMonitor.next_check, SemanticMonitor.id).limit(1)).first()
        if not due:
            return False
        if not _authorized(db, due.owner_id):
            pause_monitors(db, due.owner_id)
            db.commit()
        else:
            _refresh(db, due.owner_id, due.id, scheduled=True)
        return True


class SemanticMonitorCoordinator:
    def __init__(self):
        self.stop = threading.Event()
        self.thread = None

    def start(self):
        if not _configured() or (self.thread and self.thread.is_alive()):
            return
        self.stop.clear()
        self.thread = threading.Thread(target=self._run, name="dagflow-semantic-monitor", daemon=True)
        self.thread.start()

    def shutdown(self):
        self.stop.set()
        if self.thread:
            self.thread.join(timeout=3)

    def _run(self):
        while not self.stop.is_set():
            try:
                busy = tick_monitors()
            except Exception:
                logging.getLogger(__name__).warning("No se pudo completar la revisión de metadatos de Semantic.")
                busy = False
            self.stop.wait(2 if busy else 30)


semantic_monitor_coordinator = SemanticMonitorCoordinator()
