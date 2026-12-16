from __future__ import annotations

from datetime import date, datetime
from typing import Any, Literal, Optional
from typing_extensions import Annotated
from zoneinfo import ZoneInfo

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

from ..config import settings
from ..models.schedule import ScheduleFrequency
from ..schedule_timing import validate_schedule_cron, validate_schedule_time
from .execution import ExecutionRead


def _schedule_wall_clock(value: datetime | None) -> datetime | None:
    if value is not None and value.tzinfo is not None:
        return value.astimezone(ZoneInfo(settings.timezone)).replace(tzinfo=None)
    return value


ScheduleTime = Annotated[Optional[str], AfterValidator(validate_schedule_time)]
ScheduleCron = Annotated[Optional[str], AfterValidator(validate_schedule_cron)]
ScheduleDateTime = Annotated[Optional[datetime], AfterValidator(_schedule_wall_clock)]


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
    run_at_time: ScheduleTime = "00:00"
    cron_expression: ScheduleCron = None
    run_once_at: ScheduleDateTime = None


class ScheduleUpdate(BaseModel):
    name: Optional[str] = None
    frequency: Optional[ScheduleFrequency] = None
    run_at_time: ScheduleTime = None
    day_of_week: Optional[int] = None
    day_of_month: Optional[int] = None
    cron_expression: ScheduleCron = None
    run_once_at: ScheduleDateTime = None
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

class ScheduleRunAttempt(BaseModel):
    execution_id: int
    status: str
    trigger: str
    logical_date: Optional[datetime] = None
    started_at: Optional[datetime] = None
    message: Optional[str] = None


class ScheduleOccurrenceIssueRead(BaseModel):
    code: str
    message: str
    trigger: str


class ScheduleOccurrenceRead(BaseModel):
    logical_date: datetime
    planned_at: Optional[datetime] = None
    status: str
    executions: list[ScheduleRunAttempt] = Field(default_factory=list)
    issues: list[ScheduleOccurrenceIssueRead] = Field(default_factory=list)
    can_retry: bool = False


class ScheduleDayRead(BaseModel):
    day: date
    timezone: str
    schedule_active: bool
    execution_mode: str
    occurrences: list[ScheduleOccurrenceRead]


class ScheduleOccurrenceRetryRequest(BaseModel):
    logical_date: datetime
    expected_latest_execution_id: Optional[int] = Field(default=None, gt=0)
