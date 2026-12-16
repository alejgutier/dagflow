from contextlib import contextmanager
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field, SecretStr
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import get_db
from ..models.development_node import (
    DevelopmentNodeGrant, SemanticDatasetPlan, SemanticDefinition, SemanticTrainingPlan,
    SemanticKnowledgeDictionary, SemanticKnowledgePlan,
)
from ..models.user import User
from ..models.workflow import Workflow
from ..schemas.workflow import WorkflowRead
from ..services import development_access
from ..services.development_nodes import (
    DEVELOPMENT_NODES, SEMANTIC_DATASET_REVISION, SEMANTIC_KNOWLEDGE_REVISION, SEMANTIC_TRAINING_REVISION,
    SEMANTIC_ENTERPRISE_REVISION, active_development_nodes,
    can_manage_development_nodes, require_development_admin,
)
from ..services.local_resource_policy import assert_server_local_resource_allowed
from ..services.semantic_graph import KnowledgeBrief, KnowledgeDictionaryPatch, discover_knowledge
from ..services.semantic_impala import list_connections
from ..services.semantic_knowledge import KnowledgePlan, PinKnowledge, pin_knowledge, preview_knowledge, public_knowledge, public_review
from ..services.semantic_development import (
    SemanticDefinitionInput, build_semantic_frame, concept_key, public_plan, resolve_concept, resolved_sources, source_snapshot,
)
from ..services.semantic_catalog import DictionaryPatch, discover_dataset, update_dictionary
from ..services.semantic_dataset import DatasetDefinition
from ..services.semantic_plans import PinDataset, pin_dataset, preview_dataset, public_dataset
from ..services.semantic_training import ModelingBrief, TrainingDefinition, build_training_frame, discover_training_sources, public_training_plan, training_sources

router = APIRouter(prefix="/api/development-nodes", tags=["development-nodes"])


class DevelopmentToggle(BaseModel):
    enabled: bool
    revision: int = Field(ge=1)


class DevelopmentWorkflowInput(BaseModel):
    name: str = Field(min_length=1, max_length=255)


class DevelopmentPasswordInput(BaseModel):
    password: SecretStr
    setup: bool = False


