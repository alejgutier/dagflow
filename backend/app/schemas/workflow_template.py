from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from .workflow import EdgeIn, NodeIn


TemplateCategory = Literal["automation", "etl", "monitoring", "starter"]


class WorkflowTemplateRead(BaseModel):
    id: str
    name: str
    description: str
    category: TemplateCategory
    requires_configuration: bool = False
    tags: list[str] = Field(default_factory=list)
    estimated_minutes: int | None = None
    onboarding_steps: list[str] = Field(default_factory=list)
    nodes: list[NodeIn] = Field(default_factory=list)
    edges: list[EdgeIn] = Field(default_factory=list)


class WorkflowTemplateCreateRequest(BaseModel):
    name: str | None = None
    is_active: bool = True
