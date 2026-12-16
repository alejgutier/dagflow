"""Wall-clock formats shared by schedule writes, triggers and backfill."""
from __future__ import annotations

import re

from apscheduler.triggers.cron import CronTrigger


_CLOCK = re.compile(r"([0-9]{1,2}):([0-9]{2})(?::([0-9]{2}))?")


def validate_schedule_time(value: str | None) -> str | None:
    if value is None or value == "":
        return value
    match = _CLOCK.fullmatch(value)
    if not match or int(match[1]) > 23 or int(match[2]) > 59 or int(match[3] or 0) > 59:
        raise ValueError("Usa una hora válida en formato HH:MM o HH:MM:SS.")
    return value.zfill(8 if match[3] else 5)


def schedule_time_parts(value: str | None) -> tuple[int, int, int]:
    # Retain the defaults and bounds used for old imported rows.
    try:
        hour, minute, second, *_ = (value or "0").split(":") + ["0", "0"]
        return (max(0, min(23, int(hour))), max(0, min(59, int(minute))), max(0, min(59, int(second))))
    except (TypeError, ValueError):
        return (0, 0, 0)


def schedule_cron_trigger(expression: str, *, timezone=None) -> CronTrigger:
    fields = expression.split()
    if len(fields) == 5:
        return CronTrigger.from_crontab(expression, timezone=timezone)
    if len(fields) == 6 and re.fullmatch(r"[0-9]{1,2}", fields[5]) and int(fields[5]) <= 59:
        minute, hour, day, month, weekday, second = fields
        return CronTrigger(minute=minute, hour=hour, day=day, month=month, day_of_week=weekday,
                           second=int(second), timezone=timezone)
    raise ValueError("Usa cinco campos cron y, opcionalmente, un segundo fijo de 0 a 59 al final.")


def validate_schedule_cron(value: str | None) -> str | None:
    if value and value.strip():
        schedule_cron_trigger(value)
    return value