@router.post("/session", status_code=204)
def enter_development_session(payload: DevelopmentPasswordInput, request: Request, response: Response,
                              db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    development_access.enter(db, user, request, response, payload.password.get_secret_value(), setup=payload.setup)


@router.delete("/session", status_code=204)
def leave_development_session(request: Request, response: Response, user: User = Depends(get_current_user)):
    development_access.leave(user, request, response)


@router.get("")
def development_console(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    password_access = development_access.status(db, user, request)
    if not can_manage_development_nodes(user, request):
        return {"can_manage": False, "nodes": [], "workflows": [],
                **({"password_access": password_access} if password_access else {})}
    active = active_development_nodes(db, user.id)
    workflows = db.execute(select(Workflow.id, Workflow.name).where(
        Workflow.owner_id == user.id, Workflow.development_mode.is_(True),
    ).order_by(Workflow.updated_at.desc())).mappings().all()
    return {
        "can_manage": True,
        **({"password_access": password_access} if password_access else {}),
        "nodes": [
            {"type": key, "name": spec["name"], "revision": revision, "enabled": revision in active.get(key, ())}
            for key, spec in DEVELOPMENT_NODES.items() for revision in spec["revisions"]
        ],
        "workflows": [dict(row) for row in workflows],
    }


@router.put("/access/{node_type}")
def toggle_development_access(
    node_type: str, payload: DevelopmentToggle, request: Request,
    db: Session = Depends(get_db), user: User = Depends(get_current_user),
):
    require_development_admin(user, request)
    revisions = DEVELOPMENT_NODES.get(node_type, {}).get("revisions", ())
    if payload.revision not in revisions:
        raise HTTPException(status_code=404, detail="Revisión de desarrollo no disponible.")
    db.execute(update(User).where(User.id == user.id).values(id=User.id))
    grant = db.get(DevelopmentNodeGrant, (user.id, node_type, payload.revision))
    if payload.enabled:
        if grant is None:
            db.add(DevelopmentNodeGrant(user_id=user.id, node_type=node_type, revision=payload.revision))
    elif grant is not None:
        if node_type == "semantic" and payload.revision == SEMANTIC_ENTERPRISE_REVISION:
            from ..services.semantic_monitor import pause_monitors

            pause_monitors(db, user.id)
        db.delete(grant)
    db.commit()
    return {"type": node_type, "revision": payload.revision, "enabled": payload.enabled}


@router.post("/workflows", response_model=WorkflowRead, status_code=201)
def create_development_workflow(
    payload: DevelopmentWorkflowInput, request: Request,
    db: Session = Depends(get_db), user: User = Depends(get_current_user),
):
    require_development_admin(user, request)
    if not active_development_nodes(db, user.id):
        raise HTTPException(status_code=409, detail="Habilita un nodo de desarrollo para crear un flujo de prueba.")
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="Escribe el nombre del flujo de prueba.")
    db.execute(update(User).where(User.id == user.id).values(id=User.id))
    workflow = Workflow(name=name, owner_id=user.id, development_mode=True)
    db.add(workflow)
    db.commit()
    return workflow


def _require_semantic(user: User, request: Request, db: Session, revision: int = 1) -> None:
    require_development_admin(user, request)
    if revision not in active_development_nodes(db, user.id).get("semantic", ()):
        raise HTTPException(status_code=404, detail="La revisión de Semantic no está habilitada para esta cuenta.")


@router.get("/semantic/definitions")
def semantic_definitions(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _require_semantic(user, request, db)
    rows = db.scalars(select(SemanticDefinition).where(SemanticDefinition.owner_id == user.id)
                      .order_by(SemanticDefinition.name, SemanticDefinition.version.desc()))
    return [public_plan(row) for row in rows]


@router.post("/semantic/definitions", status_code=201)
def create_semantic_definition(
    payload: SemanticDefinitionInput, request: Request,
    db: Session = Depends(get_db), user: User = Depends(get_current_user),
):
    _require_semantic(user, request, db)
    import polars as pl
    try:
        sources = [payload.source]
        if payload.related_source is not None:
            sources.append(payload.related_source)
        snapshots = [source_snapshot(db, user.id, source) for source in sources]
        build_semantic_frame(payload, [path for path, _ in snapshots])
    except (OSError, ValueError, pl.exceptions.PolarsError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    key = concept_key(payload.name)
    db.execute(update(User).where(User.id == user.id).values(id=User.id))
    last_version = db.scalar(select(func.max(SemanticDefinition.version)).where(
        SemanticDefinition.owner_id == user.id, SemanticDefinition.concept_key == key,
    )) or 0
    row = SemanticDefinition(
        owner_id=user.id, concept_key=key, name=payload.name.strip(), version=last_version + 1,
        definition={**payload.model_dump(mode="json"), "source_signatures": [signature for _, signature in snapshots]},
    )
    db.add(row)
    db.commit()
    return public_plan(row)


@router.get("/semantic/resolve")
def resolve_semantic_definition(
    request: Request, concept: str = Query(min_length=1, max_length=160),
    version: Optional[int] = Query(default=None, ge=1),
    db: Session = Depends(get_db), user: User = Depends(get_current_user),
):
    _require_semantic(user, request, db)
    import polars as pl
    try:
        definition = resolve_concept(db, user.id, concept, version)
        specification, paths = resolved_sources(db, definition)
        schema = build_semantic_frame(specification, paths).collect_schema()
    except (OSError, ValueError, pl.exceptions.PolarsError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {**public_plan(definition), "schema": {name: str(dtype) for name, dtype in schema.items()}}


@router.post("/semantic/training/discover")
def semantic_training_discover(payload: ModelingBrief, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _require_semantic(user, request, db, SEMANTIC_TRAINING_REVISION)
    try:
        return discover_training_sources(db, user.id, payload.question)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/semantic/training/plans")
def semantic_training_plans(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _require_semantic(user, request, db, SEMANTIC_TRAINING_REVISION)
    rows = db.scalars(select(SemanticTrainingPlan).where(SemanticTrainingPlan.owner_id == user.id)
                      .order_by(SemanticTrainingPlan.id.desc()).limit(50)).all()
    return [public_training_plan(row) for row in rows]


@router.get("/semantic/training/plans/{plan_id}")
def semantic_training_plan(plan_id: int, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _require_semantic(user, request, db, SEMANTIC_TRAINING_REVISION)
    row = db.get(SemanticTrainingPlan, plan_id)
    if row is None or row.owner_id != user.id:
        raise HTTPException(status_code=404, detail="Plan de entrenamiento no disponible.")
    return public_training_plan(row)


@router.post("/semantic/training/plans", status_code=201)
def save_semantic_training_plan(payload: TrainingDefinition, request: Request,
                                db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _require_semantic(user, request, db, SEMANTIC_TRAINING_REVISION)
    import polars as pl

    try:
        paths, signatures = training_sources(db, user.id, payload)
        _, validation = build_training_frame(payload, paths)
        if training_sources(db, user.id, payload)[1] != signatures:
            raise ValueError("Una fuente cambió durante la validación. Vuelve a guardar el plan.")
    except (OSError, ValueError, pl.exceptions.PolarsError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    name_key = concept_key(payload.name)
    db.execute(update(User).where(User.id == user.id).values(id=User.id))
    last_version = db.scalar(select(func.max(SemanticTrainingPlan.version)).where(
        SemanticTrainingPlan.owner_id == user.id, SemanticTrainingPlan.name_key == name_key,
    )) or 0
    row = SemanticTrainingPlan(owner_id=user.id, name_key=name_key, version=last_version + 1,
                               definition={**payload.model_dump(mode="json"), "source_signatures": signatures, "validation": validation})
    db.add(row)
    db.commit()
    return public_training_plan(row)


def _dataset_owner(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> int:
    _require_semantic(user, request, db, SEMANTIC_DATASET_REVISION)
    return user.id


@contextmanager
def _dataset_errors():
    import polars as pl

    try:
        yield
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except (OSError, pl.exceptions.PolarsError) as exc:
        # A parser error can contain a private path or actual values.
        raise HTTPException(status_code=422, detail="Revisa los tipos, las fechas y la disponibilidad de las fuentes Parquet.") from exc


@router.post("/semantic/datasets/discover")
def propose_dataset(payload: ModelingBrief, db: Session = Depends(get_db), owner_id: int = Depends(_dataset_owner)):
    with _dataset_errors():
        return discover_dataset(db, owner_id, payload.question)


@router.get("/semantic/datasets/example")
def simulate_dataset(window_days: int = Query(default=90, ge=1, le=3650), owner_id: int = Depends(_dataset_owner)):
    from ..services.semantic_example import example_dataset

    with _dataset_errors():
        return example_dataset(window_days)


@router.patch("/semantic/datasets/dictionary")
def describe_columns(payload: DictionaryPatch, db: Session = Depends(get_db), owner_id: int = Depends(_dataset_owner)):
    with _dataset_errors():
        return update_dictionary(db, owner_id, payload)


@router.post("/semantic/datasets/preview")
def validate_dataset(payload: DatasetDefinition, db: Session = Depends(get_db), owner_id: int = Depends(_dataset_owner)):
    with _dataset_errors():
        definition, fingerprint = preview_dataset(db, owner_id, payload)
        return {"validation": definition["validation"], "lineage": definition["lineage"], "fingerprint": fingerprint}


@router.post("/semantic/datasets/plans", status_code=201)
def save_dataset(payload: PinDataset, db: Session = Depends(get_db), owner_id: int = Depends(_dataset_owner)):
    with _dataset_errors():
        return pin_dataset(db, owner_id, payload)


@router.get("/semantic/datasets/plans")
def list_datasets(db: Session = Depends(get_db), owner_id: int = Depends(_dataset_owner)):
    rows = db.scalars(select(SemanticDatasetPlan).where(SemanticDatasetPlan.owner_id == owner_id)
                      .order_by(SemanticDatasetPlan.id.desc()).limit(50))
    return [{"id": row.id, "version": row.version, "name": row.definition["plan"]["name"]} for row in rows]


@router.get("/semantic/datasets/plans/{plan_id}")
def get_dataset(plan_id: int, db: Session = Depends(get_db), owner_id: int = Depends(_dataset_owner)):
    row = db.get(SemanticDatasetPlan, plan_id)
    if row is None or row.owner_id != owner_id:
        raise HTTPException(status_code=404, detail="Dataset no disponible para esta cuenta.")
    return public_dataset(row)


def _knowledge_owner(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> int:
    _require_semantic(user, request, db, SEMANTIC_KNOWLEDGE_REVISION)
    return user.id


@router.get("/semantic/knowledge/example")
def simulate_knowledge(horizon_days: int = Query(30), owner_id: int = Depends(_knowledge_owner)):
    from ..services.semantic_knowledge_example import example_knowledge

    if horizon_days not in (15, 30, 60):
        raise HTTPException(status_code=422, detail="Elige 15, 30 o 60 días para la demostración.")
    with _dataset_errors():
        return example_knowledge(horizon_days)


@router.get("/semantic/knowledge/connections")
def knowledge_connections(request: Request, db: Session = Depends(get_db), owner_id: int = Depends(_knowledge_owner),
                          user: User = Depends(get_current_user)):
    assert_server_local_resource_allowed(user, request, action="listar conexiones Impala")
    return list_connections(db, owner_id)


@router.post("/semantic/knowledge/discover")
def knowledge_discovery(payload: KnowledgeBrief, request: Request, db: Session = Depends(get_db),
                        owner_id: int = Depends(_knowledge_owner), user: User = Depends(get_current_user)):
    if payload.impala:
        assert_server_local_resource_allowed(user, request, action="consultar metadatos de Impala")
    with _dataset_errors():
        return discover_knowledge(db, owner_id, payload)


@router.patch("/semantic/knowledge/dictionary")
def knowledge_columns(payload: KnowledgeDictionaryPatch, db: Session = Depends(get_db),
                      owner_id: int = Depends(_knowledge_owner)):
    with _dataset_errors():
        return update_dictionary(db, owner_id, payload, model=SemanticKnowledgeDictionary)


@router.post("/semantic/knowledge/preview")
def validate_knowledge(payload: KnowledgePlan, db: Session = Depends(get_db), owner_id: int = Depends(_knowledge_owner)):
    with _dataset_errors():
        definition, fingerprint = preview_knowledge(db, owner_id, payload)
        return {**public_review(definition), "fingerprint": fingerprint}


@router.post("/semantic/knowledge/plans", status_code=201)
def save_knowledge(payload: PinKnowledge, db: Session = Depends(get_db), owner_id: int = Depends(_knowledge_owner)):
    with _dataset_errors():
        return pin_knowledge(db, owner_id, payload)


@router.get("/semantic/knowledge/plans")
def list_knowledge(db: Session = Depends(get_db), owner_id: int = Depends(_knowledge_owner)):
    rows = db.scalars(select(SemanticKnowledgePlan).where(SemanticKnowledgePlan.owner_id == owner_id)
                      .order_by(SemanticKnowledgePlan.id.desc()).limit(50))
    return [{"id": row.id, "version": row.version, "name": row.definition["plan"]["name"]} for row in rows]


@router.get("/semantic/knowledge/plans/{plan_id}")
def get_knowledge(plan_id: int, db: Session = Depends(get_db), owner_id: int = Depends(_knowledge_owner)):
    row = db.get(SemanticKnowledgePlan, plan_id)
    if row is None or row.owner_id != owner_id:
        raise HTTPException(status_code=404, detail="Plan de Semantic 4 no disponible para esta cuenta.")
    return public_knowledge(row)
