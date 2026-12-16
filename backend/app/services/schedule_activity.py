"""Match a schedule's current plan with recorded activity for a local day."""
from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from ..engine.backfill import as_naive_local, schedule_occurrences
from ..models.execution import Execution
from ..models.schedule import Schedule, ScheduleIssue
from ..schemas.schedule import ScheduleOccurrenceIssueRead, ScheduleOccurrenceRead, ScheduleRunAttempt
from .runtime_security import sanitize_log_line


RETRYABLE_OUTCOMES = {"unrecorded", "failed", "skipped", "cancelled"}


def _as_local(utc_value: datetime, tz: ZoneInfo) -> datetime:
    aware = utc_value if utc_value.tzinfo else utc_value.replace(tzinfo=timezone.utc)
    return as_naive_local(aware, tz)


def record_schedule_issue(
    db: Session, schedule: Schedule, logical_date: datetime, *, trigger: str, code: str, message: str,
) -> None:
    message = sanitize_log_line(message)[:1000]
    previous = db.scalar(
        select(ScheduleIssue.id).where(
            ScheduleIssue.schedule_id == schedule.id, ScheduleIssue.logical_date == logical_date,
            ScheduleIssue.trigger == trigger, ScheduleIssue.code == code, ScheduleIssue.message == message,
        ).limit(1)
    )
    if previous is None:
        db.add(ScheduleIssue(
            schedule_id=schedule.id, logical_date=logical_date, trigger=trigger, code=code, message=message,
        ))


def day_occurrences(
    db: Session, schedule: Schedule, day: date, tz: ZoneInfo, *, can_edit: bool, now: datetime,
) -> list[ScheduleOccurrenceRead]:
    start, end = datetime.combine(day, time.min), datetime.combine(day, time.max)
    utc_start, utc_end = (
        value.replace(tzinfo=tz).astimezone(timezone.utc).replace(tzinfo=None)
        for value in (start, end)
    )
    created = _as_local(schedule.created_at, tz)
    planned = []
    if max(start, created) <= end:
        try:
            # Every supported recurrence has at most one occurrence per minute.
            planned = schedule_occurrences(schedule, max(start, created), end, tz=tz, max_runs=1440)
        except ValueError:
            # Old schedules can have incomplete/invalid config. Recorded outcomes still apply.
            pass

    slots = {}
    for value in planned:
        future_status = "planned" if schedule.is_active else "paused"
        slots[value.replace(microsecond=0, tzinfo=None)] = ScheduleOccurrenceRead(
            logical_date=value, planned_at=value,
            status=future_status if value.replace(tzinfo=None) > now else "unrecorded",
        )

    def slot(value: datetime) -> ScheduleOccurrenceRead:
        key = value.replace(microsecond=0, tzinfo=None)
        if key not in slots and value.microsecond:
            # Older callbacks stored their actual start time. Match those to
            # their minute-based plan while keeping exact new slots separate.
            minute = key.replace(second=0)
            if minute in slots and slots[minute].planned_at:
                key = minute
        if key not in slots:
            slots[key] = ScheduleOccurrenceRead(logical_date=value.replace(tzinfo=tz), status="unrecorded")
        return slots[key]

    issues = db.scalars(
        select(ScheduleIssue)
        .where(ScheduleIssue.schedule_id == schedule.id, ScheduleIssue.logical_date.between(start, end))
        .order_by(ScheduleIssue.id)
    )
    for issue in issues:
        occurrence = slot(issue.logical_date)
        occurrence.issues.append(ScheduleOccurrenceIssueRead(code=issue.code, message=issue.message, trigger=issue.trigger))
        occurrence.status = "failed" if issue.code == "start_error" else "skipped"

    # Older versions recorded the reason only when the alternate workflow ran.
    fallback_rows = db.execute(
        select(Execution.logical_date, Execution.run_config, Execution.trigger)
        .where(
            Execution.schedule_id == schedule.id,
            Execution.trigger.in_(["schedule_condition_fallback", "catchup_condition_fallback"]),
            Execution.logical_date.between(start, end),
        )
    )
    for fallback in fallback_rows:
        config = fallback.run_config or {}
        reason = config.get("skip_reason")
        if config.get("skipped_workflow_id") != schedule.workflow_id or not isinstance(reason, str) or not reason:
            continue
        occurrence = slot(fallback.logical_date)
        message = sanitize_log_line(reason)[:1000]
        if not any(issue.code == "condition" and issue.message == message for issue in occurrence.issues):
            occurrence.issues.append(ScheduleOccurrenceIssueRead(
                code="condition", message=message, trigger=fallback.trigger.removesuffix("_condition_fallback"),
            ))
        if occurrence.status == "unrecorded":
            occurrence.status = "skipped"

    runs = db.execute(
        select(
            Execution.id, Execution.trigger, Execution.logical_date, Execution.created_at,
            Execution.started_at, Execution.status, Execution.error_message,
        )
        .where(
            Execution.schedule_id == schedule.id,
            Execution.workflow_id == schedule.workflow_id,
            Execution.trigger != "schedule_manual",
            or_(
                Execution.logical_date.between(start, end),
                and_(Execution.logical_date.is_(None), Execution.created_at.between(utc_start, utc_end)),
            ),
        )
        .order_by(Execution.id)
    )
    for run in runs:
        occurrence = slot(run.logical_date or _as_local(run.created_at, tz))
        occurrence.status = run.status.value
        occurrence.executions.append(ScheduleRunAttempt(
            execution_id=run.id, status=run.status.value, trigger=run.trigger, started_at=run.started_at,
            logical_date=run.logical_date.replace(tzinfo=tz) if run.logical_date else None,
            message=sanitize_log_line(run.error_message)[:1000] if run.error_message else None,
        ))

    for occurrence in slots.values():
        blocked = any(attempt.status not in RETRYABLE_OUTCOMES for attempt in occurrence.executions)
        known_date = occurrence.planned_at or occurrence.issues or any(
            attempt.logical_date for attempt in occurrence.executions
        )
        retry_before = now - timedelta(minutes=1) if occurrence.status == "unrecorded" else now
        occurrence.can_retry = (
            can_edit and str(schedule.execution_mode or "local").lower() != "mesh"
            and occurrence.status in RETRYABLE_OUTCOMES and not blocked
            and as_naive_local(occurrence.logical_date, tz) <= retry_before and bool(known_date)
        )

    return [slots[key] for key in sorted(slots)]
