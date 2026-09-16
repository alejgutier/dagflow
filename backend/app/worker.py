"""External Dagflow execution worker.

This process keeps heavy workflow execution out of the FastAPI web process.
The API only creates PENDING executions; this worker claims them from the
database and runs the existing runner engine in a separate OS process.
"""
from __future__ import annotations

import argparse
import logging
import os
import signal
import socket
import threading
import time
from concurrent.futures import Future, ThreadPoolExecutor
from datetime import datetime
from typing import Any, Dict, Optional
from uuid import uuid4

from sqlalchemy import func, select, update

from .config import settings
from .database import SessionLocal, database_write_lock, init_db
from .engine.registry import execution_registry
from .engine.execution_state import transition_execution
from .engine.runner import (
    _CANCEL_REQUESTED_KEY,
    _DISPATCH_CONFIG_KEY,
    _run_execution_in_thread,
)
from .models.execution import Execution, ExecutionLog, ExecutionStatus
from .services.execution_recovery import execution_stale_after_seconds, recover_abandoned_executions
from .services.execution_agents import (
    claim_execution_lease,
    heartbeat_execution_agent,
    mark_execution_agent_offline,
    register_execution_agent,
)


logger = logging.getLogger("dagflow.worker")
_WORKER_CONFIG_KEY = "_dagflow_worker"


def _utcnow() -> datetime:
    return datetime.utcnow()


def _iso(dt: datetime) -> str:
    return dt.replace(microsecond=0).isoformat() + "Z"


def _worker_metadata(worker_id: str, *, state: str) -> Dict[str, Any]:
    now = _iso(_utcnow())
    return {
        "external": True,
        "worker_id": worker_id,
        "hostname": socket.gethostname(),
        "pid": os.getpid(),
        "state": state,
        "claimed_at": now,
        "heartbeat_at": now,
    }


