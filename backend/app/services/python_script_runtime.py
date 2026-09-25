"""Execution-scoped runtime contract for Python Script nodes."""
from __future__ import annotations

import json
import ast
import io
import os
import re
import shutil
import tempfile
import tokenize
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterator, Mapping


PARAMETERS_FILE_ENV = "DAGFLOW_PARAMETERS_FILE"
DATASETS_FILE_ENV = "DAGFLOW_DATASETS_FILE"
DATAFRAME_OUTPUT_PATH_ENV = "DAGFLOW_DATAFRAME_OUTPUT_PATH"
WORKFLOW_ID_ENV = "DAGFLOW_WORKFLOW_ID"
EXECUTION_ID_ENV = "DAGFLOW_EXECUTION_ID"
NODE_KEY_ENV = "DAGFLOW_NODE_KEY"

# These names are populated afresh by the loop runner for every iteration.
_LOOP_PARAMETER_NAMES = (
    "item", "index", "total", "label", "date", "year", "month", "day",
    "is_first", "is_last",
)
_LOOP_PLACEHOLDER = re.compile(
    r"(?<!\*)\*\*\*("
    + "|".join(
        re.escape(part + name)
        for part in ("loop.", "loop_")
        for name in _LOOP_PARAMETER_NAMES
    )
    + r")(?![A-Za-z0-9_])"
)

_PREPARED_SCRIPT_RUNNER = '''\
import pathlib
import sys

original_path = pathlib.Path(sys.argv[1])
prepared_path = pathlib.Path(sys.argv[2])
sys.argv = [str(original_path), *sys.argv[3:]]
sys.path[0] = str(original_path.parent)
__file__ = str(original_path)
exec(compile(prepared_path.read_text(encoding="utf-8"), str(original_path), "exec"), globals())
'''


def prepare_python_script_source(source: str) -> str:
    """Make loop placeholders usable in Python without inserting values into code.

    Bare placeholders become typed parameter lookups. Placeholders in ordinary
    string literals become string expressions. Comments are left untouched.
    The parameter file in the child process supplies this iteration's values.
    """
    if "***loop" not in source:
        return source

    lines = source.splitlines(keepends=True)
    starts = [0]
    for line in lines:
        starts.append(starts[-1] + len(line))

    def offset(position: tuple[int, int]) -> int:
        line, column = position
        return starts[line - 1] + column

    protected: list[tuple[int, int]] = []
    replacements: list[tuple[int, int, str]] = []
    try:
        tokens = tokenize.generate_tokens(io.StringIO(source).readline)
        for token in tokens:
            if token.type not in (tokenize.STRING, tokenize.COMMENT):
                continue
            start, end = offset(token.start), offset(token.end)
            protected.append((start, end))
            if token.type != tokenize.STRING or "***loop" not in token.string:
                continue
            try:
                literal = ast.literal_eval(token.string)
            except (SyntaxError, ValueError):
                # F-strings and malformed literals retain normal Python behavior.
                continue
            if not isinstance(literal, str):
                continue
            matches = list(_LOOP_PLACEHOLDER.finditer(literal))
            if not matches:
                continue
            pieces: list[str] = []
            cursor = 0
            for match in matches:
                pieces.append(repr(literal[cursor:match.start()]))
                pieces.append(f'str(__import__("dagflow_runtime").param({match.group(1)!r}))')
                cursor = match.end()
            pieces.append(repr(literal[cursor:]))
            replacements.append((start, end, "(" + " + ".join(pieces) + ")"))
    except (tokenize.TokenError, IndentationError):
        # The regular compiler reports syntax errors, including incomplete code.
        return source

    for match in _LOOP_PLACEHOLDER.finditer(source):
        if any(start <= match.start() < end for start, end in protected):
            continue
        replacements.append(
            (match.start(), match.end(), f'__import__("dagflow_runtime").param({match.group(1)!r})')
        )

    for start, end, replacement in sorted(replacements, reverse=True):
        source = source[:start] + replacement + source[end:]
    return source


