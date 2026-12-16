"""Only the development administrator with the specific Mimic grant can use these routes."""
from contextlib import contextmanager

from fastapi import APIRouter, Depends, HTTPException, Path, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import get_db
from ..models.mimic import MimicPlan
from ..models.user import User
from ..services import mimic, mimic_workflow
from ..services.development_nodes import MIMIC_REVISION, active_development_nodes, require_development_admin
from ..services.mimic_sources import list_sources


router = APIRouter(prefix="/api/development-nodes/mimic", tags=["development-nodes"])


class Approval(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")


def _owner(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    require_development_admin(user, request)
    if MIMIC_REVISION not in active_development_nodes(db, user.id).get("mimic", ()):
        raise HTTPException(status_code=404, detail="La revisión de Mimic no está habilitada para esta cuenta.")
    return user.id


@contextmanager
def _review():
    import polars as pl
    from pyarrow import ArrowException

    try:
        yield
    except (OSError, ArrowException, pl.exceptions.PolarsError) as exc:
        raise HTTPException(status_code=422, detail="Revisa los tipos y la disponibilidad de las tablas.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/example")
def example(owner=Depends(_owner)):
    with _review():
        return mimic.example()


@router.get("/sources")
def sources(db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return list_sources(db, owner)


@router.post("/learn")
def learn(payload: mimic.Learn, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return mimic.learn(db, owner, payload)


@router.post("/validate")
def validate(payload: mimic.Validate, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return mimic.validate(db, owner, payload)


@router.post("/plans", status_code=201)
def pin(payload: mimic.Pin, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return mimic.pin(db, owner, payload)


@router.get("/plans")
def plans(db: Session = Depends(get_db), owner=Depends(_owner)):
    rows = db.execute(select(MimicPlan.id, MimicPlan.name, MimicPlan.version)
                      .where(MimicPlan.owner_id == owner).order_by(MimicPlan.id.desc()).limit(100))
    return [dict(r) for r in rows.mappings()]


@router.get("/plans/{plan_id}")
def detail(plan_id: int = Path(ge=1, le=2**63 - 1), db: Session = Depends(get_db), owner=Depends(_owner)):
    row = db.scalar(select(MimicPlan).where(MimicPlan.owner_id == owner, MimicPlan.id == plan_id))
    if row is None:
        raise HTTPException(status_code=404, detail="Receta no disponible.")
    return mimic.public_plan(row)


@router.get("/plans/{plan_id}/workflow")
def preview_workflow(plan_id: int, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return mimic_workflow.preview_workflow(db, owner, plan_id)


@router.post("/plans/{plan_id}/workflow")
def create_workflow(plan_id: int, payload: Approval, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return mimic_workflow.create_workflow(db, owner, plan_id, payload.fingerprint)
