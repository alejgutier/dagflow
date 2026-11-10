"""Real Harbor runner for exported Dagflow projects."""
from __future__ import annotations

import inspect
import os
import sys
from importlib import metadata
from pathlib import Path
from typing import Any, Mapping

from .common import (
    as_mapping,
    bool_value,
    first_value,
    main_from_spec,
    resolve_secret,
    single_or_list,
    split_values,
)


HARBOR_RESULT_PREFIX = "__DAGFLOW_HARBOR_RESULT__"
HARBOR_OPERATIONS = {
    "migrate_to_cdp": "migrate_to_cdp",
    "migrate_to_onprem": "migrate_to_onprem",
    "download_onprem": "download_table",
    "download_cdp": "download_table_from_cdp",
    "list_partitions": "list_partitions",
}
MIGRATION_OPERATIONS = {"migrate_to_cdp", "migrate_to_onprem"}
DOWNLOAD_OPERATIONS = {"download_onprem", "download_cdp"}
PASSWORD_OPERATIONS = MIGRATION_OPERATIONS | DOWNLOAD_OPERATIONS


def _parse_partition_mapping(raw: Any) -> dict[str, list[str]]:
    if raw is None or str(raw).strip() == "":
        return {}
    if isinstance(raw, Mapping):
        return {str(key): split_values(value) for key, value in raw.items()}
    import json

    text = str(raw).strip()
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        parsed = None
    if isinstance(parsed, Mapping):
        return {str(key): split_values(value) for key, value in parsed.items()}

    mapping: dict[str, list[str]] = {}
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        separator = "=" if "=" in line else ":"
        if separator not in line:
            raise RuntimeError("Harbor partitions_by_table debe usar tabla=part1,part2.")
        table, values = line.split(separator, 1)
        if table.strip():
            mapping[table.strip()] = split_values(values)
    return mapping


def _partitions(spec: Mapping[str, Any], config: Mapping[str, Any]) -> tuple[Any | None, str]:
    payload = as_mapping(spec.get("partitions"))
    mode = str(first_value(payload.get("mode"), config.get("partition_mode"), default="none")).strip()
    if mode == "none":
        return None, mode
    if mode == "list":
        values = split_values(first_value(payload.get("values"), config.get("partitions")))
        return (values or None), mode
    if mode == "range":
        values = split_values(first_value(payload.get("values"), config.get("partitions")))
        start = str(first_value(config.get("partition_start"), values[0] if values else None, default="")).strip()
        end = str(first_value(config.get("partition_end"), values[1] if len(values) > 1 else None, default="")).strip()
        if not start or not end:
            raise RuntimeError("Harbor partition range requiere inicio y fin.")
        return [start, end], mode
    if mode == "per_table":
        mapping = _parse_partition_mapping(first_value(payload.get("by_table"), config.get("partitions_by_table")))
        return (mapping or None), mode
    raise RuntimeError("Harbor partition_mode debe ser none, list, range o per_table.")


def _import_harbor_functions() -> dict[str, Any]:
    try:
        from harbor_transporter import (
            download_table,
            download_table_from_cdp,
            list_partitions,
            migrate_to_cdp,
            migrate_to_onprem,
        )
    except ImportError as exc:
        raise RuntimeError(
            "No se pudo importar harbor_transporter. Instala harbor-transporter en el runtime corporativo."
        ) from exc
    return {
        "download_table": download_table,
        "download_table_from_cdp": download_table_from_cdp,
        "list_partitions": list_partitions,
        "migrate_to_cdp": migrate_to_cdp,
        "migrate_to_onprem": migrate_to_onprem,
    }


def _failed(value: Any) -> bool:
    if isinstance(value, list):
        return any(_failed(item) for item in value)
    if isinstance(value, Mapping):
        # Keep aligned with the desktop executor's embedded Harbor runner.
        # Partial or skipped work must fail even when the library did not raise.
        status = str(value.get("status") or value.get("state") or value.get("result") or "").strip().lower()
        if status in {"failed", "failure", "error", "fail", "ko", "partial", "skipped"}:
            return True
        if value.get("success") is False or value.get("ok") is False:
            return True
        exit_code = value.get("exit_code")
        if exit_code not in (None, 0, "0"):
            return True
    return False


