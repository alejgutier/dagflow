"""Lightweight in-process migrations.

Runs once on app startup. Adds owner_id columns to existing tables when missing.
This keeps SQLite simple - no Alembic.
"""
from __future__ import annotations

import logging
import uuid

from sqlalchemy import inspect, text
from sqlalchemy.engine import Engine

logger = logging.getLogger(__name__)


_OWNER_TABLES = ("projects", "workflows", "schedules", "integration_connections")


def _column_exists(engine: Engine, table: str, column: str) -> bool:
    insp = inspect(engine)
    if table not in insp.get_table_names():
        return True  # nothing to migrate (table will be created by init_db)
    cols = [c["name"] for c in insp.get_columns(table)]
    return column in cols


def _table_exists(engine: Engine, table: str) -> bool:
    return table in inspect(engine).get_table_names()


def _is_postgres(engine: Engine) -> bool:
    return engine.dialect.name.startswith("postgres")


def _node_type_enum_labels() -> tuple[str, ...]:
    from .models.node import NodeType

    return tuple(member.name for member in NodeType)


def _ensure_node_type_enum_values(engine: Engine) -> None:
    """Postgres native enums need explicit ALTER TYPE for new node values."""
    if not _is_postgres(engine):
        return
    expected_labels = _node_type_enum_labels()
    with engine.begin() as conn:
        enum_type = conn.execute(
            text(
                """
                SELECT t.typname
                FROM pg_type t
                JOIN pg_enum e ON t.oid = e.enumtypid
                WHERE t.typname IN ('nodetype', 'node_type')
                LIMIT 1
                """
            )
        ).scalar()
        if not enum_type:
            return
        labels = {
            row[0]
            for row in conn.execute(
                text(
                    """
                    SELECT e.enumlabel
                    FROM pg_enum e
                    JOIN pg_type t ON t.oid = e.enumtypid
                    WHERE t.typname = :enum_type
                    """
                ),
                {"enum_type": enum_type},
            )
        }
        for value in expected_labels:
            if value not in labels:
                logger.info("Migrating: ALTER TYPE %s ADD VALUE %s", enum_type, value)
                conn.execute(text(f"ALTER TYPE {enum_type} ADD VALUE IF NOT EXISTS '{value}'"))


def _ensure_node_type_column_text(engine: Engine) -> None:
    """Node types are registry data; store them as TEXT to avoid enum drift."""
    if not _is_postgres(engine) or not _table_exists(engine, "nodes"):
        return
    with engine.begin() as conn:
        column = conn.execute(
            text(
                """
                SELECT data_type, udt_name
                FROM information_schema.columns
                WHERE table_name = 'nodes'
                  AND column_name = 'type'
                  AND table_schema = current_schema()
                LIMIT 1
                """
            )
        ).mappings().first()
        if not column:
            return
        if column["data_type"] == "USER-DEFINED" or str(column["udt_name"]).lower() in {"nodetype", "node_type"}:
            logger.info("Migrating: ALTER TABLE nodes ALTER COLUMN type TYPE TEXT")
            conn.execute(text("ALTER TABLE nodes ALTER COLUMN type TYPE TEXT USING type::text"))


def _ensure_admin_request_status_enum_values(engine: Engine) -> None:
    """Postgres native enums need explicit ALTER TYPE for new request statuses."""
    if not _is_postgres(engine):
        return
    with engine.begin() as conn:
        enum_type = conn.execute(
            text(
                """
                SELECT t.typname
                FROM pg_type t
                JOIN pg_enum e ON t.oid = e.enumtypid
                WHERE t.typname IN ('adminrequeststatus', 'admin_request_status')
                LIMIT 1
                """
            )
        ).scalar()
        if not enum_type:
            return
        labels = {
            row[0]
            for row in conn.execute(
                text(
                    """
                    SELECT e.enumlabel
                    FROM pg_enum e
                    JOIN pg_type t ON t.oid = e.enumtypid
                    WHERE t.typname = :enum_type
                    """
                ),
                {"enum_type": enum_type},
            )
        }
        for value in ("CONFIGURED", "CANCELLED"):
            if value not in labels:
                logger.info("Migrating: ALTER TYPE %s ADD VALUE %s", enum_type, value)
                conn.execute(text(f"ALTER TYPE {enum_type} ADD VALUE IF NOT EXISTS '{value}'"))


def _ensure_execution_status_enum_values(engine: Engine) -> None:
    """Postgres native enums need explicit ALTER TYPE for new execution states."""
    if not _is_postgres(engine):
        return
    from .models.execution import ExecutionStatus

    expected_labels = tuple(member.name for member in ExecutionStatus)
    with engine.begin() as conn:
        enum_type = conn.execute(
            text(
                """
                SELECT t.typname
                FROM pg_type t
                JOIN pg_enum e ON t.oid = e.enumtypid
                WHERE t.typname IN ('executionstatus', 'execution_status')
                LIMIT 1
                """
            )
        ).scalar()
        if not enum_type:
            return
        labels = {
            row[0]
            for row in conn.execute(
                text(
                    """
                    SELECT e.enumlabel
                    FROM pg_enum e
                    JOIN pg_type t ON t.oid = e.enumtypid
                    WHERE t.typname = :enum_type
                    """
                ),
                {"enum_type": enum_type},
            )
        }
        for value in expected_labels:
            if value not in labels:
                logger.info("Migrating: ALTER TYPE %s ADD VALUE %s", enum_type, value)
                conn.execute(text(f"ALTER TYPE {enum_type} ADD VALUE IF NOT EXISTS '{value}'"))


def _datetime_type(engine: Engine) -> str:
    return "TIMESTAMP" if _is_postgres(engine) else "DATETIME"


def _json_not_null_default(engine: Engine) -> str:
    return "JSONB NOT NULL DEFAULT '{}'::jsonb" if _is_postgres(engine) else "JSON NOT NULL DEFAULT '{}'"


def _json_array_not_null_default(engine: Engine) -> str:
    return "JSONB NOT NULL DEFAULT '[]'::jsonb" if _is_postgres(engine) else "JSON NOT NULL DEFAULT '[]'"


def _json_nullable(engine: Engine) -> str:
    return "JSONB" if _is_postgres(engine) else "JSON"


def _boolean_not_null_default(engine: Engine, value: bool = False) -> str:
    if _is_postgres(engine):
        return f"BOOLEAN NOT NULL DEFAULT {'true' if value else 'false'}"
    return f"BOOLEAN NOT NULL DEFAULT {1 if value else 0}"


def _new_public_request_uid() -> str:
    return f"REQ-{uuid.uuid4().hex.upper()}"


def _create_table_from_metadata_if_missing(engine: Engine, table: str) -> bool:
    if _table_exists(engine, table):
        return False
    try:
        from . import models  # noqa: F401
        from .database import Base

        metadata_table = Base.metadata.tables.get(table)
        if metadata_table is None:
            return False
        logger.info("Migrating: CREATE TABLE %s from SQLAlchemy metadata", table)
        metadata_table.create(bind=engine, checkfirst=True)
        return True
    except Exception as exc:  # pragma: no cover
        logger.warning("Metadata create for %s failed, falling back to raw DDL: %s", table, exc)
        return False


