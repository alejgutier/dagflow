from typing import Annotated, Literal, Optional, Union

from pydantic import BaseModel, Field, StringConstraints

Column = Annotated[str, StringConstraints(min_length=1, max_length=512)]


class SelectColumns(BaseModel):
    kind: Literal["select"]
    columns: list[Column] = Field(min_length=1, max_length=100)


class RenameColumn(BaseModel):
    kind: Literal["rename"]
    column: Column
    name: Column


class FilterRows(BaseModel):
    kind: Literal["filter"]
    column: Column
    operator: Literal["==", "!=", ">", ">=", "<", "<=", "contains", "in", "is_null", "is_not_null"]
    value: str = Field(default="", max_length=4096)


class CalculateColumn(BaseModel):
    kind: Literal["calculate"]
    column: Column
    name: Column
    operator: Literal["add", "subtract", "multiply", "divide"]
    value: float = Field(allow_inf_nan=False)


TransformRecipe = Annotated[Union[SelectColumns, RenameColumn, FilterRows, CalculateColumn], Field(discriminator="kind")]


class DatasetTransformPreviewRequest(BaseModel):
    workflow_id: int = Field(ge=1)
    node_key: str = Field(min_length=1, max_length=64)
    execution_id: Optional[int] = Field(default=None, ge=1)
    revision: str = Field(pattern=r"^[a-f0-9]{64}$")
    recipe: TransformRecipe
