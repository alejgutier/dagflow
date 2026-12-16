"""Node model.

Each node is a single step inside a workflow. The `type` determines what the
execution engine does when the node is reached.
"""
from __future__ import annotations

import enum
from typing import Any, Optional

from sqlalchemy import String, Text, ForeignKey, Integer, JSON, Float
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import TypeDecorator

from ..database import Base


class NodeType(str, enum.Enum):
    PYTHON_PROJECT = "python_project"   # Run a registered Project
    PYTHON_SCRIPT = "python_script"     # Run an inline / file-based python script
    SHELL_COMMAND = "shell_command"     # Run allowlisted commands without a shell interpreter
    WAIT = "wait"                       # Sleep N seconds
    HTTP_REQUEST = "http_request"       # Make an HTTP call
    SEND_EMAIL = "send_email"           # Send an email via Microsoft Graph/Tulki fallback
    SUB_WORKFLOW = "sub_workflow"       # Run another workflow as a step
    EMAIL_TRIGGER = "email_trigger"     # Start workflow when an email matches
    QUERY_LZ = "query_lz"               # Execute Impala SQL through an ODBC DSN
    NEXO = "nexo"                     # Resolve a reviewed private relationship
    PARADOX = "paradox"               # Compare scenarios on a private publication
    MIMIC = "mimic"                    # Learn transformations from private examples
    SEMANTIC = "semantic"               # Resolve a concept in a private development workflow
    HARBOR = "harbor"                   # Transport tables between DSN environments
    SPARKY = "sparky"                   # Upload files/dataframes to Impala/Hadoop with sparky-bc
    RUN_CDP_JOB = "run_cdp_job"         # Trigger a Cloudera AI/CML job run
    ATLAS_GENERATOR_YAML = "atlas_generator_yaml"  # Execute atlas-generator YAML
    BRANCH = "branch"                   # Route downstream edges from a boolean expression
    SENSOR = "sensor"                   # Poll until an external condition is true
    SENSOR_CONTROL = "sensor_control"   # Pause/resume workflow sensors from a flow branch
    FLOW_CONTROL = "flow_control"       # Join or split up to three execution branches
    HUMAN_APPROVAL = "human_approval"   # Durable human decision gate (approve/reject/timeout)
    TABLE_INGESTION_STATS = "table_ingestion_stats"  # Consolidate Impala SHOW TABLE STATS freshness
    DATA_QUALITY_LZ = "data_quality_lz"  # Read-only aggregate quality controls on Impala tables
    SUPER_NODE = "super_node"           # Visual macro container for grouped nodes
    LOOP_START = "loop_start"           # Start a controlled iteration region
    LOOP_END = "loop_end"               # Close and summarize a controlled iteration region
    ETL_READ_CSV = "etl_read_csv"
    ETL_READ_EXCEL = "etl_read_excel"
    ETL_READ_PARQUET = "etl_read_parquet"
    ETL_SELECT_COLUMNS = "etl_select_columns"
    ETL_RENAME_COLUMNS = "etl_rename_columns"
    ETL_FILTER_ROWS = "etl_filter_rows"
    ETL_SORT_ROWS = "etl_sort_rows"
    ETL_CAST_TYPES = "etl_cast_types"
    ETL_ADD_COLUMN = "etl_add_column"
    ETL_DROP_DUPLICATES = "etl_drop_duplicates"
    ETL_JOIN = "etl_join"
    ETL_UNION = "etl_union"
    ETL_GROUP_BY = "etl_group_by"
    ETL_DATA_QUALITY_PROFILE = "etl_data_quality_profile"
    ETL_MISSING_VALUES = "etl_missing_values"
    ETL_DUPLICATE_ANALYSIS = "etl_duplicate_analysis"
    ETL_PSI = "etl_psi"
    ETL_DATASET_COMPARISON = "etl_dataset_comparison"
    ETL_MODEL_BACKTESTING = "etl_model_backtesting"
    ETL_MODEL_SCORING = "etl_model_scoring"
    ETL_WRITE_CSV = "etl_write_csv"
    ETL_WRITE_EXCEL = "etl_write_excel"
    ETL_WRITE_PARQUET = "etl_write_parquet"
    ETL_TABLE_PREVIEW = "etl_table_preview"


