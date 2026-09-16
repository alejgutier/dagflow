"""Isolated Sparky runner.

This module is executed inside the dedicated Sparky virtualenv. Keep imports
from the main Dagflow backend light so corporate package pins stay isolated.
"""
from __future__ import annotations

import codecs
import json
import os
import sys
import traceback
from pathlib import Path
from typing import Any, Mapping


_FUTURE_FSTRINGS_CODEC_REGISTERED = False


def _ensure_future_fstrings_codec() -> None:
    global _FUTURE_FSTRINGS_CODEC_REGISTERED
    if _FUTURE_FSTRINGS_CODEC_REGISTERED:
        return

    def search_function(encoding: str):
        normalized = encoding.replace("-", "_").lower()
        if normalized == "future_fstrings":
            return codecs.lookup("utf-8")
        return None

    codecs.register(search_function)
    _FUTURE_FSTRINGS_CODEC_REGISTERED = True


def _emit_xcom(key: str, value: Any) -> None:
    print(
        "::dagflow:xcom "
        + json.dumps({"key": key, "value": value}, ensure_ascii=False, separators=(",", ":")),
        flush=True,
    )


def _load_spec(path: Path) -> dict[str, Any]:
    try:
        spec = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise RuntimeError(f"Sparky runner could not read spec: {path}") from exc
    if not isinstance(spec, dict):
        raise RuntimeError("Sparky runner spec must be a JSON object")
    return spec


def _runtime_config(spec: Mapping[str, Any]) -> Mapping[str, Any]:
    runtime = spec.get("instance") or spec.get("runtime")
    if not isinstance(runtime, Mapping):
        raise RuntimeError("Sparky runner spec missing runtime config")
    return runtime


def _call_kwargs(spec: Mapping[str, Any]) -> dict[str, Any]:
    kwargs = spec.get("call_kwargs")
    if not isinstance(kwargs, Mapping):
        raise RuntimeError("Sparky runner spec missing call_kwargs")
    return dict(kwargs)


def _source_path(spec: Mapping[str, Any]) -> Path:
    source = spec.get("source")
    if not isinstance(source, Mapping):
        raise RuntimeError("Sparky runner spec missing source")
    path_value = source.get("path") or source.get("input_path") or source.get("file_path")
    path = Path(str(path_value or "")).expanduser()
    if not path.exists():
        raise RuntimeError(f"Sparky source file does not exist: {path}")
    if not path.is_file():
        raise RuntimeError(f"Sparky source path is not a file: {path}")
    return path


def _sparky_instance(spec: Mapping[str, Any]) -> Any:
    _ensure_future_fstrings_codec()
    environment = str(spec.get("environment") or "onpremise").strip().lower()
    dsn = str(spec.get("dsn") or "").strip()
    username = str(spec.get("username") or "").strip()
    runtime = _runtime_config(spec)

    if environment == "cloud":
        project_name = str(runtime.get("project_name") or "").strip()
        if not project_name:
            raise RuntimeError("Sparky cloud mode requires project_name")
        try:
            from sparky_bc.sparky_cdp import SparkyCDP
        except ImportError as exc:
            raise RuntimeError(
                "El runtime aislado de Sparky no puede importar sparky_bc.sparky_cdp. "
                "Valida DAGFLOW_SPARKY_BC_VERSION, el indice privado de pip y el acceso corporativo."
            ) from exc
        return SparkyCDP(project_name=project_name, username=username, dsn=dsn)

    hostname = str(runtime.get("hostname") or "").strip()
    password_env = str(runtime.get("password_env") or "").strip()
    password = os.environ.get(password_env, "") if password_env else str(runtime.get("password") or "")
    if not hostname:
        raise RuntimeError("Sparky onpremise mode requires hostname")
    if not password:
        raise RuntimeError("Sparky onpremise mode requires password")
    try:
        from sparky_bc import Sparky
    except ImportError as exc:
        raise RuntimeError(
            "El runtime aislado de Sparky no puede importar sparky_bc. "
            "Valida DAGFLOW_SPARKY_BC_VERSION, el indice privado de pip y el acceso corporativo."
        ) from exc
    return Sparky(username=username, dsn=dsn, password=password, hostname=hostname)


