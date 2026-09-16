from __future__ import annotations

import csv
from io import StringIO
from typing import Any


DEFAULT_CSV_NULL_VALUES = ("None", "none", "NONE", "NULL", "Null", "null", "NaN", "nan")


def _config_bool(value: Any, default: bool = False) -> bool:
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    if isinstance(value, str):
        normalized = value.strip().lower()
        if normalized in {"1", "true", "yes", "y", "si", "sí"}:
            return True
        if normalized in {"0", "false", "no", "n"}:
            return False
    return default


def csv_delimiter(value: Any) -> str:
    raw = str(value or ",")
    if raw == "\\t":
        raw = "\t"
    return (raw or ",")[0]


def csv_infer_schema_length(config: dict[str, Any], default: int = 1000) -> int | None:
    raw = config.get("infer_schema_length")
    if raw in (None, ""):
        return default
    if isinstance(raw, str) and raw.strip().lower() in {"all", "full", "todo", "todos", "todas"}:
        return None
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return default
    return None if value <= 0 else value


def _csv_token_list(value: Any) -> list[str]:
    if value is None or value is False:
        return []
    if isinstance(value, str):
        raw = value.strip()
        if not raw:
            return []
        tokens: list[str] = []
        for line in raw.splitlines():
            try:
                row = next(csv.reader(StringIO(line)))
            except csv.Error:
                row = line.split(",")
            tokens.extend(row)
        return [token.strip() for token in tokens if token.strip()]
    if isinstance(value, (list, tuple, set)):
        return [str(item).strip() for item in value if item is not None and str(item).strip()]
    return [str(value).strip()] if str(value).strip() else []


def csv_null_values(config: dict[str, Any]) -> list[str] | None:
    tokens = (
        _csv_token_list(config["null_values"])
        if "null_values" in config
        else list(DEFAULT_CSV_NULL_VALUES)
    )
    seen: set[str] = set()
    unique = [token for token in tokens if not (token in seen or seen.add(token))]
    return unique or None


def csv_read_options(config: dict[str, Any]) -> dict[str, Any]:
    options: dict[str, Any] = {
        "separator": csv_delimiter(config.get("separator") or config.get("delimiter") or ","),
        "has_header": _config_bool(config.get("has_header"), True),
        "infer_schema_length": csv_infer_schema_length(config),
    }
    null_values = csv_null_values(config)
    if null_values:
        options["null_values"] = null_values
    if _config_bool(config.get("ignore_errors"), False):
        options["ignore_errors"] = True
    return options
