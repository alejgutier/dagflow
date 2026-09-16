from __future__ import annotations

from datetime import datetime
from copy import deepcopy

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import get_db
from ..models.user import User
from ..models.user_setting import UserSetting
from ..schemas.user_setting import UserSettingsRead, UserSettingsUpdate
from ..services.user_settings import (
    DEFAULT_DAGFLOW_SETTINGS,
    effective_settings,
    get_user_settings_row,
    merge_settings_patch,
)

router = APIRouter(prefix="/api/settings", tags=["settings"])


def _get_row(db: Session, owner_id: int) -> UserSetting | None:
    return get_user_settings_row(db, owner_id)


def _read_response(row: UserSetting | None, owner_id: int) -> UserSettingsRead:
    return UserSettingsRead(
        owner_id=owner_id,
        settings=effective_settings(row.settings if row else None),
        defaults=deepcopy(DEFAULT_DAGFLOW_SETTINGS),
        updated_at=row.updated_at if row else None,
    )


@router.get("/me", response_model=UserSettingsRead)
def read_my_settings(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    return _read_response(_get_row(db, user.id), user.id)


@router.patch("/me", response_model=UserSettingsRead)
def update_my_settings(
    payload: UserSettingsUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    row = _get_row(db, user.id)
    current = effective_settings(row.settings if row else None)
    merged = effective_settings(merge_settings_patch(current, payload.settings))
    now = datetime.utcnow()
    if row is None:
        row = UserSetting(owner_id=user.id, settings=merged, created_at=now, updated_at=now)
        db.add(row)
    else:
        row.settings = merged
        row.updated_at = now
    db.commit()
    db.refresh(row)
    return _read_response(row, user.id)


@router.post("/me/reset", response_model=UserSettingsRead)
def reset_my_settings(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    row = _get_row(db, user.id)
    now = datetime.utcnow()
    defaults = deepcopy(DEFAULT_DAGFLOW_SETTINGS)
    if row is None:
        row = UserSetting(owner_id=user.id, settings=defaults, created_at=now, updated_at=now)
        db.add(row)
    else:
        row.settings = defaults
        row.updated_at = now
    db.commit()
    db.refresh(row)
    return _read_response(row, user.id)
