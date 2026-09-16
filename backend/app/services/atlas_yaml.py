"""Helpers for Atlas Generator YAML inspection and runtime rendering."""
from __future__ import annotations

import copy
import re
from pathlib import Path
from pathlib import PurePosixPath, PureWindowsPath
from typing import Any

import yaml

from ..config import settings


YamlDict = dict[str, Any]


class AtlasYamlError(ValueError):
    """Raised when an Atlas YAML file cannot be inspected or rendered."""


def _normalize_common_yaml_typos(raw_text: str) -> tuple[str, list[str]]:
    """Apply tiny, conservative fixes for YAML typos seen in Atlas configs."""
    warnings: list[str] = []
    fixed_lines: list[str] = []
    for line_number, line in enumerate(raw_text.splitlines(keepends=True), start=1):
        line_body = line.rstrip("\r\n")
        newline = line[len(line_body) :]
        match = re.match(
            r"^(\s*)([A-Za-z_][A-Za-z0-9_.-]*)\s*;\s*(.*?)\s*$",
            line_body,
        )
        if match:
            indent, key, value = match.groups()
            fixed_lines.append(f"{indent}{key}: {value}{newline}")
            warnings.append(
                f"Línea {line_number}: se interpretó '{key}; {value}' como '{key}: {value}'."
            )
        else:
            fixed_lines.append(line)
    return "".join(fixed_lines), warnings


def _coerce_path(path: str | None) -> Path | None:
    if not path:
        return None
    candidate = Path(path).expanduser()
    suffix = candidate.suffix.lower()
    if suffix not in {".yaml", ".yml"}:
        raise AtlasYamlError("El archivo debe tener extensión .yaml o .yml.")
    return candidate


def _looks_like_windows_path(value: str) -> bool:
    return bool(re.match(r"^[A-Za-z]:[\\/]", value)) or "\\" in value


def _map_host_path(raw_path: str) -> Path | None:
    host_root = settings.local_projects_host_root
    container_root = settings.local_projects_container_root
    if not host_root or not container_root:
        return None

    try:
        if _looks_like_windows_path(raw_path) or _looks_like_windows_path(host_root):
            source = PureWindowsPath(raw_path)
            root = PureWindowsPath(host_root)
            source_parts = [part.lower() for part in source.parts]
            root_parts = [part.lower() for part in root.parts]
            if source_parts[: len(root_parts)] != root_parts:
                return None
            relative_parts = source.parts[len(root.parts) :]
            return Path(container_root).joinpath(*relative_parts)

        source = PurePosixPath(str(Path(raw_path).expanduser()))
        root = PurePosixPath(str(Path(host_root).expanduser()))
        relative = source.relative_to(root)
        return Path(container_root).joinpath(*relative.parts)
    except (TypeError, ValueError):
        return None


def resolve_yaml_path(path: str) -> Path:
    candidate = _coerce_path(path)
    if candidate is None:
        raise AtlasYamlError("La ruta del YAML es obligatoria.")
    mapped = _map_host_path(path)
    permission_errors: list[str] = []
    for option in (mapped, candidate):
        if not option:
            continue
        try:
            if option.exists() and option.is_file():
                return option
        except PermissionError as exc:
            permission_errors.append(f"{option}: {exc}")
        except OSError as exc:
            permission_errors.append(f"{option}: {exc}")
    checked = ", ".join(str(option) for option in (mapped, candidate) if option)
    if permission_errors:
        raise AtlasYamlError(
            "Dagflow no tiene permisos para leer esa ruta desde el backend. "
            "Usa el botón Explorar para cargar el YAML desde tu computador o mueve el archivo "
            f"a una carpeta montada/accesible. Checked: {checked}. Detalle: {' | '.join(permission_errors)}"
        )
    raise AtlasYamlError(f"No se encontró el YAML: {path}. Checked: {checked}")


def read_yaml_text(path: str) -> str:
    candidate = resolve_yaml_path(path)
    try:
        return candidate.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        return candidate.read_text()
    except PermissionError as exc:
        raise AtlasYamlError(
            f"Dagflow no tiene permisos para leer el YAML: {candidate}. Usa Explorar para cargarlo desde tu computador."
        ) from exc
    except OSError as exc:
        raise AtlasYamlError(f"No se pudo leer el YAML {candidate}: {exc}") from exc


