"""Real Sparky runner for exported Dagflow projects."""
from __future__ import annotations

import codecs
import os
import sys
from pathlib import Path
from typing import Any, Mapping

from .common import (
    as_mapping,
    bool_value,
    first_value,
    main_from_spec,
    resolve_secret,
    split_values,
)


_FUTURE_FSTRINGS_CODEC_REGISTERED = False
SPARKY_RESULT_PREFIX = "__DAGFLOW_SPARKY_RESULT__"


def _ensure_future_fstrings_codec() -> None:
    global _FUTURE_FSTRINGS_CODEC_REGISTERED
    if _FUTURE_FSTRINGS_CODEC_REGISTERED:
        return

    def search_function(encoding: str):
        if encoding.replace("-", "_").lower() == "future_fstrings":
            return codecs.lookup("utf-8")
        return None

    codecs.register(search_function)
    _FUTURE_FSTRINGS_CODEC_REGISTERED = True


def _parse_extra_options(value: Any) -> dict[str, Any]:
    if value is None:
        return {}
    if isinstance(value, Mapping):
        return {str(key): raw for key, raw in value.items() if str(key).strip()}
    text = str(value).strip()
    if not text:
        return {}
    import json

    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        parsed = None
    if isinstance(parsed, Mapping):
        return {str(key): raw for key, raw in parsed.items() if str(key).strip()}

    options: dict[str, Any] = {}
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        separator = "=" if "=" in line else ":"
        if separator not in line:
            raise RuntimeError(f"Opcion Sparky invalida '{line}'. Usa key=value.")
        key, raw_value = line.split(separator, 1)
        key = key.strip()
        value_text = raw_value.strip()
        if not key:
            raise RuntimeError("Opcion Sparky con key vacia.")
        lowered = value_text.lower()
        if lowered in {"true", "false"}:
            options[key] = lowered == "true"
        elif lowered in {"none", "null"}:
            options[key] = None
        else:
            try:
                options[key] = json.loads(value_text)
            except json.JSONDecodeError:
                options[key] = value_text
    return options


def _source_path(spec: Mapping[str, Any], upload_mode: str) -> Path:
    source = as_mapping(spec.get("source"))
    config = as_mapping(spec.get("config"))
    raw_path = first_value(
        source.get("path"),
        source.get("input_path"),
        source.get("file_path"),
        config.get("input_path") if upload_mode == "dataframe" else None,
        config.get("file_path"),
        config.get("dataset_path"),
        config.get("source_path"),
    )
    path = Path(str(raw_path or "")).expanduser()
    if not path.exists():
        raise RuntimeError(f"Archivo fuente de Sparky no existe: {path}")
    if not path.is_file():
        raise RuntimeError(f"Ruta fuente de Sparky no es archivo: {path}")
    return path


def _load_dataframe(path: Path) -> tuple[Any, int, int]:
    try:
        import polars as pl
    except ImportError as exc:
        raise RuntimeError(
            "Sparky dataframe requiere polars instalado en el runtime corporativo."
        ) from exc

    suffix = path.suffix.lower()
    if suffix == ".parquet":
        frame = pl.read_parquet(path)
    elif suffix == ".csv":
        frame = pl.read_csv(path)
    elif suffix in {".xlsx", ".xls"}:
        frame = pl.read_excel(path)
    else:
        frame = pl.read_parquet(path)
    return frame, int(getattr(frame, "height", 0) or 0), len(getattr(frame, "columns", []) or [])


def _to_sparky_dataframe(frame: Any) -> Any:
    """Convert Polars to pandas only at the last possible moment."""
    if hasattr(frame, "to_csv"):
        return frame
    if hasattr(frame, "to_pandas"):
        try:
            return frame.to_pandas(use_pyarrow_extension_array=True)
        except TypeError:
            return frame.to_pandas()
        except ModuleNotFoundError:
            try:
                return frame.to_pandas(use_pyarrow_extension_array=False)
            except TypeError:
                return frame.to_pandas()
    raise RuntimeError(
        "No se pudo convertir el dataframe a pandas para sparky-bc. "
        "Instala pandas y pyarrow compatibles en el runtime corporativo."
    )


def _username(config: Mapping[str, Any], spec: Mapping[str, Any]) -> str:
    return str(
        first_value(
            spec.get("username"),
            config.get("username"),
            os.environ.get("DAGFLOW_LOCAL_USER"),
            os.environ.get("USERNAME"),
            os.environ.get("USER"),
            Path.home().name,
            default="dagflow",
        )
    ).strip()


