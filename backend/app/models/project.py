"""Project model.

A "project" represents a Python codebase that Dagflow knows how to run.
It can be sourced from a local folder or cloned from an Azure DevOps repository.
"""
from __future__ import annotations

import enum
from datetime import datetime
from typing import Optional

from sqlalchemy import String, Text, Enum, DateTime, Boolean, ForeignKey, Integer, LargeBinary, false
from sqlalchemy.orm import Mapped, mapped_column

from ..database import Base


class ProjectSource(str, enum.Enum):
    LOCAL = "local"
    AZURE_DEVOPS = "azure_devops"


class Project(Base):
    """A Python project that can be referenced from workflow nodes."""

    __tablename__ = "projects"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    owner_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True
    )
    name: Mapped[str] = mapped_column(String(255), index=True, nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    source: Mapped[ProjectSource] = mapped_column(
        Enum(ProjectSource), nullable=False, default=ProjectSource.LOCAL
    )

    # Local source: absolute path on disk
    local_path: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Azure DevOps source
    repo_url: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    repo_branch: Mapped[Optional[str]] = mapped_column(String(255), nullable=True, default="master")
    # Per-project PAT, falls back to global setting if empty
    azure_pat: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    preserve_local_source: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false(), nullable=False)

    # Execution defaults
    # The "package name" or entry-point (e.g. "my_package" -> python -m my_package)
    entry_point: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    # If true, runs as `python -m <entry_point>`. If false, runs `<entry_point>` directly.
    run_as_module: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # Custom python interpreter (otherwise the global default is used)
    python_executable: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    # Optional virtual environment directory. Relative paths are resolved from the project root.
    venv_path: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    # Default kwargs (string), e.g. "-y 2026 -m 5 -d 4"
    default_args: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # Legacy toggle kept for compatibility with older clients.
    install_requirements: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # always | first_run | missing_only
    install_requirements_policy: Mapped[str] = mapped_column(String(32), default="missing_only", nullable=False)
    upgrade_requirements: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )


class ProjectReplaceHistory(Base):
    """Snapshot of the last replacement performed in a project."""

    __tablename__ = "project_replace_history"

    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True)
    token: Mapped[str] = mapped_column(String(32), nullable=False)
    root: Mapped[str] = mapped_column(Text, nullable=False)
    file_count: Mapped[int] = mapped_column(Integer, nullable=False)
    snapshot: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
