from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import get_db
from ..models.user import User
from ..services.local_resource_policy import can_use_server_local_resources
from ..services.resource_configuration import (
    ConfigurationCheck,
    RESOURCE_MODELS,
    ResourceConfiguration,
    ResourceKind,
    connection_checks,
    project_checks,
    resource_usages,
    secret_checks,
)

router = APIRouter(prefix="/api/resource-configuration", tags=["resource configuration"])


@router.get("/{kind}/{resource_id}", response_model=ResourceConfiguration)
def read_resource_configuration(
    kind: ResourceKind,
    resource_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    usage_only: bool = False,
):
    resource = db.get(RESOURCE_MODELS[kind], resource_id, populate_existing=True)
    if resource is None or resource.owner_id != user.id:
        raise HTTPException(status_code=404, detail="Resource not found")

    usages = resource_usages(db, user.id, kind, resource)
    if usage_only:
        return ResourceConfiguration(usages=usages)

    local_allowed = can_use_server_local_resources(user, request)
    if kind == "project":
        checks = project_checks(resource, local_allowed=local_allowed)
    elif kind == "connection":
        checks = connection_checks(db, resource, local_allowed=local_allowed)
    elif kind == "secret":
        checks = secret_checks(resource)
    else:
        checks = [ConfigurationCheck(
            field="is_active", status="ok" if resource.is_active else "error", label="Referencia de la variable",
            detail=f"***{resource.key}",
            action=None if resource.is_active else "Activa la variable para que Dagflow pueda resolverla.",
        )]
    return ResourceConfiguration(checks=checks, usages=usages)
