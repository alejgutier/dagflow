"""Register private, execution-scoped snapshots of declared producer tables."""
from __future__ import annotations

from datetime import date, datetime
from hashlib import sha256
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import select

from ..models.execution import Execution, ExecutionStatus, NodeExecution, PublishedOutputTable
from ..models.integration_connection import IntegrationConnection, IntegrationProvider
from ..models.workflow import Workflow
from . import odbc_runner
from .etl_cache import managed_cache_file, managed_cache_root, managed_node_cache_dir

MAX_OUTPUTS = 16
_MAX_ROWS = 100_000
_MAX_COLUMNS = 64
_MAX_CELLS = 3_000_000
_MAX_BYTES = 64 << 20
_SOURCE_KEY = re.compile(r"table-[a-f0-9]{48}")
_IDENTIFIER = r"[A-Za-z_][A-Za-z0-9_]*"
_BUDGET_ERROR = "Usa una tabla o un corte de hasta 100.000 filas, 64 columnas, tres millones de celdas y 64 MiB."


class OutputUnavailable(ValueError):
    """An error that can be shown without exposing connection details."""


class TableOutput(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    connection_id: int = Field(gt=0, le=2**63 - 1)
    table: str = Field(max_length=255, pattern=rf"^{_IDENTIFIER}\.{_IDENTIFIER}$")
    cutoff: str | int
    partition_column: str = Field(default="", max_length=128, pattern=rf"^(?:{_IDENTIFIER})?$")


def is_table_source(key: str) -> bool:
    return bool(_SOURCE_KEY.fullmatch(key))


def _cutoff(value: str | int) -> tuple[str, str]:
    raw = str(value)
    try:
        if re.fullmatch(r"[0-9]{8}", raw):
            return datetime.strptime(raw, "%Y%m%d").date().isoformat(), raw
        if re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", raw):
            return date.fromisoformat(raw).isoformat(), raw
    except ValueError:
        pass
    raise OutputUnavailable("El corte debe resolver a una fecha válida en formato YYYY-MM-DD o YYYYMMDD.")


def _capture(ctx, node, dsn, spec, cutoff, value, path):
    import polars as pl

    rows = []
    bytes_received = 0
    exceeds_budget = False

    def collect(columns, batch):
        nonlocal bytes_received, exceeds_budget
        count = len(rows) + len(batch)
        if count > _MAX_ROWS or len(columns) > _MAX_COLUMNS or count * len(columns) > _MAX_CELLS:
            exceeds_budget = True
            raise OutputUnavailable(_BUDGET_ERROR)
        for row in batch:
            bytes_received += sum(len(item.encode("utf-8")) if isinstance(item, str)
                                  else len(item) if isinstance(item, bytes) else 8 for item in row)
            if bytes_received > _MAX_BYTES:
                exceeds_budget = True
                raise OutputUnavailable(_BUDGET_ERROR)
        rows.extend(batch)

    table = ".".join(f"`{part}`" for part in spec.table.split("."))
    text_type = "TEXT" if dsn.lower().startswith(odbc_runner.LOCAL_SQLITE_DSN_PREFIX) else "STRING"
    predicate = f" WHERE CAST(`{spec.partition_column}` AS {text_type}) = '{value}'" if spec.partition_column else ""
    # Table/column names and the date literal were validated before interpolating.
    sql = f"SELECT * FROM {table}{predicate} LIMIT {_MAX_ROWS + 1}"
    result = odbc_runner.fetch_rows_batched(
        dsn, sql, on_batch=lambda *_: None, on_values_batch=collect, batch_size=2048,
        max_batch_cells=131_072, timeout_seconds=30, execution_id=ctx.execution_id,
        node_key=node.node_key, cancel_event=ctx.cancel_event,
    )
    if exceeds_budget or len(result.columns) > _MAX_COLUMNS:
        raise OutputUnavailable(_BUDGET_ERROR)
    if not result.ok:
        if result.exit_code == 124:
            raise OutputUnavailable("Venció el tiempo de lectura de la tabla en Impala.")
        raise OutputUnavailable("No se pudo leer la tabla completa. Revisa la conexión y el corte en Impala.")
    if not rows:
        raise OutputUnavailable("La tabla quedó vacía para ese corte.")
    frame = pl.DataFrame(rows, schema=result.columns, orient="row", infer_schema_length=None)
    if frame.estimated_size() > _MAX_BYTES:
        raise OutputUnavailable(_BUDGET_ERROR)
    if any(dtype.is_nested() or dtype in {pl.Binary, pl.Object} for dtype in frame.schema.values()):
        raise OutputUnavailable("La tabla de salida debe contener columnas escalares.")
    cutoff_column = None
    if frame.width < _MAX_COLUMNS and frame.height * (frame.width + 1) <= _MAX_CELLS:
        # Add the declared cutoff to the snapshot without changing the producer's table.
        cutoff_column = "dagflow_cutoff"
        suffix = 2
        while cutoff_column in frame.columns:
            cutoff_column = f"dagflow_cutoff_{suffix}"
            suffix += 1
        frame = frame.with_columns(pl.lit(date.fromisoformat(cutoff)).alias(cutoff_column))
        if frame.estimated_size() > _MAX_BYTES:
            frame = frame.drop(cutoff_column)
            cutoff_column = None
    frame.write_parquet(path)
    if path.stat().st_size > _MAX_BYTES:
        raise OutputUnavailable(_BUDGET_ERROR)
    return frame.height, {name: str(dtype) for name, dtype in frame.schema.items()}, cutoff_column


def _record(ctx, node, owner_id, spec, cutoff, value):
    material = repr((node.node_key, spec.connection_id, spec.table, spec.partition_column, cutoff))
    source_key = "table-" + sha256(material.encode()).hexdigest()[:48]
    existing = ctx.db.scalar(select(PublishedOutputTable).where(
        PublishedOutputTable.execution_id == ctx.execution_id, PublishedOutputTable.source_key == source_key,
    ))
    if existing is not None:
        if _managed_path(existing, managed_cache_root(ctx.db, owner_id), ctx.workflow_id) is None:
            raise OutputUnavailable("La copia registrada para esta ejecución ya no está disponible.")
        return existing
    connection = ctx.db.get(IntegrationConnection, spec.connection_id, populate_existing=True)
    if (not connection or connection.owner_id != owner_id or not connection.is_active
            or connection.provider != IntegrationProvider.IMPALA_ODBC):
        raise OutputUnavailable("Selecciona una conexión Impala ODBC activa de tu cuenta.")
    dsn = str((connection.config or {}).get("dsn") or "").strip()
    if not dsn:
        raise OutputUnavailable("La conexión Impala no tiene un DSN configurado.")

    root = managed_cache_root(ctx.db, owner_id)
    node_dir = managed_node_cache_dir(root, ctx.workflow_id, node.node_key)
    directory = node_dir / "published-tables"
    if directory.resolve() != directory:
        raise OutputUnavailable("La carpeta de salidas no pertenece al caché de Dagflow.")
    directory.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=directory, prefix=".publish-", suffix=".parquet", delete=False) as temporary:
        scratch = Path(temporary.name)
    path = directory / f"{ctx.execution_id}-{uuid4().hex}.parquet"
    try:
        count, columns, cutoff_column = _capture(ctx, node, dsn, spec, cutoff, value, scratch)
        if ctx.cancel_event.is_set():
            raise OutputUnavailable("Se canceló el registro de la tabla.")
        scratch.replace(path)
        with ctx.db.begin_nested():
            entry = PublishedOutputTable(execution_id=ctx.execution_id, node_key=node.node_key,
                                         source_key=source_key, connection_id=spec.connection_id,
                                         table_name=spec.table, cutoff=cutoff, parquet_path=str(path),
                                         row_count=count, columns=columns, cutoff_column=cutoff_column)
            ctx.db.add(entry)
            ctx.db.flush()
        return entry
    except Exception:
        path.unlink(missing_ok=True)
        raise
    finally:
        scratch.unlink(missing_ok=True)