def _add_owner_id_if_missing(engine: Engine, table: str) -> bool:
    """Returns True if a column was added."""
    if _column_exists(engine, table, "owner_id"):
        return False
    logger.info("Migrating: ALTER TABLE %s ADD COLUMN owner_id", table)
    with engine.begin() as conn:
        conn.execute(text(f"ALTER TABLE {table} ADD COLUMN owner_id INTEGER"))
        conn.execute(
            text(f"CREATE INDEX IF NOT EXISTS ix_{table}_owner_id ON {table}(owner_id)")
        )
    return True


def _add_execution_recovery_columns_if_missing(engine: Engine) -> None:
    """Add opt-in recovery metadata without changing existing run semantics."""
    with engine.begin() as conn:
        if not _column_exists(engine, "workflows", "recovery_policy"):
            logger.info("Migrating: ALTER TABLE workflows ADD COLUMN recovery_policy")
            conn.execute(
                text(
                    "ALTER TABLE workflows ADD COLUMN recovery_policy "
                    f"{_json_not_null_default(engine)}"
                )
            )

        execution_columns = (
            ("parent_execution_id", "INTEGER"),
            ("root_execution_id", "INTEGER"),
            ("recovery_attempt", "INTEGER NOT NULL DEFAULT 0"),
        )
        for column, sql_type in execution_columns:
            if _column_exists(engine, "executions", column):
                continue
            logger.info("Migrating: ALTER TABLE executions ADD COLUMN %s", column)
            conn.execute(text(f"ALTER TABLE executions ADD COLUMN {column} {sql_type}"))

        if not _column_exists(engine, "node_executions", "reused_from_node_execution_id"):
            logger.info(
                "Migrating: ALTER TABLE node_executions ADD COLUMN reused_from_node_execution_id"
            )
            conn.execute(
                text(
                    "ALTER TABLE node_executions "
                    "ADD COLUMN reused_from_node_execution_id INTEGER"
                )
            )

        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_executions_parent_execution_id "
                "ON executions(parent_execution_id)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_executions_root_execution_id "
                "ON executions(root_execution_id)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_node_executions_reused_from "
                "ON node_executions(reused_from_node_execution_id)"
            )
        )


def _create_execution_recoveries_if_missing(engine: Engine) -> bool:
    return _create_table_from_metadata_if_missing(engine, "execution_recoveries")


def _create_python_operation_executions_if_missing(engine: Engine) -> bool:
    return _create_table_from_metadata_if_missing(engine, "python_operation_executions")


def _quote_identifier(identifier: str) -> str:
    return '"' + identifier.replace('"', '""') + '"'


def _sqlite_index_columns(conn, index_name: str) -> list[str]:
    rows = conn.execute(text(f"PRAGMA index_info({_quote_identifier(index_name)})")).mappings()
    return [str(row.get("name") or "") for row in rows]


def _drop_sqlite_single_name_unique_indexes(engine: Engine, table: str) -> None:
    with engine.begin() as conn:
        rows = list(conn.execute(text(f"PRAGMA index_list({_quote_identifier(table)})")).mappings())
        for row in rows:
            index_name = str(row.get("name") or "")
            is_unique = bool(row.get("unique"))
            if not is_unique or not index_name or index_name.startswith("sqlite_autoindex"):
                continue
            if _sqlite_index_columns(conn, index_name) == ["name"]:
                logger.info("Migrating: DROP legacy global unique index %s.%s", table, index_name)
                conn.execute(text(f"DROP INDEX IF EXISTS {_quote_identifier(index_name)}"))


def _scope_name_uniqueness_by_owner(engine: Engine) -> None:
    """Projects and workflows are user-owned, so names must be unique per owner.

    Older SQLite databases created a global unique index on ``name`` because the
    model used ``unique=True``. That made one user's "pdf" workflow block every
    other user from creating a workflow with the same name. Keep the practical
    invariant the CRUD already expects: one name per owner, not one name per
    whole Dagflow server.
    """
    for table in ("projects", "workflows"):
        if not _table_exists(engine, table):
            continue
        if not _column_exists(engine, table, "name") or not _column_exists(engine, table, "owner_id"):
            continue

        if _is_postgres(engine):
            with engine.begin() as conn:
                conn.execute(
                    text(
                        f"ALTER TABLE {_quote_identifier(table)} "
                        f"DROP CONSTRAINT IF EXISTS {_quote_identifier(table + '_name_key')}"
                    )
                )
                conn.execute(text(f"DROP INDEX IF EXISTS {_quote_identifier('ix_' + table + '_name')}"))
        else:
            _drop_sqlite_single_name_unique_indexes(engine, table)

        with engine.begin() as conn:
            conn.execute(
                text(
                    f"CREATE INDEX IF NOT EXISTS {_quote_identifier('ix_' + table + '_name')} "
                    f"ON {_quote_identifier(table)} (name)"
                )
            )
            conn.execute(
                text(
                    f"CREATE UNIQUE INDEX IF NOT EXISTS {_quote_identifier('ux_' + table + '_owner_name')} "
                    f"ON {_quote_identifier(table)} (owner_id, name)"
                )
            )


def _add_workflow_parameters_if_missing(engine: Engine) -> bool:
    if _column_exists(engine, "workflows", "parameters"):
        return False
    logger.info("Migrating: ALTER TABLE workflows ADD COLUMN parameters")
    with engine.begin() as conn:
        conn.execute(
            text(f"ALTER TABLE workflows ADD COLUMN parameters {_json_not_null_default(engine)}")
        )
    return True


def _add_workflow_graph_revision_if_missing(engine: Engine) -> bool:
    if _column_exists(engine, "workflows", "graph_revision"):
        return False
    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE workflows ADD COLUMN graph_revision INTEGER NOT NULL DEFAULT 0"))
    return True


def _add_workflow_development_mode_if_missing(engine: Engine) -> None:
    if not _column_exists(engine, "workflows", "development_mode"):
        with engine.begin() as conn:
            conn.execute(text(f"ALTER TABLE workflows ADD COLUMN development_mode {_boolean_not_null_default(engine, False)}"))


def _add_workflow_canvas_notes_if_missing(engine: Engine) -> bool:
    if _column_exists(engine, "workflows", "canvas_notes"):
        return False
    logger.info("Migrating: ALTER TABLE workflows ADD COLUMN canvas_notes")
    with engine.begin() as conn:
        conn.execute(
            text(f"ALTER TABLE workflows ADD COLUMN canvas_notes {_json_array_not_null_default(engine)}")
        )
    return True


def _add_workflow_pin_column_if_missing(engine: Engine) -> bool:
    if _column_exists(engine, "workflows", "is_pinned"):
        return False
    logger.info("Migrating: ALTER TABLE workflows ADD COLUMN is_pinned")
    with engine.begin() as conn:
        conn.execute(
            text(f"ALTER TABLE workflows ADD COLUMN is_pinned {_boolean_not_null_default(engine, False)}")
        )
    return True


