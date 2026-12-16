"""Owner-scoped Impala metadata for the private Semantic assistant.

Remote tables are hints, never executable Parquet sources. Only SHOW TABLES
and DESCRIBE reach ODBC here. A reviewed projection belongs in Query LZ.
"""
from __future__ import annotations

import hashlib
import re
from time import monotonic
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.integration_connection import IntegrationConnection, IntegrationProvider
from . import odbc_runner


MAX_TABLES = 12
MAX_COLUMNS_PER_TABLE = 512
MAX_COLUMNS = 2048
DISCOVERY_SECONDS = 24
_NAME = r"^[a-zA-Z_][a-zA-Z0-9_$]{0,127}$"
Identifier = Annotated[str, Field(pattern=_NAME, max_length=128)]
_UNAVAILABLE = "La conexión Impala no está disponible para tu cuenta."
_METADATA_ERROR = "No se pudieron consultar los metadatos de Impala. Verifica la conexión y los permisos del catálogo."


class ImpalaScope(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)

    connection_id: int = Field(ge=1, le=2**31 - 1)
    database: Identifier
    tables: list[Identifier] = Field(default_factory=list, max_length=MAX_TABLES)

    @field_validator("tables")
    @classmethod
    def _unique_tables(cls, tables):
        if len({table.lower() for table in tables}) != len(tables):
            raise ValueError("Escribe cada tabla una sola vez.")
        return tables


def _connections(owner_id):
    if type(owner_id) is not int or owner_id <= 0:
        raise ValueError(_UNAVAILABLE)
    return select(IntegrationConnection.id, IntegrationConnection.name, IntegrationConnection.config).where(
        IntegrationConnection.owner_id == owner_id, IntegrationConnection.is_active.is_(True),
        IntegrationConnection.provider == IntegrationProvider.IMPALA_ODBC,
    )


def _dsn(config) -> str:
    raw = config.get("dsn") if isinstance(config, dict) else None
    name = raw.strip() if isinstance(raw, str) else ""
    # Require an installed DSN name, never a connection string or SQLite QA file.
    if (not name or name.lower().startswith(("-", odbc_runner.LOCAL_SQLITE_DSN_PREFIX))
            or re.search(r"[;={}\x00-\x1f]", name)):
        return ""
    return name


def list_connections(db: Session, owner_id: int) -> list[dict]:
    rows = db.execute(_connections(owner_id).order_by(IntegrationConnection.name, IntegrationConnection.id))
    return [{"id": row.id, "name": row.name} for row in rows if _dsn(row.config)]


def _quoted(name: str) -> str:
    if not isinstance(name, str) or not re.fullmatch(_NAME, name):
        raise ValueError("Usa un identificador simple de Impala.")
    return f"`{name}`"


def _metadata_rows(dsn, database, table, limit, deadline):
    remaining = int(deadline - monotonic())
    if remaining < 1:
        raise TimeoutError
    db_name = _quoted(database)
    sql = f"SHOW TABLES IN {db_name}" if table is None else f"DESCRIBE {db_name}.{_quoted(table)}"
    rows = []
    try:
        result = odbc_runner.fetch_rows_batched(
            dsn, sql, on_batch=lambda _columns, batch: rows.extend(batch),
            batch_size=128, max_rows=limit + 1, timeout_seconds=min(8, remaining),
        )
    except Exception:
        # Driver exceptions can include credentials, host names and paths.
        raise ValueError(_METADATA_ERROR) from None
    if not result.ok:
        raise ValueError(_METADATA_ERROR)
    return rows[:limit], len(rows) > limit


_TYPES = {
    "tinyint": "Int8", "smallint": "Int16", "int": "Int32", "integer": "Int32", "bigint": "Int64",
    "float": "Float32", "double": "Float64", "real": "Float32", "boolean": "Boolean",
    "timestamp": "Datetime", "date": "Date", "string": "String", "varchar": "String", "char": "String",
}


def _dtype(kind: str) -> str:
    base_type = kind.split("(", 1)[0].strip().lower()
    if base_type == "decimal":
        return "Decimal"
    return _TYPES.get(base_type, "")


