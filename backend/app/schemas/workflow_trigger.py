from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict

from ..models.workflow_trigger import WorkflowTriggerStatus


class WorkflowTriggerCreate(BaseModel):
    source_workflow_id: int
    target_workflow_id: int
    on_status: WorkflowTriggerStatus
    is_active: bool = True


class WorkflowTriggerRead(WorkflowTriggerCreate):
    id: int
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)
