"""Dagflow scheduler.

Wraps APScheduler's BackgroundScheduler so the rest of the app deals with our
own `Schedule` rows. The DB row is the source of truth: on startup we re-add
every active schedule as an APScheduler job. CRUD endpoints call sync_schedule
to keep the in-memory scheduler in lockstep with the DB.
"""
from __future__ import annotations

import logging
import threading
from copy import copy
from datetime import datetime, timedelta
from typing import Optional
from uuid import uuid4

from apscheduler.events import EVENT_JOB_MISSED, JobExecutionEvent
from apscheduler.executors.pool import ThreadPoolExecutor
from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.base import BaseTrigger
from apscheduler.triggers.cron import CronTrigger
from apscheduler.triggers.date import DateTrigger
from apscheduler.triggers.interval import IntervalTrigger
from sqlalchemy import select

try:
    from zoneinfo import ZoneInfo
except ImportError:  # pragma: no cover  - python < 3.9
    from backports.zoneinfo import ZoneInfo  # type: ignore

from ..config import settings
from ..database import SessionLocal
from ..models.execution import Execution, ExecutionLog, ExecutionStatus
from ..models.schedule import Schedule, ScheduleFrequency
from ..schedule_timing import schedule_cron_trigger, schedule_time_parts
from ..services.schedule_activity import record_schedule_issue
from ..services.schedule_conditions import evaluate_schedule_condition
from ..services.schedule_notifications import send_schedule_skip_notification
from .backfill import BackfillRangeTooLarge, as_naive_local, schedule_occurrences
from .runner import ExecutionConcurrencyError, trigger_workflow_run


logger = logging.getLogger(__name__)


# 0=Mon ... 6=Sun  (matches our schedule.day_of_week and is unambiguous in APScheduler)
_WEEKDAY_NAMES = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]


SCHEDULE_JOB_PREFIX = "dagflow-schedule-"


def _job_id(schedule_id: int) -> str:
    return f"{SCHEDULE_JOB_PREFIX}{schedule_id}"


class _ScheduleExecutor(ThreadPoolExecutor):
    def submit_job(self, job, run_times):
        # The schedule jobs coalesce to a single occurrence. Pass its exact
        # timestamp without mutating the job held by the in-memory scheduler.
        if job.id.startswith(SCHEDULE_JOB_PREFIX) and len(run_times) == 1:
            queued = copy(job)
            queued._jobstore_alias = job._jobstore_alias
            queued.kwargs = {**job.kwargs, "scheduled_for": run_times[0]}
            job = queued
        return super().submit_job(job, run_times)


def _aware_local(value: datetime, tz: ZoneInfo) -> datetime:
    return value.astimezone(tz) if value.tzinfo else value.replace(tzinfo=tz)


def _naive_local(value: Optional[datetime], tz: ZoneInfo) -> Optional[datetime]:
    if value is None:
        return None
    local = value.astimezone(tz) if value.tzinfo else value
    return local.replace(tzinfo=None)


def _now_naive_local(tz: ZoneInfo) -> datetime:
    return datetime.now(tz).replace(tzinfo=None)


def _as_aware_local(value: datetime, tz: ZoneInfo) -> datetime:
    return value.replace(tzinfo=tz) if value.tzinfo is None else value.astimezone(tz)


def _next_fire_from_now(
    trigger: BaseTrigger,
    tz: ZoneInfo,
    *,
    strict_future: bool = False,
    now: Optional[datetime] = None,
) -> Optional[datetime]:
    reference = now or datetime.now(tz)
    reference = _as_aware_local(reference, tz)
    query_time = reference + timedelta(microseconds=1) if strict_future else reference
    next_fire = trigger.get_next_fire_time(None, query_time)
    if strict_future and next_fire is not None and next_fire <= reference:
        return None
    return next_fire


def _fallback_workflow_id(schedule: Schedule) -> int | None:
    config = schedule.condition_config or {}
    if not bool(config.get("run_alternate_on_skip")):
        return None
    try:
        fallback_id = int(config.get("alternate_workflow_id") or 0)
    except (TypeError, ValueError):
        return None
    return fallback_id or None


