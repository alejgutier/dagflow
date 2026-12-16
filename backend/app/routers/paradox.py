"""Private Paradox endpoints. The plan id alone never grants access."""
from fastapi import APIRouter, Depends, HTTPException, Path, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import get_db
from ..models.paradox import ParadoxPlan
from ..models.user import User
from ..services import paradox, paradox_workflow
from ..services.development_nodes import require_development_admin
from ..services.paradox_request import Choice, Experiment, Generate, Pin, Regression
from .mimic import _review

router = APIRouter(prefix="/api/development-nodes/paradox", tags=["development-nodes"])


def _owner(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    require_development_admin(user, request)
    try:
        paradox.access(db, user.id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Revisión no disponible.") from exc
    return user.id


def _plan(plan_id: int = Path(ge=1, le=2**63 - 1), db: Session = Depends(get_db), owner=Depends(_owner)):
    try:
        return paradox.plan(db, owner, plan_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Experimento no disponible.") from exc


@router.get("/example")
def example(owner=Depends(_owner)):
    with _review():
        return paradox.example()


@router.get("/sources")
def sources(db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return paradox.publications(db, owner)


@router.post("/compare")
def compare(payload: Experiment, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return paradox.compare(db, owner, payload)


@router.post("/stress")
def stress(payload: Choice, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return paradox.stress(db, owner, payload)


@router.post("/plans", status_code=201)
def pin(payload: Pin, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return paradox.pin(db, owner, payload)


@router.get("/plans")
def plans(db: Session = Depends(get_db), owner=Depends(_owner)):
    rows = db.execute(select(ParadoxPlan.id, ParadoxPlan.name, ParadoxPlan.version)
                      .where(ParadoxPlan.owner_id == owner).order_by(ParadoxPlan.id.desc()).limit(100))
    return [dict(r) for r in rows.mappings()]


@router.get("/plans/{plan_id}")
def detail(row=Depends(_plan), db: Session = Depends(get_db)):
    return {**paradox.public_plan(row), "workflow":paradox_workflow.existing(db, row)}


@router.post("/plans/{plan_id}/regression")
def regression(payload: Regression, row=Depends(_plan), db: Session = Depends(get_db)):
    with _review():
        return paradox.regression(db, row.owner_id, row.id, payload)


@router.get("/plans/{plan_id}/impact")
def impact(row=Depends(_plan), db: Session = Depends(get_db)):
    with _review():
        return paradox_workflow.impact(db, row)


@router.post("/plans/{plan_id}/workflow")
def create(payload: Generate, row=Depends(_plan), db: Session = Depends(get_db)):
    with _review():
        return paradox_workflow.create(db, row, payload)
