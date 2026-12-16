"""Ephemeral spreadsheet demonstrations. Only an approved rule may persist."""
from __future__ import annotations

from typing import Optional, Union

from pydantic import BaseModel, ConfigDict, Field, model_validator


class Table(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)
    columns: list[str] = Field(min_length=1, max_length=6)
    rows: list[list[Optional[Union[str, bool, int, float]]]] = Field(min_length=1, max_length=12)

    @model_validator(mode="after")
    def small_rectangular_grid(self):
        if (len(set(self.columns)) != len(self.columns) or
                any(not 1 <= len(c) <= 80 or c != c.strip() or "\x00" in c for c in self.columns)):
            raise ValueError("Revisa los encabezados. Usa nombres únicos de 1 a 80 caracteres.")
        for i, row in enumerate(self.rows, 1):
            if len(row) != len(self.columns):
                raise ValueError(f"La fila {i} no tiene la misma cantidad de celdas que el encabezado.")
            for v in row:
                if isinstance(v, str) and len(v) > 160:
                    raise ValueError("Usa textos de hasta 160 caracteres por celda.")
                if type(v) is int and abs(v) >= 2**53:
                    raise ValueError("Escribe como texto los enteros de más de 53 bits.")
        for i, series in enumerate(zip(*self.rows), 1):
            kinds = {type(v) for v in series if v is not None}
            if len(kinds) > 1 and not kinds.issubset({int, float}):
                raise ValueError(f"La columna {i} mezcla tipos. Usa un tipo y celdas vacías.")
        return self

    def frame(self):
        import polars as pl

        return pl.DataFrame({c: list(values) for c, values in zip(self.columns, zip(*self.rows))}, strict=False)


class Demonstration(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    input: Table
    output: Table
