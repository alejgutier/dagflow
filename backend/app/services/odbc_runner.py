"""ODBC helpers for Impala DSN connections.

Windows normally exposes corporate DSNs through the native ODBC manager, so the
preferred path is pyodbc. Linux/macOS can still use unixODBC's isql when pyodbc
is not available.
"""
from __future__ import annotations

import platform
import math
import re
import shutil
import sqlite3
import subprocess
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Optional


LogFn = Callable[[str, str], None]
LOCAL_SQLITE_DSN_PREFIX = "dagflow-local-sqlite:"


@dataclass
class OdbcRunResult:
    ok: bool
    exit_code: int
    message: str
    first_column: list[str]
    driver: str


@dataclass
class OdbcRowsResult:
    ok: bool
    exit_code: int
    message: str
    columns: list[str]
    rows: list[dict[str, str]]
    driver: str


@dataclass
class OdbcBatchedRowsResult:
    ok: bool
    exit_code: int
    message: str
    columns: list[str]
    row_count: int
    driver: str
    effective_batch_size: int | None = None
    effective_max_rows: int | None = None
    stopped_by_max_rows: bool = False


@dataclass
class _ActiveOdbcOperation:
    execution_id: int
    node_key: Optional[str]
    cursor: Any = None
    connection: Any = None
    process: subprocess.Popen | None = None


_ACTIVE_OPERATIONS_LOCK = threading.RLock()
_ACTIVE_OPERATIONS: dict[int, dict[int, _ActiveOdbcOperation]] = {}
_ACTIVE_OPERATION_SEQ = 0


def _cancel_event_is_set(cancel_event: Any | None) -> bool:
    if cancel_event is None:
        return False
    try:
        return bool(cancel_event.is_set())
    except Exception:
        return False


def _cancelled_run_result(driver: str) -> OdbcRunResult:
    return OdbcRunResult(False, 130, "Consulta cancelada por el usuario.", [], driver)


def _cancelled_rows_result(driver: str) -> OdbcRowsResult:
    return OdbcRowsResult(False, 130, "Consulta cancelada por el usuario.", [], [], driver)


def _is_odbc_timeout_error(error: BaseException) -> bool:
    message = str(error).lower()
    return any(
        marker in message
        for marker in (
            "hyt00",
            "hyt01",
            "query timeout",
            "statement timeout",
            "operation timed out",
            "timed out",
            "timeout expired",
        )
    )


def _timeout_message(timeout_seconds: Optional[int]) -> str:
    return f"timeout after {max(1, int(timeout_seconds or 1))}s"


def _positive_int_or_none(value: Any | None) -> int | None:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return None
    return parsed if parsed > 0 else None


