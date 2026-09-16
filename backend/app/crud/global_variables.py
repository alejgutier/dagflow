from __future__ import annotations

from typing import Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.global_variable import GlobalVariable
from ..schemas.global_variable import GlobalVariableCreate, GlobalVariableUpdate


def list_variables(db: Session, owner_id: int) -> list[GlobalVariable]:
    return list(
        db.scalars(
            select(GlobalVariable)
            .where(GlobalVariable.owner_id == owner_id)
            .order_by(GlobalVariable.key.asc())
        ).all()
    )


def get_variable(
    db: Session,
    variable_id: int,
    owner_id: int,
) -> Optional[GlobalVariable]:
    return db.scalar(
        select(GlobalVariable)
        .where(GlobalVariable.id == variable_id)
        .where(GlobalVariable.owner_id == owner_id)
    )


def get_variable_by_key(
    db: Session,
    key: str,
    owner_id: int,
) -> Optional[GlobalVariable]:
    return db.scalar(
        select(GlobalVariable)
        .where(GlobalVariable.key == key)
        .where(GlobalVariable.owner_id == owner_id)
    )


def create_variable(
    db: Session,
    payload: GlobalVariableCreate,
    owner_id: int,
) -> GlobalVariable:
    variable = GlobalVariable(owner_id=owner_id, **payload.model_dump())
    db.add(variable)
    db.commit()
    db.refresh(variable)
    return variable


def update_variable(
    db: Session,
    variable: GlobalVariable,
    payload: GlobalVariableUpdate,
) -> GlobalVariable:
    data = payload.model_dump(exclude_unset=True)
    for key, value in data.items():
        setattr(variable, key, value)
    db.add(variable)
    db.commit()
    db.refresh(variable)
    return variable


def delete_variable(db: Session, variable: GlobalVariable) -> None:
    db.delete(variable)
    db.commit()
