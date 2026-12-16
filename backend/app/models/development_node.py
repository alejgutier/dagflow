from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, JSON, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..database import Base


class DevelopmentPassword(Base):
    __tablename__ = "development_passwords"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)


class DevelopmentNodeGrant(Base):
    __tablename__ = "development_node_grants"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    node_type: Mapped[str] = mapped_column(String(64), primary_key=True)
    revision: Mapped[int] = mapped_column(Integer, primary_key=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class SemanticDefinition(Base):
    __tablename__ = "semantic_definitions"
    __table_args__ = (UniqueConstraint("owner_id", "concept_key", "version"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    concept_key: Mapped[str] = mapped_column(String(160), nullable=False)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    definition: Mapped[dict] = mapped_column(JSON, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class SemanticTrainingPlan(Base):
    __tablename__ = "semantic_training_plans"
    __table_args__ = (UniqueConstraint("owner_id", "name_key", "version"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    name_key: Mapped[str] = mapped_column(String(160), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    definition: Mapped[dict] = mapped_column(JSON, nullable=False)


class SemanticDatasetPlan(Base):
    """Separate revision 3 records so earlier clients cannot read incompatible plans."""
    __tablename__ = "semantic_dataset_plans"
    __table_args__ = (UniqueConstraint("owner_id", "name_key", "version"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name_key: Mapped[str] = mapped_column(String(160))
    version: Mapped[int] = mapped_column(Integer)
    definition: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class SemanticDictionary(Base):
    """Owner-curated descriptions for a producing node, reusable across runs."""
    __tablename__ = "semantic_dictionaries"

    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    workflow_id: Mapped[int] = mapped_column(ForeignKey("workflows.id", ondelete="CASCADE"), primary_key=True)
    node_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    columns: Mapped[dict] = mapped_column(JSON)


class SemanticKnowledgePlan(Base):
    """Separate revision 4 records so earlier clients cannot read incompatible plans."""
    __tablename__ = "semantic_knowledge_plans"
    __table_args__ = (UniqueConstraint("owner_id", "name_key", "version"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name_key: Mapped[str] = mapped_column(String(160))
    version: Mapped[int] = mapped_column(Integer)
    definition: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class SemanticKnowledgeDictionary(Base):
    """Revision 4 annotations are isolated from revision 3 contracts."""
    __tablename__ = "semantic_knowledge_dictionaries"

    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    workflow_id: Mapped[int] = mapped_column(ForeignKey("workflows.id", ondelete="CASCADE"), primary_key=True)
    node_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    columns: Mapped[dict] = mapped_column(JSON)


class SemanticEnterprisePlan(Base):
    """Separate revision 5 records so earlier clients cannot read incompatible plans."""
    __tablename__ = "semantic_enterprise_plans"
    __table_args__ = (UniqueConstraint("owner_id", "name_key", "version"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name_key: Mapped[str] = mapped_column(String(160))
    version: Mapped[int] = mapped_column(Integer)
    definition: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class SemanticEnterpriseDictionary(Base):
    """Revision 5 annotations are isolated from earlier contracts."""
    __tablename__ = "semantic_enterprise_dictionaries"

    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    workflow_id: Mapped[int] = mapped_column(ForeignKey("workflows.id", ondelete="CASCADE"), primary_key=True)
    node_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    columns: Mapped[dict] = mapped_column(JSON)


class SemanticVocabulary(Base):
    """Business metadata only. One current manifest per owner with optimistic updates."""
    __tablename__ = "semantic_vocabularies"
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    version: Mapped[int] = mapped_column(Integer)
    entries: Mapped[list] = mapped_column(JSON)


class SemanticContribution(Base):
    """Explicitly imported aggregate measurements. No reference to another workspace."""
    __tablename__ = "semantic_contributions"
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    digest: Mapped[str] = mapped_column(String(64), primary_key=True)
    summary: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class SemanticContextPlan(Base):
    """Separate revision 6 records so earlier clients cannot read incompatible plans."""
    __tablename__ = "semantic_context_plans"
    __table_args__ = (UniqueConstraint("owner_id", "name_key", "version"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name_key: Mapped[str] = mapped_column(String(160))
    version: Mapped[int] = mapped_column(Integer)
    definition: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class SemanticContextDictionary(Base):
    """Revision 6 annotations are isolated from earlier contracts."""
    __tablename__ = "semantic_context_dictionaries"

    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    workflow_id: Mapped[int] = mapped_column(ForeignKey("workflows.id", ondelete="CASCADE"), primary_key=True)
    node_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    columns: Mapped[dict] = mapped_column(JSON)


class SemanticContextVocabulary(Base):
    """Business metadata only. One current manifest per owner with optimistic updates."""
    __tablename__ = "semantic_context_vocabularies"
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    version: Mapped[int] = mapped_column(Integer)
    entries: Mapped[list] = mapped_column(JSON)
