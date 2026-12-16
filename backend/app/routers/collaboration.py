from __future__ import annotations

import asyncio
import json
from typing import AsyncGenerator

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.orm import Session
from sse_starlette.sse import EventSourceResponse

from ..auth import authenticate_request, get_current_user
from ..config import settings
from ..crud import workflows as crud_workflows
from ..database import SessionLocal, get_db
from ..engine.collaboration import GraphEvent, collaboration_graphs, collaboration_presence
from ..models.user import User
from ..services.development_access import unlocked
from ..schemas.collaboration import (
    GraphBroadcast,
    GraphBroadcastEvent,
    PresenceHeartbeat,
    PresenceState,
    PresenceUser,
)

router = APIRouter(prefix="/api/workflows/{workflow_id}/presence", tags=["collaboration"])


def _presence_user(entry) -> PresenceUser:
    return PresenceUser(
        session_id=entry.session_id,
        user_id=entry.user_id,
        email=entry.email,
        full_name=entry.full_name,
        mode=entry.mode,
        last_seen=entry.last_seen,
    )


@router.get("", response_model=PresenceState)
def list_presence(
    workflow_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = crud_workflows.get_workflow(
        db,
        workflow_id,
        owner_id=user.id,
        min_permission="view",
    )
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    users = [_presence_user(entry) for entry in collaboration_presence.list(workflow_id)]
    current = next((entry for entry in users if entry.user_id == user.id), None)
    return PresenceState(
        current_mode=current.mode if current else "viewing",
        users=users,
    )


@router.post("/heartbeat", response_model=PresenceState)
def heartbeat(
    workflow_id: int,
    payload: PresenceHeartbeat,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = crud_workflows.get_workflow(
        db,
        workflow_id,
        owner_id=user.id,
        min_permission="view",
    )
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")

    entry = collaboration_presence.heartbeat(
        workflow_id=workflow_id,
        session_id=payload.session_id,
        user_id=user.id,
        email=user.email,
        full_name=user.full_name,
        requested_mode=payload.mode,
        can_edit=bool(workflow.can_edit),
    )
    users = [_presence_user(item) for item in collaboration_presence.list(workflow_id)]
    return PresenceState(current_mode=entry.mode, users=users)


def _graph_event_payload(event: GraphEvent) -> dict:
    return GraphBroadcastEvent(
        session_id=event.session_id,
        user_id=event.user_id,
        email=event.email,
        full_name=event.full_name,
        nodes=event.nodes,
        edges=event.edges,
        canvas_notes=event.canvas_notes,
        timestamp=event.timestamp,
    ).model_dump(mode="json")


@router.post("/graph", status_code=status.HTTP_202_ACCEPTED)
def broadcast_graph(
    workflow_id: int,
    payload: GraphBroadcast,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = crud_workflows.get_workflow(
        db,
        workflow_id,
        owner_id=user.id,
        min_permission="edit",
    )
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    collaboration_graphs.publish(
        GraphEvent(
            workflow_id=workflow_id,
            session_id=payload.session_id,
            user_id=user.id,
            email=user.email,
            full_name=user.full_name,
            nodes=[node.model_dump(mode="json") for node in payload.nodes],
            edges=[edge.model_dump(mode="json") for edge in payload.edges],
            canvas_notes=[note.model_dump(mode="json") for note in payload.canvas_notes],
        )
    )
    return {"ok": True}


async def _graph_stream_generator(
    request: Request,
    workflow_id: int,
    development_user: User | None = None,
) -> AsyncGenerator[dict, None]:
    queue = collaboration_graphs.subscribe(workflow_id)
    try:
        while True:
            if await request.is_disconnected():
                return
            try:
                event = await asyncio.wait_for(queue.get(), timeout=15)
            except asyncio.TimeoutError:
                yield {"event": "ping", "data": "{}"}
                continue
            if development_user is not None and not unlocked(development_user, request):
                return
            yield {"event": "graph", "data": json.dumps(_graph_event_payload(event))}
    finally:
        collaboration_graphs.unsubscribe(workflow_id, queue)


@router.get("/graph-stream")
async def stream_graph(
    workflow_id: int,
    request: Request,
    token: str | None = Query(default=None, description="Legacy JWT query token."),
):
    db = SessionLocal()
    try:
        user = authenticate_request(request, db, token)
        workflow = crud_workflows.get_workflow(
            db,
            workflow_id,
            owner_id=user.id,
            min_permission="view",
        )
        if not workflow:
            raise HTTPException(status_code=404, detail="Workflow not found")
        development_user = user if workflow.development_mode and settings.desktop_development_password_gate else None
    finally:
        db.close()
    return EventSourceResponse(_graph_stream_generator(request, workflow_id, development_user), ping=15)


@router.delete("/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
def leave(
    workflow_id: int,
    session_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    workflow = crud_workflows.get_workflow(
        db,
        workflow_id,
        owner_id=user.id,
        min_permission="view",
    )
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    collaboration_presence.leave(workflow_id, session_id)
    return None
