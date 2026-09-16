"""Schedule backfill helpers."""
from __future__ import annotations

import calendar
from datetime import datetime, timedelta
from typing import Iterable

from apscheduler.triggers.cron import CronTrigger

try:
    from zoneinfo import ZoneInfo
except ImportError:  # pragma: no cover
    from backports.zoneinfo import ZoneInfo  # type: ignore

from ..models.schedule import Schedule, ScheduleFrequency


class BackfillRangeTooLarge(ValueError):
    """Raised when a requested backfill would create more than the allowed runs."""


def _parse_hhmm(value: str | None) -> tuple[int, int]:
    if not value:
        return (0, 0)
    try:
        hour_raw, minute_raw, *_ = value.split(":") + ["0"]
        return (
            max(0, min(23, int(hour_raw))),
            max(0, min(59, int(minute_raw))),
        )
    except (TypeError, ValueError):
        return (0, 0)


def _as_tz(value: datetime, tz: ZoneInfo) -> datetime:
    return value.astimezone(tz) if value.tzinfo else value.replace(tzinfo=tz)


def as_naive_local(value: datetime, tz: ZoneInfo) -> datetime:
    """Persist logical dates as local wall-clock datetimes for SQLite compatibility."""
    return _as_tz(value, tz).replace(tzinfo=None)


def _monthly_occurrences(
    start: datetime,
    end: datetime,
    *,
    day: int,
    hour: int,
    minute: int,
) -> Iterable[datetime]:
    year = start.year
    month = start.month
    while (year, month) <= (end.year, end.month):
        last_day = calendar.monthrange(year, month)[1]
        if day <= last_day:
            candidate = start.replace(
                year=year,
                month=month,
                day=day,
                hour=hour,
                minute=minute,
                second=0,
                microsecond=0,
            )
            if start <= candidate <= end:
                yield candidate
        month += 1
        if month > 12:
            month = 1
            year += 1


def schedule_occurrences(
    schedule: Schedule,
    start: datetime,
    end: datetime,
    *,
    tz: ZoneInfo,
    max_runs: int,
) -> list[datetime]:
    """Return scheduled occurrence datetimes in [start, end]."""
    if end < start:
        raise ValueError("end must be after start")
    if max_runs < 1:
        raise ValueError("max_runs must be at least 1")

    start_tz = _as_tz(start, tz)
    end_tz = _as_tz(end, tz)
    hour, minute = _parse_hhmm(schedule.run_at_time)
    occurrences: list[datetime] = []

    def add(value: datetime) -> None:
        if start_tz <= value <= end_tz:
            occurrences.append(value)
            if len(occurrences) > max_runs:
                raise BackfillRangeTooLarge(
                    f"Backfill exceeds max_runs={max_runs}. Narrow the range or increase the limit."
                )

    if schedule.frequency == ScheduleFrequency.ONCE:
        if schedule.run_once_at:
            add(_as_tz(schedule.run_once_at, tz))
        return occurrences

    if schedule.frequency == ScheduleFrequency.HOURLY:
        cursor = start_tz.replace(minute=minute, second=0, microsecond=0)
        if cursor < start_tz:
            cursor += timedelta(hours=1)
        while cursor <= end_tz:
            add(cursor)
            cursor += timedelta(hours=1)
        return occurrences

    if schedule.frequency == ScheduleFrequency.DAILY:
        cursor = start_tz.replace(hour=hour, minute=minute, second=0, microsecond=0)
        if cursor < start_tz:
            cursor += timedelta(days=1)
        while cursor <= end_tz:
            add(cursor)
            cursor += timedelta(days=1)
        return occurrences

    if schedule.frequency in {ScheduleFrequency.WEEKLY, ScheduleFrequency.BIWEEKLY}:
        weekday = schedule.day_of_week if schedule.day_of_week is not None else 0
        step_days = 14 if schedule.frequency == ScheduleFrequency.BIWEEKLY else 7
        anchor = _as_tz(schedule.created_at, tz).replace(
            hour=hour,
            minute=minute,
            second=0,
            microsecond=0,
        )
        anchor += timedelta(days=(weekday - anchor.weekday()) % 7)
        while anchor > start_tz:
            anchor -= timedelta(days=step_days)
        while anchor < start_tz:
            anchor += timedelta(days=step_days)
        cursor = anchor
        while cursor <= end_tz:
            add(cursor)
            cursor += timedelta(days=step_days)
        return occurrences

    if schedule.frequency == ScheduleFrequency.MONTHLY:
        day = schedule.day_of_month if schedule.day_of_month is not None else 1
        for occurrence in _monthly_occurrences(
            start_tz,
            end_tz,
            day=max(1, min(31, day)),
            hour=hour,
            minute=minute,
        ):
            add(occurrence)
        return occurrences

    if schedule.frequency == ScheduleFrequency.CRON:
        if not schedule.cron_expression:
            return occurrences
        trigger = CronTrigger.from_crontab(schedule.cron_expression, timezone=tz)
        previous = None
        current = trigger.get_next_fire_time(previous, start_tz)
        while current and current <= end_tz:
            add(current)
            previous = current
            current = trigger.get_next_fire_time(previous, current)
        return occurrences

    return occurrences