def _field(row, names, position=None):
    for key in names:
        if key in row:
            return str(row[key] or "").strip()
    if position is not None and len(row) > position:
        return str(list(row.values())[position] or "").strip()
    return ""


def _description(raw):
    comment = " ".join(raw.split())[:600]
    if comment.lower() == "null" or re.search(
        r"\b(password|pwd|contraseña|secret|token|dsn|api[_ -]?key|access[_ -]?key)\s*[:=]|\bbearer\s+", comment, re.I
    ):
        return ""
    return comment


def _describe(rows):
    schema, metadata, seen = {}, {}, set()
    for raw in rows:
        row = {key.lower(): value for key, value in raw.items()}
        name = _field(row, ("name", "col_name", "column_name", "column"), 0)
        kind = _dtype(_field(row, ("type", "data_type", "datatype"), 1))
        if not re.fullmatch(_NAME, name) or not kind or name.lower() in seen:
            continue
        schema[name] = kind
        seen.add(name.lower())
        metadata[name] = {"aliases": [], "role": "", "entity": "",
                          "description": _description(_field(row, ("comment", "comments", "remarks")))}
    return schema, metadata


def discover_impala(db: Session, owner_id: int, scope: ImpalaScope) -> dict:
    row = db.execute(_connections(owner_id).where(IntegrationConnection.id == scope.connection_id)).first()
    dsn = _dsn(row.config) if row else ""
    if not dsn:
        raise ValueError(_UNAVAILABLE)
    deadline = monotonic() + DISCOVERY_SECONDS
    tables, truncated = list(scope.tables), False
    if not tables:
        rows, truncated = _metadata_rows(dsn, scope.database, None, MAX_TABLES, deadline)
        for raw in rows:
            table = _field({key.lower(): value for key, value in raw.items()}, ("name", "table_name", "tab_name"), 0)
            if re.fullmatch(_NAME, table) and table.lower() not in {t.lower() for t in tables}:
                tables.append(table)
            else:
                truncated = True
    sources = []
    remaining = MAX_COLUMNS
    for table in tables:
        if remaining < 1:
            truncated = True
            break
        try:
            rows, clipped = _metadata_rows(dsn, scope.database, table, min(MAX_COLUMNS_PER_TABLE, remaining), deadline)
        except TimeoutError:
            truncated = True
            break
        except ValueError:
            # Some visible tables may not grant DESCRIBE. Never include their names or error details.
            continue
        schema, metadata = _describe(rows)
        if not schema:
            continue
        truncated |= clipped or len(schema) < len(rows)
        remaining -= len(schema)
        # Negative, JS-safe IDs cannot be substituted for published executions.
        identity = f"{owner_id}/{scope.connection_id}/{scope.database}/{table}".lower()
        identifier = -1 - int(hashlib.sha256(identity.encode()).hexdigest()[:12], 16)
        sources.append({
            "workflow_id": 0, "workflow": scope.database, "node": table, "node_key": table,
            "execution_id": identifier, "query_lz": True, "schema": schema, "metadata": metadata,
            "impala": {"connection_id": scope.connection_id, "database": scope.database, "table": table},
        })
    if tables and not sources:
        raise ValueError(_METADATA_ERROR)
    skipped = len(tables) - len(sources)
    return {"sources": sources, "truncated": truncated or bool(skipped), "skipped": skipped}


def query_lz_template(source: dict, columns: list[str]) -> str:
    """Build a draft only. It returns zero rows until the owner sets the intended scope."""
    ref = source["impala"]
    table = f"{_quoted(ref['database'])}.{_quoted(ref['table'])}"
    if not columns or any(column not in source["schema"] for column in columns):
        raise ValueError("Selecciona columnas publicadas por la tabla de Impala.")
    projection = ", ".join(_quoted(column) for column in dict.fromkeys(columns))
    return (f"SELECT {projection}\nFROM {table}\n"
            "WHERE 1 = 0  -- Sustituye esta condición por el filtro de partición o período autorizado.")