def publish_node_tables(ctx, node, declared):
    if not declared or ctx.cancel_event.is_set():
        return []
    workflow = ctx.db.get(Workflow, ctx.workflow_id)
    if workflow is None or workflow.owner_id is None:
        return [{"status": "error", "message": "El flujo debe tener una cuenta propietaria."}]
    if not isinstance(declared, list) or len(declared) > MAX_OUTPUTS:
        return [{"status": "error", "message": f"Configura hasta {MAX_OUTPUTS} tablas de salida por nodo."}]

    results = []
    for index, item in enumerate(declared, start=1):
        if ctx.cancel_event.is_set():
            break
        if item is None:
            results.append({"status": "error", "output": index,
                            "message": "No se pudo resolver una variable o un XCom de esta salida."})
            continue
        try:
            spec = TableOutput.model_validate(item)
            cutoff, raw_value = _cutoff(spec.cutoff)
        except ValidationError:
            results.append({"status": "error", "output": index,
                            "message": "Usa una conexión Impala, una tabla base.tabla y una columna de partición válida si aplica."})
            continue
        except OutputUnavailable as exc:
            results.append({"status": "error", "output": index, "message": str(exc)})
            continue
        try:
            entry = _record(ctx, node, workflow.owner_id, spec, cutoff, raw_value)
            results.append({"status": "published", "table": entry.table_name, "cutoff": entry.cutoff,
                            "node_key": entry.source_key, "rows": entry.row_count})
        except OutputUnavailable as exc:
            results.append({"status": "error", "table": spec.table, "cutoff": cutoff, "message": str(exc)})
        except Exception:
            results.append({"status": "error", "table": spec.table, "cutoff": cutoff,
                            "message": "Dagflow no pudo guardar una copia de la tabla."})
    return results


