"""Nexo endpoints are available only to the designated, opted-in administrator."""
from fastapi import APIRouter, Depends, HTTPException, Path, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import get_db
from ..models.nexo import NexoPlan
from ..models.user import User
from ..services import nexo, nexo_graph, nexo_identity, nexo_workflow
from ..services.development_nodes import require_development_admin
from .mimic import _review

router = APIRouter(prefix="/api/development-nodes/nexo", tags=["development-nodes"], include_in_schema=False)


def _owner(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    require_development_admin(user, request)
    try:
        nexo.access(db, user.id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Revisión no disponible.") from exc
    return user.id


def _plan(plan_id: int = Path(ge=1, le=2**63 - 1), db: Session = Depends(get_db), owner=Depends(_owner)):
    try:
        return nexo.plan(db, owner, plan_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Integración no disponible.") from exc


@router.get("/sources")
def sources(db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return nexo_identity.descriptors(nexo.sources(db, owner), public=True)


@router.get("/example")
def example(owner=Depends(_owner)):
    with _review():
        return nexo.example()


@router.get("/identity/example")
def identity_example(owner=Depends(_owner)):
    with _review():
        return nexo_identity.example()


@router.post("/identity/review")
def review_identity(payload: nexo_identity.Review, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return nexo_identity.review(db, owner, payload)


@router.post("/identity/plans", status_code=201)
def pin_identity(payload: nexo_identity.Pin, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return nexo_identity.pin(db, owner, payload)


@router.post("/bridges")
def bridges(payload: nexo.Explore, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return nexo.bridges(db, owner, payload)


@router.post("/graph")
def graph(payload: nexo.Scope, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return nexo_graph.describe(db, owner, payload)


@router.post("/graph/check")
def inspect_path(payload: nexo.InspectPath, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return nexo_graph.check(db, owner, payload)


@router.post("/discover")
def discover(payload: nexo.Explore, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return nexo.discover(db, owner, payload)


@router.post("/repairs")
def repairs(payload: nexo.Choice, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return nexo.repairs(db, owner, payload)


@router.post("/review")
def review(payload: nexo.Review, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return nexo.review(db, owner, payload)


@router.post("/feedback")
def feedback(payload: nexo.Feedback, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return nexo.feedback(db, owner, payload)


@router.post("/plans", status_code=201)
def pin(payload: nexo.Pin, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return nexo.pin(db, owner, payload)


@router.get("/plans")
def plans(db: Session = Depends(get_db), owner=Depends(_owner)):
    rows = db.execute(select(NexoPlan.id, NexoPlan.name, NexoPlan.version)
                      .where(NexoPlan.owner_id == owner).order_by(NexoPlan.id.desc()).limit(100))
    return [dict(r) for r in rows.mappings()]


@router.get("/plans/{plan_id}")
def detail(row=Depends(_plan), db: Session = Depends(get_db)):
    with _review():
        return nexo.public_plan(db, row)


@router.post("/plans/{plan_id}/workflow")
def create(payload: nexo.Generate, row=Depends(_plan), db: Session = Depends(get_db)):
    with _review():
        return nexo_workflow.create(db, row, payload.fingerprint)


@router.post("/plans/{plan_id}/check")
def check(row=Depends(_plan), db: Session = Depends(get_db)):
    with _review():
        return nexo.check(db, row.owner_id, row.id)
