"""Optional schema contracts checked against materialized inputs before processing."""
from __future__ import annotations

import re
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from .runtime_security import ensure_path_allowed

FAMILIES = frozenset({"any", "string", "integer", "number", "boolean", "date", "datetime", "binary"})
SLOTS = frozenset({"input", "left", "right", "input_1", "input_2", "input_3"})


class InputContractError(ValueError):
    pass


def contract_requirements(raw: Any) -> dict[str, list[dict[str, str]]]:
    if raw is None or raw == {}:
        return {}
    if not isinstance(raw, Mapping):
        raise InputContractError("Contrato de entrada: la configuración debe contener entradas y columnas.")
    result = {}
    for slot, columns in raw.items():
        if slot not in SLOTS or not isinstance(columns, list) or len(columns) > 300:
            raise InputContractError("Contrato de entrada: entrada no válida o más de 300 columnas.")
        seen, required = set(), []
        for column in columns:
            if not isinstance(column, Mapping):
                raise InputContractError("Contrato de entrada: cada columna debe tener nombre y tipo.")
            name = column.get("name")
            if not isinstance(name, str):
                raise InputContractError("Contrato de entrada: el nombre de cada columna debe ser texto.")
            name, kind = name.strip(), str(column.get("type") or "any")
            if not name or name in seen or kind not in FAMILIES:
                raise InputContractError("Contrato de entrada: revisa nombres vacíos, duplicados o tipos no admitidos.")
            seen.add(name)
            required.append({"name": name, "type": kind})
        if required:
            result[str(slot)] = required
    return result


def type_family(dtype: Any) -> str:
    text = str(dtype).lower().replace(" ", "")
    if text in {"str", "string", "utf8", "large_string", "categorical", "enum"} or text.startswith(("categorical(", "enum(")):
        return "string"
    if re.match(r"^(u?int\d*|integer|long|short)(?:\b|\[|$)", text):
        return "integer"
    if text.startswith(("float", "double", "decimal", "numeric")):
        return "number"
    if text in {"bool", "boolean"}:
        return "boolean"
    if text.startswith(("datetime", "timestamp")):
        return "datetime"
    if text.startswith("date"):
        return "date"
    if text.startswith(("binary", "large_binary")):
        return "binary"
    return "unknown"


def validate_schema(schema: Mapping[str, Any], columns: list[dict[str, str]], *, slot: str) -> None:
    missing = [column["name"] for column in columns if column["name"] not in schema]
    incompatible = []
    for column in columns:
        if column["name"] not in schema or column["type"] == "any":
            continue
        actual = type_family(schema[column["name"]])
        if actual != column["type"] and not (column["type"] == "number" and actual == "integer"):
            incompatible.append(f"{column['name']}: esperado {column['type']}, recibido {schema[column['name']]}")
    errors = []
    if missing:
        errors.append("faltan columnas requeridas: " + ", ".join(missing))
    if incompatible:
        errors.append("tipos incompatibles: " + "; ".join(incompatible))
    if errors:
        raise InputContractError(f"Contrato de entrada ({slot}): {'; '.join(errors)}. Revisa el dataset seleccionado.")


def assert_input_contracts(config: Mapping[str, Any]) -> None:
    requirements = contract_requirements(config.get("input_contract"))
    if not requirements:
        return
    paths = {"input": config.get("input_path"), "left": config.get("left_path"), "right": config.get("right_path")}
    for index, path in enumerate(config.get("input_paths") or config.get("paths") or []):
        paths[f"input_{index + 1}"] = path
    import polars as pl
    for slot, columns in requirements.items():
        raw = paths.get(slot)
        if not isinstance(raw, str) or not raw.strip():
            raise InputContractError(f"Contrato de entrada ({slot}): no hay dataset resuelto para validar.")
        path = ensure_path_allowed(Path(raw), label="Contrato de entrada")
        if not path.is_file():
            raise InputContractError(f"Contrato de entrada ({slot}): el dataset no está disponible.")
        suffix = path.suffix.lower()
        if suffix in {".parquet", ".pq"}:
            schema = pl.scan_parquet(path).collect_schema()
        elif suffix in {".arrow", ".ipc", ".feather"}:
            schema = pl.scan_ipc(path).collect_schema()
        else:
            raise InputContractError("Contrato de entrada: utiliza un dataset Parquet o Arrow para verificar los tipos sin cargar todas las filas.")
        validate_schema(schema, columns, slot=slot)
