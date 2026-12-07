"""Schemas for workflow export / import (portable JSON)."""
from __future__ import annotations

from datetime import datetime
from typing import Any, List, Optional

from pydantic import BaseModel, ConfigDict, Field, PrivateAttr, field_validator
from pathlib import PurePosixPath, PureWindowsPath

from .workflow import CanvasNoteIn, EdgeIn, NodeIn
from .project import ProjectBase

EXPORT_VERSION = "1.5"


class WorkflowExportOptions(BaseModel):
    project_exclusions: dict[int, list[str]] = Field(default_factory=dict)

    @field_validator("project_exclusions")
    @classmethod
    def validate_project_exclusions(cls, value: dict[int, list[str]]) -> dict[int, list[str]]:
        normalized = {}
        for project_id, paths in value.items():
            if project_id < 1 or len(paths) > 25_000:
                raise ValueError("Las exclusiones deben corresponder a un proyecto válido y hasta 25.000 rutas.")
            selected = set()
            for raw in paths:
                path = raw.replace("\\", "/").rstrip("/")
                parts = PurePosixPath(path)
                if (not path or parts.as_posix() == "." or parts.is_absolute() or PureWindowsPath(path).drive
                        or ".." in parts.parts or "\x00" in path or len(path) > 4096):
                    raise ValueError("Indica archivos o carpetas relativos al proyecto, sin '..' ni rutas absolutas.")
                selected.add(parts.as_posix())
            normalized[project_id] = sorted(selected)
        return normalized


class WorkflowProjectFile(BaseModel):
    path: str
    content: str
    sha256: str
    executable: bool = False


class WorkflowProjectExport(ProjectBase):
    """Project definition and optional base64 source files, without credentials."""
    alias: str
    source_id: Optional[int] = None
    files: list[WorkflowProjectFile] = Field(default_factory=list)
    azure_pat: None = None


class WorkflowMeta(BaseModel):
    name: str
    description: Optional[str] = None
    parameters: dict[str, Any] = Field(default_factory=dict)
    is_active: bool = True


class WorkflowPasswordSecret(BaseModel):
    alias: str = Field(pattern=r"^[A-Za-z0-9_.-]+$")
    name: Optional[str] = None
    required_by: list[str] = Field(default_factory=list)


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
    projects: list[WorkflowProjectExport] = Field(default_factory=list)
    python_password_secrets: list[WorkflowPasswordSecret] = Field(default_factory=list)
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

    _batch_file_contents: dict[str, bytes] = PrivateAttr(default_factory=dict)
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
    projects: list[WorkflowProjectExport] = Field(default_factory=list)
    python_password_secrets: list[WorkflowPasswordSecret] = Field(default_factory=list)
    secret_mappings: dict[str, Optional[int]] = Field(default_factory=dict)
    mesh_handoff: Optional[WorkflowMeshHandoff] = None

    model_config = ConfigDict(extra="ignore")


WorkflowExport.model_rebuild()