class DagflowWorker:
    """Polls the DB, claims executions atomically and runs them outside the API."""

    def __init__(
        self,
        *,
        worker_id: Optional[str] = None,
        concurrency: int = 4,
        poll_seconds: float = 1.5,
        heartbeat_seconds: float = 5.0,
        stale_minutes: int = 180,
    ) -> None:
        self.worker_id = worker_id or settings.execution_worker_id or self._default_worker_id()
        self.concurrency = max(1, int(concurrency or 1))
        self.poll_seconds = max(0.25, float(poll_seconds or 1.5))
        self.heartbeat_seconds = max(1.0, float(heartbeat_seconds or 5.0))
        self.stale_minutes = max(1, int(stale_minutes or 180))
        self.stale_after_seconds = min(
            self.stale_minutes * 60,
            execution_stale_after_seconds(),
        )
        self._stop = threading.Event()
        self._executor = ThreadPoolExecutor(
            max_workers=self.concurrency,
            thread_name_prefix="dagflow-worker",
        )
        self._futures: Dict[Future, int] = {}
        self._last_stale_scan = 0.0

    @staticmethod
    def _default_worker_id() -> str:
        return f"{socket.gethostname()}-{os.getpid()}-{uuid4().hex[:6]}"

    def stop(self) -> None:
        self._stop.set()
        for execution_id in list(self._futures.values()):
            execution_registry.cancel(execution_id)

    def serve_forever(self) -> None:
        self._register_control_plane_agent()
        logger.info(
            "Dagflow worker %s started (concurrency=%s, poll=%ss)",
            self.worker_id,
            self.concurrency,
            self.poll_seconds,
        )
        while not self._stop.is_set():
            self._reap_finished()
            self._mark_stale_external_runs()

            while len(self._futures) < self.concurrency and not self._stop.is_set():
                execution_id = self._claim_next_execution()
                if execution_id is None:
                    break
                future = self._executor.submit(self._run_claimed_execution, execution_id)
                self._futures[future] = execution_id

            self._stop.wait(self.poll_seconds)

        logger.info("Dagflow worker %s stopping...", self.worker_id)
        self._executor.shutdown(wait=True, cancel_futures=False)
        db = SessionLocal()
        try:
            mark_execution_agent_offline(db, agent_key=self.worker_id)
        finally:
            db.close()

    def run_once(self) -> bool:
        self._register_control_plane_agent()
        self._mark_stale_external_runs(force=True)
        execution_id = self._claim_next_execution()
        if execution_id is None:
            return False
        self._run_claimed_execution(execution_id)
        return True

    def _register_control_plane_agent(self) -> None:
        db = SessionLocal()
        try:
            register_execution_agent(
                db,
                agent_key=self.worker_id,
                name=f"Dagflow worker - {socket.gethostname()}",
                kind="worker",
                max_concurrency=self.concurrency,
                capabilities={
                    "workflow_execution": True,
                    "dataset_handles": ["1.0"],
                    "execution_capsules": ["1.0"],
                    "telemetry": ["1.0"],
                },
                labels={"dispatch": "external"},
            )
        finally:
            db.close()

    def _reap_finished(self) -> None:
        for future, execution_id in list(self._futures.items()):
            if not future.done():
                continue
            self._futures.pop(future, None)
            try:
                future.result()
            except Exception:
                logger.exception("Execution #%s crashed in worker thread", execution_id)

    def _claim_next_execution(self) -> Optional[int]:
        db = SessionLocal()
        try:
            candidate_ids = db.scalars(
                select(Execution.id)
                .where(Execution.status == ExecutionStatus.PENDING)
                .order_by(Execution.created_at, Execution.id)
                .limit(10)
            ).all()

            for execution_id in candidate_ids:
                execution = db.get(Execution, execution_id)
                if not execution or execution.status != ExecutionStatus.PENDING:
                    continue

                config = dict(execution.run_config or {})
                if config.get(_CANCEL_REQUESTED_KEY):
                    transition_execution(
                        execution,
                        ExecutionStatus.CANCELLED,
                        now=_utcnow(),
                    )
                    db.add(
                        ExecutionLog(
                            execution_id=execution_id,
                            stream="system",
                            line="[dagflow] Execution cancelled before worker claim.",
                        )
                    )
                    db.commit()
                    continue

                config[_WORKER_CONFIG_KEY] = _worker_metadata(self.worker_id, state="running")
                claimed_at = _utcnow()
                with database_write_lock():
                    # This compare-and-swap is the concurrency-safe SQL form of
                    # transition_execution(PENDING -> RUNNING).  It advances
                    # the same durable ordering token in the atomic statement.
                    result = db.execute(
                        update(Execution)
                        .where(Execution.id == execution_id)
                        .where(Execution.status == ExecutionStatus.PENDING)
                        .values(
                            status=ExecutionStatus.RUNNING,
                            started_at=claimed_at,
                            state_version=func.coalesce(Execution.state_version, 0) + 1,
                            state_changed_at=claimed_at,
                            run_config=config,
                        )
                    )
                    if result.rowcount != 1:
                        db.rollback()
                        continue

                    db.add(
                        ExecutionLog(
                            execution_id=execution_id,
                            stream="system",
                            line=f"[dagflow] Execution claimed by worker {self.worker_id}.",
                        )
                    )
                    db.commit()
                try:
                    claim_execution_lease(
                        db,
                        execution_id=execution_id,
                        agent_key=self.worker_id,
                        lease_seconds=max(15, int(self.heartbeat_seconds * 4)),
                    )
                except Exception:
                    logger.exception("Could not create control-plane lease for execution #%s", execution_id)
                logger.info("Claimed execution #%s", execution_id)
                return execution_id

            return None
        finally:
            db.close()

    def _run_claimed_execution(self, execution_id: int) -> None:
        stop_heartbeat = threading.Event()
        heartbeat_thread = threading.Thread(
            target=self._heartbeat_loop,
            args=(execution_id, stop_heartbeat),
            name=f"dagflow-worker-heartbeat-{execution_id}",
            daemon=True,
        )
        heartbeat_thread.start()

        db = SessionLocal()
        try:
            execution = db.get(Execution, execution_id)
            dispatch = dict((execution.run_config or {}).get(_DISPATCH_CONFIG_KEY) or {}) if execution else {}
        finally:
            db.close()

        cancel_event = execution_registry.register(execution_id)
        try:
            _run_execution_in_thread(
                execution_id,
                cancel_event,
                dispatch.get("override_args"),
                dispatch.get("start_node_key"),
                list(dispatch.get("node_keys") or []),
            )
        finally:
            stop_heartbeat.set()
            heartbeat_thread.join(timeout=2.0)

    def _heartbeat_loop(self, execution_id: int, stop: threading.Event) -> None:
        while not stop.wait(self.heartbeat_seconds):
            db = SessionLocal()
            try:
                execution = db.get(Execution, execution_id)
                if not execution or execution.status != ExecutionStatus.RUNNING:
                    return
                config = dict(execution.run_config or {})
                worker = dict(config.get(_WORKER_CONFIG_KEY) or {})
                worker.update(
                    {
                        "external": True,
                        "worker_id": self.worker_id,
                        "hostname": socket.gethostname(),
                        "pid": os.getpid(),
                        "state": "running",
                        "heartbeat_at": _iso(_utcnow()),
                    }
                )
                config[_WORKER_CONFIG_KEY] = worker
                execution.run_config = config
                db.commit()
                heartbeat_execution_agent(
                    db,
                    agent_key=self.worker_id,
                    lease_seconds=max(15, int(self.heartbeat_seconds * 4)),
                )
            except Exception:
                logger.exception("Could not heartbeat execution #%s", execution_id)
            finally:
                db.close()

    def _mark_stale_external_runs(self, *, force: bool = False) -> None:
        now_monotonic = time.monotonic()
        if not force and now_monotonic - self._last_stale_scan < 60:
            return
        self._last_stale_scan = now_monotonic
        recover_abandoned_executions(
            reason="worker heartbeat scan",
            stale_after_seconds=self.stale_after_seconds,
            include_embedded=False,
        )


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the Dagflow external execution worker.")
    parser.add_argument("--worker-id", default=None, help="Stable worker identifier.")
    parser.add_argument(
        "--concurrency",
        type=int,
        default=settings.execution_worker_concurrency,
        help="Maximum executions to run at the same time. Default: 4.",
    )
    parser.add_argument(
        "--poll-seconds",
        type=float,
        default=settings.execution_worker_poll_seconds,
        help="How often to poll for pending executions.",
    )
    parser.add_argument(
        "--heartbeat-seconds",
        type=float,
        default=settings.execution_worker_heartbeat_seconds,
        help="How often to update worker heartbeat.",
    )
    parser.add_argument(
        "--stale-minutes",
        type=int,
        default=settings.execution_worker_stale_minutes,
        help="Mark external running executions failed after this many minutes without heartbeat.",
    )
    parser.add_argument("--once", action="store_true", help="Claim and run one pending execution, then exit.")
    args = parser.parse_args()

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s - %(message)s",
    )
    init_db()
    recover_abandoned_executions(reason="worker startup", include_embedded=False)

    worker = DagflowWorker(
        worker_id=args.worker_id,
        concurrency=args.concurrency,
        poll_seconds=args.poll_seconds,
        heartbeat_seconds=args.heartbeat_seconds,
        stale_minutes=args.stale_minutes,
    )

    if args.once:
        did_work = worker.run_once()
        if not did_work:
            logger.info("No pending executions found.")
        return

    def _handle_signal(_signum, _frame) -> None:
        worker.stop()

    signal.signal(signal.SIGINT, _handle_signal)
    signal.signal(signal.SIGTERM, _handle_signal)
    worker.serve_forever()


if __name__ == "__main__":
    main()