def _has_skipped(value: Any) -> bool:
    if isinstance(value, list):
        return any(_has_skipped(item) for item in value)
    return isinstance(value, Mapping) and str(
        value.get("status") or value.get("state") or value.get("result") or ""
    ).strip().lower() == "skipped"


def _migration_kwargs_for_sdk(function: Any, kwargs: dict[str, Any]) -> dict[str, Any]:
    """Keep same-zone legacy migrations compatible with older Harbor releases."""
    try:
        parameters = inspect.signature(function).parameters
    except (TypeError, ValueError):
        # Keep the requested zone when the SDK exposes no inspectable signature.
        # Never retry a migration after a keyword error from an opaque callable.
        return kwargs
    accepts_target_zone = (
        "target_process_zone" in parameters
        and parameters["target_process_zone"].kind is not inspect.Parameter.POSITIONAL_ONLY
    ) or any(parameter.kind is inspect.Parameter.VAR_KEYWORD for parameter in parameters.values())
    if accepts_target_zone:
        return kwargs
    if kwargs["target_process_zone"] != kwargs["process_zone"]:
        raise RuntimeError(
            "La version instalada de harbor-transporter no admite target_process_zone; "
            "actualizala antes de migrar entre zonas de proceso distintas."
        )
    return {key: value for key, value in kwargs.items() if key != "target_process_zone"}


