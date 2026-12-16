from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, ConfigDict, Field


class WorkflowBase(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    parameters: Dict[str, Any] = Field(default_factory=dict)
    is_active: bool = True
    is_pinned: bool = False


class WorkflowCreate(BaseModel):
    name: Optional[str] = Field(default=None, max_length=255)
    description: Optional[str] = None
    parameters: Dict[str, Any] = Field(default_factory=dict)
    is_active: bool = True
    is_pinned: bool = False


class WorkflowUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    parameters: Optional[Dict[str, Any]] = None
    is_active: Optional[bool] = None
    is_pinned: Optional[bool] = None


class WorkflowBulkDeleteRequest(BaseModel):
    ids: List[int] = Field(..., min_length=1, max_length=500)


class WorkflowBulkDeleteRead(BaseModel):
    deleted_ids: List[int] = Field(default_factory=list)
    skipped_ids: List[int] = Field(default_factory=list)
    deleted_count: int = 0


class NodeIn(BaseModel):
    node_key: str
    name: str
    type: str
    config: Dict[str, Any] = Field(default_factory=dict)
    position_x: float = 0.0
    position_y: float = 0.0
    max_retries: int = 0
    retry_delay_seconds: int = 0
    retry_backoff_multiplier: float = 1.0
    retry_max_delay_seconds: int = 0
    retry_jitter_seconds: int = 0
    pool_id: Optional[int] = None
    pool_slots: int = Field(default=1, ge=1, le=100)
    queue_id: Optional[int] = None
    timeout_seconds: int = 0
    sla_seconds: int = Field(default=0, ge=0, le=604800)
    deadline_seconds: int = Field(default=0, ge=0, le=604800)
    description: Optional[str] = None


class EdgeIn(BaseModel):
    source_node_key: str
    target_node_key: str
    condition: str = "on_success"
    label: Optional[str] = None


class NodeRead(NodeIn):
    id: int

    model_config = ConfigDict(from_attributes=True)


class EdgeRead(EdgeIn):
    id: int

    model_config = ConfigDict(from_attributes=True)


class CanvasNoteIn(BaseModel):
    id: str = Field(..., min_length=1, max_length=96)
    text: str = Field(default="", max_length=4000)
    position_x: float = 0.0
    position_y: float = 0.0
    width: float = Field(default=280.0, ge=120.0, le=1600.0)
    height: float = Field(default=160.0, ge=72.0, le=1200.0)
    background: str = Field(default="#0ea5e9", max_length=32)
    text_color: str = Field(default="#111827", max_length=32)
    font_size: int = Field(default=13, ge=9, le=40)
    bold: bool = False
    italic: bool = False
    z_index: int = 0
    target_type: Optional[str] = Field(default=None, max_length=24)
    target_id: Optional[str] = Field(default=None, max_length=160)
    status: Optional[str] = Field(default="open", max_length=24)


class WorkflowProvenanceUser(BaseModel):
    id: int
    username: Optional[str] = None
    full_name: Optional[str] = None
    email: Optional[str] = None
    display_name: str


class WorkflowMeshProvenance(BaseModel):
    is_mesh_handoff: bool = False
    request_id: Optional[int] = None
    request_uid: Optional[str] = None
    schedule_id: Optional[int] = None
    schedule_name: Optional[str] = None
    status: Optional[str] = None
    frequency: Optional[str] = None
    cron_expression: Optional[str] = None
    ownership_mode: Optional[str] = None
    review_comment: Optional[str] = None
    configured_at: Optional[datetime] = None
    reviewed_at: Optional[datetime] = None
    requester: Optional[WorkflowProvenanceUser] = None
    original_owner: Optional[WorkflowProvenanceUser] = None
    operational_owner: Optional[WorkflowProvenanceUser] = None


class GraphPayload(BaseModel):
    """Used by the frontend to save the entire graph at once."""
    nodes: List[NodeIn]
    edges: List[EdgeIn]
    canvas_notes: List[CanvasNoteIn] = Field(default_factory=list)
    comment: Optional[str] = None
    base_revision: Optional[int] = Field(default=None, ge=0, exclude=True)


class CanvasNotesPayload(BaseModel):
    """Used by the editor to persist canvas comments without validating runnable nodes."""
    canvas_notes: List[CanvasNoteIn] = Field(default_factory=list)
    comment: Optional[str] = None
    base_revision: Optional[int] = Field(default=None, ge=0, exclude=True)


class WorkflowRead(WorkflowBase):
    id: int
    development_mode: bool = False
    graph_revision: int = 0
    owner_id: Optional[int] = None
    access_level: str = "owner"
    can_edit: bool = True
    can_manage: bool = True
    mesh_provenance: Optional[WorkflowMeshProvenance] = None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class WorkflowActiveExecutionRead(BaseModel):
    workflow_id: int
    execution_count: int = 0
    running_count: int = 0
    queued_count: int = 0
    latest_execution_id: int
    started_at: Optional[datetime] = None


class WorkflowDetailRead(WorkflowRead):
    nodes: List[NodeRead] = []
    edges: List[EdgeRead] = []
    canvas_notes: List[CanvasNoteIn] = []

    model_config = ConfigDict(from_attributes=True)


class WorkflowCreateWithGraph(WorkflowCreate):
    graph: GraphPayload


class WorkflowImportRead(WorkflowDetailRead):
    azure_source_warnings: list[str] = Field(default_factory=list)


class WorkflowSensorRead(BaseModel):
    workflow_id: int
    graph_revision: int = 0
    node_key: str
    name: str
    status: str
    enabled: bool
    sensor_type: str
    updated_at: Optional[datetime] = None
    updated_by: Optional[int] = None
    last_check_at: Optional[datetime] = None
    next_check_at: Optional[datetime] = None


class WorkflowSensorSummaryRead(BaseModel):
    workflow_id: int
    graph_revision: int = 0
    total: int
    active: int
    paused: int
    error: int = 0
    status: str
    sensors: List[WorkflowSensorRead] = Field(default_factory=list)


class WorkflowSensorOutputRead(BaseModel):
    node_key: str
    execution_id: int
    true_dates: List[str] = Field(default_factory=list)
    false_dates: List[str] = Field(default_factory=list)
    updated_at: datetime


class SensorConditionTestRequest(BaseModel):
    workflow_id: int | None = Field(default=None, gt=0)
    connection_id: int = Field(gt=0)
    condition_table: str
    condition_column: str
    condition_value: str | int | float | bool
    condition_date_column: str = ""
    condition_date: str = ""
    query_timeout_seconds: int = Field(default=60, ge=1)


class SensorConditionTestRead(BaseModel):
    matched: bool
    evaluated_date: str | None


class WorkflowSensorToggleRequest(BaseModel):
    enabled: bool
    base_revision: Optional[int] = Field(default=None, ge=0, exclude=True)
