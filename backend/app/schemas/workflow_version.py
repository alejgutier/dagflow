from __future__ import annotations

from datetime import datetime
from typing import Any, Optional

from pydantic import BaseModel, ConfigDict


class WorkflowVersionRead(BaseModel):
    id: int
    workflow_id: int
    version_number: int
    saved_by: Optional[int] = None
    saved_at: datetime
    comment: Optional[str] = None
    source: str
    checksum: str

    model_config = ConfigDict(from_attributes=True)


class WorkflowVersionSnapshotRead(WorkflowVersionRead):
    graph_snapshot: dict[str, Any]


class WorkflowVersionRestoreRequest(BaseModel):
    comment: Optional[str] = None