def python_script_command(
    python: str,
    original_path: Path,
    runtime_directory: Path,
    position: int,
    args: list[str],
) -> list[str]:
    """Run an isolated prepared copy only when the source uses loop tokens."""
    with tokenize.open(original_path) as handle:
        source = handle.read()
    prepared = prepare_python_script_source(source)
    if prepared == source:
        return [python, str(original_path), *args]
    prepared_path = runtime_directory / f"prepared_{position}.py"
    prepared_path.write_text(prepared, encoding="utf-8")
    try:
        prepared_path.chmod(0o600)
    except OSError:
        pass
    return [python, "-c", _PREPARED_SCRIPT_RUNNER, str(original_path), str(prepared_path), *args]

_RUNTIME_MODULE = '''\
"""Dagflow runtime values injected for the current Python Script execution."""
from __future__ import annotations

import json
import os
from pathlib import Path
from types import MappingProxyType
from uuid import uuid4


def _load_parameters():
    payload_path = os.environ.get("DAGFLOW_PARAMETERS_FILE", "").strip()
    if not payload_path:
        raise RuntimeError("DAGFLOW_PARAMETERS_FILE is not available in this process")
    try:
        payload = json.loads(Path(payload_path).read_text(encoding="utf-8"))
    except Exception as exc:
        raise RuntimeError("Dagflow could not load workflow parameters") from exc
    if not isinstance(payload, dict):
        raise RuntimeError("Dagflow workflow parameters must be a JSON object")
    return payload


_values = _load_parameters()
parameters = MappingProxyType(_values)
_MISSING = object()


def param(name, default=_MISSING):
    """Return a typed workflow parameter or an optional default value."""
    key = str(name)
    if key in parameters:
        return parameters[key]
    if default is not _MISSING:
        return default
    available = ", ".join(sorted(str(item) for item in parameters))
    detail = f" Available parameters: {available}" if available else " No parameters are available."
    raise KeyError(f"Dagflow parameter {key!r} is not available.{detail}")


get_parameter = param
workflow_id = os.environ.get("DAGFLOW_WORKFLOW_ID", "")
execution_id = os.environ.get("DAGFLOW_EXECUTION_ID", "")
node_key = os.environ.get("DAGFLOW_NODE_KEY", "")


def _load_dataset_inputs():
    payload_path = os.environ.get("DAGFLOW_DATASETS_FILE", "").strip()
    if not payload_path:
        return {}
    try:
        payload = json.loads(Path(payload_path).read_text(encoding="utf-8"))
    except Exception as exc:
        raise RuntimeError("Dagflow could not load dataframe inputs") from exc
    if not isinstance(payload, dict):
        raise RuntimeError("Dagflow dataframe inputs must be a JSON object")
    return payload


dataset_inputs = MappingProxyType(_load_dataset_inputs())
_dataframe_cache = {}


def _dataset_spec(name=None):
    if not dataset_inputs:
        raise RuntimeError(
            "Este Python Script no tiene un DataFrame conectado. "
            "Conecta un nodo de datos y selecciónalo en la configuración."
        )
    key = str(name or ("df" if "df" in dataset_inputs else next(iter(dataset_inputs))))
    spec = dataset_inputs.get(key)
    if not isinstance(spec, dict):
        available = ", ".join(sorted(dataset_inputs))
        raise KeyError(f"DataFrame {key!r} is not available. Available inputs: {available}")
    path = str(spec.get("path") or "").strip()
    if not path:
        raise RuntimeError(f"El DataFrame {key!r} no tiene una ruta de datos válida.")
    return key, spec, Path(path).expanduser()


def dataset_path(name=None):
    """Return the resolved source path for a configured dataframe input."""
    _key, _spec, path = _dataset_spec(name)
    return str(path)


def dataframe(name=None, engine=None):
    """Load and return a real Polars or Pandas DataFrame."""
    key, spec, path = _dataset_spec(name)
    selected_engine = str(engine or spec.get("engine") or "polars").strip().lower()
    if selected_engine not in {"polars", "pandas"}:
        raise ValueError("DataFrame engine must be 'polars' or 'pandas'")
    cache_key = (key, selected_engine)
    if cache_key in _dataframe_cache:
        return _dataframe_cache[cache_key]
    if not path.exists():
        raise FileNotFoundError(
            f"El DataFrame de entrada no existe en {path}. Ejecuta primero el nodo que lo produce."
        )

    dataset_format = str(spec.get("format") or path.suffix.lstrip(".")).strip().lower()
    try:
        if selected_engine == "polars":
            import polars as pl
            if dataset_format in {"parquet", "pq"}:
                frame = pl.read_parquet(path)
            elif dataset_format in {"csv", "tsv"}:
                frame = pl.read_csv(path, separator="\\t" if dataset_format == "tsv" else ",")
            elif dataset_format in {"jsonl", "ndjson"}:
                frame = pl.read_ndjson(path)
            elif dataset_format == "json":
                frame = pl.read_json(path)
            elif dataset_format in {"arrow", "feather", "ipc"}:
                frame = pl.read_ipc(path)
            elif dataset_format in {"excel", "xlsx", "xlsm"}:
                frame = pl.read_excel(path, engine="openpyxl")
            elif dataset_format == "xls":
                import pandas as pd
                frame = pl.from_pandas(pd.read_excel(path, engine="xlrd"))
            else:
                raise RuntimeError(f"Formato de DataFrame no soportado: {dataset_format or path.suffix}")
        else:
            import pandas as pd
            if dataset_format in {"parquet", "pq"}:
                frame = pd.read_parquet(path)
            elif dataset_format in {"csv", "tsv"}:
                frame = pd.read_csv(path, sep="\\t" if dataset_format == "tsv" else ",")
            elif dataset_format in {"jsonl", "ndjson"}:
                frame = pd.read_json(path, lines=True)
            elif dataset_format == "json":
                frame = pd.read_json(path)
            elif dataset_format in {"arrow", "feather", "ipc"}:
                frame = pd.read_feather(path)
            elif dataset_format in {"excel", "xlsx", "xlsm"}:
                frame = pd.read_excel(path, engine="openpyxl")
            elif dataset_format == "xls":
                frame = pd.read_excel(path, engine="xlrd")
            else:
                raise RuntimeError(f"Formato de DataFrame no soportado: {dataset_format or path.suffix}")
    except ImportError as exc:
        raise RuntimeError(
            f"No está instalada la librería requerida para usar {selected_engine}. "
            "Instálala desde la pestaña pip install del nodo."
        ) from exc

    _dataframe_cache[cache_key] = frame
    return frame


def _emit_xcom(key, value):
    print(
        "::dagflow:xcom " + json.dumps({"key": str(key), "value": value}, ensure_ascii=False, default=str),
        flush=True,
    )


def _frame_schema(frame):
    schema = getattr(frame, "schema", None)
    if schema is not None:
        try:
            return {str(column): str(dtype) for column, dtype in dict(schema).items()}
        except Exception:
            pass
    raw_columns = getattr(frame, "columns", None)
    raw_dtypes = getattr(frame, "dtypes", None)
    columns = list(raw_columns) if raw_columns is not None else []
    dtypes = list(raw_dtypes) if raw_dtypes is not None else []
    return {
        str(column): str(dtypes[index]) if index < len(dtypes) else "unknown"
        for index, column in enumerate(columns)
    }


def publish_dataframe(frame):
    """Atomically publish a transformed Polars/Pandas frame for downstream nodes."""
    raw_output = os.environ.get("DAGFLOW_DATAFRAME_OUTPUT_PATH", "").strip()
    if not raw_output:
        raise RuntimeError("Dagflow did not provide a managed output path for this Python Script")
    output_path = Path(raw_output).expanduser()
    output_path.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = output_path.with_name(f".{output_path.name}.{uuid4().hex}.tmp")
    schema = _frame_schema(frame)
    row_count = None
    memory_bytes = None
    try:
        module_name = type(frame).__module__.split(".", 1)[0]
        class_name = type(frame).__name__
        if module_name == "polars" and class_name == "LazyFrame":
            frame.sink_parquet(temporary_path)
        elif hasattr(frame, "write_parquet"):
            frame.write_parquet(temporary_path)
            row_count = getattr(frame, "height", None)
            estimated_size = getattr(frame, "estimated_size", None)
            if callable(estimated_size):
                memory_bytes = int(estimated_size())
        elif hasattr(frame, "to_parquet"):
            frame.to_parquet(temporary_path, index=False)
            row_count = len(frame)
            memory_usage = getattr(frame, "memory_usage", None)
            if callable(memory_usage):
                memory_bytes = int(memory_usage(deep=True).sum())
        else:
            raise TypeError("publish_dataframe expects a Polars or Pandas DataFrame")
        os.replace(temporary_path, output_path)
        if row_count is None:
            try:
                import polars as pl
                row_count = int(pl.scan_parquet(output_path).select(pl.len()).collect().item())
                if not schema:
                    schema = {
                        str(column): str(dtype)
                        for column, dtype in dict(pl.scan_parquet(output_path).collect_schema()).items()
                    }
            except Exception:
                row_count = 0
    finally:
        if temporary_path.exists():
            temporary_path.unlink(missing_ok=True)

    _emit_xcom("output_path", str(output_path))
    _emit_xcom("row_count", int(row_count or 0))
    _emit_xcom("schema", schema)
    if memory_bytes is not None:
        _emit_xcom("memory_bytes", memory_bytes)
    return str(output_path)


def __getattr__(name):
    if name == "df":
        loaded = dataframe()
        globals()["df"] = loaded
        return loaded
    raise AttributeError(name)


__all__ = [
    "dataframe",
    "dataset_inputs",
    "dataset_path",
    "execution_id",
    "get_parameter",
    "node_key",
    "param",
    "parameters",
    "publish_dataframe",
    "workflow_id",
]
if dataset_inputs:
    __all__.append("df")
'''