def _effective_batch_size(requested: int, column_count: int, max_batch_cells: int | None) -> int:
    safe_requested = max(1, int(requested or 1))
    if column_count <= 0 or not max_batch_cells:
        return safe_requested
    return max(1, min(safe_requested, max_batch_cells // max(1, column_count)))


def _effective_max_rows(
    *,
    max_rows: int | None,
    max_result_cells: int | None,
    column_count: int,
) -> int | None:
    limits = [limit for limit in (max_rows,) if limit is not None and limit > 0]
    if column_count > 0 and max_result_cells:
        limits.append(max(1, max_result_cells // max(1, column_count)))
    return min(limits) if limits else None


def _register_active_operation(
    *,
    execution_id: int | None,
    node_key: str | None = None,
    cursor: Any = None,
    connection: Any = None,
    process: subprocess.Popen | None = None,
) -> int | None:
    if execution_id is None:
        return None
    global _ACTIVE_OPERATION_SEQ
    with _ACTIVE_OPERATIONS_LOCK:
        _ACTIVE_OPERATION_SEQ += 1
        operation_id = _ACTIVE_OPERATION_SEQ
        _ACTIVE_OPERATIONS.setdefault(int(execution_id), {})[operation_id] = _ActiveOdbcOperation(
            execution_id=int(execution_id),
            node_key=node_key,
            cursor=cursor,
            connection=connection,
            process=process,
        )
        return operation_id


def _unregister_active_operation(execution_id: int | None, operation_id: int | None) -> None:
    if execution_id is None or operation_id is None:
        return
    with _ACTIVE_OPERATIONS_LOCK:
        operations = _ACTIVE_OPERATIONS.get(int(execution_id))
        if not operations:
            return
        operations.pop(operation_id, None)
        if not operations:
            _ACTIVE_OPERATIONS.pop(int(execution_id), None)


def cancel_execution_operations(execution_id: int) -> int:
    """Best-effort interruption for active ODBC work owned by an execution."""
    with _ACTIVE_OPERATIONS_LOCK:
        operations = list(_ACTIVE_OPERATIONS.get(int(execution_id), {}).values())

    for operation in operations:
        cursor = operation.cursor
        if cursor is not None:
            for method_name in ("cancel", "close"):
                try:
                    method = getattr(cursor, method_name, None)
                    if callable(method):
                        method()
                except Exception:
                    pass

        connection = operation.connection
        if connection is not None:
            try:
                connection.close()
            except Exception:
                pass

        process = operation.process
        if process is not None:
            try:
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=1)
                    except subprocess.TimeoutExpired:
                        process.kill()
            except Exception:
                pass

    return len(operations)


def _import_pyodbc():
    try:
        import pyodbc  # type: ignore
    except ImportError:
        return None
    return pyodbc


def _local_sqlite_path(dsn: str) -> Path | None:
    text = str(dsn or "").strip()
    if not text.lower().startswith(LOCAL_SQLITE_DSN_PREFIX):
        return None
    raw_path = text[len(LOCAL_SQLITE_DSN_PREFIX):].strip()
    if not raw_path:
        return None
    return Path(raw_path).expanduser().resolve()


def _sqlite_quote_identifier(value: str) -> str:
    return '"' + str(value).replace('"', '""') + '"'


def _sqlite_rewrite_impala_identifier_sql(sql: str) -> str:
    """Translate demo identifiers/literals without modifying comments or values."""
    part = r"(?:`[A-Za-z_][\w$]*`|[A-Za-z_][\w$]*)"
    pattern = re.compile(
        r"(?P<literal>'(?:\\.|''|[^'\\])*'|\"(?:\\.|\"\"|[^\"\\])*\"|--[^\r\n]*|/\*[\s\S]*?\*/)"
        r"|"
        r"(?P<prefix>\b(?:from|join|into|update|table)\s+)"
        rf"(?P<table>{part}(?:\.{part}){{1,2}})",
        re.IGNORECASE,
    )
    def replace(match):
        literal = match.group("literal")
        if literal is not None:
            if not literal.startswith("'"):
                return literal
            # Generated Impala literals escape quotes/backslashes with backslash;
            # SQLite uses doubled quotes. Preserve string contents exactly.
            inner = literal[1:-1]
            decoded, index = [], 0
            escapes = {"n": "\n", "r": "\r", "t": "\t", "b": "\b"}
            while index < len(inner):
                if inner[index] == "\\" and index + 1 < len(inner):
                    decoded.append(escapes.get(inner[index + 1], inner[index + 1]))
                    index += 2
                elif inner[index:index + 2] == "''":
                    decoded.append("'")
                    index += 2
                else:
                    decoded.append(inner[index])
                    index += 1
            return "'" + "".join(decoded).replace("'", "''") + "'"
        return match.group("prefix") + _sqlite_quote_identifier(match.group("table").replace("`", ""))
    return pattern.sub(replace, sql)


def _sqlite_clean_table_identifier(table: str) -> str:
    return str(table or "").strip().strip(";").strip().replace("`", "").replace('"', "")


def _sqlite_type_name(raw_type: str) -> str:
    text = str(raw_type or "").strip().upper()
    if "INT" in text:
        return "BIGINT" if "BIG" in text else "INTEGER"
    if any(token in text for token in ("REAL", "FLOA", "DOUB", "NUM", "DEC")):
        return "DOUBLE"
    if any(token in text for token in ("CHAR", "TEXT", "CLOB")):
        return "STRING"
    return text or "STRING"


def _sqlite_describe_table(conn: sqlite3.Connection, table: str) -> OdbcRowsResult:
    clean_table = _sqlite_clean_table_identifier(table)
    try:
        rows = conn.execute(f"PRAGMA table_info({_sqlite_quote_identifier(clean_table)})").fetchall()
    except Exception as exc:
        return OdbcRowsResult(False, 1, str(exc), [], [], "dagflow-local-sqlite")
    if not rows:
        return OdbcRowsResult(False, 1, f"Tabla local no encontrada: {clean_table}", [], [], "dagflow-local-sqlite")
    result_rows = [
        {
            "col_name": str(row["name"]),
            "data_type": _sqlite_type_name(str(row["type"])),
            "comment": "",
        }
        for row in rows
    ]
    return OdbcRowsResult(True, 0, "SQLite local respondió DESCRIBE.", ["col_name", "data_type", "comment"], result_rows, "dagflow-local-sqlite")


def _sqlite_show_table_stats(conn: sqlite3.Connection, table: str) -> OdbcRowsResult:
    clean_table = _sqlite_clean_table_identifier(table)
    info = conn.execute(f"PRAGMA table_info({_sqlite_quote_identifier(clean_table)})").fetchall()
    if not info:
        return OdbcRowsResult(False, 1, f"Tabla local no encontrada: {clean_table}", [], [], "dagflow-local-sqlite")
    column_names = [str(row["name"]) for row in info]
    partition_columns = [
        column
        for column in ("fecha_ingestion", "ingestion_year", "ingestion_month", "ingestion_day")
        if column in column_names
    ]
    if not partition_columns:
        total = conn.execute(f"SELECT COUNT(*) FROM {_sqlite_quote_identifier(clean_table)}").fetchone()[0]
        return OdbcRowsResult(
            True,
            0,
            "SQLite local generó stats de tabla.",
            ["#Rows"],
            [{"#Rows": str(total)}],
            "dagflow-local-sqlite",
        )
    select_columns = ", ".join(_sqlite_quote_identifier(column) for column in partition_columns)
    group_columns = select_columns
    sql = (
        f"SELECT {select_columns}, COUNT(*) AS {_sqlite_quote_identifier('#Rows')} "
        f"FROM {_sqlite_quote_identifier(clean_table)} "
        f"GROUP BY {group_columns} "
        f"ORDER BY {group_columns}"
    )
    fetched = conn.execute(sql).fetchall()
    columns = [*partition_columns, "#Rows"]
    rows = [
        {column: "" if row[column] is None else str(row[column]) for column in columns}
        for row in fetched
    ]
    return OdbcRowsResult(True, 0, "SQLite local generó SHOW TABLE STATS.", columns, rows, "dagflow-local-sqlite")


class _SqliteDemoStddevPop:
    """Stable population standard deviation for small local demonstration data."""
    def __init__(self):
        self.count, self.mean, self.m2 = 0, 0.0, 0.0

    def step(self, value):
        if value is not None:
            self.count += 1
            delta = float(value) - self.mean
            self.mean += delta / self.count
            self.m2 += delta * (float(value) - self.mean)

    def finalize(self):
        return math.sqrt(max(0.0, self.m2 / self.count)) if self.count else None


class _SqliteDemoNdv:
    """Exact substitute for the local demo only; real Impala NDV is approximate."""
    def __init__(self):
        self.values = set()

    def step(self, value):
        if value is not None:
            self.values.add(value)

    def finalize(self):
        return len(self.values)


def _sqlite_connect(dsn: str) -> sqlite3.Connection:
    db_path = _local_sqlite_path(dsn)
    if db_path is None:
        raise RuntimeError("DSN SQLite local inválido.")
    if not db_path.is_file():
        raise RuntimeError(f"BD SQLite local no existe: {db_path}")
    conn = sqlite3.connect(str(db_path), timeout=20)
    conn.row_factory = sqlite3.Row
    conn.create_function("IF", 3, lambda condition, yes, no: yes if condition else no)
    conn.create_aggregate("STDDEV_POP", 1, _SqliteDemoStddevPop)
    conn.create_aggregate("NDV", 1, _SqliteDemoNdv)
    return conn


def _sqlite_fetch_rows(dsn: str, sql: str, *, timeout_seconds: Optional[int] = 20) -> OdbcRowsResult:
    del timeout_seconds
    statement = sql.strip().rstrip(";")
    describe_match = re.match(r"^(?:describe|desc)\s+(.+)$", statement, re.IGNORECASE)
    stats_match = re.match(r"^show\s+table\s+stats\s+(.+)$", statement, re.IGNORECASE)
    try:
        with _sqlite_connect(dsn) as conn:
            if describe_match:
                return _sqlite_describe_table(conn, describe_match.group(1))
            if stats_match:
                return _sqlite_show_table_stats(conn, stats_match.group(1))
            cursor = conn.execute(_sqlite_rewrite_impala_identifier_sql(statement))
            columns = _dedupe_columns([desc[0] for desc in (cursor.description or [])])
            rows = [
                {
                    columns[idx]: "" if row[idx] is None else str(row[idx])
                    for idx in range(len(columns))
                }
                for row in cursor.fetchall()
            ] if columns else []
            return OdbcRowsResult(True, 0, "SQLite local ejecutó la consulta.", columns, rows, "dagflow-local-sqlite")
    except Exception as exc:
        return OdbcRowsResult(False, 1, str(exc), [], [], "dagflow-local-sqlite")


def _sqlite_execute_statements(
    dsn: str,
    statements: list[str],
    *,
    log: Optional[LogFn] = None,
) -> OdbcRunResult:
    try:
        with _sqlite_connect(dsn) as conn:
            for statement in statements:
                sql = statement.strip().rstrip(";")
                if not sql:
                    continue
                if log:
                    log("system", f"[dagflow] Ejecutando SQL vía SQLite local '{dsn}'")
                conn.execute(_sqlite_rewrite_impala_identifier_sql(sql))
            conn.commit()
        return OdbcRunResult(True, 0, "SQL ejecutado correctamente usando SQLite local.", [], "dagflow-local-sqlite")
    except Exception as exc:
        return OdbcRunResult(False, 1, str(exc), [], "dagflow-local-sqlite")


def _missing_driver_message() -> str:
    if platform.system().lower() == "windows":
        return (
            "pyodbc no está instalado en el entorno Python de Dagflow. "
            "Reinstala la libreria local con pip install -e . "
            "o instala pyodbc con: python -m pip install pyodbc."
        )
    return (
        "No hay motor ODBC disponible. Instala pyodbc o unixODBC/isql en el servidor."
    )


def _looks_like_impala(name: str, driver: Optional[str] = None) -> bool:
    haystack = f"{name} {driver or ''}".lower()
    return "impala" in haystack


def _dedupe_sorted(values: list[str]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for value in values:
        cleaned = str(value or "").strip()
        if not cleaned:
            continue
        key = cleaned.lower()
        if key in seen:
            continue
        seen.add(key)
        result.append(cleaned)
    return sorted(result, key=str.lower)


def _dedupe_columns(values: list[str]) -> list[str]:
    seen: dict[str, int] = {}
    used: set[str] = set()
    result: list[str] = []
    for index, value in enumerate(values):
        base = str(value or "").strip() or f"column_{index + 1}"
        key = base.lower()
        count = seen.get(key, 0)
        candidate = base if count == 0 else f"{base}_{count + 1}"
        while candidate.lower() in used:
            count += 1
            candidate = f"{base}_{count + 1}"
        seen[key] = count + 1
        used.add(candidate.lower())
        result.append(candidate)
    return result


def _format_dsn_response(
    *,
    all_sources: dict[str, str],
    available: bool,
    detail: str,
    driver: str,
) -> dict:
    impala_dsns = [
        name for name, source_driver in all_sources.items() if _looks_like_impala(name, source_driver)
    ]
    dsns = _dedupe_sorted(impala_dsns)
    all_dsns = _dedupe_sorted(list(all_sources.keys()))
    if available and not dsns:
        detail = (
            "No se detectaron DSN de Impala. Verifica en el Administrador ODBC de Windows "
            "que el DSN use un driver de Impala y que esté creado para la arquitectura correcta."
        )
    return {
        "available": available,
        "dsns": dsns,
        "all_dsns": all_dsns,
        "detail": detail,
        "driver": driver,
    }


def _windows_registry_dsn_sources() -> dict[str, str]:
    if platform.system().lower() != "windows":
        return {}
    try:
        import winreg  # type: ignore
    except Exception:
        return {}

    roots = (
        (winreg.HKEY_CURRENT_USER, r"Software\ODBC\ODBC.INI\ODBC Data Sources"),
        (winreg.HKEY_LOCAL_MACHINE, r"Software\ODBC\ODBC.INI\ODBC Data Sources"),
        (winreg.HKEY_LOCAL_MACHINE, r"Software\WOW6432Node\ODBC\ODBC.INI\ODBC Data Sources"),
    )
    sources: dict[str, str] = {}
    for root, path in roots:
        try:
            with winreg.OpenKey(root, path) as key:
                index = 0
                while True:
                    try:
                        name, driver, _ = winreg.EnumValue(key, index)
                    except OSError:
                        break
                    if name and name not in sources:
                        sources[str(name)] = str(driver or "")
                    index += 1
        except OSError:
            continue
    return sources


def _pyodbc_connect(dsn: str, timeout_seconds: Optional[int]):
    pyodbc = _import_pyodbc()
    if pyodbc is None:
        raise RuntimeError(_missing_driver_message())
    timeout = max(1, int(timeout_seconds or 20))
    return pyodbc.connect(f"DSN={dsn}", autocommit=True, timeout=timeout)


def _apply_cursor_timeout(cursor, timeout_seconds: Optional[int]) -> None:
    if not timeout_seconds:
        return
    try:
        cursor.timeout = max(1, int(timeout_seconds))
    except Exception:
        pass


def list_dsn_names() -> dict:
    registry_sources = _windows_registry_dsn_sources()
    if registry_sources:
        return _format_dsn_response(
            all_sources=registry_sources,
            available=True,
            detail="DSN de Impala detectados desde el registro ODBC de Windows.",
            driver="windows_registry",
        )

    pyodbc = _import_pyodbc()
    if pyodbc is not None:
        try:
            data_sources = pyodbc.dataSources()
            sources = {str(name): str(driver or "") for name, driver in data_sources.items()}
            return _format_dsn_response(
                all_sources=sources,
                available=True,
                detail="DSN de Impala detectados con pyodbc.",
                driver="pyodbc",
            )
        except Exception as exc:
            return {"available": False, "dsns": [], "detail": str(exc), "driver": "pyodbc"}

    odbcinst = shutil.which("odbcinst")
    if not odbcinst:
        return {
            "available": False,
            "dsns": [],
            "detail": _missing_driver_message(),
            "driver": "none",
        }
    try:
        result = subprocess.run(
            [odbcinst, "-q", "-s"],
            text=True,
            capture_output=True,
            timeout=10,
        )
    except Exception as exc:
        return {"available": False, "dsns": [], "detail": str(exc), "driver": "odbcinst"}
    if result.returncode != 0:
        return {
            "available": False,
            "dsns": [],
            "detail": result.stderr.strip(),
            "driver": "odbcinst",
        }
    sources = {
        line.strip().strip("[]"): ""
        for line in result.stdout.splitlines()
        if line.strip()
    }
    return _format_dsn_response(
        all_sources=sources,
        available=True,
        detail="DSN de Impala detectados con odbcinst.",
        driver="odbcinst",
    )


def _parse_isql_first_column(stdout: str) -> list[str]:
    boxed_rows: list[str] = []
    for line in stdout.splitlines():
        stripped = line.strip()
        if not (stripped.startswith("|") and stripped.endswith("|")):
            continue
        columns = [column.strip() for column in stripped.strip("|").split("|")]
        if columns and columns[0]:
            boxed_rows.append(columns[0])

    if boxed_rows:
        return [value for value in boxed_rows[1:] if value]

    fallback: list[str] = []
    ignored_prefixes = (
        "+",
        "sql>",
        "sqlrowcount",
        "rows fetched",
        "row fetched",
        "connected!",
    )
    for line in stdout.splitlines():
        value = line.strip()
        if not value:
            continue
        if value.lower().startswith(ignored_prefixes):
            continue
        fallback.append(value)
    return fallback


def _parse_isql_rows(stdout: str) -> tuple[list[str], list[dict[str, str]]]:
    boxed_rows: list[list[str]] = []
    for line in stdout.splitlines():
        stripped = line.strip()
        if not (stripped.startswith("|") and stripped.endswith("|")):
            continue
        columns = [column.strip() for column in stripped.strip("|").split("|")]
        if columns and any(columns):
            boxed_rows.append(columns)

    if boxed_rows:
        headers = _dedupe_columns([header or f"column_{idx + 1}" for idx, header in enumerate(boxed_rows[0])])
        rows = [
            {
                headers[idx]: value
                for idx, value in enumerate(row[: len(headers)])
            }
            for row in boxed_rows[1:]
            if any(value for value in row)
        ]
        return headers, rows

    ignored_prefixes = (
        "+",
        "sql>",
        "sqlrowcount",
        "rows fetched",
        "row fetched",
        "connected!",
    )
    fallback = [
        {"value": line.strip()}
        for line in stdout.splitlines()
        if line.strip() and not line.strip().lower().startswith(ignored_prefixes)
    ]
    return (["value"] if fallback else []), fallback


def _run_isql(
    dsn: str,
    sql_batch: str,
    *,
    timeout_seconds: Optional[int],
    fetch_first_column: bool,
    log: Optional[LogFn] = None,
    execution_id: int | None = None,
    node_key: str | None = None,
    cancel_event: Any | None = None,
) -> OdbcRunResult:
    isql = shutil.which("isql")
    if not isql:
        return OdbcRunResult(False, 127, _missing_driver_message(), [], "none")
    if _cancel_event_is_set(cancel_event):
        return _cancelled_run_result("isql")

    try:
        process = subprocess.Popen(
            [isql, "-b", str(dsn)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
    except FileNotFoundError:
        return OdbcRunResult(False, 127, "isql command not found", [], "isql")

    operation_id = _register_active_operation(
        execution_id=execution_id,
        node_key=node_key,
        process=process,
    )
    try:
        try:
            stdout, stderr = process.communicate(
                input=sql_batch,
                timeout=timeout_seconds or None,
            )
        except subprocess.TimeoutExpired:
            process.kill()
            process.communicate()
            return OdbcRunResult(False, 124, f"timeout after {timeout_seconds}s", [], "isql")
    finally:
        _unregister_active_operation(execution_id, operation_id)

    if _cancel_event_is_set(cancel_event):
        return _cancelled_run_result("isql")

    for stream, text in (("stdout", stdout), ("stderr", stderr)):
        if log:
            for line in text.splitlines():
                if line.strip():
                    log(stream, line)

    if process.returncode:
        observed = (stderr or stdout or f"isql returned {process.returncode}").strip()
        return OdbcRunResult(False, process.returncode, observed[:2000], [], "isql")

    first_column = _parse_isql_first_column(stdout) if fetch_first_column else []
    return OdbcRunResult(True, 0, "ODBC respondió correctamente usando isql.", first_column, "isql")


def _run_isql_rows(
    dsn: str,
    sql_batch: str,
    *,
    timeout_seconds: Optional[int],
    execution_id: int | None = None,
    node_key: str | None = None,
    cancel_event: Any | None = None,
) -> OdbcRowsResult:
    isql = shutil.which("isql")
    if not isql:
        return OdbcRowsResult(False, 127, _missing_driver_message(), [], [], "none")
    if _cancel_event_is_set(cancel_event):
        return _cancelled_rows_result("isql")

    try:
        process = subprocess.Popen(
            [isql, "-b", str(dsn)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
    except FileNotFoundError:
        return OdbcRowsResult(False, 127, "isql command not found", [], [], "isql")

    operation_id = _register_active_operation(
        execution_id=execution_id,
        node_key=node_key,
        process=process,
    )
    try:
        try:
            stdout, stderr = process.communicate(
                input=sql_batch,
                timeout=timeout_seconds or None,
            )
        except subprocess.TimeoutExpired:
            process.kill()
            process.communicate()
            return OdbcRowsResult(False, 124, f"timeout after {timeout_seconds}s", [], [], "isql")
    finally:
        _unregister_active_operation(execution_id, operation_id)

    if _cancel_event_is_set(cancel_event):
        return _cancelled_rows_result("isql")

    if process.returncode:
        observed = (stderr or stdout or f"isql returned {process.returncode}").strip()
        return OdbcRowsResult(False, process.returncode, observed[:2000], [], [], "isql")

    columns, rows = _parse_isql_rows(stdout)
    return OdbcRowsResult(True, 0, "ODBC respondió correctamente usando isql.", columns, rows, "isql")


def fetch_first_column(
    dsn: str,
    sql: str,
    *,
    timeout_seconds: Optional[int] = 20,
    execution_id: int | None = None,
    node_key: str | None = None,
    cancel_event: Any | None = None,
) -> OdbcRunResult:
    if _cancel_event_is_set(cancel_event):
        return _cancelled_run_result("odbc")
    if _local_sqlite_path(dsn) is not None:
        result = _sqlite_fetch_rows(dsn, sql, timeout_seconds=timeout_seconds)
        first_column = [
            "" if not result.columns else str(row.get(result.columns[0], ""))
            for row in result.rows
        ] if result.ok else []
        return OdbcRunResult(result.ok, result.exit_code, result.message, first_column, result.driver)

    if _import_pyodbc() is not None:
        try:
            with _pyodbc_connect(dsn, timeout_seconds) as conn:
                cursor = conn.cursor()
                operation_id = _register_active_operation(
                    execution_id=execution_id,
                    node_key=node_key,
                    cursor=cursor,
                    connection=conn,
                )
                _apply_cursor_timeout(cursor, timeout_seconds)
                try:
                    if _cancel_event_is_set(cancel_event):
                        return _cancelled_run_result("pyodbc")
                    cursor.execute(sql.rstrip(";"))
                    if _cancel_event_is_set(cancel_event):
                        return _cancelled_run_result("pyodbc")
                    rows = cursor.fetchall()
                    if _cancel_event_is_set(cancel_event):
                        return _cancelled_run_result("pyodbc")
                    values = ["" if row[0] is None else str(row[0]) for row in rows]
                    return OdbcRunResult(True, 0, "ODBC respondió correctamente usando pyodbc.", values, "pyodbc")
                finally:
                    _unregister_active_operation(execution_id, operation_id)
        except Exception as exc:
            if _cancel_event_is_set(cancel_event):
                return _cancelled_run_result("pyodbc")
            exit_code = 124 if _is_odbc_timeout_error(exc) else 1
            message = _timeout_message(timeout_seconds) if exit_code == 124 else str(exc)
            return OdbcRunResult(False, exit_code, message, [], "pyodbc")

    sql_batch = sql.rstrip(";") + ";\nquit;\n"
    return _run_isql(
        dsn,
        sql_batch,
        timeout_seconds=timeout_seconds,
        fetch_first_column=True,
        execution_id=execution_id,
        node_key=node_key,
        cancel_event=cancel_event,
    )


def fetch_rows(
    dsn: str,
    sql: str,
    *,
    timeout_seconds: Optional[int] = 20,
    execution_id: int | None = None,
    node_key: str | None = None,
    cancel_event: Any | None = None,
) -> OdbcRowsResult:
    if _cancel_event_is_set(cancel_event):
        return _cancelled_rows_result("odbc")
    if _local_sqlite_path(dsn) is not None:
        return _sqlite_fetch_rows(dsn, sql, timeout_seconds=timeout_seconds)

    if _import_pyodbc() is not None:
        try:
            with _pyodbc_connect(dsn, timeout_seconds) as conn:
                cursor = conn.cursor()
                operation_id = _register_active_operation(
                    execution_id=execution_id,
                    node_key=node_key,
                    cursor=cursor,
                    connection=conn,
                )
                _apply_cursor_timeout(cursor, timeout_seconds)
                try:
                    if _cancel_event_is_set(cancel_event):
                        return _cancelled_rows_result("pyodbc")
                    cursor.execute(sql.rstrip(";"))
                    if _cancel_event_is_set(cancel_event):
                        return _cancelled_rows_result("pyodbc")
                    columns = _dedupe_columns([desc[0] for desc in (cursor.description or [])])
                    fetched_rows = cursor.fetchall()
                    if _cancel_event_is_set(cancel_event):
                        return _cancelled_rows_result("pyodbc")
                    rows = [
                        {
                            columns[idx]: "" if row[idx] is None else str(row[idx])
                            for idx in range(len(columns))
                        }
                        for row in fetched_rows
                    ] if columns else []
                    return OdbcRowsResult(
                        True,
                        0,
                        "ODBC respondió correctamente usando pyodbc.",
                        columns,
                        rows,
                        "pyodbc",
                    )
                finally:
                    _unregister_active_operation(execution_id, operation_id)
        except Exception as exc:
            if _cancel_event_is_set(cancel_event):
                return _cancelled_rows_result("pyodbc")
            exit_code = 124 if _is_odbc_timeout_error(exc) else 1
            message = _timeout_message(timeout_seconds) if exit_code == 124 else str(exc)
            return OdbcRowsResult(False, exit_code, message, [], [], "pyodbc")

    sql_batch = sql.rstrip(";") + ";\nquit;\n"
    return _run_isql_rows(
        dsn,
        sql_batch,
        timeout_seconds=timeout_seconds,
        execution_id=execution_id,
        node_key=node_key,
        cancel_event=cancel_event,
    )


def fetch_rows_batched(
    dsn: str,
    sql: str,
    *,
    on_batch: Callable[[list[str], list[dict[str, str]]], None],
    on_columnar_batch: Callable[[list[str], list[list[str]]], None] | None = None,
    on_values_batch: Callable[[list[str], list[tuple[Any, ...]]], None] | None = None,
    batch_size: int = 50_000,
    max_rows: int | None = None,
    max_batch_cells: int | None = None,
    max_result_cells: int | None = None,
    timeout_seconds: Optional[int] = 20,
    execution_id: int | None = None,
    node_key: str | None = None,
    cancel_event: Any | None = None,
) -> OdbcBatchedRowsResult:
    """Fetch rows incrementally and stream each batch to the caller.

    The row representation intentionally mirrors ``fetch_rows``: values are
    normalized to strings for backward-compatible Query LZ caches. Callers
    using on_values_batch receive native driver values when available.
    """
    safe_batch_size = max(1, int(batch_size or 1))
    safe_max_rows = _positive_int_or_none(max_rows)
    safe_max_batch_cells = _positive_int_or_none(max_batch_cells)
    safe_max_result_cells = _positive_int_or_none(max_result_cells)

    def _emit_fetched_rows(columns: list[str], fetched_rows: list[Any]) -> int:
        if not fetched_rows:
            return 0
        if on_values_batch is not None:
            on_values_batch(columns, [tuple(row) for row in fetched_rows])
            return len(fetched_rows)
        if on_columnar_batch is not None:
            column_values = [
                ["" if row[idx] is None else str(row[idx]) for row in fetched_rows]
                for idx in range(len(columns))
            ]
            on_columnar_batch(columns, column_values)
            return len(fetched_rows)
        rows = [
            {
                columns[idx]: "" if row[idx] is None else str(row[idx])
                for idx in range(len(columns))
            }
            for row in fetched_rows
        ]
        if rows:
            on_batch(columns, rows)
        return len(rows)

    if _cancel_event_is_set(cancel_event):
        return OdbcBatchedRowsResult(False, 130, "Consulta cancelada por el usuario.", [], 0, "odbc")

    if _local_sqlite_path(dsn) is not None:
        try:
            with _sqlite_connect(dsn) as conn:
                cursor = conn.execute(_sqlite_rewrite_impala_identifier_sql(sql.strip().rstrip(";")))
                columns = _dedupe_columns([desc[0] for desc in (cursor.description or [])])
                effective_batch_size = _effective_batch_size(safe_batch_size, len(columns), safe_max_batch_cells)
                effective_max_rows = _effective_max_rows(
                    max_rows=safe_max_rows,
                    max_result_cells=safe_max_result_cells,
                    column_count=len(columns),
                )
                total = 0
                stopped_by_max_rows = False
                if columns:
                    while True:
                        if _cancel_event_is_set(cancel_event):
                            return OdbcBatchedRowsResult(False, 130, "Consulta cancelada por el usuario.", columns, total, "dagflow-local-sqlite")
                        if effective_max_rows is not None and total >= effective_max_rows:
                            stopped_by_max_rows = True
                            break
                        next_batch_size = effective_batch_size
                        if effective_max_rows is not None:
                            next_batch_size = min(next_batch_size, max(0, effective_max_rows - total))
                        if next_batch_size <= 0:
                            stopped_by_max_rows = True
                            break
                        fetched = cursor.fetchmany(next_batch_size)
                        if not fetched:
                            break
                        total += _emit_fetched_rows(columns, fetched)
                return OdbcBatchedRowsResult(
                    True,
                    0,
                    "SQLite local ejecutó la consulta por lotes.",
                    columns,
                    total,
                    "dagflow-local-sqlite",
                    effective_batch_size,
                    effective_max_rows,
                    stopped_by_max_rows,
                )
        except Exception as exc:
            if _cancel_event_is_set(cancel_event):
                return OdbcBatchedRowsResult(False, 130, "Consulta cancelada por el usuario.", [], 0, "dagflow-local-sqlite")
            return OdbcBatchedRowsResult(False, 1, str(exc), [], 0, "dagflow-local-sqlite")

    if _import_pyodbc() is not None:
        try:
            with _pyodbc_connect(dsn, timeout_seconds) as conn:
                cursor = conn.cursor()
                operation_id = _register_active_operation(
                    execution_id=execution_id,
                    node_key=node_key,
                    cursor=cursor,
                    connection=conn,
                )
                _apply_cursor_timeout(cursor, timeout_seconds)
                try:
                    if _cancel_event_is_set(cancel_event):
                        return OdbcBatchedRowsResult(False, 130, "Consulta cancelada por el usuario.", [], 0, "pyodbc")
                    cursor.execute(sql.rstrip(";"))
                    if _cancel_event_is_set(cancel_event):
                        return OdbcBatchedRowsResult(False, 130, "Consulta cancelada por el usuario.", [], 0, "pyodbc")
                    columns = _dedupe_columns([desc[0] for desc in (cursor.description or [])])
                    effective_batch_size = _effective_batch_size(safe_batch_size, len(columns), safe_max_batch_cells)
                    effective_max_rows = _effective_max_rows(
                        max_rows=safe_max_rows,
                        max_result_cells=safe_max_result_cells,
                        column_count=len(columns),
                    )
                    total = 0
                    stopped_by_max_rows = False
                    if columns:
                        while True:
                            if _cancel_event_is_set(cancel_event):
                                return OdbcBatchedRowsResult(False, 130, "Consulta cancelada por el usuario.", columns, total, "pyodbc")
                            if effective_max_rows is not None and total >= effective_max_rows:
                                stopped_by_max_rows = True
                                break
                            next_batch_size = effective_batch_size
                            if effective_max_rows is not None:
                                next_batch_size = min(next_batch_size, max(0, effective_max_rows - total))
                            if next_batch_size <= 0:
                                stopped_by_max_rows = True
                                break
                            fetched_rows = cursor.fetchmany(next_batch_size)
                            if not fetched_rows:
                                break
                            total += _emit_fetched_rows(columns, fetched_rows)
                    return OdbcBatchedRowsResult(
                        True,
                        0,
                        "ODBC respondió correctamente usando pyodbc por lotes.",
                        columns,
                        total,
                        "pyodbc",
                        effective_batch_size,
                        effective_max_rows,
                        stopped_by_max_rows,
                    )
                finally:
                    _unregister_active_operation(execution_id, operation_id)
        except Exception as exc:
            if _cancel_event_is_set(cancel_event):
                return OdbcBatchedRowsResult(False, 130, "Consulta cancelada por el usuario.", [], 0, "pyodbc")
            exit_code = 124 if _is_odbc_timeout_error(exc) else 1
            message = _timeout_message(timeout_seconds) if exit_code == 124 else str(exc)
            return OdbcBatchedRowsResult(False, exit_code, message, [], 0, "pyodbc")

    result = fetch_rows(
        dsn,
        sql,
        timeout_seconds=timeout_seconds,
        execution_id=execution_id,
        node_key=node_key,
        cancel_event=cancel_event,
    )
    effective_batch_size = _effective_batch_size(safe_batch_size, len(result.columns), safe_max_batch_cells)
    effective_max_rows = _effective_max_rows(
        max_rows=safe_max_rows,
        max_result_cells=safe_max_result_cells,
        column_count=len(result.columns),
    )
    stopped_by_max_rows = False
    rows = result.rows
    if effective_max_rows is not None and len(rows) > effective_max_rows:
        rows = rows[:effective_max_rows]
        stopped_by_max_rows = True
    if result.ok and rows:
        if on_values_batch is not None:
            on_values_batch(result.columns, [tuple(row.get(column) for column in result.columns) for row in rows])
        elif on_columnar_batch is not None:
            on_columnar_batch(
                result.columns,
                [
                    [row.get(column, "") for row in rows]
                    for column in result.columns
                ],
            )
        else:
            on_batch(result.columns, rows)
    return OdbcBatchedRowsResult(
        result.ok,
        result.exit_code,
        result.message,
        result.columns,
        len(rows),
        result.driver,
        effective_batch_size,
        effective_max_rows,
        stopped_by_max_rows,
    )


def test_dsn(dsn: str, *, timeout_seconds: Optional[int] = 20) -> OdbcRunResult:
    result = fetch_first_column(dsn, "select 1", timeout_seconds=timeout_seconds)
    if result.ok:
        if result.driver == "dagflow-local-sqlite":
            result.message = "SQLite local respondió select 1 correctamente para pruebas Query LZ."
        else:
            result.message = f"ODBC respondió select 1 correctamente usando {result.driver}."
    return result


def execute_statements(
    dsn: str,
    statements: list[str],
    *,
    timeout_seconds: Optional[int] = None,
    log: Optional[LogFn] = None,
    execution_id: int | None = None,
    node_key: str | None = None,
    cancel_event: Any | None = None,
) -> OdbcRunResult:
    if not statements:
        return OdbcRunResult(False, 1, "No hay sentencias SQL para ejecutar.", [], "none")
    if _cancel_event_is_set(cancel_event):
        return _cancelled_run_result("odbc")

    if _local_sqlite_path(dsn) is not None:
        return _sqlite_execute_statements(dsn, statements, log=log)

    if _import_pyodbc() is not None:
        try:
            with _pyodbc_connect(dsn, timeout_seconds or 20) as conn:
                cursor = conn.cursor()
                operation_id = _register_active_operation(
                    execution_id=execution_id,
                    node_key=node_key,
                    cursor=cursor,
                    connection=conn,
                )
                _apply_cursor_timeout(cursor, timeout_seconds)
                try:
                    for statement in statements:
                        if _cancel_event_is_set(cancel_event):
                            return _cancelled_run_result("pyodbc")
                        sql = statement.rstrip(";").strip()
                        if not sql:
                            continue
                        if log:
                            log("system", f"[dagflow] Ejecutando SQL vía ODBC DSN '{dsn}' con pyodbc")
                        cursor.execute(sql)
                        if _cancel_event_is_set(cancel_event):
                            return _cancelled_run_result("pyodbc")
                        try:
                            while cursor.nextset():
                                if _cancel_event_is_set(cancel_event):
                                    return _cancelled_run_result("pyodbc")
                                pass
                        except Exception:
                            pass
                    try:
                        conn.commit()
                    except Exception:
                        pass
                finally:
                    _unregister_active_operation(execution_id, operation_id)
            return OdbcRunResult(True, 0, "SQL ejecutado correctamente usando pyodbc.", [], "pyodbc")
        except Exception as exc:
            if _cancel_event_is_set(cancel_event):
                return _cancelled_run_result("pyodbc")
            exit_code = 124 if _is_odbc_timeout_error(exc) else 1
            message = _timeout_message(timeout_seconds) if exit_code == 124 else str(exc)
            return OdbcRunResult(False, exit_code, message, [], "pyodbc")

    sql_batch = ";\n".join(statement.rstrip(";") for statement in statements if statement.strip())
    sql_batch = sql_batch.rstrip(";") + ";\nquit;\n"
    return _run_isql(
        dsn,
        sql_batch,
        timeout_seconds=timeout_seconds,
        fetch_first_column=False,
        log=log,
        execution_id=execution_id,
        node_key=node_key,
        cancel_event=cancel_event,
    )
