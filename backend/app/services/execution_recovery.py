"""Recovery helpers for executions abandoned by crashed workers or restarts."""
from __future__ import annotations

import logging
import time
from datetime import datetime, timedelta
from typing import Any, Optional

from sqlalchemy import select, text
from sqlalchemy.exc import OperationalError

from ..config import settings
from ..database import SessionLocal, database_write_lock, is_sqlite
from ..engine.execution_state import (
    NODE_TERMINAL_STATUSES,
    transition_execution,
    transition_node_execution,
)
from ..models.execution import Execution, ExecutionLog, ExecutionStatus, NodeExecution
from ..services.runtime_locks import release_workflow_node_instance_lock, release_workflow_node_locks
from ..services.execution_agents import release_execution_lease
from ..services.execution_capsules import finalize_execution_capsule


logger = logging.getLogger(__name__)

_WORKER_CONFIG_KEY = "_dagflow_worker"
def _utcnow() -> datetime:
    return datetime.utcnow()


def _iso(dt: datetime) -> str:
    return dt.replace(microsecond=0).isoformat() + "Z"


def _parse_iso(value: Any) -> Optional[datetime]:
    if not isinstance(value, str) or not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).replace(tzinfo=None)
    except ValueError:
        return None


def execution_stale_after_seconds() -> int:
    """Return a practical stale threshold for worker heartbeats.

    The old worker-level default waited minutes or hours. For Dagflow's local
    Python runtime, a lost heartbeat means the OS process probably died or was
    interrupted, so waiting roughly a handful of heartbeat intervals is enough
    to unblock the canvas without risking duplicate side effects.
    """
    heartbeat = max(1.0, float(settings.execution_worker_heartbeat_seconds or 5.0))
    return max(45, int(round(heartbeat * 8)))


def recover_abandoned_executions(
    *,
    reason: str,
    stale_after_seconds: int | None = None,
    include_embedded: bool = True,
) -> int:
    for attempt in range(3):
        try:
            return _recover_abandoned_executions_once(
                reason=reason,
                stale_after_seconds=stale_after_seconds,
                include_embedded=include_embedded,
            )
        except OperationalError as exc:
            if "database is locked" not in str(exc).lower():
                raise
            logger.warning(
                "SQLite was locked while recovering abandoned executions during %s "
                "(attempt %s/3)",
                reason,
                attempt + 1,
            )
            if attempt == 2:
                return 0
            time.sleep(0.75 * (attempt + 1))
    return 0


def _recover_abandoned_executions_once(
    *,
    reason: str,
    stale_after_seconds: int | None = None,
    include_embedded: bool = True,
) -> int:
    """Mark stale RUNNING executions as failed and close their node rows.

    Returns the number of recovered executions. This function is intentionally
    conservative: external-worker executions are only recovered when their
    heartbeat is stale; embedded executions are recovered only when explicitly
    allowed, which is appropriate during web-app startup after a restart.
    """
    stale_seconds = max(10, int(stale_after_seconds or execution_stale_after_seconds()))
    now = _utcnow()
    stale_before = now - timedelta(seconds=stale_seconds)
    recovered = 0
    recovered_ids: list[int] = []

    db = SessionLocal()
    try:
        if is_sqlite:
            db.execute(text("PRAGMA busy_timeout=5000"))

        running = db.scalars(
            select(Execution)
            .where(Execution.status == ExecutionStatus.RUNNING)
            .order_by(Execution.started_at, Execution.id)
        ).all()

        if not running:
            return 0

        with database_write_lock():
            for execution in running:
                config = dict(execution.run_config or {})
                worker = dict(config.get(_WORKER_CONFIG_KEY) or {})
                heartbeat_at = _parse_iso(worker.get("heartbeat_at"))
                is_external = bool(worker.get("external"))

                if is_external and heartbeat_at and heartbeat_at > stale_before:
                    continue
                if not is_external and not include_embedded:
                    continue

                explanation = (
                    "Dagflow detected an external worker without a fresh heartbeat."
                    if is_external
                    else "Dagflow restarted while this in-process execution was still running."
                )
                recovery_error = (
                    f"{explanation} The execution was closed automatically during {reason}."
                )
                transition_execution(
                    execution,
                    ExecutionStatus.FAILED,
                    error_message=recovery_error,
                    now=now,
                )

                if is_external:
                    worker["state"] = "abandoned"
                    worker["recovered_at"] = _iso(now)
                    worker["recovery_reason"] = reason
                    config[_WORKER_CONFIG_KEY] = worker
                    execution.run_config = config

                node_rows = db.scalars(
                    select(NodeExecution).where(NodeExecution.execution_id == execution.id)
                ).all()
                for node_execution in node_rows:
                    if node_execution.status in NODE_TERMINAL_STATUSES:
                        continue
                    if node_execution.status == ExecutionStatus.RUNNING:
                        transition_node_execution(
                            node_execution,
                            ExecutionStatus.FAILED,
                            error_message=recovery_error,
                            return_code=node_execution.return_code or 1,
                            now=now,
                        )
                    else:
                        transition_node_execution(
                            node_execution,
                            ExecutionStatus.CANCELLED,
                            return_code=node_execution.return_code or 130,
                            now=now,
                        )

                db.add(
                    ExecutionLog(
                        execution_id=execution.id,
                        stream="stderr",
                        line=(
                            "[dagflow] Execution recovered from an abandoned RUNNING state "
                            f"during {reason}. {explanation}"
                        ),
                    )
                )
                release_workflow_node_instance_lock(db, execution_id=execution.id)
                release_workflow_node_locks(db, execution_id=execution.id)
                recovered += 1
                recovered_ids.append(execution.id)

            if recovered:
                db.commit()
                for execution_id in recovered_ids:
                    try:
                        finalize_execution_capsule(db, execution_id)
                        release_execution_lease(
                            db,
                            execution_id=execution_id,
                            reason=f"recovered during {reason}",
                        )
                    except Exception:
                        logger.exception(
                            "Could not finalize platform metadata for recovered execution #%s",
                            execution_id,
                        )
                    try:
                        from .failed_execution_recovery import handle_terminal_execution

                        handle_terminal_execution(db, execution_id)
                    except Exception:
                        logger.exception(
                            "Could not evaluate automatic recovery for abandoned execution #%s",
                            execution_id,
                        )
                logger.warning("Recovered %s abandoned Dagflow execution(s) during %s", recovered, reason)
            else:
                db.rollback()
        return recovered
    finally:
        db.close()