@dataclass(frozen=True)
class PythonScriptRuntime:
    """Materialized adapter and environment for one node execution."""

    directory: Path
    parameters_file: Path
    datasets_file: Path
    env: dict[str, str]


def _json_default(value: Any) -> str:
    if hasattr(value, "isoformat"):
        try:
            return str(value.isoformat())
        except Exception:
            pass
    return str(value)


def _runtime_environment(
    directory: Path,
    parameters_file: Path,
    datasets_file: Path,
    *,
    dataframe_output_path: str | None,
    workflow_id: int | str | None,
    execution_id: int | str | None,
    node_key: str | None,
    base_env: Mapping[str, str] | None,
) -> dict[str, str]:
    env = dict(base_env or {})
    existing_pythonpath = env.get("PYTHONPATH") or os.environ.get("PYTHONPATH", "")
    env["PYTHONPATH"] = (
        os.pathsep.join([str(directory), existing_pythonpath])
        if existing_pythonpath
        else str(directory)
    )
    env["PYTHONUNBUFFERED"] = "1"
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8:replace"
    env[PARAMETERS_FILE_ENV] = str(parameters_file)
    env[DATASETS_FILE_ENV] = str(datasets_file)
    env[DATAFRAME_OUTPUT_PATH_ENV] = str(dataframe_output_path or "")
    env[WORKFLOW_ID_ENV] = "" if workflow_id is None else str(workflow_id)
    env[EXECUTION_ID_ENV] = "" if execution_id is None else str(execution_id)
    env[NODE_KEY_ENV] = str(node_key or "")
    return env


