from __future__ import annotations

import re
import ast
import operator
from dataclasses import asdict, dataclass
from datetime import datetime
from typing import Any

from sqlalchemy.orm import Session

from ..models.integration_connection import IntegrationConnection, IntegrationProvider
from ..models.schedule import Schedule
from . import odbc_runner
from .workflow_parameters import effective_workflow_parameters, system_date_parameters


CONDITION_IMPALA_SHOW_TABLE_STATS = "impala_show_table_stats"

_TABLE_IDENTIFIER_RE = re.compile(r"^[A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*){0,2}$")
_COLUMN_IDENTIFIER_RE = re.compile(r"^[A-Za-z_][\w$]*$")
_SAFE_EXPR_RE = re.compile(r"^[A-Za-z0-9_.$\s+\-*/%(),<>=!&|]+$")
_ARITHMETIC_OPS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
}
_COMPARE_OPS = {
    ast.Eq: operator.eq,
    ast.NotEq: operator.ne,
    ast.Lt: operator.lt,
    ast.LtE: operator.le,
    ast.Gt: operator.gt,
    ast.GtE: operator.ge,
}
_ALLOWED_EXPR_NODES = (
    ast.Expression,
    ast.Constant,
    ast.Name,
    ast.UnaryOp,
    ast.UAdd,
    ast.USub,
    ast.BinOp,
    ast.Add,
    ast.Sub,
    ast.Mult,
    ast.Div,
    ast.FloorDiv,
    ast.Mod,
    ast.Compare,
    ast.Eq,
    ast.NotEq,
    ast.Lt,
    ast.LtE,
    ast.Gt,
    ast.GtE,
    ast.BoolOp,
    ast.And,
    ast.Or,
)


@dataclass
class ScheduleConditionResult:
    checked: bool
    should_run: bool
    reason: str
    mode: str | None = None
    matched_dates: list[str] | None = None
    missing_dates: list[str] | None = None
    available_dates: list[str] | None = None
    source_dates: list[str] | None = None
    target_dates: list[str] | None = None

    def to_run_config(self) -> dict[str, Any]:
        return {key: value for key, value in asdict(self).items() if value is not None}


def _resolve_workflow_parameters_for_logical_date(
    parameters: dict[str, Any] | None,
    logical_date: datetime | None,
) -> dict[str, Any]:
    resolved = effective_workflow_parameters(parameters or {})
    if logical_date is not None:
        resolved.update(system_date_parameters(today=logical_date.date()))
    return resolved


def _resolve_token(value: Any, parameters: dict[str, Any]) -> str:
    text = "" if value is None else str(value).strip()
    if not text:
        return ""
    for key, replacement in parameters.items():
        text = text.replace(f"${key}", str(replacement))
    return text.strip()


def _normalize_date(value: Any) -> str | None:
    text = "" if value is None else str(value).strip()
    if not text or text.lower() in {"none", "null", "-1", "nan"}:
        return None
    digits = re.sub(r"\D", "", text)
    return digits or text.lower()


def _normalize_column(value: str) -> str:
    return re.sub(r"[^a-z0-9_]", "", value.strip().lower())


def _coerce_stats_value(value: Any) -> Any:
    text = "" if value is None else str(value).strip()
    if not text or text.lower() in {"none", "null", "-1", "nan"}:
        return None
    if re.fullmatch(r"-?\d+", text):
        try:
            return int(text)
        except ValueError:
            return text
    if re.fullmatch(r"-?\d+\.\d+", text):
        try:
            return float(text)
        except ValueError:
            return text
    return text


def _validate_table(value: str, label: str) -> None:
    if not _TABLE_IDENTIFIER_RE.fullmatch(value):
        raise ValueError(
            f"{label} debe tener formato seguro esquema.tabla o tabla. "
            "Dagflow solo ejecuta SHOW TABLE STATS."
        )


def _validate_column(value: str, label: str) -> None:
    if not _COLUMN_IDENTIFIER_RE.fullmatch(value):
        raise ValueError(f"{label} debe ser un nombre de columna simple.")


def _stats_row_context(row: dict[str, Any]) -> dict[str, Any]:
    return {_normalize_column(str(key)): _coerce_stats_value(value) for key, value in row.items()}


def _prepare_stats_expression(expression: str) -> str:
    expr = str(expression or "").strip()
    if not expr:
        raise ValueError("Configura una columna o expresión de fecha en stats.")
    if not _SAFE_EXPR_RE.fullmatch(expr):
        raise ValueError("La expresión de fecha contiene caracteres no permitidos.")
    expr = re.sub(r"\bAND\b", " and ", expr, flags=re.IGNORECASE)
    expr = re.sub(r"\bOR\b", " or ", expr, flags=re.IGNORECASE)
    expr = expr.replace("&&", " and ").replace("||", " or ")
    expr = re.sub(r"(?<![<>=!])=(?!=)", "==", expr)
    return expr


