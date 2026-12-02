from __future__ import annotations

from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, Request, status
import re
import time
from typing import Any

from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..crud import integration_connections as crud_connections
from ..database import get_db
from ..engine.execution_policy import (
    query_lz_explain_sql,
    query_lz_practice_issues,
    query_lz_statement_is_explainable,
    split_sql_statements,
    summarize_impala_explain,
)
from ..engine.microsoft_graph import MicrosoftGraphClient, MicrosoftGraphError
from ..models.integration_connection import IntegrationProvider
from ..models.secret import Secret
from ..models.user import User
from ..services import odbc_runner
from ..services.local_resource_policy import (
    SERVER_LOCAL_RESOURCE_MESSAGE,
    assert_server_local_resource_allowed,
    can_use_server_local_resources,
)
from ..services.secret_resolver import resolve_secret_for_owner
from ..schemas.integration_connection import (
    IntegrationConnectionCreate,
    IntegrationConnectionHealthRead,
    IntegrationConnectionLocalHealthUpdate,
    IntegrationConnectionRead,
    IntegrationConnectionUpdate,
)

router = APIRouter(prefix="/api/integration-connections", tags=["integration-connections"])


class QueryLzExplainRequest(BaseModel):
    sql: str = Field(min_length=1)
    timeout_seconds: int = Field(default=30, ge=1, le=300)


class QueryLzExplainStatementRead(BaseModel):
    index: int
    statement: str
    explainable: bool
    ok: bool
    message: str
    driver: str | None = None
    plan_lines: list[str] = Field(default_factory=list)
    summary: dict[str, Any] = Field(default_factory=dict)


class QueryLzExplainResponse(BaseModel):
    ok: bool
    statements: list[QueryLzExplainStatementRead]
    practice_issues: list[dict[str, Any]] = Field(default_factory=list)


class QueryLzTableColumnsRequest(BaseModel):
    table: str = Field(min_length=1, max_length=260)
    timeout_seconds: int = Field(default=30, ge=1, le=120)


class QueryLzTableColumnRead(BaseModel):
    name: str
    type: str = ""
    comment: str | None = None


class QueryLzTableColumnsResponse(BaseModel):
    table: str
    columns: list[QueryLzTableColumnRead]
    driver: str | None = None
    message: str = ""


class QueryLzTablePartitionsRequest(BaseModel):
    table: str = Field(min_length=1, max_length=260)
    timeout_seconds: int = Field(default=30, ge=1, le=120)
    max_values: int = Field(default=80, ge=1, le=500)


class QueryLzPartitionColumnRead(BaseModel):
    name: str
    values: list[str] = Field(default_factory=list)


class QueryLzTablePartitionsResponse(BaseModel):
    table: str
    partition_columns: list[QueryLzPartitionColumnRead] = Field(default_factory=list)
    row_count: int = 0
    driver: str | None = None
    message: str = ""
    source_statement: str | None = None


_QUERY_LZ_TABLE_IDENTIFIER_RE = re.compile(r"^[A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*){0,2}$")
_QUERY_LZ_PARTITION_METADATA_COLUMNS = {
    "#files",
    "#rows",
    "cache_replication",
    "bytes_cached",
    "cached_bytes",
    "ec_policy",
    "file_format",
    "files",
    "format",
    "incremental_stats",
    "incrementalstats",
    "last_modified_time",
    "location",
    "partition",
    "rows",
    "size",
    "size_bytes",
}


def _query_lz_sql_identifier(table_name: str) -> str:
    value = str(table_name or "").strip().strip(";")
    if not _QUERY_LZ_TABLE_IDENTIFIER_RE.fullmatch(value):
        raise HTTPException(
            status_code=400,
            detail=(
                "La tabla debe escribirse como tabla, esquema.tabla o catalogo.esquema.tabla "
                "usando letras, numeros, guion bajo o $."
            ),
        )
    return ".".join(f"`{part}`" for part in value.split("."))


def _query_lz_row_value(row: dict[str, str], candidates: tuple[str, ...], fallback_index: int) -> str:
    lowered = {str(key).lower(): value for key, value in row.items()}
    for candidate in candidates:
        value = lowered.get(candidate)
        if value is not None:
            return str(value or "").strip()
    values = list(row.values())
    if fallback_index < len(values):
        return str(values[fallback_index] or "").strip()
    return ""