@contextmanager
def python_script_runtime(
    parameters: Mapping[str, Any] | None,
    *,
    dataset_inputs: Mapping[str, Mapping[str, Any]] | None = None,
    dataframe_output_path: str | None = None,
    workflow_id: int | str | None,
    execution_id: int | str | None,
    node_key: str | None,
    base_env: Mapping[str, str] | None = None,
) -> Iterator[PythonScriptRuntime]:
    """Expose parameters to a child Python process and remove all artifacts."""

    directory = Path(tempfile.mkdtemp(prefix="dagflow_python_script_"))
    parameters_file = directory / "parameters.json"
    datasets_file = directory / "datasets.json"
    module_file = directory / "dagflow_runtime.py"
    try:
        parameters_file.write_text(
            json.dumps(dict(parameters or {}), ensure_ascii=False, default=_json_default),
            encoding="utf-8",
        )
        try:
            parameters_file.chmod(0o600)
        except OSError:
            pass
        datasets_file.write_text(
            json.dumps(dict(dataset_inputs or {}), ensure_ascii=False, default=_json_default),
            encoding="utf-8",
        )
        try:
            datasets_file.chmod(0o600)
        except OSError:
            pass
        module_file.write_text(_RUNTIME_MODULE, encoding="utf-8")
        env = _runtime_environment(
            directory,
            parameters_file,
            datasets_file,
            dataframe_output_path=dataframe_output_path,
            workflow_id=workflow_id,
            execution_id=execution_id,
            node_key=node_key,
            base_env=base_env,
        )
        yield PythonScriptRuntime(
            directory=directory,
            parameters_file=parameters_file,
            datasets_file=datasets_file,
            env=env,
        )
    finally:
        shutil.rmtree(directory, ignore_errors=True)
