from __future__ import annotations

from datetime import datetime
from typing import Any, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

from ..models.schedule import ScheduleFrequency
from .execution import ExecutionRead


class ScheduleBase(BaseModel):
    name: Optional[str] = Field(default=None, max_length=255)
    frequency: ScheduleFrequency
    run_at_time: Optional[str] = "00:00"
    day_of_week: Optional[int] = Field(default=None, ge=0, le=6)
    day_of_month: Optional[int] = Field(default=None, ge=1, le=31)
    cron_expression: Optional[str] = None
    run_once_at: Optional[datetime] = None
    is_active: bool = True
    catchup_enabled: bool = False
    catchup_window_days: int = Field(default=7, ge=1, le=365)
    catchup_max_runs: int = Field(default=25, ge=1, le=200)
    catchup_anchor_at: Optional[datetime] = None
    execution_mode: str = "local"
    condition_type: Optional[str] = None
    condition_config: Optional[dict[str, Any]] = None


class ScheduleCreate(ScheduleBase):
    workflow_id: int


class ScheduleUpdate(BaseModel):
    name: Optional[str] = None
    frequency: Optional[ScheduleFrequency] = None
    run_at_time: Optional[str] = None
    day_of_week: Optional[int] = None
    day_of_month: Optional[int] = None
    cron_expression: Optional[str] = None
    run_once_at: Optional[datetime] = None
    is_active: Optional[bool] = None
    catchup_enabled: Optional[bool] = None
    catchup_window_days: Optional[int] = Field(default=None, ge=1, le=365)
    catchup_max_runs: Optional[int] = Field(default=None, ge=1, le=200)
    execution_mode: Optional[str] = None
    condition_type: Optional[str] = None
    condition_config: Optional[dict[str, Any]] = None


class ScheduleRead(ScheduleBase):
    id: int
    workflow_id: int
    workflow_version_id: Optional[int] = None
    last_run_at: Optional[datetime] = None
    next_run_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class ScheduleCalendarEvent(BaseModel):
    id: str
    kind: Literal["planned", "execution"]
    title: str
    workflow_id: int
    workflow_name: str
    starts_at: datetime
    schedule_id: Optional[int] = None
    schedule_name: Optional[str] = None
    execution_id: Optional[int] = None
    status: Optional[str] = None
    trigger: Optional[str] = None


class ScheduleBackfillRequest(BaseModel):
    start: datetime
    end: datetime
    skip_existing: bool = True
    max_runs: int = Field(default=25, ge=1, le=200)


class ScheduleBackfillResponse(BaseModel):
    schedule_id: int
    workflow_id: int
    requested_count: int
    created_count: int
    skipped_count: int
    executions: list[ExecutionRead] = Field(default_factory=list)