def _add_project_dependency_policy_if_missing(engine: Engine) -> bool:
    changed = False
    with engine.begin() as conn:
        if not _column_exists(engine, "projects", "install_requirements_policy"):
            logger.info("Migrating: ALTER TABLE projects ADD COLUMN install_requirements_policy")
            conn.execute(
                text("ALTER TABLE projects ADD COLUMN install_requirements_policy VARCHAR(32) NOT NULL DEFAULT 'missing_only'")
            )
            changed = True
        if not _column_exists(engine, "projects", "upgrade_requirements"):
            logger.info("Migrating: ALTER TABLE projects ADD COLUMN upgrade_requirements")
            conn.execute(
                text(f"ALTER TABLE projects ADD COLUMN upgrade_requirements {_boolean_not_null_default(engine, False)}")
            )
            changed = True
    return changed


def _add_project_venv_path_if_missing(engine: Engine) -> bool:
    if _column_exists(engine, "projects", "venv_path"):
        return False
    logger.info("Migrating: ALTER TABLE projects ADD COLUMN venv_path")
    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE projects ADD COLUMN venv_path VARCHAR(512)"))
    return True


def _add_project_source_protection_if_missing(engine: Engine) -> bool:
    if _column_exists(engine, "projects", "preserve_local_source"):
        return False
    logger.info("Migrating: ALTER TABLE projects ADD COLUMN preserve_local_source")
    with engine.begin() as conn:
        conn.execute(
            text(f"ALTER TABLE projects ADD COLUMN preserve_local_source {_boolean_not_null_default(engine, False)}")
        )
    return True


def _create_workflow_triggers_if_missing(engine: Engine) -> bool:
    """Create workflow_triggers for existing SQLite DBs without Alembic."""
    if _table_exists(engine, "workflow_triggers"):
        return False
    if _create_table_from_metadata_if_missing(engine, "workflow_triggers"):
        return True
    logger.info("Migrating: CREATE TABLE workflow_triggers")
    with engine.begin() as conn:
        conn.execute(
            text(
                """
                CREATE TABLE workflow_triggers (
                    id INTEGER NOT NULL,
                    source_workflow_id INTEGER NOT NULL,
                    target_workflow_id INTEGER NOT NULL,
                    on_status VARCHAR(7) NOT NULL,
                    is_active BOOLEAN NOT NULL,
                    created_at DATETIME NOT NULL,
                    PRIMARY KEY (id),
                    FOREIGN KEY(source_workflow_id) REFERENCES workflows (id) ON DELETE CASCADE,
                    FOREIGN KEY(target_workflow_id) REFERENCES workflows (id) ON DELETE CASCADE
                )
                """
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_workflow_triggers_source_workflow_id "
                "ON workflow_triggers(source_workflow_id)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_workflow_triggers_target_workflow_id "
                "ON workflow_triggers(target_workflow_id)"
            )
        )
        conn.execute(
            text("CREATE INDEX IF NOT EXISTS ix_workflow_triggers_id ON workflow_triggers(id)")
        )
    return True


def _create_workflow_permissions_if_missing(engine: Engine) -> bool:
    """Create workflow_permissions for existing SQLite DBs without Alembic."""
    if _table_exists(engine, "workflow_permissions"):
        return False
    if _create_table_from_metadata_if_missing(engine, "workflow_permissions"):
        return True
    logger.info("Migrating: CREATE TABLE workflow_permissions")
    with engine.begin() as conn:
        conn.execute(
            text(
                """
                CREATE TABLE workflow_permissions (
                    id INTEGER NOT NULL,
                    workflow_id INTEGER NOT NULL,
                    user_id INTEGER NOT NULL,
                    permission VARCHAR(4) NOT NULL,
                    created_at DATETIME NOT NULL,
                    PRIMARY KEY (id),
                    CONSTRAINT uq_workflow_permissions_workflow_user
                        UNIQUE (workflow_id, user_id),
                    FOREIGN KEY(workflow_id) REFERENCES workflows (id) ON DELETE CASCADE,
                    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
                )
                """
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_workflow_permissions_workflow_id "
                "ON workflow_permissions(workflow_id)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_workflow_permissions_user_id "
                "ON workflow_permissions(user_id)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_workflow_permissions_id "
                "ON workflow_permissions(id)"
            )
        )
    return True


def _create_integration_connections_if_missing(engine: Engine) -> bool:
    if _table_exists(engine, "integration_connections"):
        return False
    if _create_table_from_metadata_if_missing(engine, "integration_connections"):
        return True
    logger.info("Migrating: CREATE TABLE integration_connections")
    with engine.begin() as conn:
        conn.execute(
            text(
                """
                CREATE TABLE integration_connections (
                    id INTEGER NOT NULL,
                    owner_id INTEGER,
                    name VARCHAR(255) NOT NULL,
                    provider VARCHAR(17) NOT NULL,
                    tenant_id VARCHAR(255) NOT NULL,
                    client_id VARCHAR(255) NOT NULL,
                    client_secret TEXT NOT NULL,
                    default_mailbox VARCHAR(255) NOT NULL,
                    is_active BOOLEAN NOT NULL,
                    created_at DATETIME NOT NULL,
                    updated_at DATETIME NOT NULL,
                    PRIMARY KEY (id),
                    FOREIGN KEY(owner_id) REFERENCES users (id) ON DELETE CASCADE
                )
                """
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_integration_connections_owner_id "
                "ON integration_connections(owner_id)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_integration_connections_provider "
                "ON integration_connections(provider)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_integration_connections_id "
                "ON integration_connections(id)"
            )
        )
    return True


def _add_integration_config_if_missing(engine: Engine) -> bool:
    if _column_exists(engine, "integration_connections", "config"):
        return False
    logger.info("Migrating: ALTER TABLE integration_connections ADD COLUMN config")
    with engine.begin() as conn:
        conn.execute(
            text(f"ALTER TABLE integration_connections ADD COLUMN config {_json_not_null_default(engine)}")
        )
    return True


def _add_integration_health_columns_if_missing(engine: Engine) -> None:
    if not _table_exists(engine, "integration_connections"):
        return
    with engine.begin() as conn:
        for column, ddl in (
            ("last_health_status", "VARCHAR(16)"),
            ("last_health_checked_at", _datetime_type(engine)),
            ("last_health_message", "TEXT"),
            ("last_health_latency_ms", "INTEGER"),
        ):
            if not _column_exists(engine, "integration_connections", column):
                logger.info("Migrating: ALTER TABLE integration_connections ADD COLUMN %s", column)
                conn.execute(
                    text(f"ALTER TABLE integration_connections ADD COLUMN {column} {ddl}")
                )


def _add_user_last_login_if_missing(engine: Engine) -> bool:
    if _column_exists(engine, "users", "last_login_at"):
        return False
    logger.info("Migrating: ALTER TABLE users ADD COLUMN last_login_at")
    with engine.begin() as conn:
        conn.execute(text(f"ALTER TABLE users ADD COLUMN last_login_at {_datetime_type(engine)}"))
    return True


def _add_user_username_if_missing(engine: Engine) -> bool:
    if _column_exists(engine, "users", "username"):
        return False
    logger.info("Migrating: ALTER TABLE users ADD COLUMN username")
    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE users ADD COLUMN username VARCHAR(128)"))
        conn.execute(
            text(
                """
                UPDATE users
                SET username = lower(substr(email, 1, instr(email, '@') - 1))
                WHERE username IS NULL OR username = ''
                """
            )
        )
        conn.execute(
            text(
                """
                UPDATE users
                SET username = 'user_' || id
                WHERE username IS NULL OR username = ''
                """
            )
        )
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_users_username ON users(username)"))
    return True