def _handle_condition_skip(
    db,
    schedule: Schedule,
    *,
    logical_date: datetime,
    run_config: dict,
    reason: str,
    trigger: str,
) -> None:
    try:
        notice = send_schedule_skip_notification(
            db,
            schedule,
            logical_date=logical_date,
            reason=reason,
        )
        if notice:
            logger.info("Schedule %s skip notification: %s", schedule.id, notice)
    except Exception as exc:
        logger.warning("Schedule %s skip notification failed: %s", schedule.id, exc)

    alternate_workflow_id = _fallback_workflow_id(schedule)
    if alternate_workflow_id and alternate_workflow_id != schedule.workflow_id:
        alternate_config = {
            **run_config,
            "schedule_condition_skipped": True,
            "skipped_workflow_id": schedule.workflow_id,
            "skip_reason": reason,
        }
        try:
            trigger_workflow_run(
                db,
                alternate_workflow_id,
                trigger=f"{trigger}_condition_fallback",
                schedule_id=schedule.id,
                logical_date=logical_date,
                run_config=alternate_config,
            )
        except Exception as exc:
            logger.warning("Schedule %s alternate workflow failed to start: %s", schedule.id, exc)


def _mesh_run_config(schedule: Schedule, run_config: dict) -> dict:
    if str(getattr(schedule, "execution_mode", "local") or "local").lower() != "mesh":
        return run_config
    version_id = getattr(schedule, "workflow_version_id", None)
    if not version_id:
        raise ValueError(
            "Calendarización de malla sin versión congelada del flujo. "
            "Pide al admin aprobar/configurar nuevamente la solicitud para crear la release operativa."
        )
    return {
        **run_config,
        "mesh": True,
        "operational_owner_id": schedule.owner_id,
        "workflow_version_id": version_id,
    }


def _next_weekday(now: datetime, weekday: int, hour: int, minute: int, second: int) -> datetime:
    """Return the next datetime at the given weekday + time that is >= now."""
    target = now.replace(hour=hour, minute=minute, second=second, microsecond=0)
    days_ahead = (weekday - target.weekday()) % 7
    target = target + timedelta(days=days_ahead)
    if target <= now:
        target = target + timedelta(days=7)
    return target


def build_trigger(schedule: Schedule, tz: ZoneInfo) -> Optional[BaseTrigger]:
    """Translate a Schedule row into an APScheduler trigger. None means 'cannot schedule yet'."""
    hour, minute, second = schedule_time_parts(schedule.run_at_time)
    freq = schedule.frequency

    if freq == ScheduleFrequency.ONCE:
        if not schedule.run_once_at:
            return None
        return DateTrigger(run_date=_aware_local(schedule.run_once_at, tz))

    if freq == ScheduleFrequency.HOURLY:
        return CronTrigger(minute=minute, second=second, timezone=tz)

    if freq == ScheduleFrequency.DAILY:
        return CronTrigger(hour=hour, minute=minute, second=second, timezone=tz)

    if freq == ScheduleFrequency.WEEKLY:
        dow = schedule.day_of_week if schedule.day_of_week is not None else 0
        return CronTrigger(
            day_of_week=_WEEKDAY_NAMES[dow], hour=hour, minute=minute, second=second, timezone=tz
        )

    if freq == ScheduleFrequency.BIWEEKLY:
        # APScheduler has no native biweekly. We use IntervalTrigger(weeks=2) anchored
        # at the next desired weekday + time.
        dow = schedule.day_of_week if schedule.day_of_week is not None else 0
        now = datetime.now(tz)
        start = _next_weekday(now, dow, hour, minute, second)
        return IntervalTrigger(weeks=2, start_date=start, timezone=tz)

    if freq == ScheduleFrequency.MONTHLY:
        dom = schedule.day_of_month if schedule.day_of_month is not None else 1
        return CronTrigger(day=dom, hour=hour, minute=minute, second=second, timezone=tz)

    if freq == ScheduleFrequency.CRON:
        if not schedule.cron_expression:
            return None
        try:
            return schedule_cron_trigger(schedule.cron_expression, timezone=tz)
        except ValueError:
            logger.warning("Schedule %s has an invalid cron expression", schedule.id)
            return None

    return None


