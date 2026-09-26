"""SQLAlchemy database setup."""
from __future__ import annotations

import os
import shutil
import sqlite3
import threading
import time
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from typing import Any, Iterator

from sqlalchemy import create_engine, event, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.pool import QueuePool, StaticPool
from sqlalchemy.sql.dml import Delete, Insert, Update
from sqlalchemy.sql.elements import TextClause

from .config import settings


is_sqlite = settings.database_url.startswith("sqlite")
_sqlite_is_memory = is_sqlite and (":memory:" in settings.database_url or settings.database_url.rstrip().endswith("://"))
connect_args = (
    {
        "check_same_thread": False,
        "timeout": max(1, settings.sqlite_busy_timeout_ms // 1000),
    }
    if is_sqlite
    else {}
)
engine_kwargs = {
    "connect_args": connect_args,
    "echo": False,
    "future": True,
    "pool_pre_ping": True,
}
if _sqlite_is_memory:
    # The packaged self-test starts coordinators in background threads. A
    # thread-local SQLite pool would give each thread a different empty DB.
    engine_kwargs["poolclass"] = StaticPool
elif is_sqlite:
    engine_kwargs.update(
        {
            "poolclass": QueuePool,
            "pool_size": settings.db_pool_size,
            "max_overflow": settings.db_max_overflow,
            "pool_recycle": settings.db_pool_recycle_seconds,
        }
    )
elif not is_sqlite:
    engine_kwargs.update(
        {
            "pool_size": settings.db_pool_size,
            "max_overflow": settings.db_max_overflow,
            "pool_recycle": settings.db_pool_recycle_seconds,
        }
    )

engine = create_engine(settings.database_url, **engine_kwargs)
_sqlite_write_lock = threading.RLock()
_sqlite_connect_lock = threading.Lock()
_sqlite_journal_initialized = False
_sqlite_lock_state = threading.local()


def _safe_int(value: Any, fallback: int, *, minimum: int | None = None) -> int:
    try:
        parsed = int(value)
    except Exception:
        parsed = fallback
    if minimum is not None:
        parsed = max(minimum, parsed)
    return parsed


def _safe_pragma_token(value: str, allowed: set[str], fallback: str) -> str:
    normalized = str(value or "").strip().upper()
    return normalized if normalized in allowed else fallback


def _sqlite_database_path() -> Path | None:
    if not is_sqlite or _sqlite_is_memory:
        return None
    database = engine.url.database
    if not database:
        return None
    path = Path(database).expanduser()
    if path.is_absolute():
        return path.resolve()
    return path.resolve()


@contextmanager
def _sqlite_interprocess_lock(suffix: str) -> Iterator[None]:
    if not is_sqlite or _sqlite_is_memory:
        yield
        return

    depths = getattr(_sqlite_lock_state, "depths", None)
    if depths is None:
        depths = {}
        _sqlite_lock_state.depths = depths
    current_depth = int(depths.get(suffix, 0))
    if current_depth > 0:
        depths[suffix] = current_depth + 1
        try:
            yield
        finally:
            next_depth = int(depths.get(suffix, 1)) - 1
            if next_depth > 0:
                depths[suffix] = next_depth
            else:
                depths.pop(suffix, None)
        return

    database_path = _sqlite_database_path()
    if not database_path:
        yield
        return

    lock_path = Path(f"{database_path}{suffix}")
    lock_path.parent.mkdir(parents=True, exist_ok=True)

    with lock_path.open("a+b") as lock_file:
        if os.name == "nt":
            import msvcrt

            lock_file.seek(0)
            if not lock_file.read(1):
                lock_file.write(b"\0")
                lock_file.flush()
            lock_file.seek(0)
            msvcrt.locking(lock_file.fileno(), msvcrt.LK_LOCK, 1)
            depths[suffix] = 1
            try:
                yield
            finally:
                depths.pop(suffix, None)
                lock_file.seek(0)
                msvcrt.locking(lock_file.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl

            fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX)
            depths[suffix] = 1
            try:
                yield
            finally:
                depths.pop(suffix, None)
                fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)