def run(spec: Mapping[str, Any]) -> Mapping[str, Any]:
    config = as_mapping(spec.get("config"))
    source = as_mapping(spec.get("source"))
    target = as_mapping(spec.get("target"))
    operation = str(first_value(spec.get("operation"), config.get("operation"), default="migrate_to_cdp")).strip()
    if operation not in HARBOR_OPERATIONS:
        raise RuntimeError(f"Operacion Harbor no soportada: {operation}")

    source_tables = split_values(first_value(source.get("table"), config.get("source_table")))
    if not source_tables:
        raise RuntimeError("Harbor requiere source_table.")
    source_table: str | list[str] = single_or_list(source_tables)
    source_dsn = str(first_value(source.get("dsn"), config.get("source_dsn"), config.get("source_connection_dsn"), os.environ.get("DAGFLOW_HARBOR_SOURCE_DSN"), default="")).strip()
    if not source_dsn:
        raise RuntimeError("Harbor requiere source_dsn resuelto.")

    process_zone = str(first_value(source.get("process_zone"), config.get("process_zone"), os.environ.get("DAGFLOW_HARBOR_PROCESS_ZONE"), default="")).strip()
    if operation != "list_partitions" and not process_zone:
        raise RuntimeError("Harbor requiere process_zone.")

    target_process_zone = process_zone
    if operation in MIGRATION_OPERATIONS:
        if "process_zone" in target:
            target_process_zone = str(target["process_zone"] or "").strip()
        elif "target_process_zone" in config:
            target_process_zone = str(config["target_process_zone"] or "").strip()
        if not target_process_zone:
            raise RuntimeError("Harbor migration requiere target_process_zone.")

    partitions, partition_kind = _partitions(spec, config)
    kwargs: dict[str, Any] = {"source_table": source_table, "source_dsn": source_dsn}

    if operation in MIGRATION_OPERATIONS:
        target_tables = split_values(first_value(target.get("table"), config.get("target_table")))
        if not target_tables:
            raise RuntimeError("Harbor migration requiere target_table.")
        if len(source_tables) > 1 and len(target_tables) not in {1, len(source_tables)}:
            raise RuntimeError("Harbor batch requiere una tabla destino o la misma cantidad que origen.")
        target_dsn = str(first_value(target.get("dsn"), config.get("target_dsn"), config.get("target_connection_dsn"), os.environ.get("DAGFLOW_HARBOR_TARGET_DSN"), default="")).strip()
        if not target_dsn:
            raise RuntimeError("Harbor migration requiere target_dsn.")
        password = resolve_secret(
            spec,
            first_value(config.get("onprem_password"), config.get("onprem_password_secret_id")),
            env_fallbacks=["DAGFLOW_HARBOR_ONPREM_PASSWORD"],
        )
        kwargs.update(
            {
                "target_table": single_or_list(target_tables),
                "target_dsn": target_dsn,
                "process_zone": process_zone,
                "target_process_zone": target_process_zone,
                "onprem_password": password or "env:DAGFLOW_HARBOR_ONPREM_PASSWORD",
                "return_details": True,
            }
        )
        if operation == "migrate_to_cdp":
            kwargs["webhdfs_url"] = str(config.get("webhdfs_url") or "").strip() or None
        if partitions is not None:
            kwargs["partitions"] = tuple(partitions) if partition_kind == "range" and isinstance(partitions, list) else partitions
        if isinstance(source_table, list):
            kwargs["fail_fast"] = bool_value(config.get("fail_fast"), False)
    elif operation in DOWNLOAD_OPERATIONS:
        fmt = str(config.get("fmt") or "parquet").strip().lower()
        strategy = str(config.get("strategy") or "multiple").strip().lower()
        if fmt not in {"csv", "parquet"}:
            raise RuntimeError("Harbor download fmt debe ser csv o parquet.")
        if strategy not in {"single", "multiple"}:
            raise RuntimeError("Harbor download strategy debe ser single o multiple.")
        kwargs.update({"process_zone": process_zone, "fmt": fmt, "strategy": strategy, "return_details": True})
        if operation in PASSWORD_OPERATIONS:
            password = resolve_secret(
                spec,
                first_value(config.get("onprem_password"), config.get("onprem_password_secret_id")),
                env_fallbacks=["DAGFLOW_HARBOR_ONPREM_PASSWORD"],
            )
            kwargs["onprem_password"] = password or "env:DAGFLOW_HARBOR_ONPREM_PASSWORD"
        if config.get("output_dir"):
            output_dir = Path(str(config.get("output_dir"))).expanduser()
            kwargs["output_dir"] = str(output_dir)
        if fmt == "csv" and config.get("delimiter"):
            kwargs["delimiter"] = str(config.get("delimiter"))
        if partitions is not None:
            kwargs["partitions"] = tuple(partitions) if partition_kind == "range" and isinstance(partitions, list) else partitions
        if operation == "download_onprem" and isinstance(source_table, list):
            kwargs["fail_fast"] = bool_value(config.get("fail_fast"), False)

    function_name = HARBOR_OPERATIONS[operation]
    funcs = _import_harbor_functions()
    try:
        version = metadata.version("harbor-transporter")
    except metadata.PackageNotFoundError:
        version = "no disponible"
    print(f"[dagflow] harbor-transporter version: {version}", flush=True)
    print(f"[dagflow] Harbor runner: {operation} usando {function_name}", flush=True)
    function = funcs[function_name]
    if operation in MIGRATION_OPERATIONS:
        kwargs = _migration_kwargs_for_sdk(function, kwargs)
    result = function(**kwargs)
    if _has_skipped(result):
        print("[dagflow] Harbor devolvió skipped. Revise el motivo del reporte y el estado del destino "
              "antes de reintentar sobre la misma tabla. Dagflow no renombró ni eliminó el destino "
              "y no cambió la configuración para forzar la carga.", file=sys.stderr, flush=True)
    if _failed(result):
        raise RuntimeError(f"Harbor finalizo con estado fallido: {result}")
    return {
        "operation": operation,
        "function_name": function_name,
        "partition_kind": partition_kind,
        "result": result,
        "progress": 100,
    }


def main(argv: list[str] | None = None) -> int:
    return main_from_spec(argv, adapter="harbor", marker=HARBOR_RESULT_PREFIX, run=run, xcom_key="harbor")


if __name__ == "__main__":
    raise SystemExit(main())