def _add_user_session_columns_if_missing(engine: Engine) -> None:
    if not _table_exists(engine, "users"):
        return
    with engine.begin() as conn:
        if not _column_exists(engine, "users", "session_version"):
            logger.info("Migrating: ALTER TABLE users ADD COLUMN session_version")
            conn.execute(
                text("ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0")
            )
        if not _column_exists(engine, "users", "last_session_revoked_at"):
            logger.info("Migrating: ALTER TABLE users ADD COLUMN last_session_revoked_at")
            conn.execute(text(f"ALTER TABLE users ADD COLUMN last_session_revoked_at {_datetime_type(engine)}"))


def _add_user_role_if_missing(engine: Engine) -> bool:
    true_value = "true" if _is_postgres(engine) else "1"
    if _column_exists(engine, "users", "role"):
        with engine.begin() as conn:
            conn.execute(text(f"UPDATE users SET is_superuser = {true_value} WHERE role IN ('admin', 'super_admin')"))
            first_user_id = conn.execute(text("SELECT id FROM users ORDER BY id ASC LIMIT 1")).scalar()
            existing_super_admin = conn.execute(
                text("SELECT id FROM users WHERE role = 'super_admin' ORDER BY id ASC LIMIT 1")
            ).scalar()
            if first_user_id is not None and existing_super_admin is None:
                conn.execute(
                    text(
                        f"UPDATE users SET role = 'super_admin', is_superuser = {true_value} WHERE id = :user_id"
                    ),
                    {"user_id": first_user_id},
                )
        return False
    logger.info("Migrating: ALTER TABLE users ADD COLUMN role")
    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE users ADD COLUMN role VARCHAR(32) NOT NULL DEFAULT 'user'"))
        conn.execute(text(f"UPDATE users SET role = 'admin' WHERE is_superuser = {true_value}"))
        first_user_id = conn.execute(text("SELECT id FROM users ORDER BY id ASC LIMIT 1")).scalar()
        if first_user_id is not None:
            conn.execute(
                text(
                    f"UPDATE users SET role = 'super_admin', is_superuser = {true_value} WHERE id = :user_id"
                ),
                {"user_id": first_user_id},
            )
    return True


def _create_audit_logs_if_missing(engine: Engine) -> bool:
    if _table_exists(engine, "audit_logs"):
        return False
    if _create_table_from_metadata_if_missing(engine, "audit_logs"):
        return True
    logger.info("Migrating: CREATE TABLE audit_logs")
    with engine.begin() as conn:
        conn.execute(
            text(
                """
                CREATE TABLE audit_logs (
                    id INTEGER NOT NULL,
                    actor_user_id INTEGER,
                    actor_email VARCHAR(255),
                    action VARCHAR(64) NOT NULL,
                    entity_type VARCHAR(64) NOT NULL,
                    entity_id VARCHAR(128),
                    ip_address VARCHAR(64),
                    status_code INTEGER,
                    metadata_json JSON NOT NULL DEFAULT '{}',
                    created_at DATETIME NOT NULL,
                    PRIMARY KEY (id),
                    FOREIGN KEY(actor_user_id) REFERENCES users (id) ON DELETE SET NULL
                )
                """
            )
        )
        for column in ("actor_user_id", "action", "entity_type", "entity_id", "created_at"):
            conn.execute(
                text(f"CREATE INDEX IF NOT EXISTS ix_audit_logs_{column} ON audit_logs({column})")
            )
    return True


def _create_secrets_if_missing(engine: Engine) -> bool:
    if _table_exists(engine, "secrets"):
        return False
    if _create_table_from_metadata_if_missing(engine, "secrets"):
        return True
    logger.info("Migrating: CREATE TABLE secrets")
    with engine.begin() as conn:
        conn.execute(
            text(
                """
                CREATE TABLE secrets (
                    id INTEGER NOT NULL,
                    owner_id INTEGER NOT NULL,
                    name VARCHAR(255) NOT NULL,
                    description TEXT,
                    encrypted_value TEXT NOT NULL,
                    encryption_version VARCHAR(32) NOT NULL DEFAULT 'fernet-v2',
                    is_active BOOLEAN NOT NULL,
                    created_at DATETIME NOT NULL,
                    updated_at DATETIME NOT NULL,
                    last_rotated_at DATETIME NOT NULL,
                    last_used_at DATETIME,
                    PRIMARY KEY (id),
                    FOREIGN KEY(owner_id) REFERENCES users (id) ON DELETE CASCADE
                )
                """
            )
        )
        for column in ("id", "owner_id", "name"):
            conn.execute(
                text(f"CREATE INDEX IF NOT EXISTS ix_secrets_{column} ON secrets({column})")
            )
    return True


def _add_secret_security_columns_if_missing(engine: Engine) -> None:
    if not _table_exists(engine, "secrets"):
        return
    with engine.begin() as conn:
        if not _column_exists(engine, "secrets", "encryption_version"):
            logger.info("Migrating: ALTER TABLE secrets ADD COLUMN encryption_version")
            conn.execute(
                text(
                    "ALTER TABLE secrets ADD COLUMN encryption_version "
                    "VARCHAR(32) NOT NULL DEFAULT 'legacy-v1'"
                )
            )
        if not _column_exists(engine, "secrets", "last_used_at"):
            logger.info("Migrating: ALTER TABLE secrets ADD COLUMN last_used_at")
            conn.execute(text(f"ALTER TABLE secrets ADD COLUMN last_used_at {_datetime_type(engine)}"))


def _add_execution_run_identity_columns_if_missing(engine: Engine) -> None:
    if not _table_exists(engine, "executions"):
        return
    with engine.begin() as conn:
        if not _column_exists(engine, "executions", "run_id"):
            logger.info("Migrating: ALTER TABLE executions ADD COLUMN run_id")
            conn.execute(text("ALTER TABLE executions ADD COLUMN run_id VARCHAR(160)"))
            conn.execute(
                text(
                    """
                    UPDATE executions
                    SET run_id = 'legacy__' || id
                    WHERE run_id IS NULL OR run_id = ''
                    """
                )
            )
            conn.execute(
                text("CREATE INDEX IF NOT EXISTS ix_executions_run_id ON executions(run_id)")
            )
        if not _column_exists(engine, "executions", "logical_date"):
            logger.info("Migrating: ALTER TABLE executions ADD COLUMN logical_date")
            conn.execute(text(f"ALTER TABLE executions ADD COLUMN logical_date {_datetime_type(engine)}"))
            conn.execute(
                text(
                    """
                    UPDATE executions
                    SET logical_date = COALESCE(started_at, created_at)
                    WHERE logical_date IS NULL
                    """
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_executions_logical_date "
                    "ON executions(logical_date)"
                )
            )
        if not _column_exists(engine, "executions", "run_config"):
            logger.info("Migrating: ALTER TABLE executions ADD COLUMN run_config")
            conn.execute(
                text(f"ALTER TABLE executions ADD COLUMN run_config {_json_not_null_default(engine)}")
            )