def _eval_stats_ast(node: ast.AST, context: dict[str, Any]) -> Any:
    if isinstance(node, ast.Expression):
        return _eval_stats_ast(node.body, context)
    if isinstance(node, ast.Constant):
        return node.value
    if isinstance(node, ast.Name):
        return context.get(_normalize_column(node.id))
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.UAdd)):
        value = _eval_stats_ast(node.operand, context)
        if value is None:
            return None
        return -value if isinstance(node.op, ast.USub) else +value
    if isinstance(node, ast.BinOp) and type(node.op) in _ARITHMETIC_OPS:
        left = _eval_stats_ast(node.left, context)
        right = _eval_stats_ast(node.right, context)
        if left is None or right is None:
            return None
        return _ARITHMETIC_OPS[type(node.op)](left, right)
    if isinstance(node, ast.Compare):
        left = _eval_stats_ast(node.left, context)
        for op_node, comparator in zip(node.ops, node.comparators):
            right = _eval_stats_ast(comparator, context)
            if type(op_node) not in _COMPARE_OPS or not _COMPARE_OPS[type(op_node)](left, right):
                return False
            left = right
        return True
    if isinstance(node, ast.BoolOp):
        values = [_eval_stats_ast(value, context) for value in node.values]
        if isinstance(node.op, ast.And):
            return all(bool(value) for value in values)
        if isinstance(node.op, ast.Or):
            return any(bool(value) for value in values)
    raise ValueError("La expresión de fecha usa una operación no permitida.")


def _value_from_stats_expression(row: dict[str, Any], expression: str) -> Any:
    expr = str(expression or "").strip()
    context = _stats_row_context(row)
    if _COLUMN_IDENTIFIER_RE.fullmatch(expr):
        return context.get(_normalize_column(expr))

    if "," in expr and not any(token in expr for token in ("+", "-", "*", "/", "=", "<", ">")):
        values = []
        for raw_part in expr.split(","):
            part = raw_part.strip()
            _validate_column(part, "Cada columna de fecha")
            value = context.get(_normalize_column(part))
            if value is None:
                return None
            text = str(value).strip()
            if re.search(r"(month|mes)$", part, re.IGNORECASE):
                text = text.zfill(2)
            if re.search(r"(day|dia|día)$", part, re.IGNORECASE):
                text = text.zfill(2)
            values.append(text)
        return "".join(values)

    parsed = ast.parse(_prepare_stats_expression(expr), mode="eval")
    return _eval_stats_ast(parsed, context)


def _is_predicate_expression(expression: str) -> bool:
    return bool(re.search(r"\bAND\b|\bOR\b|&&|\|\||(?<![<>=!])=|==|!=|<=|>=|<|>", expression or "", re.IGNORECASE))


def _validate_stats_expression(expression: str) -> None:
    expr = str(expression or "").strip()
    if _COLUMN_IDENTIFIER_RE.fullmatch(expr):
        return
    if "," in expr and not any(token in expr for token in ("+", "-", "*", "/", "=", "<", ">")):
        for raw_part in expr.split(","):
            _validate_column(raw_part.strip(), "Cada columna de fecha")
        return
    try:
        parsed = ast.parse(_prepare_stats_expression(expr), mode="eval")
    except SyntaxError as exc:
        raise ValueError(f"La expresión de fecha no es válida: {exc.msg}") from exc
    for node in ast.walk(parsed):
        if not isinstance(node, _ALLOWED_EXPR_NODES):
            raise ValueError("La expresión de fecha usa una operación no permitida.")


def _connection_for_schedule(
    db: Session,
    schedule: Schedule,
    connection_id: Any,
) -> IntegrationConnection:
    try:
        connection_pk = int(connection_id)
    except (TypeError, ValueError):
        raise ValueError("Selecciona una conexión Impala ODBC para evaluar la condición.")

    connection = db.get(IntegrationConnection, connection_pk)
    if not connection or not connection.is_active:
        raise ValueError("La conexión Impala ODBC no existe o está inactiva.")
    if connection.provider != IntegrationProvider.IMPALA_ODBC:
        raise ValueError("La conexión seleccionada no es de tipo Impala ODBC.")

    owner_id = schedule.owner_id or getattr(schedule.workflow, "owner_id", None)
    if connection.owner_id is not None and owner_id is not None and connection.owner_id != owner_id:
        raise ValueError("La conexión Impala no pertenece al dueño de la calendarización.")

    return connection


def _dsn_from_connection(connection: IntegrationConnection) -> str:
    config = connection.config or {}
    dsn = str(config.get("dsn") or connection.name or "").strip()
    if not dsn:
        raise ValueError("La conexión Impala no tiene DSN configurado.")
    return dsn


def _dates_from_stats(
    *,
    dsn: str,
    table: str,
    date_expression: str,
    timeout_seconds: int,
) -> list[str]:
    _validate_table(table, "La tabla")
    _validate_stats_expression(date_expression)
    result = odbc_runner.fetch_rows(
        dsn,
        f"SHOW TABLE STATS {table}",
        timeout_seconds=timeout_seconds,
    )
    if not result.ok:
        raise ValueError(result.message)

    values: set[str] = set()
    for row in result.rows:
        try:
            value = _value_from_stats_expression(row, date_expression)
        except Exception:
            continue
        normalized = _normalize_date(value)
        if normalized:
            values.add(normalized)

    return sorted(values)