def _env_truthy(name: str) -> bool:
    return os.environ.get(name, "").strip().lower() in {"1", "true", "yes", "y", "on"}


@contextmanager
def _database_bootstrap_lock() -> Iterator[None]:
    """Serialize SQLite schema bootstrap across Dagflow processes."""
    with _sqlite_write_lock, _sqlite_interprocess_lock(".bootstrap.lock"):
        yield


def _apply_sqlite_pragmas(dbapi_connection, _connection_record) -> None:
    global _sqlite_journal_initialized

    if not is_sqlite:
        return
    journal_mode = _safe_pragma_token(
        settings.sqlite_journal_mode,
        {"WAL", "DELETE", "TRUNCATE", "PERSIST", "MEMORY", "OFF"},
        "WAL",
    )
    synchronous = _safe_pragma_token(settings.sqlite_synchronous, {"OFF", "NORMAL", "FULL", "EXTRA"}, "NORMAL")
    temp_store = _safe_pragma_token(settings.sqlite_temp_store, {"DEFAULT", "FILE", "MEMORY"}, "MEMORY")
    busy_timeout = _safe_int(settings.sqlite_busy_timeout_ms, 30000, minimum=1000)
    wal_autocheckpoint = _safe_int(settings.sqlite_wal_autocheckpoint, 1000, minimum=1)
    cache_size_kib = _safe_int(settings.sqlite_cache_size_kib, 65536, minimum=1024)
    mmap_size = _safe_int(settings.sqlite_mmap_size_mb, 256, minimum=0) * 1024 * 1024

    cursor = dbapi_connection.cursor()
    try:
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute(f"PRAGMA busy_timeout={busy_timeout}")
        if not _sqlite_is_memory:
            # journal_mode is persistent for a SQLite database. Renegotiating it
            # for every pooled connection turns a read-only traffic burst into a
            # sequence of schema-level writes. Initialize it once per process;
            # the remaining PRAGMAs below are connection-local and stay cheap.
            # This lock is deliberately independent from the transaction write
            # lock so a writer waiting for the pool cannot invert both locks.
            with _sqlite_connect_lock:
                if not _sqlite_journal_initialized:
                    cursor.execute(f"PRAGMA journal_mode={journal_mode}")
                    _sqlite_journal_initialized = True
            cursor.execute(f"PRAGMA wal_autocheckpoint={wal_autocheckpoint}")
        cursor.execute(f"PRAGMA synchronous={synchronous}")
        cursor.execute(f"PRAGMA temp_store={temp_store}")
        cursor.execute(f"PRAGMA cache_size=-{cache_size_kib}")
        if mmap_size > 0:
            cursor.execute(f"PRAGMA mmap_size={mmap_size}")
    finally:
        cursor.close()


if is_sqlite:
    event.listen(engine, "connect", _apply_sqlite_pragmas)


@contextmanager
def database_write_lock() -> Iterator[None]:
    """Serialize SQLite writes inside this process.

    SQLite supports one writer at a time. Dagflow can run API requests,
    worker heartbeats, node progress updates and execution finalization in
    parallel threads, so a process-local write lock prevents self-inflicted
    `database is locked` failures before SQLite's busy timeout is even needed.

    Cross-process writes are intentionally left to SQLite WAL + busy_timeout.
    A broad file lock here can deadlock long-running node executions with
    progress heartbeats, cancellation and startup recovery. Schema bootstrap
    still uses a narrow interprocess lock before API/worker processes start.
    """
    if is_sqlite:
        with _sqlite_write_lock:
            yield
    else:
        yield


def _statement_writes_sqlite(statement: Any) -> bool:
    if isinstance(statement, (Insert, Update, Delete)):
        return True
    if isinstance(statement, TextClause):
        sql = str(statement.text or "").lstrip().lower()
        return sql.startswith(
            (
                "insert ",
                "update ",
                "delete ",
                "replace ",
                "create ",
                "drop ",
                "alter ",
                "pragma ",
                "vacuum",
            )
        )
    return False