def _load_dataframe(path: Path) -> tuple[Any, int, int]:
    try:
        import polars as pl
    except ImportError as exc:
        raise RuntimeError(
            "Sparky dataframe mode requires polars in the isolated Sparky runtime."
        ) from exc

    suffix = path.suffix.lower()
    if suffix == ".parquet":
        frame = pl.read_parquet(path)
    elif suffix == ".csv":
        frame = pl.read_csv(path)
    elif suffix in {".xlsx", ".xlsm"}:
        # Polars defaults to the optional fastexcel engine. The isolated
        # runtime already provisions openpyxl, so select it explicitly.
        frame = pl.read_excel(path, engine="openpyxl")
    elif suffix == ".xls":
        import pandas as pd

        frame = pl.from_pandas(pd.read_excel(path, engine="xlrd"))
    else:
        try:
            frame = pl.read_parquet(path)
        except Exception as exc:
            raise RuntimeError(f"Sparky could not read dataframe cache file: {path}") from exc
    row_count = int(getattr(frame, "height", 0) or 0)
    column_count = len(getattr(frame, "columns", []) or [])
    return frame, row_count, column_count


def _to_sparky_dataframe(frame: Any) -> Any:
    """Return the dataframe shape expected by sparky-bc subir_df."""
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
        "Sparky dataframe mode could not convert the cached dataframe to pandas. "
        "The isolated runtime must include pandas/pyarrow compatible with sparky-bc."
    )


def run(spec: Mapping[str, Any]) -> dict[str, Any]:
    environment = str(spec.get("environment") or "onpremise").strip().lower()
    upload_mode = str(spec.get("upload_mode") or "dataframe").strip().lower()
    target_table = str(spec.get("target_table") or "").strip()
    dsn = str(spec.get("dsn") or "").strip()
    username = str(spec.get("username") or "").strip()
    call_kwargs = _call_kwargs(spec)
    source_path = _source_path(spec)
    sparky = _sparky_instance(spec)

    print(f"[dagflow] Sparky isolated runner started ({environment}/{upload_mode})", flush=True)
    outputs: dict[str, Any] = {
        "target_table": target_table,
        "upload_mode": upload_mode,
        "environment": environment,
        "dsn": dsn,
        "username": username,
    }

    if upload_mode == "dataframe":
        frame, row_count, column_count = _load_dataframe(source_path)
        print(
            f"[dagflow] Uploading dataframe cache with Sparky: "
            f"{row_count} row(s), {column_count} column(s)",
            flush=True,
        )
        result = sparky.subir_df(_to_sparky_dataframe(frame), **call_kwargs)
        outputs["row_count"] = row_count
        outputs["column_count"] = column_count
    elif upload_mode == "csv":
        print(f"[dagflow] Uploading CSV with Sparky: {source_path}", flush=True)
        result = sparky.subir_csv(str(source_path), **call_kwargs)
    elif upload_mode == "excel":
        print(f"[dagflow] Uploading Excel with Sparky: {source_path}", flush=True)
        result = sparky.subir_excel(str(source_path), **call_kwargs)
    else:
        raise RuntimeError("Sparky upload_mode must be dataframe, csv or excel")

    outputs["result"] = "" if result is None else str(result)
    outputs["progress"] = 100
    return outputs


def main(argv: list[str] | None = None) -> int:
    args = list(argv if argv is not None else sys.argv[1:])
    if len(args) != 1:
        print("[dagflow] Usage: python -m app.engine.sparky_runner spec.json", file=sys.stderr)
        return 2

    try:
        outputs = run(_load_spec(Path(args[0]).expanduser()))
    except Exception as exc:
        print(f"[dagflow] Sparky runner failed: {type(exc).__name__}: {exc}", file=sys.stderr)
        traceback.print_exc()
        return 1

    print("__DAGFLOW_SPARKY_RESULT__ " + json.dumps(outputs, ensure_ascii=False, default=str), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