class UnknownNodeType(str):
    @property
    def value(self) -> str:
        return str(self)


class NodeTypeColumn(TypeDecorator):
    """Store node types as text and coerce known values to NodeType on read."""

    impl = String(64)
    cache_ok = True

    def process_bind_param(self, value: Any, dialect) -> str | None:
        if value is None:
            return None
        if isinstance(value, NodeType):
            return value.name
        raw = str(value).strip()
        if not raw:
            return raw
        if raw.startswith("NodeType."):
            raw = raw.split(".", 1)[1]
        if raw in NodeType.__members__:
            return raw
        try:
            return NodeType(raw).name
        except ValueError:
            return raw

    def process_result_value(self, value: Any, dialect) -> NodeType | UnknownNodeType | None:
        if value is None:
            return None
        raw = str(value).strip()
        if raw.startswith("NodeType."):
            raw = raw.split(".", 1)[1]
        if raw in NodeType.__members__:
            return NodeType[raw]
        try:
            return NodeType(raw)
        except ValueError:
            return UnknownNodeType(raw)


def node_type_value(value: Any) -> str:
    return str(getattr(value, "value", value) or "")


def coerce_node_type(value: Any) -> NodeType | UnknownNodeType:
    if isinstance(value, NodeType):
        return value
    raw = str(value or "").strip()
    if raw.startswith("NodeType."):
        raw = raw.split(".", 1)[1]
    if raw in NodeType.__members__:
        return NodeType[raw]
    try:
        return NodeType(raw)
    except ValueError:
        return UnknownNodeType(raw)


class Node(Base):
    __tablename__ = "nodes"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    workflow_id: Mapped[int] = mapped_column(
        ForeignKey("workflows.id", ondelete="CASCADE"), nullable=False, index=True
    )

    # Stable identifier used inside the graph (matches React Flow node id).
    # Unique per workflow but not globally unique.
    node_key: Mapped[str] = mapped_column(String(64), nullable=False)

    name: Mapped[str] = mapped_column(String(255), nullable=False)
    type: Mapped[Any] = mapped_column(NodeTypeColumn(), nullable=False)

    # Type-specific configuration stored as JSON.
    # Examples:
    #   PYTHON_PROJECT  -> {"project_id": 3, "args": "-y 2026 -m 5"}
    #   PYTHON_SCRIPT   -> {"script_path": "/abs/path.py", "args": "..."}
    #                   -> {"scripts": [{"path": "/abs/a.py", "priority": 10, "args": ""}, ...]}
    #   SHELL_COMMAND   -> {"command": "whoami\nhostname", "cwd": "..."}
    #   WAIT            -> {"seconds": 30}
    config: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)

    # Visual position in the editor (x, y) so the graph re-opens as the user left it.
    position_x: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    position_y: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)

    # Optional: max retries on failure
    max_retries: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    # Optional: advanced retry policy
    retry_delay_seconds: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    retry_backoff_multiplier: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    retry_max_delay_seconds: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    retry_jitter_seconds: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    pool_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("execution_pools.id", ondelete="SET NULL"), nullable=True, index=True
    )
    pool_slots: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    queue_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("execution_queues.id", ondelete="SET NULL"), nullable=True, index=True
    )
    # Optional: timeout in seconds (0 = no timeout)
    timeout_seconds: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    # Optional: orchestration timing policy (0 = disabled)
    sla_seconds: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    deadline_seconds: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    workflow: Mapped["Workflow"] = relationship(back_populates="nodes")  # type: ignore[name-defined]
