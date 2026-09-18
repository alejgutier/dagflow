from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from .execution import ExecutionDetailRead, ExecutionRead, NodeExecutionRead
from .operations import WorkflowPreflightRead
from .schedule import ScheduleRead
from .workflow import (
    WorkflowActiveExecutionRead,
    WorkflowDetailRead,
    WorkflowSensorOutputRead,
    WorkflowSensorSummaryRead,
)


class WorkflowIndexEntryRead(BaseModel):
    """One list-card projection without follow-up requests from the browser."""

    workflow: WorkflowDetailRead
    preflight: WorkflowPreflightRead | None = None
    active_execution: WorkflowActiveExecutionRead | None = None
    sensor_summary: WorkflowSensorSummaryRead | None = None
    sections: dict[str, str] = Field(default_factory=dict)


class WorkflowIndexBootstrapRead(BaseModel):
    """Versioned read model for the workflow catalogue.

    It deliberately remains a read projection: execution state and its
    monotonic revisions continue to be owned by the execution engine.
    """

    contract: Literal["dagflow.workflow_index_bootstrap.v1"] = (
        "dagflow.workflow_index_bootstrap.v1"
    )
    revision: str
    generated_at: datetime
    workflows: list[WorkflowIndexEntryRead] = Field(default_factory=list)


class WorkflowEditorBootstrapRead(BaseModel):
    """Coherent read model used only to hydrate the workflow editor.

    The execution engine and its state versions remain authoritative.  This
    payload merely projects one database read into the caches used by the UI.
    """

    contract: Literal["dagflow.workflow_editor_bootstrap.v1"] = (
        "dagflow.workflow_editor_bootstrap.v1"
    )
    revision: str
    generated_at: datetime
    workflow: WorkflowDetailRead
    executions: list[ExecutionRead] = Field(default_factory=list)
    latest_execution: ExecutionDetailRead | None = None
    node_executions: list[NodeExecutionRead] = Field(default_factory=list)
    schedules: list[ScheduleRead] = Field(default_factory=list)
    sensor_summary: WorkflowSensorSummaryRead | None = None
    sensor_outputs: list[WorkflowSensorOutputRead] = Field(default_factory=list)
    etl_state: dict[str, Any] | None = None
    sections: dict[str, str] = Field(default_factory=dict)
