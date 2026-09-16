"""Edge model - directed connection between two nodes inside a workflow."""
from __future__ import annotations

from typing import Optional

from sqlalchemy import String, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..database import Base


class Edge(Base):
    __tablename__ = "edges"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    workflow_id: Mapped[int] = mapped_column(
        ForeignKey("workflows.id", ondelete="CASCADE"), nullable=False, index=True
    )

    source_node_key: Mapped[str] = mapped_column(String(64), nullable=False)
    target_node_key: Mapped[str] = mapped_column(String(64), nullable=False)

    # Optional condition: "always" | "on_success" | "on_failure"
    # Default is on_success so failures stop the flow unless explicitly handled.
    condition: Mapped[str] = mapped_column(String(32), default="on_success", nullable=False)

    label: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)

    workflow: Mapped["Workflow"] = relationship(back_populates="edges")  # type: ignore[name-defined]