def _query_lz_describe_columns(rows: list[dict[str, str]]) -> list[QueryLzTableColumnRead]:
    columns: list[QueryLzTableColumnRead] = []
    seen: set[str] = set()
    for row in rows:
        name = _query_lz_row_value(row, ("name", "col_name", "column", "column_name"), 0)
        data_type = _query_lz_row_value(row, ("type", "data_type", "datatype"), 1)
        comment = _query_lz_row_value(row, ("comment", "comments"), 2) or None
        clean_name = name.strip().strip("`")
        lower_name = clean_name.lower()
        if not clean_name or lower_name == "partition information" or data_type.lower() in {"", "type", "data_type"}:
            continue
        if clean_name.startswith("#") or lower_name.startswith(("detailed table information", "storage information")):
            continue
        key = clean_name.lower()
        if key in seen:
            continue
        seen.add(key)
        columns.append(QueryLzTableColumnRead(name=clean_name, type=data_type, comment=comment))
    return columns


def _query_lz_partition_metadata_key(column: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", str(column or "").strip().lower()).strip("_")


def _query_lz_partition_columns(
    raw_columns: list[str],
    rows: list[dict[str, str]],
    *,
    max_values: int,
) -> list[QueryLzPartitionColumnRead]:
    candidates = [
        column.strip()
        for column in raw_columns
        if column.strip() and _query_lz_partition_metadata_key(column) not in _QUERY_LZ_PARTITION_METADATA_COLUMNS
    ]
    result: list[QueryLzPartitionColumnRead] = []
    for column in candidates:
        seen: set[str] = set()
        values: list[str] = []
        for row in rows:
            value = str(row.get(column, "") or "").strip()
            if not value or value.lower() in {"null", "__hive_default_partition__"}:
                continue
            key = value.lower()
            if key in seen:
                continue
            seen.add(key)
            values.append(value)
            if len(values) >= max_values:
                break
        result.append(QueryLzPartitionColumnRead(name=column, values=values))
    return result


def _query_lz_read_partition_metadata(
    dsn: str,
    identifier: str,
    *,
    timeout_seconds: int,
    max_values: int,
) -> tuple[odbc_runner.OdbcRowsResult | None, list[QueryLzPartitionColumnRead], str | None, list[str]]:
    attempts: list[str] = []
    for statement in (f"SHOW PARTITIONS {identifier}", f"SHOW TABLE STATS {identifier}"):
        result = odbc_runner.fetch_rows(
            dsn,
            statement,
            timeout_seconds=timeout_seconds,
        )
        if not result.ok:
            attempts.append(f"{statement}: {result.message}")
            continue
        partition_columns = _query_lz_partition_columns(
            result.columns,
            result.rows,
            max_values=max_values,
        )
        if partition_columns:
            return result, partition_columns, statement, attempts
        attempts.append(f"{statement}: sin columnas de partición detectadas")
    return None, [], None, attempts


def _health_response(
    conn,
    ok: bool,
    message: str,
    started: float,
    *,
    persist: bool = True,
) -> IntegrationConnectionHealthRead:
    latency_ms = max(0, int((time.perf_counter() - started) * 1000))
    checked_at = datetime.utcnow()
    health_status = "ok" if ok else "failed"
    health_message = message[:2000]
    if persist:
        conn.last_health_status = health_status
        conn.last_health_checked_at = checked_at
        conn.last_health_message = health_message
        conn.last_health_latency_ms = latency_ms
    return IntegrationConnectionHealthRead(
        id=conn.id,
        ok=ok,
        status=health_status,
        message=health_message,
        latency_ms=latency_ms,
        checked_at=checked_at,
    )


def _persist_local_health_response(
    conn,
    payload: IntegrationConnectionLocalHealthUpdate,
) -> IntegrationConnectionHealthRead:
    checked_at = payload.checked_at or datetime.utcnow()
    if checked_at.tzinfo is not None:
        checked_at = checked_at.astimezone(timezone.utc).replace(tzinfo=None)
    health_status = "ok" if payload.ok else "failed"
    health_message = (payload.message or payload.status or health_status)[:2000]
    latency_ms = max(0, int(payload.latency_ms or 0))
    conn.last_health_status = health_status
    conn.last_health_checked_at = checked_at
    conn.last_health_message = health_message
    conn.last_health_latency_ms = latency_ms
    return IntegrationConnectionHealthRead(
        id=conn.id,
        ok=payload.ok,
        status=health_status,
        message=health_message,
        latency_ms=latency_ms,
        checked_at=checked_at,
    )


def _connection_client_secret(db: Session, conn, owner_id: int) -> str:
    secret_id = (conn.config or {}).get("client_secret_secret_id")
    if secret_id:
        return resolve_secret_for_owner(
            db,
            secret_id=secret_id,
            owner_id=conn.owner_id or owner_id,
            usage=f"Microsoft Graph connection '{conn.name}'",
        )
    return conn.client_secret


_MAILBOX_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
_ENTRA_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9.-]*$")