def load_yaml_document(*, yaml_path: str | None = None, yaml_text: str | None = None) -> YamlDict:
    raw_text = yaml_text if yaml_text is not None else read_yaml_text(str(yaml_path or ""))
    normalized_text, _warnings = _normalize_common_yaml_typos(raw_text)
    try:
        loaded = yaml.safe_load(normalized_text) or {}
    except yaml.YAMLError as exc:
        raise AtlasYamlError(f"YAML inválido: {exc}") from exc

    if not isinstance(loaded, dict):
        raise AtlasYamlError("El YAML debe ser un objeto con la llave raíz 'modules'.")
    modules = loaded.get("modules")
    if not isinstance(modules, dict):
        raise AtlasYamlError("El YAML debe tener 'modules' como objeto principal.")
    for module_name, module_config in modules.items():
        if not isinstance(module_config, dict):
            raise AtlasYamlError(f"El módulo '{module_name}' debe ser un objeto.")
        features = module_config.get("features")
        if not isinstance(features, (dict, list)):
            raise AtlasYamlError(f"El módulo '{module_name}' debe tener 'features' como objeto o lista.")
    return loaded


def _feature_item_name_and_config(item: Any) -> tuple[str, dict[str, Any]] | None:
    if isinstance(item, str):
        name = item.strip()
        return (name, {}) if name else None
    if not isinstance(item, dict):
        return None
    if "name" in item:
        name = str(item.get("name") or "").strip()
        if not name:
            return None
        explicit_config = item.get("config")
        if isinstance(explicit_config, dict):
            return name, explicit_config
        return name, {key: value for key, value in item.items() if key != "name"}
    if len(item) == 1:
        name, config = next(iter(item.items()))
        name = str(name or "").strip()
        if not name:
            return None
        return name, config if isinstance(config, dict) else {}
    return None


def _feature_entries(features: Any) -> list[tuple[str, dict[str, Any]]]:
    if isinstance(features, dict):
        return [
            (str(name), config if isinstance(config, dict) else {})
            for name, config in features.items()
            if str(name).strip()
        ]
    if isinstance(features, list):
        return [
            entry
            for item in features
            if (entry := _feature_item_name_and_config(item)) is not None
        ]
    return []


def _filter_features(features: Any, selected_names: set[str] | None, overrides: dict[str, Any]) -> Any:
    if isinstance(features, dict):
        filtered = {
            name: feature
            for name, feature in features.items()
            if selected_names is None or str(name) in selected_names
        }
        for feature_name, feature_config in overrides.items():
            if feature_name in filtered:
                filtered[feature_name] = feature_config
        return filtered

    if isinstance(features, list):
        filtered_items: list[Any] = []
        for item in features:
            entry = _feature_item_name_and_config(item)
            if entry is None:
                continue
            feature_name, _feature_config = entry
            if selected_names is not None and feature_name not in selected_names:
                continue
            if feature_name in overrides:
                filtered_items.append({feature_name: overrides[feature_name]})
            else:
                filtered_items.append(item)
        return filtered_items

    return features


def _nested_keys(config: Any) -> list[str]:
    if not isinstance(config, dict):
        return []
    return [
        str(key)
        for key, value in config.items()
        if isinstance(value, (dict, list))
    ]


def summarize_document(document: YamlDict) -> dict[str, Any]:
    modules_payload: list[dict[str, Any]] = []
    modules = document.get("modules") or {}
    for module_name, module_config in modules.items():
        features_payload = []
        for feature_name, config in _feature_entries(module_config.get("features")):
            features_payload.append(
                {
                    "name": str(feature_name),
                    "config": config,
                    "parameter_count": len(config),
                    "nested_keys": _nested_keys(config),
                }
            )
        modules_payload.append(
            {
                "name": str(module_name),
                "features": features_payload,
            }
        )
    return {
        "modules": modules_payload,
        "module_count": len(modules_payload),
        "feature_count": sum(len(module["features"]) for module in modules_payload),
    }


