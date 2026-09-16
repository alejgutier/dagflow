from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class WorkflowRecoveryPolicy(BaseModel):
    """Validated, versioned policy for workflow-level exact recovery."""

    contract: Literal["dagflow.workflow_recovery_policy.v1"] = "dagflow.workflow_recovery_policy.v1"
    enabled: bool = False
    mode: Literal["exact_retry"] = "exact_retry"
    max_recovery_attempts: int = Field(default=3, ge=1, le=50)
    initial_delay_seconds: int = Field(default=60, ge=0, le=2592000)
    backoff_multiplier: float = Field(default=3.0, ge=1.0, le=10.0)
    max_delay_seconds: int = Field(default=900, ge=0, le=2592000)
    jitter_seconds: int = Field(default=30, ge=0, le=3600)
    max_recovery_window_seconds: int = Field(default=3600, ge=60, le=315360000)
    allow_unknown_nodes: bool = False
    retry_unknown_failures: bool = False
    # V1 deliberately exposes only the overlap behavior implemented by the
    # durable coordinator. Future policies must not be accepted and silently
    # treated as queueing.
    overlap_policy: Literal["queue_new_runs"] = "queue_new_runs"
    side_effect_policy: Literal["block_if_uncertain"] = "block_if_uncertain"

    @model_validator(mode="after")
    def validate_delays(self):
        if self.max_delay_seconds and self.initial_delay_seconds > self.max_delay_seconds:
            raise ValueError("initial_delay_seconds no puede superar max_delay_seconds")
        if self.initial_delay_seconds > self.max_recovery_window_seconds:
            raise ValueError("initial_delay_seconds no puede superar max_recovery_window_seconds")
        return self


class ExactRecoveryPlan(BaseModel):
    contract: Literal["dagflow.execution_recovery.v2"] = "dagflow.execution_recovery.v2"
    mode: Literal["exact_retry", "current_retry"] = "exact_retry"
    source_execution_id: int
    root_execution_id: int
    next_attempt: int
    failure_roots: list[str] = Field(default_factory=list)
    reuse_nodes: list[str] = Field(default_factory=list)
    rerun_nodes: list[str] = Field(default_factory=list)
    excluded_nodes: list[str] = Field(default_factory=list)
    blocked_nodes: list[str] = Field(default_factory=list)
    unknown_safety_nodes: list[str] = Field(default_factory=list)
    unknown_failure_nodes: list[str] = Field(default_factory=list)
    permanent_failure_nodes: list[str] = Field(default_factory=list)
    source_fingerprints: dict[str, str] = Field(default_factory=dict)
    current_fingerprints: dict[str, str] = Field(default_factory=dict)
    source_drift_nodes: list[str] = Field(default_factory=list)
    uses_current_changes: bool = False
    failure_categories: dict[str, str] = Field(default_factory=dict)
    python_project_recovery: dict[str, dict] = Field(default_factory=dict)
    warnings: list[str] = Field(default_factory=list)
    blocked_reasons: list[str] = Field(default_factory=list)
    can_recover: bool
    can_recover_automatically: bool
    requires_manual_confirmation: bool
    plan_token: str


class PythonOperationDecisionRead(BaseModel):
    operation_id: int
    operation_key: str
    effect: Literal["read", "write", "external", "unknown"]
    status: str
    recovery_action: Literal["preserve", "rerun", "block", "running"]
    reason_code: str
    reason: str
    resumable: bool
    attempt: int
    observed_execution_id: int
    reused_from_execution_id: int | None = None
    started_at: datetime | None = None
    finished_at: datetime | None = None
    duration_ms: int | None = None
    error_type: str | None = None


class PythonOperationMapRead(BaseModel):
    """Sanitized recovery projection of a Python Project's durable ledger."""

    contract: Literal["dagflow.python_operation.v1"]
    execution_id: int
    root_execution_id: int
    node_key: str
    strict_contract: bool
    assessment_status: Literal["protected", "review_required", "not_compatible"]
    assessment_message: str
    decision_digest: str = Field(min_length=64, max_length=64)
    catalog_complete: bool
    total: int
    preserved_operations: int
    rerun_operations: int
    blocked_operations: int
    running_operations: int
    offset: int
    limit: int
    operations: list[PythonOperationDecisionRead] = Field(default_factory=list)


class RecoveryCreateRequest(BaseModel):
    plan_token: str = Field(min_length=64, max_length=64)
    mode: Literal["exact_retry", "current_retry"] = "exact_retry"
    confirm_unknown_nodes: bool = False
    confirm_current_changes: bool = False


class ExecutionRecoveryRead(BaseModel):
    id: int
    workflow_id: int
    root_execution_id: int
    source_execution_id: int
    child_execution_id: int | None = None
    mode: str
    status: str
    attempt: int
    scheduled_at: datetime
    claimed_at: datetime | None = None
    started_at: datetime | None = None
    finished_at: datetime | None = None
    policy_snapshot: dict = Field(default_factory=dict)
    plan: dict = Field(default_factory=dict)
    plan_token: str
    error_message: str | None = None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class RecoveryCreateResponse(BaseModel):
    recovery: ExecutionRecoveryRead
    execution_id: int | None = None
