"""Shared helpers for corporate Dagflow runners."""
from __future__ import annotations

import json
import os
import re
import sys
import traceback
from pathlib import Path
from typing import Any, Callable, Mapping


SECRET_PLACEHOLDER_RE = re.compile(r"^\$\{secret:([A-Za-z0-9_.-]+)\}$")


def as_mapping(value: Any) -> Mapping[str, Any]:
    return value if isinstance(value, Mapping) else {}


def first_value(*values: Any, default: Any = None) -> Any:
    for value in values:
        if value not in (None, ""):
            return value
    return default


def bool_value(value: Any, default: bool = False) -> bool:
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        clean = value.strip().lower()
        if clean in {"", "0", "false", "no", "off"}:
            return False
        if clean in {"1", "true", "yes", "on"}:
            return True
    return bool(value)


def split_values(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, (list, tuple, set)):
        return [str(item).strip() for item in value if str(item).strip()]
    text = str(value).strip()
    if not text:
        return []
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        parsed = None
    if isinstance(parsed, list):
        return [str(item).strip() for item in parsed if str(item).strip()]
    return [part.strip() for part in re.split(r"[\n,;]+", text) if part.strip()]


def single_or_list(items: list[str]) -> str | list[str]:
    return items[0] if len(items) == 1 else items


def load_spec(path: Path) -> dict[str, Any]:
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise RuntimeError(f"No se pudo leer el spec Dagflow: {path}") from exc
    if not isinstance(payload, dict):
        raise RuntimeError("El spec Dagflow debe ser un objeto JSON")
    return payload


def secret_alias(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    match = SECRET_PLACEHOLDER_RE.match(value.strip())
    return match.group(1) if match else ""


def resolve_secret(spec: Mapping[str, Any], value: Any, *, env_fallbacks: list[str] | None = None) -> str:
    """Resolve a secret placeholder from exported spec metadata.

    Exported projects never carry secret values. Dagflow writes aliases in
    `secrets.resolve.yaml`; at runtime this runner resolves env providers and
    common environment fallbacks so the same spec works inside and outside UI.
    """
    if isinstance(value, str) and value.strip().lower().startswith("env:"):
        return os.environ.get(value.split(":", 1)[1].strip(), "")

    raw_text = str(value).strip() if isinstance(value, str) else ""
    secret_refs = as_mapping(spec.get("secrets"))
    if raw_text and raw_text in secret_refs:
        value = f"${{secret:{raw_text}}}"

    alias = secret_alias(value)
    if alias:
        ref = as_mapping(secret_refs.get(alias))
        env_name = str(first_value(ref.get("name"), ref.get("env"), default="")).strip()
        if env_name and os.environ.get(env_name):
            return os.environ[env_name]
        fallback_name = "SECRET_" + re.sub(r"[^A-Za-z0-9]+", "_", alias).upper().strip("_")
        if os.environ.get(fallback_name):
            return os.environ[fallback_name]
        raise RuntimeError(
            f"Secreto '{alias}' sin resolver. Define {env_name or fallback_name} "
            "o actualiza secrets.resolve.yaml antes de ejecutar."
        )

    if raw_text and os.environ.get(raw_text):
        return os.environ[raw_text]

    if value not in (None, "") and not isinstance(value, Mapping):
        return str(value)

    for env_name in env_fallbacks or []:
        if os.environ.get(env_name):
            return os.environ[env_name]
    return ""


def write_xcom(spec: Mapping[str, Any], key: str, value: Any) -> None:
    run = as_mapping(spec.get("run"))
    xcom_dir = str(run.get("xcom_dir") or "").strip()
    node_key = str(spec.get("node_key") or "").strip()
    if not xcom_dir or not node_key:
        return
    path = Path(xcom_dir).expanduser() / node_key / f"{key}.json"
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(value, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
    except OSError:
        return


def emit_xcom(key: str, value: Any) -> None:
    print(
        "::dagflow:xcom "
        + json.dumps({"key": key, "value": value}, ensure_ascii=False, separators=(",", ":"), default=str),
        flush=True,
    )


def emit_result(marker: str, spec: Mapping[str, Any], payload: Mapping[str, Any], *, xcom_key: str) -> None:
    result = dict(payload)
    write_xcom(spec, xcom_key, result)
    emit_xcom(xcom_key, result)
    print(marker + " " + json.dumps(result, ensure_ascii=False, default=str), flush=True)


def main_from_spec(
    argv: list[str] | None,
    *,
    adapter: str,
    marker: str,
    run: Callable[[Mapping[str, Any]], Mapping[str, Any]],
    xcom_key: str,
) -> int:
    args = list(argv if argv is not None else sys.argv[1:])
    if len(args) != 1:
        print(f"[dagflow] Uso: python -m dagflow.runners.{adapter} spec.json", file=sys.stderr)
        return 2
    spec_path = Path(args[0]).expanduser()
    try:
        spec = load_spec(spec_path)
        outputs = run(spec)
    except Exception as exc:
        print(f"[dagflow] {adapter} runner failed: {type(exc).__name__}: {exc}", file=sys.stderr)
        traceback.print_exc()
        return 1
    emit_result(marker, spec, outputs, xcom_key=xcom_key)
    return 0
