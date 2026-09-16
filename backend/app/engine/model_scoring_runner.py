"""Isolated Model Scoring runner.

This module is executed inside a per-node virtual environment. It intentionally
keeps imports small so sklearn/pandas/numpy conflicts do not leak into Dagflow's
backend process.
"""
from __future__ import annotations

import json
import pickle
import re
import sys
import warnings
from pathlib import Path
from typing import Any, Optional


MODEL_SCORING_RUNNER_RESULT_PREFIX = "__DAGFLOW_MODEL_SCORING_RESULT__ "
MODEL_SCORING_RUNNER_PROGRESS_PREFIX = "__DAGFLOW_MODEL_SCORING_PROGRESS__ "


def _emit_result(payload: dict[str, Any]) -> None:
    print(MODEL_SCORING_RUNNER_RESULT_PREFIX + json.dumps(payload, ensure_ascii=False, default=str), flush=True)


def _emit_progress(progress: int) -> None:
    print(MODEL_SCORING_RUNNER_PROGRESS_PREFIX + json.dumps({"progress": progress}, ensure_ascii=False), flush=True)


def _infer_model_format(model_path: str, requested: str) -> str:
    value = str(requested or "").strip().lower().replace("-", "_")
    if value and value != "auto":
        return value
    suffix = Path(model_path).suffix.lower()
    if suffix in {".pkl", ".pickle"}:
        return "pickle"
    if suffix == ".joblib":
        return "joblib"
    return value or "pickle"


def _current_sklearn_version() -> str:
    try:
        import sklearn  # type: ignore

        return str(getattr(sklearn, "__version__", "") or "")
    except Exception:
        return ""


def _detect_sklearn_version_from_bytes(model_path: str) -> str:
    try:
        raw = Path(model_path).expanduser().read_bytes()
    except OSError:
        return ""
    marker = b"_sklearn_version"
    index = raw.find(marker)
    if index < 0:
        return ""
    window = raw[index : index + 240]
    matches = re.findall(rb"\d+\.\d+(?:\.\d+)?(?:[A-Za-z0-9_.+-]*)?", window)
    if not matches:
        return ""
    return matches[-1].decode("ascii", errors="ignore")


def _load_with_sklearn_warning_capture(loader: Any) -> tuple[Any, str]:
    with warnings.catch_warnings(record=True) as captured:
        warnings.simplefilter("always")
        model = loader()
    version = ""
    for warning in captured:
        message = warning.message
        version = str(getattr(message, "original_sklearn_version", "") or version)
        if not version:
            match = re.search(r"version\s+([0-9][A-Za-z0-9_.+-]*)", str(message))
            if match:
                version = match.group(1)
    return model, version


def _normalise_feature_names(value: Any) -> list[str]:
    if value is None:
        return []
    if hasattr(value, "tolist"):
        value = value.tolist()
    try:
        items = list(value)
    except TypeError:
        return []
    return [str(item).strip() for item in items if str(item).strip()]


def _infer_model_feature_names(model: Any) -> list[str]:
    candidates = [
        getattr(model, "feature_names_in_", None),
        getattr(model, "feature_name_", None),
        getattr(model, "feature_names_", None),
        getattr(model, "feature_names", None),
    ]
    for candidate in candidates:
        names = _normalise_feature_names(candidate)
        if names:
            return names
    return []


