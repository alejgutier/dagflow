from __future__ import annotations

import calendar
from datetime import date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from ..config import settings

DATE_OFFSET_TYPE = "date_offset"

SYSTEM_DATE_PARAMETER_FORMATS: dict[str, str] = {
    "año": "yyyy",
    "mes": "mm",
    "dia": "dd",
    "añomes": "yyyyMM",
    "fechahoy": "yyyyMMdd",
}


def app_timezone() -> ZoneInfo:
    try:
        return ZoneInfo(settings.timezone)
    except ZoneInfoNotFoundError:
        return ZoneInfo("America/Bogota")


def current_app_date(now: datetime | None = None) -> date:
    current = now or datetime.now(app_timezone())
    if current.tzinfo is None:
        current = current.replace(tzinfo=app_timezone())
    return current.astimezone(app_timezone()).date()


def _add_months(value: date, months: int) -> date:
    month_index = value.month - 1 + months
    year = value.year + month_index // 12
    month = month_index % 12 + 1
    day = min(value.day, calendar.monthrange(year, month)[1])
    return date(year, month, day)


def _add_years(value: date, years: int) -> date:
    year = value.year + years
    day = min(value.day, calendar.monthrange(year, value.month)[1])
    return date(year, value.month, day)


def apply_date_offset(base: date, amount: int, unit: str) -> date:
    unit = unit.strip().lower()
    if unit in {"day", "days", "día", "días"}:
        return base + timedelta(days=amount)
    if unit in {"month", "months", "mes", "meses"}:
        return _add_months(base, amount)
    if unit in {"year", "years", "año", "años"}:
        return _add_years(base, amount)
    return base


def format_parameter_date(value: date, fmt: str) -> str:
    fmt = (fmt or "yyyyMMdd").strip()
    if fmt == "yyyyMMdd":
        return f"{value.year:04d}{value.month:02d}{value.day:02d}"
    if fmt == "yyyyMM":
        return f"{value.year:04d}{value.month:02d}"
    if fmt == "yyyy":
        return f"{value.year:04d}"
    if fmt == "mm":
        return f"{value.month:02d}"
    if fmt == "dd":
        return f"{value.day:02d}"
    if fmt == "yyyy-MM-dd":
        return f"{value.year:04d}-{value.month:02d}-{value.day:02d}"
    if fmt == "yyyy/MM/dd":
        return f"{value.year:04d}/{value.month:02d}/{value.day:02d}"
    return (
        fmt.replace("yyyy", f"{value.year:04d}")
        .replace("mm", f"{value.month:02d}")
        .replace("dd", f"{value.day:02d}")
    )


def is_date_offset_parameter(value: Any) -> bool:
    return isinstance(value, dict) and value.get("__dagflow_param_type") == DATE_OFFSET_TYPE


def evaluate_date_offset_parameter(value: dict[str, Any], *, today: date) -> str:
    amount = int(value.get("amount") or 0)
    unit = str(value.get("unit") or "days")
    fmt = str(value.get("format") or "yyyyMMdd")
    return format_parameter_date(apply_date_offset(today, amount, unit), fmt)


def system_date_parameters(*, today: date | None = None) -> dict[str, str]:
    current = today or current_app_date()
    return {
        key: format_parameter_date(current, fmt)
        for key, fmt in SYSTEM_DATE_PARAMETER_FORMATS.items()
    }


def logical_date_parameter_overrides(parameters: dict[str, Any] | None, *, today: date) -> dict[str, str]:
    """Freeze relative dates for a run without overriding explicit parameter values."""
    declared = parameters or {}
    overrides = {key: value for key, value in system_date_parameters(today=today).items() if key not in declared}
    overrides.update({
        key: evaluate_date_offset_parameter(value, today=today)
        for key, value in declared.items() if is_date_offset_parameter(value)
    })
    return overrides


def effective_workflow_parameters(parameters: dict[str, Any] | None) -> dict[str, Any]:
    """Return runtime parameters available to every workflow.

    System date parameters are always active and update using the configured app
    timezone. User-defined workflow parameters are layered on top so explicit
    workflow choices can intentionally override a system token.
    """
    today = current_app_date()
    effective: dict[str, Any] = system_date_parameters(today=today)
    for key, value in (parameters or {}).items():
        effective[key] = (
            evaluate_date_offset_parameter(value, today=today)
            if is_date_offset_parameter(value)
            else value
        )
    return effective
