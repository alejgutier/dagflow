from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..crud import global_variables as crud_variables
from ..database import get_db
from ..models.user import User
from ..schemas.global_variable import (
    GlobalVariableCreate,
    GlobalVariableRead,
    GlobalVariableUpdate,
)

router = APIRouter(prefix="/api/variables", tags=["variables"])


@router.get("", response_model=list[GlobalVariableRead])
def list_variables(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    return crud_variables.list_variables(db, owner_id=user.id)


@router.post("", response_model=GlobalVariableRead, status_code=status.HTTP_201_CREATED)
def create_variable(
    payload: GlobalVariableCreate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if crud_variables.get_variable_by_key(db, payload.key, owner_id=user.id):
        raise HTTPException(status_code=409, detail="Variable key already exists")
    try:
        return crud_variables.create_variable(db, payload, owner_id=user.id)
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Variable key already exists")


@router.patch("/{variable_id}", response_model=GlobalVariableRead)
def update_variable(
    variable_id: int,
    payload: GlobalVariableUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    variable = crud_variables.get_variable(db, variable_id, owner_id=user.id)
    if not variable:
        raise HTTPException(status_code=404, detail="Variable not found")
    if payload.key and payload.key != variable.key:
        existing = crud_variables.get_variable_by_key(db, payload.key, owner_id=user.id)
        if existing and existing.id != variable.id:
            raise HTTPException(status_code=409, detail="Variable key already exists")
    try:
        return crud_variables.update_variable(db, variable, payload)
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Variable key already exists")


@router.delete("/{variable_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_variable(
    variable_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    variable = crud_variables.get_variable(db, variable_id, owner_id=user.id)
    if not variable:
        raise HTTPException(status_code=404, detail="Variable not found")
    crud_variables.delete_variable(db, variable)
    return None