class DagflowSession(Session):
    """SQLAlchemy session with SQLite transaction-level write serialization."""

    _WRITE_LOCK_INFO_KEY = "_dagflow_sqlite_write_lock_owned"

    def _acquire_sqlite_write_lock(self) -> None:
        if not is_sqlite:
            return
        if self.info.get(self._WRITE_LOCK_INFO_KEY):
            return
        _sqlite_write_lock.acquire()
        self.info[self._WRITE_LOCK_INFO_KEY] = True

    def _release_sqlite_write_lock(self) -> None:
        if not is_sqlite:
            return
        if not self.info.pop(self._WRITE_LOCK_INFO_KEY, False):
            return
        _sqlite_write_lock.release()

    def flush(self, objects: Any = None) -> None:
        if is_sqlite:
            self._acquire_sqlite_write_lock()
        try:
            super().flush(objects=objects)
        except Exception:
            self._release_sqlite_write_lock()
            raise

    def execute(self, statement: Any, *args: Any, **kwargs: Any) -> Any:
        if is_sqlite and _statement_writes_sqlite(statement):
            self._acquire_sqlite_write_lock()
        try:
            return super().execute(statement, *args, **kwargs)
        except Exception:
            self._release_sqlite_write_lock()
            raise

    def commit(self) -> None:
        if is_sqlite:
            self._acquire_sqlite_write_lock()
        try:
            super().commit()
        finally:
            self._release_sqlite_write_lock()

    def rollback(self) -> None:
        try:
            super().rollback()
        finally:
            self._release_sqlite_write_lock()

    def close(self) -> None:
        try:
            super().close()
        finally:
            self._release_sqlite_write_lock()


SessionLocal = sessionmaker(
    bind=engine,
    class_=DagflowSession,
    autoflush=False,
    autocommit=False,
    expire_on_commit=False,
    future=True,
)


class Base(DeclarativeBase):
    """Base class for all ORM models."""


_maintenance_stop = threading.Event()
_maintenance_thread: threading.Thread | None = None


def sqlite_runtime_info() -> dict[str, Any]:
    """Return SQLite runtime settings useful for diagnostics."""
    if not is_sqlite:
        return {"enabled": False}
    with engine.connect() as conn:
        keys = [
            "journal_mode",
            "synchronous",
            "busy_timeout",
            "wal_autocheckpoint",
            "foreign_keys",
            "cache_size",
            "mmap_size",
            "temp_store",
        ]
        values: dict[str, Any] = {}
        for key in keys:
            try:
                values[key] = conn.execute(text(f"PRAGMA {key}")).scalar()
            except Exception as exc:
                values[key] = f"unavailable: {exc}"
    db_path = _sqlite_database_path()
    wal_path = Path(f"{db_path}-wal") if db_path else None
    shm_path = Path(f"{db_path}-shm") if db_path else None
    return {
        "enabled": True,
        "database_path": str(db_path) if db_path else None,
        "database_exists": db_path.exists() if db_path else False,
        "database_size_bytes": db_path.stat().st_size if db_path and db_path.exists() else 0,
        "wal_size_bytes": wal_path.stat().st_size if wal_path and wal_path.exists() else 0,
        "shm_exists": shm_path.exists() if shm_path else False,
        "pool_size": settings.db_pool_size,
        "max_overflow": settings.db_max_overflow,
        "backup_enabled": settings.sqlite_backup_enabled,
        "backup_dir": str(settings.sqlite_backup_dir),
        "backup_interval_minutes": settings.sqlite_backup_interval_minutes,
        "backup_retention": settings.sqlite_backup_retention,
        "pragmas": values,
    }