def _sparky_instance(spec: Mapping[str, Any]) -> Any:
    _ensure_future_fstrings_codec()
    config = as_mapping(spec.get("config"))
    runtime = as_mapping(spec.get("instance")) or as_mapping(spec.get("runtime"))
    connection = as_mapping(spec.get("connection"))
    environment = str(first_value(config.get("environment"), spec.get("environment"), runtime.get("environment"), default="onpremise")).strip().lower()
    dsn = str(first_value(connection.get("dsn"), spec.get("dsn"), config.get("dsn"), config.get("connection_dsn"), default="")).strip()
    username = _username(config, spec)

    if environment == "cloud":
        project_name = str(first_value(runtime.get("project_name"), config.get("project_name"), default="")).strip()
        if not project_name:
            raise RuntimeError("Sparky cloud requiere project_name.")
        try:
            from sparky_bc.sparky_cdp import SparkyCDP
        except ImportError as exc:
            raise RuntimeError(
                "No se pudo importar sparky_bc.sparky_cdp. Instala sparky-bc en el runtime corporativo."
            ) from exc
        return SparkyCDP(project_name=project_name, username=username, dsn=dsn)

    hostname = str(first_value(connection.get("host"), runtime.get("hostname"), runtime.get("host"), config.get("hostname"), config.get("host"), config.get("sparky_host"), os.environ.get("DAGFLOW_SPARKY_HOST"), default="")).strip()
    password = resolve_secret(
        spec,
        first_value(runtime.get("password"), config.get("password"), config.get("password_secret_id"), config.get("onprem_password_secret_id")),
        env_fallbacks=["DAGFLOW_SPARKY_ONPREM_PASSWORD", "DAGFLOW_SPARKY_PASSWORD"],
    )
    if not hostname:
        raise RuntimeError("Sparky onpremise requiere host/hostname.")
    if not password:
        raise RuntimeError("Sparky onpremise requiere password resuelto por secreto o entorno.")
    try:
        from sparky_bc import Sparky
    except ImportError as exc:
        raise RuntimeError(
            "No se pudo importar sparky_bc. Instala sparky-bc en el runtime corporativo."
        ) from exc
    return Sparky(username=username, dsn=dsn, password=password, hostname=hostname)


def _call_kwargs(spec: Mapping[str, Any], upload_mode: str) -> dict[str, Any]:
    legacy = spec.get("call_kwargs")
    if isinstance(legacy, Mapping):
        return dict(legacy)

    config = as_mapping(spec.get("config"))
    target = as_mapping(spec.get("target"))
    table = str(first_value(target.get("table"), config.get("target_table"), config.get("table"), config.get("nombre_tabla"), default="")).strip()
    if not table:
        raise RuntimeError("Sparky requiere tabla destino.")
    write_mode = str(first_value(target.get("mode"), config.get("modo"), config.get("write_mode"), default="overwrite")).strip().lower()
    if write_mode not in {"overwrite", "append"}:
        write_mode = "overwrite"

    kwargs: dict[str, Any] = {
        "nombre_tabla": table,
        "spark_options": str(config.get("spark_options") or ""),
        "modo": write_mode,
    }
    partition = split_values(first_value(target.get("partition"), config.get("partition"), config.get("partitions")))
    if partition:
        kwargs["particion"] = partition
    kwargs.update(_parse_extra_options(config.get("extra_options") or config.get("sparky_options") or config.get("kwargs")))
    if upload_mode == "dataframe" and bool_value(config.get("parquet"), False):
        kwargs["parquet"] = True
    if upload_mode == "csv":
        kwargs["header"] = bool_value(config.get("csv_header"), True)
        kwargs["sep"] = str(config.get("csv_sep") or ";")
        if config.get("encoding"):
            kwargs["encoding"] = str(config.get("encoding"))
    if upload_mode == "excel" and config.get("sheet_name") not in (None, ""):
        sheet = str(config.get("sheet_name")).strip()
        kwargs["sheetname"] = int(sheet) if sheet.isdigit() else sheet
    return kwargs


def run(spec: Mapping[str, Any]) -> Mapping[str, Any]:
    config = as_mapping(spec.get("config"))
    source = as_mapping(spec.get("source"))
    target = as_mapping(spec.get("target"))
    connection = as_mapping(spec.get("connection"))
    environment = str(first_value(config.get("environment"), spec.get("environment"), default="onpremise")).strip().lower()
    upload_mode = str(first_value(source.get("upload_mode"), config.get("upload_mode"), spec.get("upload_mode"), default="dataframe")).strip().lower()
    if upload_mode not in {"dataframe", "csv", "excel"}:
        raise RuntimeError("Sparky upload_mode debe ser dataframe, csv o excel.")
    call_kwargs = _call_kwargs(spec, upload_mode)
    source_path = _source_path(spec, upload_mode)
    sparky = _sparky_instance(spec)

    target_table = str(first_value(target.get("table"), config.get("target_table"), config.get("nombre_tabla"), default="")).strip()
    dsn = str(first_value(connection.get("dsn"), spec.get("dsn"), config.get("dsn"), default="")).strip()
    print(f"[dagflow] Sparky runner iniciado ({environment}/{upload_mode})", flush=True)
    outputs: dict[str, Any] = {
        "target_table": target_table,
        "upload_mode": upload_mode,
        "environment": environment,
        "dsn": dsn,
        "username": _username(config, spec),
    }
    if upload_mode == "dataframe":
        frame, row_count, column_count = _load_dataframe(source_path)
        print(f"[dagflow] Subiendo dataframe con Sparky: {row_count} fila(s), {column_count} columna(s)", flush=True)
        result = sparky.subir_df(_to_sparky_dataframe(frame), **call_kwargs)
        outputs.update({"row_count": row_count, "column_count": column_count})
    elif upload_mode == "csv":
        print(f"[dagflow] Subiendo CSV con Sparky: {source_path}", flush=True)
        result = sparky.subir_csv(str(source_path), **call_kwargs)
    else:
        print(f"[dagflow] Subiendo Excel con Sparky: {source_path}", flush=True)
        result = sparky.subir_excel(str(source_path), **call_kwargs)
    outputs["result"] = "" if result is None else str(result)
    outputs["progress"] = 100
    return outputs


def main(argv: list[str] | None = None) -> int:
    return main_from_spec(argv, adapter="sparky", marker=SPARKY_RESULT_PREFIX, run=run, xcom_key="sparky")


if __name__ == "__main__":
    raise SystemExit(main())

