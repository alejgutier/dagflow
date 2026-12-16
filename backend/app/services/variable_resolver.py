from __future__ import annotations

import re
from typing import Any, Iterable

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.global_variable import GlobalVariable
from .workflow_parameters import effective_workflow_parameters

_VAR_PATTERN = re.compile(r"\{\{\s*var\.([A-Za-z_][A-Za-z0-9_.-]*)\s*\}\}")
_SHORT_VAR_PATTERN = re.compile(r"(^|[^\*])\*\*\*([A-Za-z_][A-Za-z0-9_-]*(?:\.[A-Za-z_][A-Za-z0-9_-]*)*)")
_WORKFLOW_PARAM_PATTERN = re.compile(r"\$([^\W\d][\w.-]*)", re.UNICODE)
_SENSOR_ROUTE_ALIAS_RE = re.compile(r"^[A-Za-z0-9_-]+\.(?:true|false)$")
_LOOP_PARAMETER_ALIASES = {
    "loop.item": "loop_item",
    "loop.index": "loop_index",
    "loop.total": "loop_total",
    "loop.label": "loop_label",
    "loop.date": "loop_date",
    "loop.year": "loop_year",
    "loop.month": "loop_month",
    "loop.day": "loop_day",
    "loop.is_first": "loop_is_first",
    "loop.is_last": "loop_is_last",
    "loop_item": "loop.item",
    "loop_index": "loop.index",
    "loop_total": "loop.total",
    "loop_label": "loop.label",
    "loop_date": "loop.date",
    "loop_year": "loop.year",
    "loop_month": "loop.month",
    "loop_day": "loop.day",
    "loop_is_first": "loop.is_first",
    "loop_is_last": "loop.is_last",
}


class VariableResolutionError(RuntimeError):
    pass


def _active_variables_by_key(db: Session, owner_id: int) -> dict[str, str]:
    # Fetch scalar values, not retained ORM identities from an earlier node.
    variables = db.execute(
        select(GlobalVariable.key, GlobalVariable.value)
        .where(GlobalVariable.owner_id == owner_id)
        .where(GlobalVariable.is_active.is_(True))
    ).all()
    return {key: value for key, value in variables}


def contains_variable_reference(value: Any) -> bool:
    if isinstance(value, str):
        return (
            _VAR_PATTERN.search(value) is not None
            or _SHORT_VAR_PATTERN.search(value) is not None
            or _WORKFLOW_PARAM_PATTERN.search(value) is not None
        )
    if isinstance(value, list):
        return any(contains_variable_reference(item) for item in value)
    if isinstance(value, dict):
        return any(contains_variable_reference(item) for item in value.values())
    return False


def global_variable_reference_keys(value: Any, *, parameter_keys: Iterable[str] = ()) -> set[str]:
    """Return literal variable references that are not shadowed by workflow parameters."""
    if not isinstance(value, str):
        return set()
    known = set(parameter_keys)
    keys = {match.group(1) for match in _VAR_PATTERN.finditer(value)}
    keys.update(match.group(2) for match in _SHORT_VAR_PATTERN.finditer(value))

    def is_parameter(key: str) -> bool:
        parts = key.split(".")
        prefixes = (".".join(parts[:size]) for size in range(1, len(parts) + 1))
        return any(prefix in known or _LOOP_PARAMETER_ALIASES.get(prefix) in known for prefix in prefixes)

    return {key for key in keys if not is_parameter(key) and not _SENSOR_ROUTE_ALIAS_RE.fullmatch(key)}


def resolve_variables(
    value: Any,
    *,
    db: Session,
    owner_id: int,
    parameters: dict[str, Any] | None = None,
) -> Any:
    """Resolve Dagflow variable placeholders inside nested config values.

    Preferred syntax is `***KEY`. The legacy `{{ var.KEY }}` format remains
    supported so existing flows keep running.
    """
    variables = _active_variables_by_key(db, owner_id)
    effective_parameters = effective_workflow_parameters(parameters or {})

    def resolve(inner: Any) -> Any:
        if isinstance(inner, str):
            def variable_value(key: str) -> str:
                if key in effective_parameters:
                    return str(effective_parameters[key])
                alias = _LOOP_PARAMETER_ALIASES.get(key)
                if alias and alias in effective_parameters:
                    return str(effective_parameters[alias])
                if "." in key:
                    parts = key.split(".")
                    for index in range(len(parts) - 1, 0, -1):
                        parameter_key = ".".join(parts[:index])
                        if parameter_key in effective_parameters:
                            suffix = key[len(parameter_key):]
                            return f"{effective_parameters[parameter_key]}{suffix}"
                        alias = _LOOP_PARAMETER_ALIASES.get(parameter_key)
                        if alias and alias in effective_parameters:
                            suffix = key[len(parameter_key):]
                            return f"{effective_parameters[alias]}{suffix}"
                # $sensor_key.true and $sensor_key.false are runtime XCom
                # aliases. Leave them intact here so the XCom resolver can
                # inject the coherent route snapshot from the Sensor run.
                if _SENSOR_ROUTE_ALIAS_RE.fullmatch(key):
                    return f"${key}"
                if key not in variables:
                    raise VariableResolutionError(
                        f"Global variable '{key}' was not found or is inactive"
                    )
                return variables[key]

            def replace_legacy(match: re.Match[str]) -> str:
                key = match.group(1)
                return variable_value(key)

            def replace_short(match: re.Match[str]) -> str:
                prefix = match.group(1)
                key = match.group(2)
                return f"{prefix}{variable_value(key)}"

            return _SHORT_VAR_PATTERN.sub(replace_short, _VAR_PATTERN.sub(replace_legacy, inner))
        if isinstance(inner, list):
            return [resolve(item) for item in inner]
        if isinstance(inner, dict):
            return {key: resolve(item) for key, item in inner.items()}
        return inner

    return resolve(value)


def resolve_workflow_parameters(value: Any, parameters: dict[str, Any]) -> Any:
    """Resolve `$param` placeholders inside nested node config values.

    If the full string is exactly `$param`, keep the parameter native type
    (number/bool/list/etc). If it is embedded in a longer string, coerce it to
    text. Unknown `$NAME` tokens are left untouched so shell env vars like
    `$HOME` do not break unless a workflow parameter explicitly defines them.
    """
    effective_parameters = effective_workflow_parameters(parameters)

    def resolve(inner: Any) -> Any:
        if isinstance(inner, str):
            full = _WORKFLOW_PARAM_PATTERN.fullmatch(inner.strip())
            if full:
                key = full.group(1)
                if key in effective_parameters:
                    return effective_parameters[key]

            def replace(match: re.Match[str]) -> str:
                key = match.group(1)
                if key not in effective_parameters:
                    return match.group(0)
                return str(effective_parameters[key])

            return _WORKFLOW_PARAM_PATTERN.sub(replace, inner)
        if isinstance(inner, list):
            return [resolve(item) for item in inner]
        if isinstance(inner, dict):
            return {key: resolve(item) for key, item in inner.items()}
        return inner

    return resolve(value)
