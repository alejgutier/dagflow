"""Monthly loop boundaries, resolved once per execution; never evaluate code."""
from __future__ import annotations

import re
from datetime import date, timedelta
from typing import Any, Mapping

from .workflow_parameters import current_app_date


def uses_monthly_range(config: Mapping[str, Any]) -> bool:
    return str(config.get("iteration_mode", "")).lower() in {"dates", "date_list"} and config.get("date_mode") == "monthly_range"


def _month_index(value: Any, today: date, label: str) -> int:
    if isinstance(value, Mapping):
        offset = value.get("offset")
        unit = value.get("unit")
        if value.get("mode") != "relative" or unit not in ("days", "months") or isinstance(offset, bool) or not re.fullmatch(r"\d{1,7}", str(offset)):
            raise RuntimeError(f"{label}: indica cuántos días o meses restar a hoy.")
        amount = int(offset)
        try:
            if unit == "days":
                resolved = today - timedelta(days=amount)
                return resolved.year * 12 + resolved.month - 1
            result = today.year * 12 + today.month - 1 - amount
            if result < 12:
                raise ValueError("year before 1")
            return result
        except (ValueError, OverflowError):
            raise RuntimeError(f"{label}: el desplazamiento está fuera del calendario permitido.")
    raw = str(value).strip().lower()
    current = today.year * 12 + today.month - 1
    if raw in {"now()", "today()"}:
        return current
    if raw == "previous_month()":
        return current - 1
    # Read compatibility for configurations created before the year-month UI.
    # The editor renders and saves these values as yyyy-MM.
    if re.fullmatch(r"\d{1,2}", raw):
        year, month = today.year, int(raw)
    else:
        match = re.fullmatch(r"(\d{4})-?(\d{2})", raw)
        if not match:
            raise RuntimeError(f"{label}: selecciona un año y un mes válidos (yyyy-MM).")
        year, month = map(int, match.groups())
    if not 1 <= year <= 9999 or not 1 <= month <= 12:
        raise RuntimeError(f"{label}: el año o mes no es válido.")
    return year * 12 + month - 1


def monthly_loop_values(config: Mapping[str, Any], *, today: date | None = None) -> list[str]:
    today = today or current_app_date()
    start = _month_index(config.get("date_start", f"{today.year:04d}-{today.month:02d}"), today, "Período inicial")
    end = _month_index(config.get("date_end", "now()"), today, "Período final")
    try:
        limit = int(str(config.get("max_iterations", 500)))
    except (ValueError, TypeError):
        raise RuntimeError("Máximo de iteraciones: usa un entero entre 1 y 5000.")
    if not 1 <= limit <= 5000:
        raise RuntimeError("Máximo de iteraciones: usa un entero entre 1 y 5000.")
    count = max(0, end - start + 1)
    if count > limit:
        raise RuntimeError(f"El rango contiene {count} meses y supera el máximo de {limit}; no se ejecutará un rango incompleto.")
    return [f"{index // 12:04d}{index % 12 + 1:02d}" for index in range(start, end + 1)]