def inspect_atlas_yaml(*, yaml_path: str | None = None, yaml_text: str | None = None) -> dict[str, Any]:
    raw_text = yaml_text if yaml_text is not None else read_yaml_text(str(yaml_path or ""))
    _normalized_text, warnings = _normalize_common_yaml_typos(raw_text)
    document = load_yaml_document(yaml_path=yaml_path, yaml_text=raw_text)
    summary = summarize_document(document)
    return {
        "available": True,
        "yaml_path": str(Path(yaml_path).expanduser()) if yaml_path else None,
        "yaml_text": raw_text,
        "errors": warnings,
        **summary,
    }


def validate_executable_atlas_yaml_summary(summary: dict[str, Any]) -> None:
    modules = summary.get("modules") if isinstance(summary.get("modules"), list) else []
    feature_count = int(summary.get("feature_count") or 0)
    if not modules:
        raise AtlasYamlError("El YAML de Atlas no tiene módulos ejecutables.")
    empty_modules = [
        str(module.get("name") or "")
        for module in modules
        if isinstance(module, dict) and not module.get("features")
    ]
    if feature_count <= 0:
        raise AtlasYamlError(
            "El YAML de Atlas quedó sin features ejecutables. "
            "Revisa la sección modules -> módulo -> features o limpia los filtros de módulos/features en Dagflow."
        )
    if empty_modules:
        raise AtlasYamlError(
            "El YAML de Atlas contiene módulo(s) sin features ejecutables: "
            f"{', '.join(name for name in empty_modules if name) or 'sin nombre'}."
        )


def _normalize_selected_features(value: Any) -> dict[str, set[str]]:
    if not isinstance(value, dict):
        return {}
    normalized: dict[str, set[str]] = {}
    for module_name, features in value.items():
        if isinstance(features, list):
            normalized[str(module_name)] = {str(feature) for feature in features if str(feature).strip()}
    return normalized


def _normalize_feature_overrides(value: Any) -> dict[str, dict[str, Any]]:
    if not isinstance(value, dict):
        return {}
    normalized: dict[str, dict[str, Any]] = {}
    for module_name, features in value.items():
        if isinstance(features, dict):
            normalized[str(module_name)] = {
                str(feature_name): feature_config
                for feature_name, feature_config in features.items()
                if isinstance(feature_config, dict)
            }
    return normalized


def render_runtime_yaml(
    *,
    yaml_path: str | None = None,
    yaml_text: str | None = None,
    selected_modules: list[str] | None = None,
    selected_features: dict[str, list[str]] | None = None,
    feature_overrides: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    document = copy.deepcopy(load_yaml_document(yaml_path=yaml_path, yaml_text=yaml_text))
    selected_module_set = {str(module) for module in (selected_modules or []) if str(module).strip()}
    selected_feature_map = _normalize_selected_features(selected_features)
    overrides = _normalize_feature_overrides(feature_overrides)

    modules = document.get("modules") or {}
    if selected_module_set:
        modules = {
            name: module
            for name, module in modules.items()
            if str(name) in selected_module_set
        }
        document["modules"] = modules

    for module_name, module_config in list(modules.items()):
        features = module_config.get("features")
        selected_for_module = selected_feature_map.get(str(module_name))
        filtered_features = _filter_features(
            features,
            selected_for_module if selected_for_module else None,
            overrides.get(str(module_name), {}),
        )
        if not _feature_entries(filtered_features):
            modules.pop(module_name, None)
            continue
        module_config["features"] = filtered_features

    rendered = yaml.safe_dump(
        document,
        allow_unicode=True,
        default_flow_style=False,
        sort_keys=False,
    )
    summary = summarize_document(document)
    validate_executable_atlas_yaml_summary(summary)
    return {
        "yaml_text": rendered,
        **summary,
    }


def overwrite_yaml(path: str, yaml_text: str) -> dict[str, Any]:
    coerced = _coerce_path(path)
    if coerced is None:
        raise AtlasYamlError("La ruta del YAML es obligatoria.")
    load_yaml_document(yaml_text=yaml_text)
    candidate = _map_host_path(path) or coerced
    candidate.parent.mkdir(parents=True, exist_ok=True)
    candidate.write_text(yaml_text, encoding="utf-8")
    return {
        "ok": True,
        "path": str(candidate),
        "bytes": len(yaml_text.encode("utf-8")),
    }