def _validated_outlook_fields(
    db: Session,
    *,
    owner_id: int,
    name: str | None,
    tenant_id: str | None,
    client_id: str | None,
    default_mailbox: str | None,
    config: dict,
    existing_secret: str | None = None,
) -> dict[str, str | int | None]:
    """Validate Graph metadata and a user-owned Vault reference without decrypting it."""
    fields = {
        "name": str(name or "").strip(),
        "tenant_id": str(tenant_id or "").strip(),
        "client_id": str(client_id or "").strip(),
        "default_mailbox": str(default_mailbox or "").strip(),
    }
    for field, label in (
        ("name", "nombre"),
        ("tenant_id", "tenant ID"),
        ("client_id", "client ID"),
        ("default_mailbox", "buzón predeterminado"),
    ):
        if not fields[field]:
            raise HTTPException(status_code=400, detail=f"Indica el {label} de Microsoft Outlook.")
    for field, label in (("tenant_id", "tenant ID"), ("client_id", "client ID")):
        if len(fields[field]) > 255 or not _ENTRA_ID_RE.fullmatch(fields[field]):
            raise HTTPException(status_code=400, detail=f"El {label} de Microsoft Outlook no tiene un formato válido.")
    if not _MAILBOX_RE.fullmatch(fields["default_mailbox"]):
        raise HTTPException(status_code=400, detail="El buzón predeterminado debe ser una dirección de correo válida.")
    raw_secret_id = config.get("client_secret_secret_id")
    if raw_secret_id in (None, ""):
        if not existing_secret or existing_secret == "-vault-":
            raise HTTPException(status_code=400, detail="Selecciona un secreto de Bóveda para Microsoft Graph.")
        return {**fields, "client_secret_secret_id": None}
    if isinstance(raw_secret_id, bool):
        raise HTTPException(status_code=400, detail="Selecciona un secreto de Bóveda válido.")
    try:
        secret_id = int(raw_secret_id)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="Selecciona un secreto de Bóveda válido.")
    if secret_id <= 0 or str(raw_secret_id).strip() != str(secret_id):
        raise HTTPException(status_code=400, detail="Selecciona un secreto de Bóveda válido.")
    secret = db.get(Secret, secret_id, populate_existing=True)
    if not secret or secret.owner_id != owner_id:
        raise HTTPException(status_code=404, detail="El secreto de Bóveda no pertenece a tu cuenta.")
    if not secret.is_active:
        raise HTTPException(status_code=400, detail="El secreto de Bóveda seleccionado está inactivo.")
    return {**fields, "client_secret_secret_id": secret_id}


