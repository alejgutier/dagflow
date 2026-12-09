from __future__ import annotations

from copy import deepcopy
from pathlib import Path
import tempfile
from typing import Any

from sqlalchemy.orm import Session

from ..config import settings
from ..models.user_setting import UserSetting


def default_etl_cache_dir() -> str:
    if settings.desktop_data_home is not None:
        return str(settings.workspaces_dir / "etl_cache")
    return str((Path.home() / "Documents" / "dagflow_data" / "etl_cache").expanduser())


DEFAULT_DAGFLOW_SETTINGS: dict[str, Any] = {
    "schema_version": 1,
    "general": {
        "language": "es",
        "start_page": "dashboard",
    },
    "canvas": {
        "default_node_density": "compact",
        "show_minimap": True,
        "show_grid": True,
        "show_first_flow_guide": True,
        "connection_style": "smooth",
    },
    "etl": {
        "preview_rows": 10_000,
        "cache_dir": default_etl_cache_dir(),
        "dataframe_safe_limit_mb": 65_536,
    },
    "integrations": {},
}

_INT_LIMITS: dict[str, tuple[int, int]] = {
    "etl.preview_rows": (0, 1_000_000),
    "etl.dataframe_safe_limit_mb": (64, 1_048_576),
}

_SELECT_VALUES: dict[str, set[str]] = {
    "general.language": {"es", "en"},
    "general.start_page": {"dashboard", "workflows", "executions", "projects"},
    "canvas.default_node_density": {"compact"},
    "canvas.connection_style": {"smooth", "step", "straight"},
}


def _clamp_int(value: Any, fallback: int, path: str) -> int:
    try:
        parsed = int(value)
    except Exception:
        parsed = fallback
    minimum, maximum = _INT_LIMITS.get(path, (0, 1_000_000))
    return min(max(parsed, minimum), maximum)


def _sanitize_path(value: Any, fallback: str = "") -> str:
    raw = str(value or "").strip()
    if not raw:
        return fallback
    return raw[:1000]


def _sanitize_value(path: str, default: Any, value: Any) -> Any:
    if path == "etl.cache_dir":
        configured = _sanitize_path(value, str(default or ""))
        if settings.desktop_data_home is not None:
            root = (settings.workspaces_dir / Path(configured).expanduser()).resolve()
            if not root.is_relative_to(settings.desktop_data_home):
                return default_etl_cache_dir()
        return configured
    if isinstance(default, bool):
        return bool(value) if isinstance(value, bool) else default
    if isinstance(default, int) and not isinstance(default, bool):
        return _clamp_int(value, default, path)
    if isinstance(default, str):
        raw = str(value).strip() if value is not None else default
        allowed = _SELECT_VALUES.get(path)
        if allowed:
            return raw if raw in allowed else default
        return raw[:500] if raw else default
    if isinstance(default, list):
        if not isinstance(value, list):
            return deepcopy(default)
        return [str(item).strip()[:240] for item in value if str(item).strip()][:50]
    if isinstance(default, dict):
        incoming = value if isinstance(value, dict) else {}
        return _merge_settings(default, incoming, prefix=path)
    return deepcopy(default)


def _merge_settings(defaults: dict[str, Any], incoming: dict[str, Any], *, prefix: str = "") -> dict[str, Any]:
    merged: dict[str, Any] = {}
    for key, default in defaults.items():
        path = f"{prefix}.{key}" if prefix else key
        if key in incoming:
            merged[key] = _sanitize_value(path, default, incoming[key])
        else:
            merged[key] = deepcopy(default)
    return merged


def effective_settings(raw: dict[str, Any] | None) -> dict[str, Any]:
    return _merge_settings(DEFAULT_DAGFLOW_SETTINGS, raw or {})


def merge_settings_patch(current: dict[str, Any], patch: dict[str, Any] | None) -> dict[str, Any]:
    return _merge_settings(current, patch or {})


def get_user_settings_row(db: Session, owner_id: int) -> UserSetting | None:
    return db.query(UserSetting).filter(UserSetting.owner_id == owner_id).one_or_none()


def effective_settings_for_owner(db: Session | None, owner_id: int | None) -> dict[str, Any]:
    if db is None or owner_id is None:
        return effective_settings(None)
    row = get_user_settings_row(db, owner_id)
    return effective_settings(row.settings if row else None)


def _cache_root_is_writable(root: Path) -> bool:
    try:
        root.mkdir(parents=True, exist_ok=True)
        # Independent workers must not remove each other's write probe and
        # incorrectly fall back to a different cache directory.
        with tempfile.NamedTemporaryFile(prefix=".dagflow_cache_probe-", suffix=".tmp", dir=root) as probe:
            probe.write(b"ok")
            probe.flush()
        return True
    except OSError:
        return False


def etl_cache_root_for_owner(db: Session | None, owner_id: int | None) -> Path:
    user_settings = effective_settings_for_owner(db, owner_id)
    configured = str((user_settings.get("etl") or {}).get("cache_dir") or "").strip()
    if configured:
        root = Path(configured).expanduser()
        if not root.is_absolute():
            root = settings.workspaces_dir / root
    else:
        root = Path(default_etl_cache_dir()).expanduser()
    root = root.resolve()
    private_home = settings.desktop_data_home
    if (private_home is None or root.is_relative_to(private_home)) and _cache_root_is_writable(root):
        return root

    fallback = (settings.workspaces_dir / "etl_cache").expanduser().resolve()
    if private_home is not None and not fallback.is_relative_to(private_home):
        raise OSError("La caché ETL de Dagflow debe estar dentro del perfil de escritorio.")
    if _cache_root_is_writable(fallback):
        return fallback
    if private_home is not None:
        raise OSError("Dagflow no pudo escribir la caché ETL dentro del perfil de escritorio.")

    # Last-resort fallback keeps local executions alive even when the configured
    # user cache and workspace root are unavailable to the backend process.
    emergency = (Path.cwd() / ".dagflow-cache" / "etl_cache").resolve()
    if _cache_root_is_writable(emergency):
        return emergency

    root.mkdir(parents=True, exist_ok=True)
    return root