def _artifact_output_columns(model: Any) -> dict[str, str]:
    """Read optional Dagflow output names carried by a Python artifact.

    Scikit-learn standard estimators expose their input names but do not
    require output column names. Corporate wrappers often persist those names
    as attributes or metadata dictionaries, so honor them when present and
    let the caller fall back to the canonical Dagflow names otherwise.
    """

    models = [model]
    steps = getattr(model, "steps", None)
    if isinstance(steps, list) and steps:
        final_step = steps[-1]
        if isinstance(final_step, (list, tuple)) and len(final_step) > 1:
            models.append(final_step[1])
    prediction_keys = (
        "prediction_column",
        "prediction_column_",
        "prediction_name",
        "prediction_name_",
        "output_column",
        "output_column_",
    )
    score_keys = (
        "score_column",
        "score_column_",
        "proba_column",
        "proba_column_",
        "probability_column",
        "probability_column_",
    )
    metadata_keys = ("dagflow_metadata_", "dagflow_metadata", "model_metadata_", "metadata_")

    def first_value(source: Any, keys: tuple[str, ...]) -> str:
        for key in keys:
            value = source.get(key) if isinstance(source, dict) else getattr(source, key, None)
            text = str(value or "").strip()
            if text:
                return text
        return ""

    prediction = ""
    score = ""
    for candidate in models:
        prediction = prediction or first_value(candidate, prediction_keys)
        score = score or first_value(candidate, score_keys)
        nested_outputs = candidate.get("output_columns") if isinstance(candidate, dict) else getattr(candidate, "output_columns_", None)
        if not isinstance(nested_outputs, dict) and not isinstance(candidate, dict):
            nested_outputs = getattr(candidate, "output_columns", None)
        if isinstance(nested_outputs, dict):
            prediction = prediction or str(nested_outputs.get("prediction") or "").strip()
            score = score or str(nested_outputs.get("score") or nested_outputs.get("probability") or "").strip()
        for metadata_key in metadata_keys:
            metadata = getattr(candidate, metadata_key, None)
            if not isinstance(metadata, dict):
                continue
            prediction = prediction or first_value(metadata, prediction_keys)
            score = score or first_value(metadata, score_keys)
            nested_metadata_outputs = metadata.get("output_columns")
            if isinstance(nested_metadata_outputs, dict):
                prediction = prediction or str(nested_metadata_outputs.get("prediction") or "").strip()
                score = score or str(
                    nested_metadata_outputs.get("score") or nested_metadata_outputs.get("probability") or ""
                ).strip()
        output_names = getattr(candidate, "output_names_", None)
        if output_names is None:
            output_names = getattr(candidate, "output_names", None)
        names = _normalise_feature_names(output_names)
        if names:
            prediction = prediction or names[0]
            if len(names) > 1:
                score = score or names[1]
    payload = {"prediction": prediction, "score": score}
    return {key: value for key, value in payload.items() if value}


def _resolved_output_columns(config: dict[str, Any], scorer: dict[str, Any]) -> tuple[str, str]:
    artifact = scorer.get("output_columns") if isinstance(scorer.get("output_columns"), dict) else {}
    prediction = str(
        artifact.get("prediction") or config.get("prediction_column") or "prediction"
    ).strip() or "prediction"
    score = str(
        artifact.get("score") or config.get("proba_column") or config.get("score_column") or "score"
    ).strip() or "score"
    return prediction, score


def _scoring_mode(config: dict[str, Any]) -> str:
    value = str(config.get("scoring_mode") or "full").strip().lower().replace("-", "_")
    return "batch" if value in {"batch", "batches", "batched", "por_lotes"} else "full"


def _load_model_scorer(model_path: str, model_format: str, config: dict[str, Any]) -> dict[str, Any]:
    path = str(Path(model_path).expanduser())
    fmt = _infer_model_format(path, model_format)
    detected_sklearn_version = _detect_sklearn_version_from_bytes(path)
    current_sklearn_version = _current_sklearn_version()
    base = {
        "format": fmt,
        "kind": "python",
        "positive_class_index": int(config.get("positive_class_index") or 1),
        "sklearn_version_policy": str(config.get("sklearn_version_policy") or "warn").strip().lower(),
        "detected_sklearn_version": detected_sklearn_version,
        "current_sklearn_version": current_sklearn_version,
    }
    if fmt == "pickle":
        with open(path, "rb") as fh:
            model, warning_version = _load_with_sklearn_warning_capture(lambda: pickle.load(fh))
        detected = warning_version or detected_sklearn_version
        return {
            **base,
            "model": model,
            "detected_sklearn_version": detected,
            "feature_names": _infer_model_feature_names(model),
            "output_columns": _artifact_output_columns(model),
        }
    if fmt == "joblib":
        import joblib  # type: ignore

        model, warning_version = _load_with_sklearn_warning_capture(lambda: joblib.load(path))
        detected = warning_version or detected_sklearn_version
        return {
            **base,
            "model": model,
            "detected_sklearn_version": detected,
            "feature_names": _infer_model_feature_names(model),
            "output_columns": _artifact_output_columns(model),
        }
    raise RuntimeError(f"Formato no soportado por el runner aislado de Model Scoring: {fmt}")


