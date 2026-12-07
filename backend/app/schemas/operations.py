from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field


PreflightStatus = Literal["ok", "warning", "error"]


class WorkflowPreflightItem(BaseModel):
    key: str
    category: str
    status: PreflightStatus
    label: str
    message: str
    node_key: str | None = None
    action: str | None = None


class WorkflowPreflightRead(BaseModel):
    workflow_id: int
    can_run: bool
    checked_at: datetime
    errors: int
    warnings: int
    ok: int = 0
    risk_level: Literal["low", "medium", "high"] = "low"
    summary: dict[str, Any] = Field(default_factory=dict)
    last_success_at: datetime | None = None
    last_success_duration_seconds: float | None = None
    last_execution_status: str | None = None
    items: list[WorkflowPreflightItem] = Field(default_factory=list)


class DiagnosticCheck(BaseModel):
    key: str
    status: PreflightStatus
    label: str
    message: str
    detail: dict[str, Any] = Field(default_factory=dict)


class SystemDiagnosticsRead(BaseModel):
    app: str
    version: str
    environment: str
    platform: str
    timezone: str
    checked_at: datetime
    checks: list[DiagnosticCheck] = Field(default_factory=list)


class SystemInfoRead(BaseModel):
    app: str
    version: str
    environment: str
    database: str
    platform: str
    timezone: str
    enterprise_mode: bool = False
    enterprise_profile: str = "Local controlado"
    shell_commands_enabled: bool = False
    shell_interpreters_enabled: bool = False
    shell_allowed_commands: list[str] = Field(default_factory=list)
    shell_max_steps: int = 0


class BackupImportResult(BaseModel):
    projects_created: int = 0
    projects_reused: int = 0
    connections_created: int = 0
    connections_reused: int = 0
    workflows_created: int = 0
    schedules_created: int = 0
    workflow_triggers_created: int = 0
    variables_created: int = 0
    variables_updated: int = 0
    variables_skipped: int = 0
    pools_created: int = 0
    pools_updated: int = 0
    queues_created: int = 0
    queues_updated: int = 0
    user_settings_updated: int = 0
    restore_plan: dict[str, Any] = Field(default_factory=dict)
    warnings: list[str] = Field(default_factory=list)


class BackupInspectionRead(BaseModel):
    kind: str
    format_version: str
    dagflow_version: str = ""
    created_at: datetime | None = None
    created_by: dict[str, Any] = Field(default_factory=dict)
    counts: dict[str, int] = Field(default_factory=dict)
    safety: dict[str, Any] = Field(default_factory=dict)
    actions: list[dict[str, Any]] = Field(default_factory=list)
    restore_plan: dict[str, Any] = Field(default_factory=dict)
    can_restore: bool = False
    schedules_restore_paused: bool = True


class BackupAzureRequest(BaseModel):
    repo_url: str = Field(min_length=1, max_length=2048)
    branch: str = Field(default="master", min_length=1, max_length=255)
    azure_pat: str | None = Field(default=None, max_length=4096)
    commit_message: str | None = Field(default=None, max_length=500)