def _run_scheduled_workflow(schedule_id: int, *, scheduled_for: Optional[datetime] = None) -> None:
    """Job callback. Owns its own DB session."""
    db = SessionLocal()
    tz = ZoneInfo(settings.timezone)
    try:
        schedule = db.get(Schedule, schedule_id)
        if not schedule or not schedule.is_active:
            logger.info("Schedule %s missing or inactive, skipping run", schedule_id)
            return
        logical_date = as_naive_local(scheduled_for, tz) if scheduled_for is not None else _now_naive_local(tz)
        run_config = {"schedule_id": schedule.id, "schedule_name": schedule.name}
        try:
            condition = evaluate_schedule_condition(db, schedule, logical_date=logical_date)
            if condition.checked:
                run_config["schedule_condition"] = condition.to_run_config()
            if not condition.should_run:
                logger.info(
                    "Schedule %s skipped by condition: %s",
                    schedule_id,
                    condition.reason,
                )
                _handle_condition_skip(
                    db,
                    schedule,
                    logical_date=logical_date,
                    run_config=run_config,
                    reason=condition.reason,
                    trigger="schedule",
                )
                record_schedule_issue(
                    db, schedule, logical_date, trigger="schedule", code="condition", message=condition.reason,
                )
                schedule.last_run_at = logical_date
                next_run_at = dagflow_scheduler.get_next_run(schedule_id)
                schedule.next_run_at = _naive_local(next_run_at, tz)
                if schedule.frequency == ScheduleFrequency.ONCE and schedule.next_run_at is None:
                    schedule.is_active = False
                db.commit()
                return

            run_config = _mesh_run_config(schedule, run_config)

            trigger_workflow_run(
                db,
                schedule.workflow_id,
                trigger="schedule",
                schedule_id=schedule_id,
                logical_date=logical_date,
                run_config=run_config,
                workflow_version_id=run_config.get("workflow_version_id"),
            )
            schedule.last_run_at = logical_date
            next_run_at = dagflow_scheduler.get_next_run(schedule_id)
            schedule.next_run_at = _naive_local(next_run_at, tz)
            if schedule.frequency == ScheduleFrequency.ONCE and schedule.next_run_at is None:
                schedule.is_active = False
            db.commit()
        except ExecutionConcurrencyError as exc:
            logger.info("Schedule %s skipped by concurrency guard: %s", schedule_id, exc)
            record_schedule_issue(db, schedule, logical_date, trigger="schedule", code="concurrency", message=str(exc))
            schedule.last_run_at = logical_date
            next_run_at = dagflow_scheduler.get_next_run(schedule_id)
            schedule.next_run_at = _naive_local(next_run_at, tz)
            if schedule.frequency == ScheduleFrequency.ONCE and schedule.next_run_at is None:
                schedule.is_active = False
            db.commit()
            return
        except ValueError as exc:
            logger.error("Failed to trigger schedule %s: %s", schedule_id, exc)
            now = datetime.utcnow()
            execution = Execution(
                workflow_id=schedule.workflow_id,
                schedule_id=schedule.id,
                status=ExecutionStatus.FAILED,
                trigger="schedule",
                run_id=f"schedule_failed__{schedule.id}__{uuid4().hex[:8]}",
                logical_date=logical_date,
                run_config=run_config,
                started_at=now,
                finished_at=now,
                error_message=str(exc),
            )
            db.add(execution)
            db.flush()
            db.add(
                ExecutionLog(
                    execution_id=execution.id,
                    stream="stderr",
                    line=f"[dagflow] Calendarización bloqueada: {exc}",
                )
            )
            schedule.last_run_at = logical_date
            schedule.next_run_at = _naive_local(dagflow_scheduler.get_next_run(schedule_id), tz)
            db.commit()
        except Exception as exc:
            db.rollback()
            logger.exception("Unexpected scheduler error for schedule %s: %s", schedule_id, exc)
    finally:
        db.close()