def _run_health_check(
    conn,
    *,
    db: Session,
    owner_id: int,
    server_local_allowed: bool,
) -> IntegrationConnectionHealthRead:
    started = time.perf_counter()
    if conn.provider.value == "impala_odbc":
        if not server_local_allowed:
            return _health_response(
                conn,
                False,
                (
                    f"{SERVER_LOCAL_RESOURCE_MESSAGE} La prueba ODBC debe hacerse desde "
                    "el PC del usuario o desde un entorno aprobado por admin."
                ),
                started,
                persist=False,
            )
        config = conn.config or {}
        dsn = config.get("dsn")
        if not dsn:
            return _health_response(conn, False, "La conexión no tiene DSN configurado.", started)
        result = odbc_runner.test_dsn(str(dsn), timeout_seconds=20)
        return _health_response(conn, result.ok, result.message, started)
    try:
        client = MicrosoftGraphClient(
            conn,
            client_secret=_connection_client_secret(db, conn, owner_id),
        )
        client.validate_credentials()
        return _health_response(
            conn,
            True,
            "Microsoft Graph autenticó correctamente. Mail.Send se valida al ejecutar los nodos de correo.",
            started,
        )
    except MicrosoftGraphError as exc:
        return _health_response(conn, False, str(exc), started)
    except RuntimeError as exc:
        return _health_response(conn, False, str(exc), started)


