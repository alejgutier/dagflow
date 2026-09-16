"""Deterministic Excel readers for Dagflow's pinned Python 3.9 stack."""
from __future__ import annotations

from pathlib import Path
from typing import Any


def read_polars_excel(pl: Any, path: str | Path, *, sheet_name: str | None = None) -> Any:
    """Read modern Excel with openpyxl and legacy .xls with xlrd.

    Polars otherwise defaults to ``fastexcel``. Current fastexcel releases no
    longer support Dagflow's pinned Python 3.9 runtime, so relying on that
    implicit optional dependency makes packaged previews fail.
    """

    source = Path(path).expanduser()
    if source.suffix.casefold() == ".xls":
        import pandas as pd

        pandas_frame = pd.read_excel(
            source,
            sheet_name=sheet_name if sheet_name else 0,
            engine="xlrd",
        )
        return pl.from_pandas(pandas_frame)

    kwargs: dict[str, Any] = {"engine": "openpyxl"}
    if sheet_name:
        kwargs["sheet_name"] = sheet_name
    return pl.read_excel(source, **kwargs)