def _run_schedule_catchup(schedule_id: int, tz: ZoneInfo) -> None:
    """Create missed scheduled runs for a catchup-enabled schedule."""
    db = SessionLocal()
    try:
        schedule = db.get(Schedule, schedule_id)
        if not schedule or not schedule.is_active or not schedule.catchup_enabled:
            return

        now = datetime.now(tz)
        window_days = max(1, min(365, int(schedule.catchup_window_days or 7)))
        max_runs = max(1, min(200, int(schedule.catchup_max_runs or 25)))
        if schedule.last_run_at:
            start = schedule.last_run_at + timedelta(seconds=1)
            start = start.replace(tzinfo=tz) if start.tzinfo is None else start.astimezone(tz)
        else:
            created_at = schedule.created_at
            created_at = (
                created_at.replace(tzinfo=tz)
                if created_at.tzinfo is None
                else created_at.astimezone(tz)
            )
            start = max(created_at, now - timedelta(days=window_days))

        if schedule.catchup_anchor_at:
            start = max(start, _as_aware_local(schedule.catchup_anchor_at, tz))

        if start >= now:
            return

        try:
            occurrences = schedule_occurrences(
                schedule,
                start,
                now,
                tz=tz,
                max_runs=max_runs,
            )
        except BackfillRangeTooLarge as exc:
            logger.warning("Schedule %s catchup skipped: %s", schedule_id, exc)
            return

        latest_logical_date: Optional[datetime] = None
        for occurrence in occurrences:
            logical_date = as_naive_local(occurrence, tz)
            latest_logical_date = logical_date
            exists = db.scalar(
                select(Execution.id)
                .where(Execution.workflow_id == schedule.workflow_id)
                .where(Execution.schedule_id == schedule.id)
                .where(Execution.logical_date == logical_date)
                .limit(1)
            )
            if exists:
                continue
            try:
                condition = evaluate_schedule_condition(db, schedule, logical_date=logical_date)
                run_config = {
                    "catchup": True,
                    "schedule_id": schedule.id,
                    "schedule_name": schedule.name,
                }
                if condition.checked:
                    run_config["schedule_condition"] = condition.to_run_config()
                if not condition.should_run:
                    logger.info(
                        "Catchup schedule %s occurrence %s skipped by condition: %s",
                        schedule_id,
                        logical_date,
                        condition.reason,
                    )
                    _handle_condition_skip(
                        db,
                        schedule,
                        logical_date=logical_date,
                        run_config=run_config,
                        reason=condition.reason,
                        trigger="catchup",
                    )
                    record_schedule_issue(
                        db, schedule, logical_date, trigger="catchup", code="condition", message=condition.reason,
                    )
                    db.commit()
                    continue

                run_config = _mesh_run_config(schedule, run_config)

                trigger_workflow_run(
                    db,
                    schedule.workflow_id,
                    trigger="catchup",
                    schedule_id=schedule.id,
                    logical_date=logical_date,
                    run_config=run_config,
                    workflow_version_id=run_config.get("workflow_version_id"),
                )
            except ExecutionConcurrencyError as exc:
                logger.info("Catchup schedule %s skipped by concurrency guard: %s", schedule_id, exc)
                record_schedule_issue(db, schedule, logical_date, trigger="catchup", code="concurrency", message=str(exc))
                db.commit()
                continue
            except ValueError as exc:
                logger.error("Failed to catch up schedule %s: %s", schedule_id, exc)
                record_schedule_issue(db, schedule, logical_date, trigger="catchup", code="start_error", message=str(exc))
                db.commit()
                return

        if latest_logical_date:
            schedule.last_run_at = latest_logical_date
            db.commit()
    finally:
        db.close()


