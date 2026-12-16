"""All Semantic 6 operations require an exact grant, including examples and metadata."""
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import get_db
from ..models.development_node import SemanticContextDictionary, SemanticContextPlan, SemanticContextVocabulary
from ..models.user import User
from ..services import semantic_learning as learning
from ..services import semantic_workflow as generation
from ..services.development_nodes import SEMANTIC_CONTEXT_REVISION
from ..services.local_resource_policy import assert_server_local_resource_allowed
from ..services.semantic_catalog import update_dictionary
from ..services.semantic_context import ContextBrief, check_access, discover_context, pin_context, preview_context
from ..services.semantic_enterprise import EnterprisePlan, PinEnterprise, public_enterprise, review
from ..services.semantic_external import CatalogImport, activate_external, inspect_columns, prepare_external
from ..services.semantic_validation import ValidationSuite, synthetic_suite, validate_local
from ..services.semantic_graph import KnowledgeDictionaryPatch
from ..services.semantic_impala import list_connections
from ..services.semantic_vocabulary import vocabulary
from .development_nodes import _dataset_errors, _require_semantic

router = APIRouter(prefix="/api/development-nodes/semantic/context", tags=["development-nodes"])


def _owner(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _require_semantic(user, request, db, SEMANTIC_CONTEXT_REVISION)
    return user.id


def _local(request: Request, owner: int = Depends(_owner), user: User = Depends(get_current_user)):
    assert_server_local_resource_allowed(user, request, action="consultar metadatos de Impala")
    return owner


def _lock_access(db, owner):
    # The same lock serializes console revocations. Pinning and generation do
    # this in their services, after the experiment or just before graph creation.
    db.execute(update(User).where(User.id == owner).values(id=User.id))
    check_access(db, owner)


@router.get("/example")
def example(horizon_days: int = Query(30), owner=Depends(_owner)):
    from ..services.semantic_enterprise_example import example_enterprise

    with _dataset_errors():
        return example_enterprise(horizon_days)


@router.get("/connections")
def connections(db: Session = Depends(get_db), owner=Depends(_local)):
    return list_connections(db, owner)


@router.post("/discover")
def discover(payload: ContextBrief, request: Request, db: Session = Depends(get_db),
             owner=Depends(_owner), user: User = Depends(get_current_user)):
    if payload.impala:
        assert_server_local_resource_allowed(user, request, action="consultar metadatos de Impala")
    with _dataset_errors():
        return discover_context(db, owner, payload)


@router.patch("/dictionary")
def describe(payload: KnowledgeDictionaryPatch, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _dataset_errors():
        _lock_access(db, owner)
        return update_dictionary(db, owner, payload, model=SemanticContextDictionary)


@router.post("/preview")
def preview(payload: EnterprisePlan, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _dataset_errors():
        data, fingerprint = preview_context(db, owner, payload)
        return {**review(data), "fingerprint": fingerprint}


@router.post("/plans", status_code=201)
def pin(payload: PinEnterprise, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _dataset_errors():
        return pin_context(db, owner, payload)


@router.get("/plans")
def plans(db: Session = Depends(get_db), owner=Depends(_owner)):
    rows = db.scalars(select(SemanticContextPlan).where(SemanticContextPlan.owner_id == owner)
                      .order_by(SemanticContextPlan.id.desc()).limit(50))
    return [{"id": r.id, "name": r.definition["plan"]["name"], "version": r.version} for r in rows]


@router.get("/plans/{plan_id}")
def detail(plan_id: int, db: Session = Depends(get_db), owner=Depends(_owner)):
    row = db.get(SemanticContextPlan, plan_id)
    if not row or row.owner_id != owner:
        raise HTTPException(status_code=404, detail="Plan no disponible.")
    return public_enterprise(row)


@router.get("/catalog")
def manifest(db: Session = Depends(get_db), owner=Depends(_owner)):
    version, entries = vocabulary(db, owner, model=SemanticContextVocabulary)
    return {"version": version, "entries": [{k: v for k, v in t.items() if k != "bound"} for t in entries]}


@router.post("/catalog/preview")
def inspect_manifest(payload: CatalogImport, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _dataset_errors():
        return prepare_external(db, owner, payload)[0]


@router.put("/catalog")
def save_manifest(payload: CatalogImport, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _dataset_errors():
        _lock_access(db, owner)
        return activate_external(db, owner, payload)


@router.post("/catalog/columns")
def read_columns(payload: CatalogImport, owner=Depends(_owner)):
    with _dataset_errors():
        return inspect_columns(payload)


@router.get("/plans/{plan_id}/feedback")
def decisions(plan_id: int, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _dataset_errors():
        return learning.plan_feedback(db, owner, plan_id)


@router.put("/feedback")
def feedback(payload: learning.Feedback, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _dataset_errors():
        _lock_access(db, owner)
        return learning.set_feedback(db, owner, payload)


@router.get("/plans/{plan_id}/workflow")
def workflow(plan_id: int, variant: str = "full", db: Session = Depends(get_db), owner=Depends(_owner)):
    with _dataset_errors():
        return generation.preview_workflow(db, owner, plan_id, variant)


@router.post("/plans/{plan_id}/workflow")
def generate(plan_id: int, payload: generation.GenerateWorkflow, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _dataset_errors():
        return generation.create_workflow(db, owner, plan_id, payload)


@router.post("/validation")
def validate(payload: ValidationSuite, db: Session = Depends(get_db), owner=Depends(_owner)):
    with _dataset_errors():
        return validate_local(db, owner, payload)


@router.get("/validation/example")
def sample_validation(owner=Depends(_owner)):
    with _dataset_errors():
        return synthetic_suite()
