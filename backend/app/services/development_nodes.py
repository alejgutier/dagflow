from __future__ import annotations

from collections.abc import Mapping

from fastapi import HTTPException, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import settings
from ..models.development_node import DevelopmentNodeGrant
from ..models.node import NodeType, coerce_node_type
from ..models.user import User


SEMANTIC_TRAINING_REVISION = 2
SEMANTIC_DATASET_REVISION = 3
SEMANTIC_KNOWLEDGE_REVISION = 4
SEMANTIC_ENTERPRISE_REVISION = 5
SEMANTIC_CONTEXT_REVISION = 6
NEXO_REVISION = 1
PARADOX_REVISION = 1
MIMIC_REVISION = 1
MIMIC_STUDIO_REVISION = 2
DEVELOPMENT_NODES = {
    NodeType.SEMANTIC.value: {
        "name": "Semantic",
        "revisions": (1, SEMANTIC_TRAINING_REVISION, SEMANTIC_DATASET_REVISION,
                      SEMANTIC_KNOWLEDGE_REVISION, SEMANTIC_ENTERPRISE_REVISION, SEMANTIC_CONTEXT_REVISION),
    },
    NodeType.NEXO.value: {"name": "Nexo", "revisions": (NEXO_REVISION,)},
    NodeType.PARADOX.value: {"name": "Paradox", "revisions": (PARADOX_REVISION,)},
    NodeType.MIMIC.value: {"name": "Mimic", "revisions": (MIMIC_REVISION, MIMIC_STUDIO_REVISION)},
}


def can_manage_development_nodes(user: User, request: Request) -> bool:
    if not user.is_active or not user.is_superuser:
        return False
    if settings.desktop_development_password_gate:
        from .development_access import unlocked

        return unlocked(user, request)
    if settings.auth_enabled:
        email = settings.development_admin_email.strip().lower()
        return bool(email and user.email.lower() == email)
    return bool(settings.desktop_development_enabled and getattr(request.state, "desktop_authenticated", False))


def require_development_admin(user: User, request: Request) -> None:
    if not can_manage_development_nodes(user, request):
        raise HTTPException(status_code=404, detail="Página no disponible.")


def development_request_allows(db: Session, owner_id: int | None) -> bool:
    # HTTP requests carry the browser decision. Workers use saved grants
    # to finish executions that were already admitted by the authenticated API.
    return "development_actor" not in db.info or (
        owner_id is not None and db.info["development_actor"] == owner_id
    )


def active_development_nodes(db: Session, user_id: int | None) -> dict[str, set[int]]:
    if user_id is None:
        return {}
    stmt = (
        select(DevelopmentNodeGrant.node_type, DevelopmentNodeGrant.revision)
        .join(User, User.id == DevelopmentNodeGrant.user_id)
        .where(User.id == user_id, User.is_active.is_(True), User.is_superuser.is_(True))
    )
    if settings.auth_enabled:
        email = settings.development_admin_email.strip().lower()
        if not email:
            return {}
        stmt = stmt.where(func.lower(User.email) == email)
    elif not (settings.desktop_development_enabled or settings.desktop_development_password_gate):
        return {}
    active: dict[str, set[int]] = {}
    for node_type, revision in db.execute(stmt):
        if revision in DEVELOPMENT_NODES.get(node_type, {}).get("revisions", ()):
            active.setdefault(node_type, set()).add(revision)
    return active


def iter_development_nodes(nodes):
    pending = list(nodes or ())
    while pending:
        node = pending.pop()
        if isinstance(node, Mapping):
            node_type, config = node.get("type"), node.get("config")
        else:
            node_type, config = getattr(node, "type", ""), getattr(node, "config", {})
        normalized = coerce_node_type(node_type)
        config = config if isinstance(config, Mapping) else {}
        if normalized.value in DEVELOPMENT_NODES:
            yield normalized.value, config.get("development_revision")
        if normalized == NodeType.SUPER_NODE and isinstance(config.get("internal_nodes"), list):
            pending.extend(config["internal_nodes"])


def development_graph_error(db: Session, workflow, nodes) -> str | None:
    experimental = list(iter_development_nodes(nodes))
    if not experimental:
        return None
    if workflow is None or not getattr(workflow, "development_mode", False):
        return "Los nodos de desarrollo solo se pueden usar en flujos privados de prueba."
    active = active_development_nodes(db, workflow.owner_id)
    if any(type(revision) is not int or revision not in active.get(node_type, ()) for node_type, revision in experimental):
        return "La revisión del nodo de desarrollo debe estar habilitada en tu consola."
    return None


def require_production_workflow(workflow) -> None:
    if getattr(workflow, "development_mode", False):
        raise HTTPException(status_code=403, detail="Esta acción requiere un flujo de uso general.")