def dates_from_impala_table_stats(
    *,
    dsn: str,
    table: str,
    date_expression: str,
    timeout_seconds: int,
) -> list[str]:
    return _dates_from_stats(
        dsn=dsn,
        table=table,
        date_expression=date_expression,
        timeout_seconds=timeout_seconds,
    )


def validate_stats_table(value: str, label: str = "La tabla") -> None:
    _validate_table(value, label)


def validate_stats_expression(expression: str) -> None:
    _validate_stats_expression(expression)


def stats_value_from_row(row: dict[str, Any], expression: str) -> Any:
    return _value_from_stats_expression(row, expression)


def normalize_stats_date(value: Any) -> str | None:
    return _normalize_date(value)


def stats_expression_is_predicate(expression: str) -> bool:
    return _is_predicate_expression(expression)


def _evaluate_table_has_date(
    *,
    config: dict[str, Any],
    dsn: str,
    parameters: dict[str, Any],
) -> ScheduleConditionResult:
    table = str(config.get("table") or "").strip()
    date_expression = str(
        config.get("date_expression")
        or config.get("date_column")
        or "fecha_ingestion"
    ).strip()
    expected = _normalize_date(_resolve_token(config.get("target_date"), parameters))
    timeout = max(1, int(config.get("timeout_seconds") or 30))
    if not table:
        raise ValueError("Configura la tabla que se validará con SHOW TABLE STATS.")
    if not expected and not _is_predicate_expression(date_expression):
        raise ValueError("Configura la fecha esperada o un parámetro del flujo, por ejemplo $fechahoy.")

    available = _dates_from_stats(
        dsn=dsn,
        table=table,
        date_expression=date_expression,
        timeout_seconds=timeout,
    )
    should_run = ("true" in set(available)) if not expected else expected in set(available)
    return ScheduleConditionResult(
        checked=True,
        should_run=should_run,
        reason=(
            f"La tabla {table} cumple la condición Impala."
            if should_run
            else f"La tabla {table} aún no cumple la condición Impala esperada."
        ),
        mode="table_has_date",
        matched_dates=([expected] if expected and should_run else (["true"] if should_run else [])),
        available_dates=available,
    )


def _evaluate_compare_tables(
    *,
    config: dict[str, Any],
    dsn: str,
) -> ScheduleConditionResult:
    source_table = str(config.get("source_table") or "").strip()
    target_table = str(config.get("target_table") or "").strip()
    source_expression = str(config.get("source_date_expression") or config.get("source_date_column") or "fecha_ingestion").strip()
    target_expression = str(config.get("target_date_expression") or config.get("target_date_column") or "fecha_ingestion").strip()
    timeout = max(1, int(config.get("timeout_seconds") or 30))
    if not source_table or not target_table:
        raise ValueError("Configura tabla fuente y tabla resultado para comparar fechas.")

    source_dates = _dates_from_stats(
        dsn=dsn,
        table=source_table,
        date_expression=source_expression,
        timeout_seconds=timeout,
    )
    target_dates = _dates_from_stats(
        dsn=dsn,
        table=target_table,
        date_expression=target_expression,
        timeout_seconds=timeout,
    )
    missing = sorted(set(source_dates) - set(target_dates))
    return ScheduleConditionResult(
        checked=True,
        should_run=bool(missing),
        reason=(
            f"La tabla resultado no tiene {len(missing)} fecha(s) de la fuente."
            if missing
            else "La tabla resultado ya está actualizada frente a la fuente."
        ),
        mode="compare_tables",
        missing_dates=missing,
        source_dates=source_dates,
        target_dates=target_dates,
    )


def evaluate_schedule_condition(
    db: Session,
    schedule: Schedule,
    *,
    logical_date: datetime | None = None,
    resolved_parameters: dict[str, Any] | None = None,
) -> ScheduleConditionResult:
    if schedule.condition_type != CONDITION_IMPALA_SHOW_TABLE_STATS:
        return ScheduleConditionResult(
            checked=False,
            should_run=True,
            reason="Sin condición adicional de ejecución.",
        )

    config = schedule.condition_config or {}
    try:
        connection = _connection_for_schedule(db, schedule, config.get("connection_id"))
        dsn = _dsn_from_connection(connection)
        parameters = resolved_parameters if resolved_parameters is not None else _resolve_workflow_parameters_for_logical_date(
            getattr(schedule.workflow, "parameters", None),
            logical_date,
        )
        mode = str(config.get("mode") or "table_has_date")
        if mode == "compare_tables":
            return _evaluate_compare_tables(config=config, dsn=dsn)
        return _evaluate_table_has_date(config=config, dsn=dsn, parameters=parameters)
    except Exception as exc:
        return ScheduleConditionResult(
            checked=True,
            should_run=False,
            reason=f"Condición Impala no cumplida: {exc}",
            mode=str(config.get("mode") or "table_has_date"),
        )
