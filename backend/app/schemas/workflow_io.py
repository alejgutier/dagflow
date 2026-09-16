"""Schemas for workflow export / import (portable JSON)."""
from __future__ import annotations

from datetime import datetime
from typing import Any, List, Optional

from pydantic import BaseModel, ConfigDict, Field

from .workflow import CanvasNoteIn, EdgeIn, NodeIn

EXPORT_VERSION = "1.4"


class WorkflowMeta(BaseModel):
    name: str
    description: Optional[str] = None
    parameters: dict[str, Any] = Field(default_factory=dict)
    is_active: bool = True


class WorkflowExport(BaseModel):
    """Returned by GET /api/workflows/{id}/export."""
    dagflow_version: str = EXPORT_VERSION
    export_kind: str = "workflow"
    exported_at: datetime
    exported_by: Optional[int] = None
    source_workflow_id: Optional[int] = None
    source_version_number: Optional[int] = None
    source_version_checksum: Optional[str] = None
    graph_checksum: Optional[str] = None
    workflow: WorkflowMeta
    nodes: List[NodeIn] = Field(default_factory=list)
    edges: List[EdgeIn] = Field(default_factory=list)
    canvas_notes: List[CanvasNoteIn] = Field(default_factory=list)
    versions: List["WorkflowVersionExport"] = Field(default_factory=list)
    mesh_handoff: Optional["WorkflowMeshHandoff"] = None


class WorkflowVersionExport(BaseModel):
    version_number: int
    saved_by: Optional[int] = None
    saved_at: datetime
    comment: Optional[str] = None
    source: str = "save"
    checksum: str
    graph_snapshot: dict[str, Any]


class WorkflowMeshHandoff(BaseModel):
    created_at: datetime
    schedule: dict[str, Any] = Field(default_factory=dict)
    detected_changes: dict[str, Any] = Field(default_factory=dict)
    review_checklist: list[str] = Field(default_factory=list)
    notes: Optional[str] = None


class WorkflowImport(BaseModel):
    """Body of POST /api/workflows/import."""
    dagflow_version: Optional[str] = None
    export_kind: Optional[str] = None
    source_workflow_id: Optional[int] = None
    source_version_number: Optional[int] = None
    source_version_checksum: Optional[str] = None
    graph_checksum: Optional[str] = None
    workflow: WorkflowMeta
    nodes: List[NodeIn] = Field(default_factory=list)
    edges: List[EdgeIn] = Field(default_factory=list)
    canvas_notes: List[CanvasNoteIn] = Field(default_factory=list)
    versions: List[WorkflowVersionExport] = Field(default_factory=list)
    mesh_handoff: Optional[WorkflowMeshHandoff] = None

    model_config = ConfigDict(extra="ignore")


WorkflowExport.model_rebuild()