def _visible_rows(owner_id):
    return (
        select(PublishedOutputTable, Workflow.id.label("workflow_id"), Workflow.name.label("workflow"),
               Workflow.development_mode, NodeExecution.node_name)
        .select_from(PublishedOutputTable)
        .join(Execution, Execution.id == PublishedOutputTable.execution_id)
        .join(Workflow, Workflow.id == Execution.workflow_id)
        .join(NodeExecution, (NodeExecution.execution_id == Execution.id)
              & (NodeExecution.node_key == PublishedOutputTable.node_key))
        .where(Workflow.owner_id == owner_id, NodeExecution.status == ExecutionStatus.SUCCESS)
    )


def _managed_path(output, root, workflow_id):
    path = managed_cache_file(output.parquet_path, root)
    directory = managed_node_cache_dir(root, workflow_id, output.node_key) / "published-tables"
    if path is not None and path.suffix == ".parquet" and path.parent == directory:
        return path
    return None


def _allowed(db, owner_id, row):
    from .development_publications import _allowed as producer_allowed

    return not row.development_mode or producer_allowed(
        db, owner_id, row.workflow_id, row.PublishedOutputTable.execution_id,
    )


def _describe(row):
    item = row.PublishedOutputTable
    return {
        "workflow_id": row.workflow_id, "workflow": row.workflow,
        "node": f"{item.table_name} · {item.cutoff}", "producer": row.node_name,
        "table": item.table_name, "cutoff": item.cutoff, "execution_id": item.execution_id,
        "cutoff_column": item.cutoff_column,
        "node_key": item.source_key, "schema": item.columns, "rows": item.row_count,
    }


def table_sources(db, owner_id, *, latest=False):
    root = managed_cache_root(db, owner_id)
    sources, seen = [], set()
    for row in db.execute(_visible_rows(owner_id).order_by(
        PublishedOutputTable.execution_id.desc(), PublishedOutputTable.id.desc(),
    ).limit(500)):
        item = row.PublishedOutputTable
        key = row.workflow_id, item.node_key, item.connection_id, item.table_name
        if (latest and key in seen or _managed_path(item, root, row.workflow_id) is None
                or not _allowed(db, owner_id, row)):
            continue
        seen.add(key)
        sources.append(_describe(row))
        if len(sources) == 200:
            break
    return sources


def table_snapshot(db, owner_id, ref, *, destination=None):
    row = db.execute(_visible_rows(owner_id).where(
        PublishedOutputTable.execution_id == ref.execution_id, PublishedOutputTable.source_key == ref.node_key,
    )).first()
    if row is not None and _allowed(db, owner_id, row):
        item = row.PublishedOutputTable
        if destination != (row.workflow_id, item.node_key):
            path = _managed_path(item, managed_cache_root(db, owner_id), row.workflow_id)
            if path is not None:
                return _describe(row), path
    raise ValueError("La tabla publicada no está disponible para esta cuenta o ejecución.")
