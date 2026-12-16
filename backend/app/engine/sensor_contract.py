"""Stable execution outcomes shared by Sensor executors and graph routing."""
from __future__ import annotations

from typing import Any, Mapping


SENSOR_WAITING_RETURN_CODE = 75
SENSOR_DISABLED_RETURN_CODE = 76
SENSOR_BOTH_RETURN_CODE = 77
SENSOR_NO_OUTPUT_RETURN_CODE = 78
TABLE_CONDITION = "table_condition"
WATCHABLE_SENSOR_TYPES = frozenset({"query_lz_ingestion", "recurrence", TABLE_CONDITION})


def normalize_sensor_output_mode(
    config: Mapping[str, Any] | None,
    *,
    missing_config_default: str = "true",
) -> str:
    """Return the effective Sensor route while preserving legacy nodes."""
    if config is None:
        return missing_config_default if missing_config_default in {"true", "false", "both"} else "true"
    explicit = str(config.get("sensor_output_mode") or "").strip().lower()
    if explicit in {"true", "false", "both"}:
        return explicit
    if config.get("sensor_type") == TABLE_CONDITION:
        return "both"
    legacy = str(config.get("date_selection_mode") or "").strip().lower()
    if legacy in {"missing", "not_found", "unmatched"} or config.get("select_missing_dates") is True:
        return "false"
    return "true"
