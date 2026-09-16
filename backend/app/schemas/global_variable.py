from __future__ import annotations

from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator


VARIABLE_KEY_PATTERN = r"^[A-Za-z_][A-Za-z0-9_.-]{0,127}$"
RESERVED_VARIABLE_KEYS = {
    "loop",
    "loop.item",
    "loop.index",
    "loop.total",
    "loop.label",
    "loop.date",
    "loop.year",
    "loop.month",
    "loop.day",
    "loop.is_first",
    "loop.is_last",
    "loop_item",
    "loop_index",
    "loop_total",
    "loop_label",
    "loop_date",
    "loop_year",
    "loop_month",
    "loop_day",
    "loop_is_first",
    "loop_is_last",
}


def _validate_not_reserved_variable_key(value: str | None) -> str | None:
    if value is None:
        return value
    normalized = value.strip().lower()
    if (
        normalized in RESERVED_VARIABLE_KEYS
        or normalized.startswith("loop.")
        or normalized.startswith("dagflow.")
        or normalized.startswith("system.")
    ):
        raise ValueError(
            "Este nombre está reservado para variables internas de Dagflow. "
            "Usa otro nombre, por ejemplo url_sitio o ruta_base."
        )
    return value


class GlobalVariableCreate(BaseModel):
    key: str = Field(..., pattern=VARIABLE_KEY_PATTERN)
    value: str
    description: Optional[str] = None
    is_active: bool = True

    @field_validator("key")
    @classmethod
    def key_not_reserved(cls, value: str) -> str:
        return _validate_not_reserved_variable_key(value) or value


class GlobalVariableUpdate(BaseModel):
    key: Optional[str] = Field(default=None, pattern=VARIABLE_KEY_PATTERN)
    value: Optional[str] = None
    description: Optional[str] = None
    is_active: Optional[bool] = None

    @field_validator("key")
    @classmethod
    def key_not_reserved(cls, value: str | None) -> str | None:
        return _validate_not_reserved_variable_key(value)


class GlobalVariableRead(BaseModel):
    id: int
    owner_id: int
    key: str
    value: str
    description: Optional[str] = None
    is_active: bool
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)
