"""Recipes and generated flows belong to the development account that approved them."""
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, JSON, LargeBinary, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..database import Base


class MimicPlan(Base):
    __tablename__ = "mimic_plans"
    __table_args__ = (UniqueConstraint("owner_id", "name", "version"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(160))
    version: Mapped[int] = mapped_column(Integer)
    definition: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class MimicWorkflow(Base):
    __tablename__ = "mimic_workflows"

    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    plan_id: Mapped[int] = mapped_column(ForeignKey("mimic_plans.id", ondelete="CASCADE"), primary_key=True)
    workflow_id: Mapped[int] = mapped_column(ForeignKey("workflows.id", ondelete="CASCADE"), unique=True)
    fingerprint: Mapped[str] = mapped_column(String(64))


class MimicStudioPlan(Base):
    __tablename__ = "mimic_studio_plans"
    __table_args__ = (UniqueConstraint("owner_id", "name", "version"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(160))
    version: Mapped[int] = mapped_column(Integer)
    definition: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class MimicStudioWorkflow(Base):
    __tablename__ = "mimic_studio_workflows"

    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    plan_id: Mapped[int] = mapped_column(ForeignKey("mimic_studio_plans.id", ondelete="CASCADE"), primary_key=True)
    workflow_id: Mapped[int] = mapped_column(ForeignKey("workflows.id", ondelete="CASCADE"), unique=True)
    fingerprint: Mapped[str] = mapped_column(String(64))
    roles: Mapped[list] = mapped_column(JSON)


class MimicFile(Base):
    """Private converted uploads. Never placed in a workspace or the public ETL picker."""
    __tablename__ = "mimic_files"

    token: Mapped[str] = mapped_column(String(32), primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(160))
    columns: Mapped[dict] = mapped_column(JSON)
    rows: Mapped[int] = mapped_column(Integer)
    size: Mapped[int] = mapped_column(Integer)
    digest: Mapped[str] = mapped_column(String(64))
    parquet: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class MimicPreference(Base):
    """One opt-in decision per recipe version. No text, paths, example cells or names."""
    __tablename__ = "mimic_preferences"

    plan_id: Mapped[int] = mapped_column(ForeignKey("mimic_studio_plans.id", ondelete="CASCADE"), primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    context: Mapped[str] = mapped_column(String(64))
    choice: Mapped[str] = mapped_column(String(64))


class MimicPatternVote(Base):
    """Private, revocable structural votes. Existing plans and preferences stay unchanged."""
    __tablename__ = "mimic_pattern_votes"

    plan_id: Mapped[int] = mapped_column(ForeignKey("mimic_studio_plans.id", ondelete="CASCADE"), primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    shape: Mapped[str] = mapped_column(String(64), index=True)
    accepted: Mapped[str] = mapped_column(String(64))
    template: Mapped[list] = mapped_column(JSON, default=list)
    rejected: Mapped[str] = mapped_column(String(64), nullable=True)
    rejected_choice: Mapped[str] = mapped_column(String(64), nullable=True)
