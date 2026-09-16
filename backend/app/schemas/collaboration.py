from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from .workflow import CanvasNoteIn, EdgeIn, NodeIn


PresenceMode = Literal["viewing", "editing"]


class PresenceHeartbeat(BaseModel):
    session_id: str = Field(..., min_length=8, max_length=128)
    mode: PresenceMode = "viewing"


class PresenceUser(BaseModel):
    session_id: str
    user_id: int
    email: str
    full_name: str | None = None
    mode: PresenceMode
    last_seen: datetime


class PresenceState(BaseModel):
    current_mode: PresenceMode
    users: list[PresenceUser]


class GraphBroadcast(BaseModel):
    session_id: str = Field(..., min_length=8, max_length=128)
    nodes: list[NodeIn]
    edges: list[EdgeIn]
    canvas_notes: list[CanvasNoteIn] = Field(default_factory=list)


class GraphBroadcastEvent(BaseModel):
    session_id: str
    user_id: int
    email: str
    full_name: str | None = None
    nodes: list[NodeIn]
    edges: list[EdgeIn]
    canvas_notes: list[CanvasNoteIn] = Field(default_factory=list)
    timestamp: datetime