def _add_execution_state_version_columns_if_missing(engine: Engine) -> None:
    """Add the durable ordering token used by every execution-state consumer.

    SQLite cannot add a column with ``CURRENT_TIMESTAMP`` as a non-constant
    default, so both databases receive a nullable timestamp first and existing
    rows are backfilled explicitly. SQLAlchemy supplies the runtime default for
    new rows; PostgreSQL additionally gets a database-side default and NOT NULL
    constraint for writers outside this process.
    """
    table_backfills = {
        "executions": "COALESCE(finished_at, started_at, created_at, CURRENT_TIMESTAMP)",
        "node_executions": (
            # NodeExecution has never exposed created_at. queued_at is its
            # creation/queue timestamp and is the oldest durable fallback.
            "COALESCE(finished_at, started_at, queued_at, CURRENT_TIMESTAMP)"
        ),
    }
    for table, timestamp_expression in table_backfills.items():
        if not _table_exists(engine, table):
            continue
        with engine.begin() as conn:
            if not _column_exists(engine, table, "state_version"):
                logger.info("Migrating: ALTER TABLE %s ADD COLUMN state_version", table)
                conn.execute(
                    text(
                        f"ALTER TABLE {table} ADD COLUMN state_version "
                        "INTEGER NOT NULL DEFAULT 0"
                    )
                )
            if not _column_exists(engine, table, "state_changed_at"):
                logger.info("Migrating: ALTER TABLE %s ADD COLUMN state_changed_at", table)
                conn.execute(
                    text(
                        f"ALTER TABLE {table} ADD COLUMN state_changed_at "
                        f"{_datetime_type(engine)}"
                    )
                )
            conn.execute(
                text(
                    f"UPDATE {table} SET state_changed_at = {timestamp_expression} "
                    "WHERE state_changed_at IS NULL"
                )
            )
            if _is_postgres(engine):
                conn.execute(
                    text(
                        f"ALTER TABLE {table} ALTER COLUMN state_changed_at "
                        "SET DEFAULT CURRENT_TIMESTAMP"
                    )
                )
                conn.execute(
                    text(
                        f"ALTER TABLE {table} ALTER COLUMN state_changed_at SET NOT NULL"
                    )
                )


def _add_node_retry_policy_columns_if_missing(engine: Engine) -> None:
    if not _table_exists(engine, "nodes"):
        return
    with engine.begin() as conn:
        for column, ddl in (
            ("retry_delay_seconds", "INTEGER NOT NULL DEFAULT 0"),
            ("retry_backoff_multiplier", "FLOAT NOT NULL DEFAULT 1.0"),
            ("retry_max_delay_seconds", "INTEGER NOT NULL DEFAULT 0"),
            ("retry_jitter_seconds", "INTEGER NOT NULL DEFAULT 0"),
        ):
            if not _column_exists(engine, "nodes", column):
                logger.info("Migrating: ALTER TABLE nodes ADD COLUMN %s", column)
                conn.execute(text(f"ALTER TABLE nodes ADD COLUMN {column} {ddl}"))


def _widen_schedule_time_for_seconds(engine: Engine) -> None:
    if not _is_postgres(engine) or not _table_exists(engine, "schedules"):
        return
    for column in inspect(engine).get_columns("schedules"):
        length = getattr(column["type"], "length", None)
        if column["name"] == "run_at_time" and length is not None and length < 8:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE schedules ALTER COLUMN run_at_time TYPE VARCHAR(8)"))
            break


def _add_schedule_catchup_columns_if_missing(engine: Engine) -> None:
    if not _table_exists(engine, "schedules"):
        return
    with engine.begin() as conn:
        for column, ddl in (
            ("catchup_enabled", _boolean_not_null_default(engine, False)),
            ("catchup_window_days", "INTEGER NOT NULL DEFAULT 7"),
            ("catchup_max_runs", "INTEGER NOT NULL DEFAULT 25"),
            ("catchup_anchor_at", _datetime_type(engine)),
        ):
            if not _column_exists(engine, "schedules", column):
                logger.info("Migrating: ALTER TABLE schedules ADD COLUMN %s", column)
                conn.execute(text(f"ALTER TABLE schedules ADD COLUMN {column} {ddl}"))


def _add_schedule_condition_columns_if_missing(engine: Engine) -> None:
    if not _table_exists(engine, "schedules"):
        return
    with engine.begin() as conn:
        if not _column_exists(engine, "schedules", "condition_type"):
            logger.info("Migrating: ALTER TABLE schedules ADD COLUMN condition_type")
            conn.execute(text("ALTER TABLE schedules ADD COLUMN condition_type VARCHAR(64)"))
        if not _column_exists(engine, "schedules", "condition_config"):
            logger.info("Migrating: ALTER TABLE schedules ADD COLUMN condition_config")
            conn.execute(
                text(
                    f"ALTER TABLE schedules ADD COLUMN condition_config {_json_nullable(engine)}"
                )
            )


def _create_global_variables_if_missing(engine: Engine) -> bool:
    if _table_exists(engine, "global_variables"):
        return False
    if _create_table_from_metadata_if_missing(engine, "global_variables"):
        return True
    logger.info("Migrating: CREATE TABLE global_variables")
    with engine.begin() as conn:
        conn.execute(
            text(
                """
                CREATE TABLE global_variables (
                    id INTEGER NOT NULL,
                    owner_id INTEGER NOT NULL,
                    key VARCHAR(128) NOT NULL,
                    value TEXT NOT NULL,
                    description TEXT,
                    is_active BOOLEAN NOT NULL,
                    created_at DATETIME NOT NULL,
                    updated_at DATETIME NOT NULL,
                    PRIMARY KEY (id),
                    CONSTRAINT uq_global_variables_owner_key UNIQUE (owner_id, key),
                    FOREIGN KEY(owner_id) REFERENCES users (id) ON DELETE CASCADE
                )
                """
            )
        )
        for column in ("id", "owner_id", "key"):
            conn.execute(
                text(
                    f"CREATE INDEX IF NOT EXISTS ix_global_variables_{column} "
                    f"ON global_variables({column})"
                )
            )
    return True


def _create_user_settings_if_missing(engine: Engine) -> bool:
    if _table_exists(engine, "user_settings"):
        return False
    if _create_table_from_metadata_if_missing(engine, "user_settings"):
        return True
    logger.info("Migrating: CREATE TABLE user_settings")
    id_type = "SERIAL" if _is_postgres(engine) else "INTEGER"
    datetime_type = _datetime_type(engine)
    with engine.begin() as conn:
        conn.execute(
            text(
                f"""
                CREATE TABLE user_settings (
                    id {id_type} NOT NULL,
                    owner_id INTEGER NOT NULL,
                    settings {_json_not_null_default(engine)},
                    created_at {datetime_type} NOT NULL,
                    updated_at {datetime_type} NOT NULL,
                    PRIMARY KEY (id),
                    CONSTRAINT uq_user_settings_owner UNIQUE (owner_id),
                    FOREIGN KEY(owner_id) REFERENCES users (id) ON DELETE CASCADE
                )
                """
            )
        )
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_user_settings_id ON user_settings(id)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_user_settings_owner_id ON user_settings(owner_id)"))
    return True


