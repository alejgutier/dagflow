"""One private generated workflow per owner, pinned context plan and projection."""
from sqlalchemy import ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from ..database import Base


class SemanticGeneratedWorkflow(Base):
    __tablename__ = "semantic_generated_workflows"

    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    plan_id: Mapped[int] = mapped_column(ForeignKey("semantic_context_plans.id", ondelete="CASCADE"), primary_key=True)
    variant: Mapped[str] = mapped_column(String(12), primary_key=True)
    workflow_id: Mapped[int] = mapped_column(ForeignKey("workflows.id", ondelete="CASCADE"), unique=True)
    fingerprint: Mapped[str] = mapped_column(String(64))