def _record_missed_job(event: JobExecutionEvent) -> None:
    if not event.job_id.startswith(SCHEDULE_JOB_PREFIX):
        return
    tz = ZoneInfo(settings.timezone)
    with SessionLocal() as db:
        schedule = db.get(Schedule, int(event.job_id[len(SCHEDULE_JOB_PREFIX):]))
        if schedule is None:
            return
        record_schedule_issue(
            db, schedule, as_naive_local(event.scheduled_run_time, tz),
            trigger="schedule", code="missed",
            message="El planificador superó el margen de arranque de esta ocurrencia.",
        )
        db.commit()


class DagflowScheduler:
    """Singleton wrapper around APScheduler."""

    def __init__(self) -> None:
        self._scheduler: Optional[BackgroundScheduler] = None
        self._tz = ZoneInfo(settings.timezone)
        self._lock = threading.Lock()

    # ------------------------------------------------------------------ lifecycle
    def start(self) -> None:
        with self._lock:
            if self._scheduler is not None:
                return
            self._scheduler = BackgroundScheduler(timezone=self._tz, executors={"default": _ScheduleExecutor()})
            self._scheduler.add_listener(_record_missed_job, EVENT_JOB_MISSED)
            self._scheduler.start()
            logger.info("Dagflow scheduler started (timezone=%s)", settings.timezone)
        self.reload_from_db()

    def shutdown(self) -> None:
        with self._lock:
            if self._scheduler is None:
                return
            self._scheduler.shutdown(wait=False)
            self._scheduler = None
            logger.info("Dagflow scheduler shut down")

    # ------------------------------------------------------------------ sync
    def reload_from_db(self) -> None:
        """Re-sync every active schedule from the database."""
        db = SessionLocal()
        try:
            schedules = list(db.scalars(select(Schedule)).all())
            for s in schedules:
                self.sync_schedule(s)
            db.commit()
        finally:
            db.close()

    def sync_all(self) -> None:
        self.reload_from_db()

    def sync_schedule(self, schedule: Schedule, *, resume_without_backlog: bool = False) -> None:
        """Add or update the APScheduler job for a Schedule row, removing it if inactive."""
        if self._scheduler is None:
            return
        job_id = _job_id(schedule.id)
        # Always remove before re-adding so trigger changes take effect.
        try:
            self._scheduler.remove_job(job_id)
        except Exception:
            pass

        if not schedule.is_active:
            schedule.next_run_at = None
            return

        resume_anchor = _now_naive_local(self._tz) if resume_without_backlog else None
        if resume_anchor is not None:
            schedule.catchup_anchor_at = resume_anchor

        if schedule.catchup_enabled and not resume_without_backlog:
            _run_schedule_catchup(schedule.id, self._tz)

        trigger = build_trigger(schedule, self._tz)
        if trigger is None:
            logger.warning(
                "Schedule %s (%s) has incomplete config, not scheduling",
                schedule.id,
                schedule.frequency,
            )
            schedule.next_run_at = None
            return

        next_run_time = (
            _next_fire_from_now(trigger, self._tz, strict_future=True)
            if resume_without_backlog
            else None
        )
        if resume_without_backlog and next_run_time is None:
            schedule.next_run_at = None
            if schedule.frequency == ScheduleFrequency.ONCE:
                schedule.is_active = False
            return

        job_kwargs = {}
        if next_run_time is not None:
            job_kwargs["next_run_time"] = next_run_time

        job = self._scheduler.add_job(
            _run_scheduled_workflow,
            trigger=trigger,
            args=[schedule.id],
            id=job_id,
            replace_existing=True,
            max_instances=1,
            coalesce=True,
            misfire_grace_time=1,
            **job_kwargs,
        )
        schedule.next_run_at = _naive_local(job.next_run_time, self._tz)

    def remove_schedule(self, schedule_id: int) -> None:
        if self._scheduler is None:
            return
        try:
            self._scheduler.remove_job(_job_id(schedule_id))
        except Exception:
            pass

    def get_next_run(self, schedule_id: int) -> Optional[datetime]:
        if self._scheduler is None:
            return None
        job = self._scheduler.get_job(_job_id(schedule_id))
        return job.next_run_time if job else None


dagflow_scheduler = DagflowScheduler()