def _create_execution_pools_if_missing(engine: Engine) -> bool:
    if _table_exists(engine, "execution_pools"):
        return False
    if _create_table_from_metadata_if_missing(engine, "execution_pools"):
        return True
    logger.info("Migrating: CREATE TABLE execution_pools")
    with engine.begin() as conn:
        conn.execute(
            text(
                """
                CREATE TABLE execution_pools (
                    id INTEGER NOT NULL,
                    owner_id INTEGER NOT NULL,
                    name VARCHAR(128) NOT NULL,
                    description TEXT,
                    slots INTEGER NOT NULL,
                    is_active BOOLEAN NOT NULL,
                    created_at DATETIME NOT NULL,
                    updated_at DATETIME NOT NULL,
                    PRIMARY KEY (id),
                    CONSTRAINT uq_execution_pools_owner_name UNIQUE (owner_id, name),
                    FOREIGN KEY(owner_id) REFERENCES users (id) ON DELETE CASCADE
                )
                """
            )
        )
        for column in ("id", "owner_id", "name"):
            conn.execute(
                text(
                    f"CREATE INDEX IF NOT EXISTS ix_execution_pools_{column} "
                    f"ON execution_pools({column})"
                )
            )
    return True


def _add_node_pool_columns_if_missing(engine: Engine) -> None:
    if not _table_exists(engine, "nodes"):
        return
    with engine.begin() as conn:
        if not _column_exists(engine, "nodes", "pool_id"):
            logger.info("Migrating: ALTER TABLE nodes ADD COLUMN pool_id")
            conn.execute(text("ALTER TABLE nodes ADD COLUMN pool_id INTEGER"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_nodes_pool_id ON nodes(pool_id)"))
        if not _column_exists(engine, "nodes", "pool_slots"):
            logger.info("Migrating: ALTER TABLE nodes ADD COLUMN pool_slots")
            conn.execute(text("ALTER TABLE nodes ADD COLUMN pool_slots INTEGER NOT NULL DEFAULT 1"))


def _create_execution_queues_if_missing(engine: Engine) -> bool:
    if _table_exists(engine, "execution_queues"):
        return False
    if _create_table_from_metadata_if_missing(engine, "execution_queues"):
        return True
    logger.info("Migrating: CREATE TABLE execution_queues")
    with engine.begin() as conn:
        conn.execute(
            text(
                """
                CREATE TABLE execution_queues (
                    id INTEGER NOT NULL,
                    owner_id INTEGER NOT NULL,
                    name VARCHAR(128) NOT NULL,
                    description TEXT,
                    workers INTEGER NOT NULL,
                    is_active BOOLEAN NOT NULL,
                    created_at DATETIME NOT NULL,
                    updated_at DATETIME NOT NULL,
                    PRIMARY KEY (id),
                    CONSTRAINT uq_execution_queues_owner_name UNIQUE (owner_id, name),
                    FOREIGN KEY(owner_id) REFERENCES users (id) ON DELETE CASCADE
                )
                """
            )
        )
        for column in ("id", "owner_id", "name"):
            conn.execute(
                text(
                    f"CREATE INDEX IF NOT EXISTS ix_execution_queues_{column} "
                    f"ON execution_queues({column})"
                )
            )
    return True


def _add_node_queue_columns_if_missing(engine: Engine) -> None:
    if not _table_exists(engine, "nodes"):
        return
    with engine.begin() as conn:
        if not _column_exists(engine, "nodes", "queue_id"):
            logger.info("Migrating: ALTER TABLE nodes ADD COLUMN queue_id")
            conn.execute(text("ALTER TABLE nodes ADD COLUMN queue_id INTEGER"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_nodes_queue_id ON nodes(queue_id)"))


def _add_node_sla_deadline_columns_if_missing(engine: Engine) -> None:
    with engine.begin() as conn:
        if _table_exists(engine, "nodes"):
            if not _column_exists(engine, "nodes", "sla_seconds"):
                logger.info("Migrating: ALTER TABLE nodes ADD COLUMN sla_seconds")
                conn.execute(text("ALTER TABLE nodes ADD COLUMN sla_seconds INTEGER NOT NULL DEFAULT 0"))
            if not _column_exists(engine, "nodes", "deadline_seconds"):
                logger.info("Migrating: ALTER TABLE nodes ADD COLUMN deadline_seconds")
                conn.execute(text("ALTER TABLE nodes ADD COLUMN deadline_seconds INTEGER NOT NULL DEFAULT 0"))

        if _table_exists(engine, "node_executions"):
            if not _column_exists(engine, "node_executions", "queued_at"):
                logger.info("Migrating: ALTER TABLE node_executions ADD COLUMN queued_at")
                conn.execute(text(f"ALTER TABLE node_executions ADD COLUMN queued_at {_datetime_type(engine)}"))
            if not _column_exists(engine, "node_executions", "progress_percent"):
                logger.info("Migrating: ALTER TABLE node_executions ADD COLUMN progress_percent")
                conn.execute(text("ALTER TABLE node_executions ADD COLUMN progress_percent INTEGER NOT NULL DEFAULT 0"))
            if not _column_exists(engine, "node_executions", "sla_seconds"):
                logger.info("Migrating: ALTER TABLE node_executions ADD COLUMN sla_seconds")
                conn.execute(text("ALTER TABLE node_executions ADD COLUMN sla_seconds INTEGER NOT NULL DEFAULT 0"))
            if not _column_exists(engine, "node_executions", "deadline_seconds"):
                logger.info("Migrating: ALTER TABLE node_executions ADD COLUMN deadline_seconds")
                conn.execute(text("ALTER TABLE node_executions ADD COLUMN deadline_seconds INTEGER NOT NULL DEFAULT 0"))
            if not _column_exists(engine, "node_executions", "sla_missed"):
                logger.info("Migrating: ALTER TABLE node_executions ADD COLUMN sla_missed")
                conn.execute(text(f"ALTER TABLE node_executions ADD COLUMN sla_missed {_boolean_not_null_default(engine, False)}"))
            if not _column_exists(engine, "node_executions", "deadline_missed"):
                logger.info("Migrating: ALTER TABLE node_executions ADD COLUMN deadline_missed")
                conn.execute(text(f"ALTER TABLE node_executions ADD COLUMN deadline_missed {_boolean_not_null_default(engine, False)}"))


def _create_node_xcoms_if_missing(engine: Engine) -> bool:
    if _table_exists(engine, "node_xcoms"):
        return False
    if _create_table_from_metadata_if_missing(engine, "node_xcoms"):
        return True
    logger.info("Migrating: CREATE TABLE node_xcoms")
    with engine.begin() as conn:
        conn.execute(
            text(
                """
                CREATE TABLE node_xcoms (
                    id INTEGER NOT NULL,
                    execution_id INTEGER NOT NULL,
                    node_key VARCHAR(64) NOT NULL,
                    key VARCHAR(128) NOT NULL,
                    value JSON,
                    created_at DATETIME NOT NULL,
                    PRIMARY KEY (id),
                    CONSTRAINT uq_node_xcom_execution_node_key UNIQUE (execution_id, node_key, key),
                    FOREIGN KEY(execution_id) REFERENCES executions (id) ON DELETE CASCADE
                )
                """
            )
        )
        conn.execute(
            text("CREATE INDEX IF NOT EXISTS ix_node_xcoms_execution_id ON node_xcoms(execution_id)")
        )
        conn.execute(
            text("CREATE INDEX IF NOT EXISTS ix_node_xcoms_node_key ON node_xcoms(node_key)")
        )
    return True


def _create_workflow_versions_if_missing(engine: Engine) -> bool:
    if _table_exists(engine, "workflow_versions"):
        return False
    if _create_table_from_metadata_if_missing(engine, "workflow_versions"):
        return True
    logger.info("Migrating: CREATE TABLE workflow_versions")
    with engine.begin() as conn:
        conn.execute(
            text(
                """
                CREATE TABLE workflow_versions (
                    id INTEGER NOT NULL,
                    workflow_id INTEGER NOT NULL,
                    version_number INTEGER NOT NULL,
                    graph_snapshot JSON NOT NULL,
                    saved_by INTEGER,
                    saved_at DATETIME NOT NULL,
                    comment TEXT,
                    source VARCHAR(32) NOT NULL DEFAULT 'save',
                    checksum VARCHAR(64) NOT NULL,
                    PRIMARY KEY (id),
                    CONSTRAINT uq_workflow_versions_workflow_number UNIQUE (workflow_id, version_number),
                    FOREIGN KEY(workflow_id) REFERENCES workflows (id) ON DELETE CASCADE,
                    FOREIGN KEY(saved_by) REFERENCES users (id) ON DELETE SET NULL
                )
                """
            )
        )
        conn.execute(
            text("CREATE INDEX IF NOT EXISTS ix_workflow_versions_workflow_id ON workflow_versions(workflow_id)")
        )
        conn.execute(
            text("CREATE INDEX IF NOT EXISTS ix_workflow_versions_saved_by ON workflow_versions(saved_by)")
        )
        conn.execute(
            text("CREATE INDEX IF NOT EXISTS ix_workflow_versions_checksum ON workflow_versions(checksum)")
        )
    return True


def _add_schedule_execution_mode_if_missing(engine: Engine) -> bool:
    if _column_exists(engine, "schedules", "execution_mode"):
        return False
    logger.info("Migrating: ALTER TABLE schedules ADD COLUMN execution_mode")
    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE schedules ADD COLUMN execution_mode VARCHAR(16) NOT NULL DEFAULT 'local'"))
    return True


def _add_schedule_workflow_version_if_missing(engine: Engine) -> bool:
    if _column_exists(engine, "schedules", "workflow_version_id"):
        return False
    logger.info("Migrating: ALTER TABLE schedules ADD COLUMN workflow_version_id")
    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE schedules ADD COLUMN workflow_version_id INTEGER"))
        conn.execute(
            text("CREATE INDEX IF NOT EXISTS ix_schedules_workflow_version_id ON schedules(workflow_version_id)")
        )
    return True


def _create_runtime_locks_if_missing(engine: Engine) -> bool:
    if _table_exists(engine, "runtime_locks"):
        return False
    if _create_table_from_metadata_if_missing(engine, "runtime_locks"):
        return True
    logger.info("Migrating: CREATE TABLE runtime_locks")
    with engine.begin() as conn:
        conn.execute(
            text(
                f"""
                CREATE TABLE runtime_locks (
                    id INTEGER NOT NULL,
                    lock_key VARCHAR(255) NOT NULL,
                    owner_type VARCHAR(64) NOT NULL,
                    execution_id INTEGER,
                    node_key VARCHAR(64),
                    metadata_json {_json_not_null_default(engine)},
                    created_at {_datetime_type(engine)} NOT NULL,
                    expires_at {_datetime_type(engine)},
                    PRIMARY KEY (id),
                    CONSTRAINT uq_runtime_locks_lock_key UNIQUE (lock_key),
                    FOREIGN KEY(execution_id) REFERENCES executions (id) ON DELETE SET NULL
                )
                """
            )
        )
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_runtime_locks_lock_key ON runtime_locks(lock_key)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_runtime_locks_execution_id ON runtime_locks(execution_id)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_runtime_locks_expires_at ON runtime_locks(expires_at)"))
    return True


def _create_admin_requests_if_missing(engine: Engine) -> bool:
    if _table_exists(engine, "admin_requests"):
        return False
    if _create_table_from_metadata_if_missing(engine, "admin_requests"):
        return True
    logger.info("Migrating: CREATE TABLE admin_requests")
    with engine.begin() as conn:
        conn.execute(
            text(
                f"""
                CREATE TABLE admin_requests (
                    id INTEGER NOT NULL,
                    request_uid VARCHAR(36) NOT NULL,
                    requester_id INTEGER,
                    reviewer_id INTEGER,
                    request_type VARCHAR(24) NOT NULL,
                    status VARCHAR(16) NOT NULL,
                    title VARCHAR(255) NOT NULL,
                    message TEXT,
                    entity_type VARCHAR(64) NOT NULL,
                    entity_id INTEGER,
                    workflow_id INTEGER,
                    schedule_id INTEGER,
                    payload {_json_not_null_default(engine)},
                    detected_changes {_json_not_null_default(engine)},
                    review_comment TEXT,
                    created_at {_datetime_type(engine)} NOT NULL,
                    updated_at {_datetime_type(engine)} NOT NULL,
                    reviewed_at {_datetime_type(engine)},
                    PRIMARY KEY (id),
                    FOREIGN KEY(requester_id) REFERENCES users (id) ON DELETE SET NULL,
                    FOREIGN KEY(reviewer_id) REFERENCES users (id) ON DELETE SET NULL,
                    FOREIGN KEY(workflow_id) REFERENCES workflows (id) ON DELETE SET NULL,
                    FOREIGN KEY(schedule_id) REFERENCES schedules (id) ON DELETE SET NULL
                )
                """
            )
        )
        for column in ("id", "request_uid", "status", "requester_id", "workflow_id", "schedule_id"):
            conn.execute(
                text(
                    f"CREATE INDEX IF NOT EXISTS ix_admin_requests_{column} "
                    f"ON admin_requests({column})"
                )
            )
        conn.execute(
            text(
                "CREATE UNIQUE INDEX IF NOT EXISTS ux_admin_requests_request_uid "
                "ON admin_requests(request_uid)"
            )
        )
    return True


def _add_admin_request_uid_if_missing(engine: Engine) -> None:
    if not _table_exists(engine, "admin_requests"):
        return
    with engine.begin() as conn:
        if not _column_exists(engine, "admin_requests", "request_uid"):
            logger.info("Migrating: ALTER TABLE admin_requests ADD COLUMN request_uid")
            conn.execute(text("ALTER TABLE admin_requests ADD COLUMN request_uid VARCHAR(36)"))

        rows = list(
            conn.execute(
                text(
                    """
                    SELECT id, request_uid
                    FROM admin_requests
                    ORDER BY id
                    """
                )
            ).mappings()
        )
        used: set[str] = set()
        for row in rows:
            request_id = row["id"]
            current_uid = str(row.get("request_uid") or "").strip()
            needs_uid = not current_uid or current_uid in used
            if needs_uid:
                next_uid = _new_public_request_uid()
                while next_uid in used:
                    next_uid = _new_public_request_uid()
                conn.execute(
                    text("UPDATE admin_requests SET request_uid = :request_uid WHERE id = :id"),
                    {"request_uid": next_uid, "id": request_id},
                )
                used.add(next_uid)
            else:
                used.add(current_uid)

        conn.execute(
            text(
                "CREATE UNIQUE INDEX IF NOT EXISTS ux_admin_requests_request_uid "
                "ON admin_requests(request_uid)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_admin_requests_request_uid "
                "ON admin_requests(request_uid)"
            )
        )


def _deactivate_pending_mesh_schedules(engine: Engine) -> None:
    """Pending mesh handoffs must not be active APScheduler jobs."""
    if not _table_exists(engine, "schedules") or not _table_exists(engine, "admin_requests"):
        return
    with engine.begin() as conn:
        conn.execute(
            text(
                """
                UPDATE schedules
                SET is_active = :inactive, next_run_at = NULL
                WHERE lower(COALESCE(execution_mode, 'local')) = 'mesh'
                  AND EXISTS (
                    SELECT 1
                    FROM admin_requests ar
                    WHERE ar.schedule_id = schedules.id
                      AND ar.request_type IN ('MESH_CONFIGURATION', 'mesh_configuration')
                      AND ar.status IN ('PENDING', 'pending', 'IN_PROGRESS', 'in_progress')
                  )
                """
            ),
            {"inactive": False if _is_postgres(engine) else 0},
        )


def _add_remote_agent_task_columns_if_missing(engine: Engine) -> None:
    """Preserve upgrade compatibility for databases created before local-agent removal.

    The table is no longer read or written by the application.  Keeping this guarded
    migration is intentionally non-destructive for existing installations.
    """
    if not _table_exists(engine, "local_agent_tasks"):
        return
    datetime_type = _datetime_type(engine)
    columns = {
        "execution_id": "INTEGER",
        "delivery_id": "VARCHAR(64)",
        "attempts": "INTEGER NOT NULL DEFAULT 0",
        "available_at": datetime_type,
        "claimed_at": datetime_type,
        "heartbeat_at": datetime_type,
        "lease_expires_at": datetime_type,
    }
    with engine.begin() as conn:
        for column, ddl in columns.items():
            if _column_exists(engine, "local_agent_tasks", column):
                continue
            logger.info("Migrating: ALTER TABLE local_agent_tasks ADD COLUMN %s", column)
            conn.execute(text(f"ALTER TABLE local_agent_tasks ADD COLUMN {column} {ddl}"))
        conn.execute(
            text(
                "UPDATE local_agent_tasks SET available_at = created_at "
                "WHERE available_at IS NULL"
            )
        )
        conn.execute(
            text(
                "CREATE UNIQUE INDEX IF NOT EXISTS ux_local_agent_tasks_delivery_id "
                "ON local_agent_tasks(delivery_id)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_local_agent_tasks_execution_id "
                "ON local_agent_tasks(execution_id)"
            )
        )


def run_migrations(engine: Engine) -> None:
    """Run all pending migrations. Idempotent."""
    try:
        _ensure_node_type_enum_values(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of node type enum values failed: %s", exc)
    try:
        _ensure_node_type_column_text(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of node type column to text failed: %s", exc)
    try:
        _ensure_admin_request_status_enum_values(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of admin request status enum values failed: %s", exc)
    try:
        _ensure_execution_status_enum_values(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of execution status enum values failed: %s", exc)
    try:
        _add_workflow_parameters_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of workflow parameters failed: %s", exc)
    try:
        _add_workflow_canvas_notes_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of workflow canvas notes failed: %s", exc)
    _add_workflow_graph_revision_if_missing(engine)
    _add_workflow_development_mode_if_missing(engine)
    try:
        _add_workflow_pin_column_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of workflow pin column failed: %s", exc)
    try:
        _add_execution_run_identity_columns_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of execution run identity failed: %s", exc)
    try:
        _add_execution_state_version_columns_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of execution state versioning failed: %s", exc)
    try:
        _add_execution_recovery_columns_if_missing(engine)
        _create_execution_recoveries_if_missing(engine)
        _create_python_operation_executions_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of execution recovery metadata failed: %s", exc)
    try:
        _add_node_retry_policy_columns_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of node retry policy failed: %s", exc)
    try:
        _widen_schedule_time_for_seconds(engine)
        _add_schedule_catchup_columns_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of schedule catchup failed: %s", exc)
    try:
        _add_schedule_condition_columns_if_missing(engine)
        _add_schedule_execution_mode_if_missing(engine)
        _add_schedule_workflow_version_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of schedule conditions failed: %s", exc)
    try:
        _create_admin_requests_if_missing(engine)
        _add_admin_request_uid_if_missing(engine)
        _deactivate_pending_mesh_schedules(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of admin_requests failed: %s", exc)
    try:
        _create_global_variables_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of global_variables failed: %s", exc)
    try:
        _create_user_settings_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of user_settings failed: %s", exc)
    try:
        _create_execution_pools_if_missing(engine)
        _add_node_pool_columns_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of execution_pools failed: %s", exc)
    try:
        _create_execution_queues_if_missing(engine)
        _add_node_queue_columns_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of execution_queues failed: %s", exc)
    try:
        _add_node_sla_deadline_columns_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of node SLA/deadline failed: %s", exc)
    try:
        _create_node_xcoms_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of node_xcoms failed: %s", exc)
    try:
        _create_runtime_locks_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of runtime_locks failed: %s", exc)
    try:
        _create_workflow_versions_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of workflow versions/releases failed: %s", exc)
    try:
        _create_workflow_triggers_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of workflow_triggers failed: %s", exc)
    try:
        _create_workflow_permissions_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of workflow_permissions failed: %s", exc)
    try:
        _create_integration_connections_if_missing(engine)
        _add_integration_config_if_missing(engine)
        _add_integration_health_columns_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of integration_connections failed: %s", exc)
    try:
        _add_project_dependency_policy_if_missing(engine)
        _add_project_venv_path_if_missing(engine)
        _add_project_source_protection_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of project dependency policy/venv path failed: %s", exc)
    try:
        _add_user_last_login_if_missing(engine)
        _add_user_username_if_missing(engine)
        _add_user_session_columns_if_missing(engine)
        _add_user_role_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of users columns failed: %s", exc)
    try:
        _create_audit_logs_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of audit_logs failed: %s", exc)
    try:
        _create_secrets_if_missing(engine)
        _add_secret_security_columns_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of secrets failed: %s", exc)
    try:
        _add_remote_agent_task_columns_if_missing(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of remote agent tasks failed: %s", exc)

    for table in _OWNER_TABLES:
        try:
            _add_owner_id_if_missing(engine, table)
        except Exception as exc:  # pragma: no cover
            logger.warning("Migration of %s.owner_id failed: %s", table, exc)
    try:
        _scope_name_uniqueness_by_owner(engine)
    except Exception as exc:  # pragma: no cover
        logger.warning("Migration of owner-scoped project/workflow names failed: %s", exc)


def backfill_owner_for_user(engine: Engine, user_id: int) -> None:
    """Assign every NULL owner_id row to the given user. Used when the first
    user registers so existing data becomes theirs."""
    with engine.begin() as conn:
        for table in _OWNER_TABLES:
            try:
                conn.execute(
                    text(f"UPDATE {table} SET owner_id = :uid WHERE owner_id IS NULL"),
                    {"uid": user_id},
                )
            except Exception as exc:  # pragma: no cover
                logger.warning("Backfill of %s failed: %s", table, exc)