@router.get("", response_model=list[IntegrationConnectionRead])
def list_connections(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    return crud_connections.list_connections(db, owner_id=user.id)


@router.get("/odbc-dsns")
def list_odbc_dsns(
    request: Request,
    user: User = Depends(get_current_user),
):
    assert_server_local_resource_allowed(
        user,
        request,
        action="listar DSN ODBC instalados en el servidor",
    )
    return odbc_runner.list_dsn_names()


@router.post("", response_model=IntegrationConnectionRead, status_code=status.HTTP_201_CREATED)
def create_connection(
    payload: IntegrationConnectionCreate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if payload.provider == IntegrationProvider.MICROSOFT_OUTLOOK:
        if payload.client_secret:
            raise HTTPException(status_code=400, detail="Guarda el client secret en Bóveda y selecciona ese secreto.")
        validated = _validated_outlook_fields(
            db,
            owner_id=user.id,
            name=payload.name,
            tenant_id=payload.tenant_id,
            client_id=payload.client_id,
            default_mailbox=payload.default_mailbox,
            config=payload.config or {},
        )
        payload = payload.model_copy(update={
            **{key: validated[key] for key in ("name", "tenant_id", "client_id", "default_mailbox")},
            "config": {"client_secret_secret_id": validated["client_secret_secret_id"]},
        })
    else:
        dsn = str((payload.config or {}).get("dsn") or payload.tenant_id or payload.name or "").strip()
        if not dsn:
            raise HTTPException(
                status_code=400,
                detail="Selecciona un DSN de Impala ODBC antes de guardar la conexión.",
            )
    return crud_connections.create_connection(db, payload, owner_id=user.id)


@router.get("/{connection_id}", response_model=IntegrationConnectionRead)
def get_connection(
    connection_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    conn = crud_connections.get_connection(db, connection_id, owner_id=user.id)
    if not conn:
        raise HTTPException(status_code=404, detail="Connection not found")
    return conn


@router.patch("/{connection_id}", response_model=IntegrationConnectionRead)
def update_connection(
    connection_id: int,
    payload: IntegrationConnectionUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    conn = crud_connections.get_connection(db, connection_id, owner_id=user.id)
    if not conn:
        raise HTTPException(status_code=404, detail="Connection not found")
    if conn.provider == IntegrationProvider.MICROSOFT_OUTLOOK:
        if payload.client_secret:
            raise HTTPException(status_code=400, detail="Guarda el client secret en Bóveda y selecciona ese secreto.")
        config = {**(conn.config or {}), **(payload.config or {})}
        validated = _validated_outlook_fields(
            db,
            owner_id=user.id,
            name=payload.name if payload.name is not None else conn.name,
            tenant_id=payload.tenant_id if payload.tenant_id is not None else conn.tenant_id,
            client_id=payload.client_id if payload.client_id is not None else conn.client_id,
            default_mailbox=payload.default_mailbox if payload.default_mailbox is not None else conn.default_mailbox,
            config=config,
            existing_secret=conn.client_secret,
        )
        update_data = payload.model_dump(exclude_unset=True)
        for key in ("name", "tenant_id", "client_id", "default_mailbox"):
            if key in update_data:
                update_data[key] = validated[key]
        if payload.config is not None:
            update_data["config"] = {"client_secret_secret_id": validated["client_secret_secret_id"]}
        update_data.pop("client_secret", None)
        payload = IntegrationConnectionUpdate.model_validate(update_data)
    return crud_connections.update_connection(db, conn, payload)


@router.delete("/{connection_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_connection(
    connection_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    conn = crud_connections.get_connection(db, connection_id, owner_id=user.id)
    if not conn:
        raise HTTPException(status_code=404, detail="Connection not found")
    crud_connections.delete_connection(db, conn)
    return None


@router.post("/health-checks", response_model=list[IntegrationConnectionHealthRead])
def health_check_all(
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    connections = crud_connections.list_connections(db, owner_id=user.id)
    server_local_allowed = can_use_server_local_resources(user, request)
    results = [
        _run_health_check(
            conn,
            db=db,
            owner_id=user.id,
            server_local_allowed=server_local_allowed,
        )
        for conn in connections
    ]
    db.commit()
    return results


@router.post("/{connection_id}/test", response_model=IntegrationConnectionHealthRead)
def test_connection(
    connection_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    conn = crud_connections.get_connection(db, connection_id, owner_id=user.id)
    if not conn:
        raise HTTPException(status_code=404, detail="Connection not found")
    server_local_allowed = can_use_server_local_resources(user, request)
    result = _run_health_check(
        conn,
        db=db,
        owner_id=user.id,
        server_local_allowed=server_local_allowed,
    )
    db.add(conn)
    db.commit()
    if not result.ok:
        status_code = 403 if not server_local_allowed and conn.provider.value == "impala_odbc" else 400
        raise HTTPException(status_code=status_code, detail=result.message)
    return result


@router.post("/{connection_id}/query-lz/explain", response_model=QueryLzExplainResponse)
def explain_query_lz(
    connection_id: int,
    payload: QueryLzExplainRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    conn = crud_connections.get_connection(db, connection_id, owner_id=user.id)
    if not conn:
        raise HTTPException(status_code=404, detail="Connection not found")
    if conn.provider.value != "impala_odbc":
        raise HTTPException(status_code=400, detail="EXPLAIN solo aplica a conexiones Impala ODBC.")
    if not can_use_server_local_resources(user, request):
        raise HTTPException(
            status_code=403,
            detail=(
                f"{SERVER_LOCAL_RESOURCE_MESSAGE} El EXPLAIN ODBC debe hacerse desde "
                "el PC del usuario o desde un entorno aprobado por admin."
            ),
        )
    dsn = str((conn.config or {}).get("dsn") or "").strip()
    if not dsn:
        raise HTTPException(status_code=400, detail="La conexión Impala ODBC no tiene DSN configurado.")

    statements = split_sql_statements(payload.sql)
    if not statements:
        raise HTTPException(status_code=400, detail="Ingresa al menos una sentencia SQL.")

    explained: list[QueryLzExplainStatementRead] = []
    for index, statement in enumerate(statements, start=1):
        if not query_lz_statement_is_explainable(statement):
            explained.append(
                QueryLzExplainStatementRead(
                    index=index,
                    statement=statement,
                    explainable=False,
                    ok=False,
                    message="Esta sentencia no es explicable por Impala o no retorna un plan útil.",
                )
            )
            continue
        result = odbc_runner.fetch_first_column(
            dsn,
            query_lz_explain_sql(statement),
            timeout_seconds=payload.timeout_seconds,
        )
        plan_lines = result.first_column if result.ok else []
        explained.append(
            QueryLzExplainStatementRead(
                index=index,
                statement=statement,
                explainable=True,
                ok=result.ok,
                message=result.message,
                driver=result.driver,
                plan_lines=plan_lines,
                summary=summarize_impala_explain(plan_lines) if plan_lines else {},
            )
        )

    return QueryLzExplainResponse(
        ok=any(item.ok for item in explained),
        statements=explained,
        practice_issues=query_lz_practice_issues(payload.sql),
    )


@router.post("/{connection_id}/query-lz/table-columns", response_model=QueryLzTableColumnsResponse)
def query_lz_table_columns(
    connection_id: int,
    payload: QueryLzTableColumnsRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    conn = crud_connections.get_connection(db, connection_id, owner_id=user.id)
    if not conn:
        raise HTTPException(status_code=404, detail="Connection not found")
    if conn.provider.value != "impala_odbc":
        raise HTTPException(status_code=400, detail="El asistente de Query LZ solo aplica a conexiones Impala ODBC.")
    if not can_use_server_local_resources(user, request):
        raise HTTPException(
            status_code=403,
            detail=(
                f"{SERVER_LOCAL_RESOURCE_MESSAGE} La lectura de columnas ODBC debe hacerse desde "
                "el PC del usuario o desde un entorno aprobado por admin."
            ),
        )
    dsn = str((conn.config or {}).get("dsn") or "").strip()
    if not dsn:
        raise HTTPException(status_code=400, detail="La conexión Impala ODBC no tiene DSN configurado.")

    table = str(payload.table or "").strip().strip(";")
    identifier = _query_lz_sql_identifier(table)
    result = odbc_runner.fetch_rows(
        dsn,
        f"DESCRIBE {identifier}",
        timeout_seconds=payload.timeout_seconds,
    )
    if not result.ok:
        raise HTTPException(status_code=400, detail=f"No se pudieron leer columnas de {table}: {result.message}")

    columns = _query_lz_describe_columns(result.rows)
    if not columns:
        raise HTTPException(
            status_code=404,
            detail=f"No se encontraron columnas para {table}. Verifica permisos DESCRIBE o el nombre de la tabla.",
        )
    return QueryLzTableColumnsResponse(
        table=table,
        columns=columns,
        driver=result.driver,
        message=result.message,
    )


@router.post("/{connection_id}/query-lz/table-partitions", response_model=QueryLzTablePartitionsResponse)
def query_lz_table_partitions(
    connection_id: int,
    payload: QueryLzTablePartitionsRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    conn = crud_connections.get_connection(db, connection_id, owner_id=user.id)
    if not conn:
        raise HTTPException(status_code=404, detail="Connection not found")
    if conn.provider.value != "impala_odbc":
        raise HTTPException(status_code=400, detail="Las particiones de Query LZ solo aplican a conexiones Impala ODBC.")
    if not can_use_server_local_resources(user, request):
        raise HTTPException(
            status_code=403,
            detail=(
                f"{SERVER_LOCAL_RESOURCE_MESSAGE} La lectura de particiones ODBC debe hacerse desde "
                "el PC del usuario o desde un entorno aprobado por admin."
            ),
        )
    dsn = str((conn.config or {}).get("dsn") or "").strip()
    if not dsn:
        raise HTTPException(status_code=400, detail="La conexión Impala ODBC no tiene DSN configurado.")

    table = str(payload.table or "").strip().strip(";")
    identifier = _query_lz_sql_identifier(table)
    result, partition_columns, source_statement, attempts = _query_lz_read_partition_metadata(
        dsn,
        identifier,
        timeout_seconds=payload.timeout_seconds,
        max_values=payload.max_values,
    )
    if not partition_columns:
        detail_attempts = "; ".join(attempts[-2:]) if attempts else "sin detalle del motor ODBC"
        status_code = 400 if any(":" in attempt and "sin columnas" not in attempt for attempt in attempts) else 404
        raise HTTPException(
            status_code=status_code,
            detail=(
                f"No se detectaron columnas de partición para {table}. "
                f"Dagflow intentó SHOW PARTITIONS y SHOW TABLE STATS. Detalle: {detail_attempts}"
            ),
        )
    assert result is not None
    return QueryLzTablePartitionsResponse(
        table=table,
        partition_columns=partition_columns,
        row_count=len(result.rows),
        driver=result.driver,
        message=result.message,
        source_statement=source_statement,
    )


@router.post("/{connection_id}/local-health", response_model=IntegrationConnectionHealthRead)
def record_local_connection_health(
    connection_id: int,
    payload: IntegrationConnectionLocalHealthUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    conn = crud_connections.get_connection(db, connection_id, owner_id=user.id)
    if not conn:
        raise HTTPException(status_code=404, detail="Connection not found")
    if conn.provider.value != "impala_odbc":
        raise HTTPException(
            status_code=400,
            detail="Los resultados de health local solo aplican a conexiones Impala ODBC.",
        )
    result = _persist_local_health_response(conn, payload)
    db.add(conn)
    db.commit()
    return result
