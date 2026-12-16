"""Private R2 endpoints. No R1 grant, path, submitted recipe or metric is trusted."""
from fastapi import APIRouter, Depends, File, HTTPException, Path, Request, Response, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import get_db
from ..models.mimic import MimicStudioPlan
from ..models.user import User
from ..services import mimic_automation as automation, mimic_files, mimic_studio as studio
from ..services.development_nodes import require_development_admin
from .mimic import Approval, _review


router = APIRouter(prefix="/api/development-nodes/mimic/v2", tags=["development-nodes"])


def _owner(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    require_development_admin(user, request)
    try:
        mimic_files.access(db, user.id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Página no disponible.") from None
    return user.id


@router.get("/sources")
def sources(db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return mimic_files.sources(db, owner)


@router.post("/files", status_code=201)
def upload(files: list[UploadFile] = File(...), db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return mimic_files.upload(db, owner, files)


@router.delete("/files/{token}", status_code=204)
def remove(token: str, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        if not mimic_files.remove(db, owner, token):
            raise HTTPException(status_code=404, detail="Archivo privado no disponible.")
    return Response(status_code=204)


@router.get("/memory")
def memory(db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return studio.memory(db, owner)


@router.delete("/memory", status_code=204)
def forget(db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        studio.memory(db, owner, clear=True)
    return Response(status_code=204)


@router.get("/example")
def example(owner=Depends(_owner)):
    with _review():
        return studio.example()


@router.post("/benchmark")
def benchmark(owner=Depends(_owner)):
    from ..services.mimic_benchmark import benchmark as measure
    with _review():
        return measure()


@router.post("/learn")
def learn(payload: studio.Learn, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return studio.learn(db, owner, payload)


@router.post("/validate")
def validate(payload: studio.Validate, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return studio.validate(db, owner, payload)


@router.post("/plans", status_code=201)
def pin(payload: studio.Pin, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return studio.pin(db, owner, payload)


@router.get("/plans")
def plans(db: Session = Depends(get_db), owner=Depends(_owner)):
    p = MimicStudioPlan
    rows = db.execute(select(p.id, p.name, p.version).where(p.owner_id == owner).order_by(p.id.desc()).limit(100))
    return [dict(row) for row in rows.mappings()]


@router.get("/plans/{plan_id}")
def detail(plan_id: int = Path(ge=1, le=2**63-1), db: Session = Depends(get_db), owner=Depends(_owner)):
    row = db.scalar(select(MimicStudioPlan).where(MimicStudioPlan.owner_id == owner, MimicStudioPlan.id == plan_id))
    if not row:
        raise HTTPException(status_code=404, detail="Receta no disponible.")
    return studio.public_plan(row)


@router.get("/plans/{plan_id}/workflow")
def propose(plan_id: int, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return automation.review(db, owner, plan_id)[0]


@router.post("/plans/{plan_id}/workflow")
def create(plan_id: int, payload: Approval, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return automation.create(db, owner, plan_id, payload.fingerprint)


@router.post("/plans/{plan_id}/audit")
def audit(plan_id: int, payload: studio.Audit, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _review():
        return studio.audit(db, owner, plan_id, payload)


@router.get("/example/deep")
def chain_example(owner=Depends(_owner)):
    from ..services.mimic_deep import example as simulate
    with _review():
        return simulate()


@router.get("/scale/sources")
def scale_sources(db: Session = Depends(get_db), owner=Depends(_owner)):
    from ..services.mimic_scale import publications
    with _review():
        return publications(db, owner)


@router.post("/plans/{plan_id}/scale")
def scale_audit(plan_id: int, payload: studio.Pair, db: Session = Depends(get_db), owner=Depends(_owner)):
    from ..services.mimic_scale import audit as measure
    with _review():
        return measure(db, owner, plan_id, payload)