def run_sqlite_checkpoint(mode: str = "PASSIVE") -> dict[str, Any]:
    if not is_sqlite:
        return {"enabled": False}
    mode = _safe_pragma_token(mode, {"PASSIVE", "FULL", "RESTART", "TRUNCATE"}, "PASSIVE")
    with engine.begin() as conn:
        row = conn.execute(text(f"PRAGMA wal_checkpoint({mode})")).fetchone()
    return {
        "enabled": True,
        "mode": mode,
        "busy": row[0] if row else None,
        "log_frames": row[1] if row else None,
        "checkpointed_frames": row[2] if row else None,
    }


def create_sqlite_backup(reason: str = "manual") -> Path | None:
    """Create a consistent SQLite backup using sqlite3's online backup API."""
    if not is_sqlite or not settings.sqlite_backup_enabled:
        return None
    source_path = _sqlite_database_path()
    if not source_path or not source_path.exists():
        return None

    settings.sqlite_backup_dir.mkdir(parents=True, exist_ok=True)
    timestamp = datetime.utcnow().strftime("%Y%m%d-%H%M%S")
    destination = settings.sqlite_backup_dir / f"dagflow-{timestamp}-{reason}.db"
    with sqlite3.connect(str(source_path), timeout=5.0) as source, sqlite3.connect(
        str(destination),
        timeout=5.0,
    ) as target:
        source.backup(target)
    _prune_sqlite_backups()
    return destination


def _prune_sqlite_backups() -> None:
    retention = _safe_int(settings.sqlite_backup_retention, 30, minimum=1)
    backups = sorted(settings.sqlite_backup_dir.glob("dagflow-*.db"), key=lambda item: item.stat().st_mtime, reverse=True)
    for old_backup in backups[retention:]:
        try:
            old_backup.unlink()
        except OSError:
            pass


def _sqlite_maintenance_loop() -> None:
    try:
        create_sqlite_backup(reason="startup")
        run_sqlite_checkpoint("PASSIVE")
    except Exception:
        # Startup maintenance runs in this daemon thread on purpose: a slow or
        # busy SQLite file must not delay the API from becoming available.
        pass

    interval_seconds = max(60, _safe_int(settings.sqlite_backup_interval_minutes, 360, minimum=1) * 60)
    while not _maintenance_stop.wait(interval_seconds):
        try:
            create_sqlite_backup(reason="auto")
            run_sqlite_checkpoint("PASSIVE")
        except Exception:
            # Maintenance must never stop the application.
            pass


def start_sqlite_maintenance() -> None:
    global _maintenance_thread
    if not is_sqlite or not settings.sqlite_backup_enabled or _maintenance_thread:
        return
    _maintenance_stop.clear()
    _maintenance_thread = threading.Thread(
        target=_sqlite_maintenance_loop,
        name="dagflow-sqlite-maintenance",
        daemon=True,
    )
    _maintenance_thread.start()


def stop_sqlite_maintenance() -> None:
    global _maintenance_thread
    if not _maintenance_thread:
        return
    _maintenance_stop.set()
    _maintenance_thread.join(timeout=5)
    _maintenance_thread = None


def get_db() -> Session:
    """FastAPI dependency that yields a database session."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db() -> None:
    """Create all tables and run lightweight migrations.

    Imports models to ensure they're registered on Base.metadata, creates any
    missing tables (including the new `users` table) and then runs ALTER TABLE
    based migrations (e.g. owner_id columns) so existing SQLite files keep
    working.
    """
    if _env_truthy("DAGFLOW_SKIP_DB_BOOTSTRAP"):
        return

    from . import models  # noqa: F401  (registers models on Base.metadata)

    with _database_bootstrap_lock():
        Base.metadata.create_all(bind=engine)

        from .migrations import run_migrations  # local import avoids circular
        run_migrations(engine)

        if is_sqlite:
            # WAL checkpointing is useful maintenance, but doing it synchronously
            # during application boot can make Python-only installs appear frozen
            # when another process still has the database busy. The maintenance
            # thread performs it shortly after startup instead.
            pass
