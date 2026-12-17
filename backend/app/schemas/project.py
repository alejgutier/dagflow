from __future__ import annotations

from datetime import datetime
from typing import Optional
from urllib.parse import unquote, urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from ..models.project import ProjectSource


def infer_project_name(
    source: ProjectSource,
    local_path: Optional[str] = None,
    repo_url: Optional[str] = None,
) -> str:
    """Infer the visible project name from its canonical source."""
    raw_value = local_path if source == ProjectSource.LOCAL else repo_url
    normalized = (raw_value or "").strip().rstrip("/\\")
    if source == ProjectSource.AZURE_DEVOPS:
        normalized = urlsplit(normalized).path.rstrip("/")

    candidate = unquote(normalized.replace("\\", "/").rsplit("/", 1)[-1]).strip()
    if candidate.lower().endswith(".git"):
        candidate = candidate[:-4].strip()
    return candidate


class ProjectBase(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    source: ProjectSource = ProjectSource.LOCAL

    local_path: Optional[str] = None
    repo_url: Optional[str] = None
    repo_branch: Optional[str] = "master"
    azure_pat: Optional[str] = None
    preserve_local_source: bool = False

    entry_point: Optional[str] = None
    run_as_module: bool = True
    python_executable: Optional[str] = None
    venv_path: Optional[str] = None
    default_args: Optional[str] = None
    install_requirements: bool = True
    install_requirements_policy: str = "missing_only"
    upgrade_requirements: bool = False

    @field_validator("install_requirements_policy")
    @classmethod
    def validate_install_requirements_policy(cls, value: str) -> str:
        normalized = (value or "missing_only").strip().lower()
        if normalized not in {"always", "first_run", "missing_only"}:
            raise ValueError("install_requirements_policy must be always, first_run or missing_only")
        return normalized


class ProjectCreate(ProjectBase):
    name: str = Field(default="", max_length=255)

    @model_validator(mode="after")
    def infer_missing_name(self) -> "ProjectCreate":
        inferred_name = self.name.strip() or infer_project_name(
            self.source,
            self.local_path,
            self.repo_url,
        )
        if not inferred_name:
            origin = "local_path" if self.source == ProjectSource.LOCAL else "repo_url"
            raise ValueError(f"A project name could not be inferred from {origin}")
        if len(inferred_name) > 255:
            raise ValueError("The inferred project name must contain at most 255 characters")
        self.name = inferred_name
        return self


class ProjectUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    source: Optional[ProjectSource] = None
    local_path: Optional[str] = None
    repo_url: Optional[str] = None
    repo_branch: Optional[str] = None
    azure_pat: Optional[str] = None
    preserve_local_source: bool = False
    entry_point: Optional[str] = None
    run_as_module: Optional[bool] = None
    python_executable: Optional[str] = None
    venv_path: Optional[str] = None
    default_args: Optional[str] = None
    install_requirements: Optional[bool] = None
    install_requirements_policy: Optional[str] = None
    upgrade_requirements: Optional[bool] = None

    @field_validator("install_requirements_policy")
    @classmethod
    def validate_install_requirements_policy(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return value
        normalized = (value or "missing_only").strip().lower()
        if normalized not in {"always", "first_run", "missing_only"}:
            raise ValueError("install_requirements_policy must be always, first_run or missing_only")
        return normalized


class ProjectRead(ProjectBase):
    id: int
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)
