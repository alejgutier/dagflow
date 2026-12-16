"""Read-only existence checks for the Sensor's table condition."""
from __future__ import annotations

import re
from datetime import date
from typing import Any, Mapping

from ..services import odbc_runner
from ..services.data_quality_lz import identifier, literal, sql_table_identifier


def missing_table_condition_fields(config: Mapping[str, Any]) -> list[str]:
    required = {
        "connection_id": "conexión Impala ODBC",
        "condition_table": "tabla",
        "condition_column": "columna del campo",
        "condition_value": "valor esperado",
    }
    if config.get("condition_date_column") or config.get("condition_date"):
        required.update({
            "condition_date_column": "columna de fecha",
            "condition_date": "fecha esperada",
        })
    return [
        label for key, label in required.items()
        if config.get(key) is None or not str(config[key]).strip()
    ]


def check_table_condition(
    dsn: str,
    config: Mapping[str, Any],
    *,
    timeout_seconds: int,
    execution_id: int | None = None,
    node_key: str | None = None,
    cancel_event: Any = None,
) -> tuple[bool, str | None]:
    missing = missing_table_condition_fields(config)
    if missing:
        raise ValueError("Completa la condición de tabla: " + ", ".join(missing))
    table = sql_table_identifier(config["condition_table"])
    column = f"`{identifier(config['condition_column'])}`"
    value = config["condition_value"]
    if not isinstance(value, (str, bool, int, float)):
        raise ValueError("El valor esperado debe ser texto, un número o un booleano.")
    expected = literal(str(value).lower() if isinstance(value, bool) else value, "string")
    local_demo = dsn.strip().lower().startswith(odbc_runner.LOCAL_SQLITE_DSN_PREFIX)
    text_type = "TEXT" if local_demo else "STRING"
    filters = [f"CAST({column} AS {text_type}) = {expected}"]
    expected_date = None
    if config.get("condition_date_column"):
        date_column = f"`{identifier(config['condition_date_column'])}`"
        raw_date = str(config["condition_date"]).strip()
        if re.fullmatch(r"[0-9]{8}", raw_date):
            raw_date = f"{raw_date[:4]}-{raw_date[4:6]}-{raw_date[6:]}"
        try:
            if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", raw_date):
                raise ValueError
            expected_date = date.fromisoformat(raw_date).isoformat()
        except ValueError:
            raise ValueError("Fecha esperada inválida. Usa AAAA-MM-DD o AAAAMMDD.") from None
        if local_demo:
            filters.append(f"date({date_column}) = '{expected_date}'")
        else:
            filters.append(f"CAST({date_column} AS DATE) = DATE '{expected_date}'")

    result = odbc_runner.fetch_first_column(
        dsn,
        f"SELECT 1 AS matched FROM {table} WHERE {' AND '.join(filters)} LIMIT 1",
        timeout_seconds=timeout_seconds,
        execution_id=execution_id,
        node_key=node_key,
        cancel_event=cancel_event,
    )
    if not result.ok and not (cancel_event is not None and cancel_event.is_set()):
        raise RuntimeError(f"No se pudo evaluar la condición de tabla: {result.message[:500]}")
    return bool(result.first_column), expected_date
