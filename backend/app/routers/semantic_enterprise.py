"""All Semantic 5 operations require an exact grant, including examples and metadata."""
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import get_db
from ..models.development_node import SemanticEnterpriseDictionary, SemanticEnterprisePlan
from ..models.user import User
from ..services import semantic_memory as memory
from ..services import semantic_monitor as monitor
from ..services.development_nodes import SEMANTIC_ENTERPRISE_REVISION
from ..services.local_resource_policy import assert_server_local_resource_allowed
from ..services.semantic_catalog import update_dictionary
from ..services.semantic_enterprise import (EnterprisePlan, PinEnterprise, discover_enterprise, pin_enterprise,
                                            preview_enterprise, public_enterprise, review)
from ..services.semantic_graph import KnowledgeBrief, KnowledgeDictionaryPatch
from ..services.semantic_impala import list_connections
from ..services.semantic_vocabulary import ManifestInput, activate_manifest, prepare_manifest, vocabulary
from .development_nodes import _dataset_errors, _require_semantic

router = APIRouter(prefix="/api/development-nodes/semantic/enterprise", tags=["development-nodes"])


def _owner(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _require_semantic(user, request, db, SEMANTIC_ENTERPRISE_REVISION)
    return user.id


def _local(request: Request, owner: int = Depends(_owner), user: User = Depends(get_current_user)):
    assert_server_local_resource_allowed(user, request, action="consultar metadatos de Impala")
    return owner


@router.get("/example")
def example(horizon_days: int = Query(30), owner=Depends(_owner)):
    from ..services.semantic_enterprise_example import example_enterprise

    with _dataset_errors():
        return example_enterprise(horizon_days)


@router.get("/connections")
def connections(db: Session = Depends(get_db), owner=Depends(_local)):
    return list_connections(db, owner)


@router.post("/discover")
def discover(payload: KnowledgeBrief, request: Request, db: Session = Depends(get_db),
             owner=Depends(_owner), user: User = Depends(get_current_user)):
    if payload.impala:
        assert_server_local_resource_allowed(user, request, action="consultar metadatos de Impala")
    with _dataset_errors():
        return discover_enterprise(db, owner, payload)


@router.patch("/dictionary")
def describe(payload: KnowledgeDictionaryPatch, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _dataset_errors():
        return update_dictionary(db, owner, payload, model=SemanticEnterpriseDictionary)


@router.post("/preview")
def preview(payload: EnterprisePlan, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _dataset_errors():
        data, fingerprint = preview_enterprise(db, owner, payload)
        return {**review(data), "fingerprint": fingerprint}


@router.post("/plans", status_code=201)
def pin(payload: PinEnterprise, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _dataset_errors():
        return pin_enterprise(db, owner, payload)


@router.get("/plans")
def plans(db: Session = Depends(get_db), owner=Depends(_owner)):
    rows = db.scalars(select(SemanticEnterprisePlan).where(SemanticEnterprisePlan.owner_id == owner)
                      .order_by(SemanticEnterprisePlan.id.desc()).limit(50))
    return [{"id": r.id, "name": r.definition["plan"]["name"], "version": r.version} for r in rows]


@router.get("/plans/{plan_id}")
def detail(plan_id: int, db: Session = Depends(get_db), owner=Depends(_owner)):
    row = db.get(SemanticEnterprisePlan, plan_id)
    if not row or row.owner_id != owner:
        raise HTTPException(status_code=404, detail="Plan no disponible.")
    return public_enterprise(row)


@router.get("/catalog")
def manifest(db: Session = Depends(get_db), owner=Depends(_owner)):
    version, entries = vocabulary(db, owner)
    return {"version": version, "entries": [{k: v for k, v in t.items() if k != "bound"} for t in entries]}


@router.post("/catalog/preview")
def inspect_manifest(payload: ManifestInput, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _dataset_errors():
        return prepare_manifest(db, owner, payload)[0]


@router.put("/catalog")
def save_manifest(payload: ManifestInput, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _dataset_errors():
        return activate_manifest(db, owner, payload)


@router.get("/memory")
def contributions(db: Session = Depends(get_db), owner=Depends(_owner)):
    return memory.contributions(db, owner)


@router.post("/memory", status_code=201)
def add_summary(payload: memory.Contribution, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _dataset_errors():
        return memory.import_summary(db, owner, payload)


@router.delete("/memory/{digest}")
def remove_summary(digest: str, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _dataset_errors():
        return memory.forget(db, owner, digest)


@router.get("/monitors")
def subscriptions(db: Session = Depends(get_db), owner=Depends(_local)):
    with _dataset_errors():
        return monitor.list_monitors(db, owner)


@router.post("/monitors", status_code=201)
def monitor_scope(payload: monitor.MonitorInput, db: Session = Depends(get_db), owner=Depends(_local)):
    with _dataset_errors():
        return monitor.create_monitor(db, owner, payload)


@router.patch("/monitors/{identifier}")
def change_monitor(identifier: int, payload: monitor.MonitorState, db: Session = Depends(get_db), owner=Depends(_local)):
    with _dataset_errors():
        return monitor.set_monitor(db, owner, identifier, payload.enabled)


@router.post("/monitors/{identifier}/refresh")
def check_now(identifier: int, db: Session = Depends(get_db), owner=Depends(_local)):
    with _dataset_errors():
        return monitor.refresh_monitor(db, owner, identifier)


@router.delete("/monitors/{identifier}")
def unsubscribe(identifier: int, db: Session = Depends(get_db), owner=Depends(_local)):
    with _dataset_errors():
        return monitor.delete_monitor(db, owner, identifier)