def _as_probability_vector(raw: Any, positive_class_index: int = 1) -> Optional[list[float]]:
    import numpy as np  # type: ignore

    arr = np.asarray(raw)
    shape = getattr(arr, "shape", ())
    if len(shape) == 0:
        return [float(arr)]
    if len(shape) == 1:
        return [float(value) for value in arr.tolist()]
    index = min(max(0, positive_class_index), shape[1] - 1)
    return [float(value) for value in arr[:, index].tolist()]


def _score_model_batch(
    pl: Any,
    batch: Any,
    features: list[str],
    scorer: dict[str, Any],
    prediction_column: str,
    proba_column: str,
    append_input: bool,
) -> Any:
    feature_df = batch.select(features)
    matrix = feature_df.to_numpy()
    model = scorer["model"]
    positive_class_index = int(scorer.get("positive_class_index") or 1)
    predictions: list[Any] | None = None
    probabilities: list[float] | None = None

    try:
        model_input = feature_df.to_pandas()
    except ModuleNotFoundError:
        model_input = matrix

    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", message="X does not have valid feature names.*")
        if hasattr(model, "predict"):
            predictions = list(model.predict(model_input))
        if hasattr(model, "predict_proba"):
            probabilities = _as_probability_vector(model.predict_proba(model_input), positive_class_index)
        elif hasattr(model, "decision_function"):
            probabilities = _as_probability_vector(model.decision_function(model_input), 0)

    if predictions is None and probabilities is not None:
        predictions = [int(value >= 0.5) for value in probabilities]
    if predictions is None:
        raise RuntimeError("El modelo no produjo predicciones. Revisa formato, columnas y librerias instaladas.")
    if append_input:
        out = batch
        columns = [pl.Series(prediction_column, predictions)]
    else:
        out = pl.DataFrame({prediction_column: predictions})
        columns = []
    if proba_column and probabilities is not None and proba_column != prediction_column:
        columns.append(pl.Series(proba_column, probabilities))
    return out.with_columns(columns)


def _selected_features(config: dict[str, Any], scorer: dict[str, Any]) -> tuple[list[str], str]:
    manual_features = [str(item).strip() for item in config.get("feature_columns") or [] if str(item).strip()]
    feature_source = str(config.get("feature_source") or ("manual" if manual_features else "auto")).strip().lower()
    inferred = list(scorer.get("feature_names") or [])
    if feature_source == "manual" and manual_features:
        return manual_features, "manual"
    return inferred, "artifact"


def _inspect(spec: dict[str, Any]) -> dict[str, Any]:
    config = dict(spec.get("config") or {})
    model_path = str(spec.get("model_path") or config.get("model_path") or "").strip()
    model_format = str(spec.get("model_format") or config.get("model_format") or "auto")
    scorer = _load_model_scorer(model_path, model_format, config)
    features, source = _selected_features(config, scorer)
    return {
        "model": {
            "path": model_path,
            "format": scorer.get("format") or model_format,
            "kind": scorer.get("kind") or "python",
            "feature_columns": features,
            "feature_source": source,
            "output_columns": dict(scorer.get("output_columns") or {}),
            "detected_sklearn_version": scorer.get("detected_sklearn_version") or "",
            "current_sklearn_version": scorer.get("current_sklearn_version") or "",
            "sklearn_version_policy": scorer.get("sklearn_version_policy") or "warn",
        }
    }


