from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from sqlalchemy import Boolean, JSON, MetaData, create_engine, func, select, text
from sqlalchemy.engine import Engine

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app import models  # noqa: E402,F401
from app.database import Base  # noqa: E402
from app.migrations import run_migrations  # noqa: E402


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Migrar datos de una base SQLite de Dagflow a PostgreSQL.",
    )
    parser.add_argument(
        "--sqlite",
        default="sqlite:///./stormflow.db",
        help="URL SQLAlchemy de origen SQLite. Default: sqlite:///./stormflow.db",
    )
    parser.add_argument(
        "--postgres",
        required=True,
        help="URL SQLAlchemy de destino PostgreSQL, ejemplo: postgresql+psycopg://dagflow:pass@localhost:5432/dagflow",
    )
    parser.add_argument(
        "--replace",
        action="store_true",
        help="Vacía las tablas destino antes de copiar. Úsalo solo con una DB destino dedicada.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Cuenta filas y valida tablas sin insertar datos.",
    )
    return parser.parse_args()


def normalize_value(value: Any, column) -> Any:
    if value is None:
        return None
    if isinstance(column.type, Boolean):
        return bool(value)
    if isinstance(column.type, JSON) and isinstance(value, str):
        try:
            return json.loads(value)
        except json.JSONDecodeError:
            return value
    return value


def normalize_row(row: dict[str, Any], target_table) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for column in target_table.columns:
        if column.name in row:
            result[column.name] = normalize_value(row[column.name], column)
    return result


def table_count(engine: Engine, table_name: str) -> int:
    table = Base.metadata.tables[table_name]
    with engine.connect() as conn:
        return int(conn.scalar(select(func.count()).select_from(table)) or 0)


def truncate_target(engine: Engine) -> None:
    table_names = [table.name for table in Base.metadata.sorted_tables]
    if not table_names:
        return
    if engine.dialect.name.startswith("postgres"):
        preparer = engine.dialect.identifier_preparer
        joined = ", ".join(preparer.quote(name) for name in table_names)
        with engine.begin() as conn:
            conn.execute(text(f"TRUNCATE TABLE {joined} RESTART IDENTITY CASCADE"))
        return
    with engine.begin() as conn:
        for table in reversed(Base.metadata.sorted_tables):
            conn.execute(table.delete())


def reset_postgres_sequences(engine: Engine) -> None:
    if not engine.dialect.name.startswith("postgres"):
        return
    with engine.begin() as conn:
        for table in Base.metadata.sorted_tables:
            if "id" not in table.c:
                continue
            sequence = conn.scalar(
                text("SELECT pg_get_serial_sequence(:table_name, 'id')"),
                {"table_name": table.name},
            )
            if not sequence:
                continue
            max_id = conn.scalar(select(func.max(table.c.id))) or 1
            conn.execute(
                text("SELECT setval(CAST(:sequence AS regclass), :value, true)"),
                {"sequence": sequence, "value": max_id},
            )


def migrate(sqlite_url: str, postgres_url: str, *, replace: bool, dry_run: bool) -> None:
    source = create_engine(sqlite_url, future=True)
    target = create_engine(postgres_url, future=True, pool_pre_ping=True)

    source_meta = MetaData()
    source_meta.reflect(bind=source)

    Base.metadata.create_all(bind=target)
    run_migrations(target)

    if dry_run:
        for table in Base.metadata.sorted_tables:
            if table.name not in source_meta.tables:
                continue
            print(f"{table.name}: {table_count(source, table.name)} filas")
        return

    if replace:
        truncate_target(target)

    copied = 0
    with source.connect() as source_conn, target.begin() as target_conn:
        for target_table in Base.metadata.sorted_tables:
            source_table = source_meta.tables.get(target_table.name)
            if source_table is None:
                continue
            rows = source_conn.execute(select(source_table)).mappings().all()
            if not rows:
                continue
            payload = [normalize_row(dict(row), target_table) for row in rows]
            target_conn.execute(target_table.insert(), payload)
            copied += len(payload)
            print(f"{target_table.name}: {len(payload)} filas copiadas")

    reset_postgres_sequences(target)
    print(f"Migración completa: {copied} filas copiadas.")


if __name__ == "__main__":
    args = parse_args()
    migrate(args.sqlite, args.postgres, replace=args.replace, dry_run=args.dry_run)
