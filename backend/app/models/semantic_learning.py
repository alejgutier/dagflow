"""Private feedback for Semantic 6. No source rows, labels or questions."""
from sqlalchemy import CheckConstraint, ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from ..database import Base


class SemanticDecision(Base):
    """One reversible decision per owner, evidence cohort and feature definition."""
    __tablename__ = "semantic_decisions"
    __table_args__ = (CheckConstraint("decision IN ('useful', 'discard')"),)

    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    study_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    feature_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    decision: Mapped[str] = mapped_column(String(8), nullable=False)
