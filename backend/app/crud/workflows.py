from __future__ import annotations

from typing import Any, Dict, Iterable, List, Optional

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from ..models.admin_request import AdminRequest, AdminRequestStatus, AdminRequestType
from ..models.user import User
from ..models.workflow import Workflow
from ..models.workflow_permission import WorkflowPermission, WorkflowPermissionLevel
from ..models.node import Node
from ..models.edge import Edge
from ..schemas.workflow import WorkflowCreate, WorkflowUpdate, GraphPayload
from ..services.development_nodes import development_request_allows


def list_workflows(
    db: Session, owner_id: Optional[int] = None, *, development_owner_id: Optional[int] = None,
) -> List[Workflow]:
    stmt = select(Workflow).order_by(
        Workflow.is_pinned.desc(),
        Workflow.updated_at.desc(),
        Workflow.id.desc(),
    )
    visibility = Workflow.development_mode.is_(False)
    if development_owner_id is not None and development_request_allows(db, development_owner_id):
        visibility = or_(visibility, Workflow.owner_id == development_owner_id)
    stmt = stmt.where(visibility)
    if owner_id is not None:
        stmt = (
            stmt.outerjoin(
                WorkflowPermission,
                WorkflowPermission.workflow_id == Workflow.id,
            )
            .where(
                or_(
                    Workflow.owner_id == owner_id,
                    WorkflowPermission.user_id == owner_id,
                )
            )
            .distinct()
        )
    workflows = list(db.scalars(stmt).all())
    if owner_id is not None:
        for workflow in workflows:
            attach_access_flags(db, workflow, owner_id)
    attach_mesh_provenance(db, workflows)
    return workflows


def get_workflow(
    db: Session,
    workflow_id: int,
    owner_id: Optional[int] = None,
    min_permission: str = "view",
    *, development_owner_id: Optional[int] = None,
) -> Optional[Workflow]:
    wf = db.get(Workflow, workflow_id)
    if wf is None:
        return None
    if wf.development_mode:
        actor_id = owner_id if owner_id is not None else development_owner_id
        if actor_id is None or actor_id != wf.owner_id or not development_request_allows(db, actor_id) or not db.scalar(
            select(User.is_superuser).where(User.id == actor_id, User.is_active.is_(True))
        ):
            return None
    if owner_id is not None and not user_can_access(db, wf, owner_id, min_permission):
        return None
    if owner_id is not None:
        attach_access_flags(db, wf, owner_id)
    attach_mesh_provenance(db, [wf])
    return wf


def get_workflow_by_name(
    db: Session, name: str, owner_id: Optional[int] = None
) -> Optional[Workflow]:
    stmt = select(Workflow).where(Workflow.name == name)
    if owner_id is not None:
        stmt = stmt.where(Workflow.owner_id == owner_id)
    return db.scalar(stmt)


def create_workflow(
    db: Session, payload: WorkflowCreate, owner_id: Optional[int] = None
) -> Workflow:
    data = payload.model_dump()
    if not str(data.get("name") or "").strip():
        data["name"] = "Sin titulo"
    workflow = Workflow(**data, owner_id=owner_id)
    db.add(workflow)
    db.commit()
    db.refresh(workflow)
    return workflow


def permission_for_user(
    db: Session,
    workflow_id: int,
    user_id: int,
) -> Optional[WorkflowPermissionLevel]:
    return db.scalar(
        select(WorkflowPermission.permission)
        .where(WorkflowPermission.workflow_id == workflow_id)
        .where(WorkflowPermission.user_id == user_id)
    )


def user_can_access(
    db: Session,
    workflow: Workflow,
    user_id: int,
    min_permission: str = "view",
) -> bool:
    if workflow.owner_id == user_id:
        return True
    permission = permission_for_user(db, workflow.id, user_id)
    if permission is None:
        return False
    if min_permission == "view":
        return permission in {WorkflowPermissionLevel.VIEW, WorkflowPermissionLevel.EDIT}
    if min_permission == "edit":
        return permission == WorkflowPermissionLevel.EDIT
    if min_permission == "manage":
        return False
    return False


def attach_access_flags(db: Session, workflow: Workflow, user_id: int) -> Workflow:
    if workflow.owner_id == user_id:
        workflow.access_level = "owner"
        workflow.can_edit = True
        workflow.can_manage = True
        return workflow
    permission = permission_for_user(db, workflow.id, user_id)
    workflow.access_level = permission.value if permission else "none"
    workflow.can_edit = permission == WorkflowPermissionLevel.EDIT
    workflow.can_manage = False
    return workflow