def _score(spec: dict[str, Any]) -> dict[str, Any]:
    import polars as pl  # type: ignore

    config = dict(spec.get("config") or {})
    input_path = str(spec["input_path"])
    output_path = str(spec["output_path"])
    model_path = str(spec["model_path"])
    model_format = str(spec.get("model_format") or config.get("model_format") or "auto")
    scoring_mode = _scoring_mode(config)
    configured_bucket_column = str(config.get("bucket_column") or "").strip()
    bucket_column = configured_bucket_column if scoring_mode == "batch" else ""
    append_input = bool(config.get("append_input", True))
    batch_size = max(1_000, min(1_000_000, int(config.get("batch_size") or 1_000_000)))

    source_lf = pl.scan_parquet(input_path)
    schema = source_lf.collect_schema()
    scorer = _load_model_scorer(model_path, model_format, config)
    prediction_column, proba_column = _resolved_output_columns(config, scorer)
    features, feature_source = _selected_features(config, scorer)
    if not features:
        raise RuntimeError(
            "Model Scoring no pudo inferir variables del artefacto. "
            "Usa un modelo sklearn con feature_names_in_ o define feature_columns."
        )
    missing = [column for column in features if column not in schema]
    if missing:
        raise RuntimeError(f"etl_model_scoring no encuentra columna(s): {', '.join(missing)}")
    if bucket_column and bucket_column not in schema:
        raise RuntimeError(f"etl_model_scoring no encuentra la columna bucket: {bucket_column}")

    row_count = int(source_lf.select(pl.len().alias("rows")).collect().item())
    temp_dir = Path(output_path).parent / f".{Path(output_path).stem}_parts"
    temp_dir.mkdir(parents=True, exist_ok=True)
    part_paths: list[str] = []

    def score_batch(batch: Any, completed_rows: int) -> int:
        scored = _score_model_batch(pl, batch, features, scorer, prediction_column, proba_column, append_input)
        part_path = temp_dir / f"part_{len(part_paths):05d}.parquet"
        scored.write_parquet(part_path)
        part_paths.append(str(part_path))
        completed_rows += int(batch.height)
        _emit_progress(min(99, int((completed_rows / max(1, row_count)) * 100)))
        return completed_rows

    completed = 0
    if scoring_mode == "full":
        if row_count:
            completed = score_batch(source_lf.collect(engine="streaming"), completed)
    elif bucket_column:
        bucket_values = source_lf.select(pl.col(bucket_column).unique().alias(bucket_column)).collect()[bucket_column].to_list()
        print(f"[dagflow] Model Scoring buckets={len(bucket_values)} column={bucket_column}", flush=True)
        for bucket_value in bucket_values:
            bucket_lf = source_lf.filter(
                pl.col(bucket_column).is_null() if bucket_value is None else pl.col(bucket_column) == bucket_value
            )
            bucket_count = int(bucket_lf.select(pl.len().alias("rows")).collect().item())
            for offset in range(0, bucket_count, batch_size):
                batch = bucket_lf.slice(offset, batch_size).collect(engine="streaming")
                completed = score_batch(batch, completed)
    else:
        for offset in range(0, row_count, batch_size):
            batch = source_lf.slice(offset, batch_size).collect(engine="streaming")
            completed = score_batch(batch, completed)

    if not part_paths:
        empty = pl.DataFrame({prediction_column: [], **({proba_column: []} if proba_column else {})})
        empty.write_parquet(output_path)
    else:
        pl.scan_parquet(part_paths).sink_parquet(output_path)
        for part_path in part_paths:
            try:
                Path(part_path).unlink(missing_ok=True)
            except Exception:
                pass
        try:
            temp_dir.rmdir()
        except Exception:
            pass

    _emit_progress(100)
    return {
        "model": {
            "path": model_path,
            "format": scorer.get("format") or model_format,
            "kind": scorer.get("kind") or "python",
            "feature_columns": features,
            "feature_source": feature_source,
            "output_columns": {
                "prediction": prediction_column,
                "score": proba_column,
            },
            "detected_sklearn_version": scorer.get("detected_sklearn_version") or "",
            "current_sklearn_version": scorer.get("current_sklearn_version") or "",
            "sklearn_version_policy": scorer.get("sklearn_version_policy") or "warn",
        },
        "batch_size": batch_size,
        "scoring_mode": scoring_mode,
        "bucket_column": bucket_column,
        "row_count": row_count,
    }


def run(spec: dict[str, Any]) -> dict[str, Any]:
    mode = str(spec.get("mode") or "score").strip().lower()
    if mode == "inspect":
        return _inspect(spec)
    return _score(spec)


def main(argv: list[str] | None = None) -> int:
    args = argv or sys.argv[1:]
    if not args:
        print("Usage: python -m app.engine.model_scoring_runner spec.json", file=sys.stderr)
        return 2
    spec_path = Path(args[0])
    try:
        spec = json.loads(spec_path.read_text(encoding="utf-8"))
        payload = run(spec)
        _emit_result(payload)
        return 0
    except Exception as exc:
        print(f"[dagflow] Model Scoring isolated runner failed: {exc}", file=sys.stderr, flush=True)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