def _int_or_none(value: Any) -> Optional[int]:
    if value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _user_snapshot(
    user: Optional[User],
    *,
    fallback_id: Optional[int] = None,
    fallback_username: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    if user is not None:
        display_name = user.full_name or user.username or user.email or f"usuario #{user.id}"
        return {
            "id": user.id,
            "username": user.username,
            "full_name": user.full_name,
            "email": user.email,
            "display_name": display_name,
        }
    if fallback_id is None:
        return None
    display_name = fallback_username or f"usuario #{fallback_id}"
    return {
        "id": fallback_id,
        "username": fallback_username,
        "full_name": None,
        "email": None,
        "display_name": display_name,
    }


def attach_mesh_provenance(db: Session, workflows: Iterable[Workflow]) -> None:
    workflow_list = list(workflows)
    workflow_ids = [workflow.id for workflow in workflow_list if workflow.id is not None]
    if not workflow_ids:
        return

    requests = list(
        db.scalars(
            select(AdminRequest)
            .where(AdminRequest.workflow_id.in_(workflow_ids))
            .where(AdminRequest.request_type == AdminRequestType.MESH_CONFIGURATION)
            .where(
                AdminRequest.status.in_(
                    (
                        AdminRequestStatus.APPROVED,
                        AdminRequestStatus.CONFIGURED,
                    )
                )
            )
            .order_by(AdminRequest.workflow_id, AdminRequest.updated_at.desc(), AdminRequest.id.desc())
        ).all()
    )
    latest_by_workflow_id: Dict[int, AdminRequest] = {}
    for request in requests:
        if request.workflow_id is None or request.workflow_id in latest_by_workflow_id:
            continue
        latest_by_workflow_id[request.workflow_id] = request

    user_ids = set()
    for request in latest_by_workflow_id.values():
        payload = request.payload or {}
        for raw_user_id in (
            request.requester_id,
            request.reviewer_id,
            payload.get("previous_owner_id"),
            payload.get("operational_owner_id"),
        ):
            user_id = _int_or_none(raw_user_id)
            if user_id is not None:
                user_ids.add(user_id)
    users_by_id = {
        user.id: user
        for user in db.scalars(select(User).where(User.id.in_(user_ids))).all()
    } if user_ids else {}

    for workflow in workflow_list:
        request = latest_by_workflow_id.get(workflow.id)
        if request is None:
            workflow.mesh_provenance = None
            continue
        payload = request.payload or {}
        requester_id = _int_or_none(request.requester_id) or _int_or_none(payload.get("requester_id"))
        original_owner_id = _int_or_none(payload.get("previous_owner_id")) or requester_id
        operational_owner_id = (
            _int_or_none(payload.get("operational_owner_id"))
            or _int_or_none(request.reviewer_id)
            or workflow.owner_id
        )
        status_value = request.status.value if hasattr(request.status, "value") else str(request.status)
        workflow.mesh_provenance = {
            "is_mesh_handoff": True,
            "request_id": request.id,
            "request_uid": request.request_uid,
            "schedule_id": request.schedule_id,
            "schedule_name": payload.get("schedule_name"),
            "status": status_value,
            "frequency": payload.get("frequency"),
            "cron_expression": payload.get("cron_expression"),
            "ownership_mode": payload.get("ownership_mode") or "admin_mesh",
            "review_comment": request.review_comment,
            "configured_at": request.reviewed_at,
            "reviewed_at": request.reviewed_at,
            "requester": _user_snapshot(
                users_by_id.get(requester_id),
                fallback_id=requester_id,
                fallback_username=payload.get("requester_username"),
            ),
            "original_owner": _user_snapshot(
                users_by_id.get(original_owner_id),
                fallback_id=original_owner_id,
                fallback_username=payload.get("previous_owner_username") or payload.get("requester_username"),
            ),
            "operational_owner": _user_snapshot(
                users_by_id.get(operational_owner_id),
                fallback_id=operational_owner_id,
                fallback_username=payload.get("operational_owner_username"),
            ),
        }


def update_workflow(db: Session, workflow: Workflow, payload: WorkflowUpdate) -> Workflow:
    data = payload.model_dump(exclude_unset=True)
    for key, value in data.items():
        setattr(workflow, key, value)
    db.add(workflow)
    db.commit()
    db.refresh(workflow)
    return workflow


def delete_workflow(db: Session, workflow: Workflow) -> None:
    db.delete(workflow)
    db.commit()


def replace_graph(db: Session, workflow: Workflow, payload: GraphPayload, *, commit: bool = True) -> Workflow:
    """Replace the entire node/edge set of a workflow with the provided graph."""
    from ..services.development_nodes import development_graph_error

    error = development_graph_error(db, workflow, payload.nodes)
    if error:
        raise ValueError(error)
    workflow.canvas_notes = [note.model_dump(mode="json") for note in payload.canvas_notes]
    for node in list(workflow.nodes):
        db.delete(node)
    for edge in list(workflow.edges):
        db.delete(edge)
    db.flush()

    for node_in in payload.nodes:
        db.add(Node(workflow_id=workflow.id, **node_in.model_dump()))
    for edge_in in payload.edges:
        db.add(Edge(workflow_id=workflow.id, **edge_in.model_dump()))

    if commit:
        db.commit()
    else:
        db.flush()
    db.refresh(workflow)
    return workflow
