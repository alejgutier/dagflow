"""Semantic 4. Binary outcomes and a bounded, out-of-time diagnostic for each feature.

Event labels assume complete event coverage through each observation's declared
end. The utility check uses the last Bogotá day, the same boundary as revision 3.
Each shallow tree sees one feature. Preprocessing, class inference and baselines
use training rows only. No estimator, categories, predictions or samples persist.
"""
from __future__ import annotations

import math
from pathlib import Path
from typing import Optional

from pydantic import ConfigDict, Field, model_validator

from ..config import APP_TIME_ZONE
from .semantic_dataset import DatasetDefinition, ObservationSource, _instant, _invalid, _key, _schema
from .semantic_development import SemanticSource, concept_key


class EventLabel(SemanticSource):
    model_config = ConfigDict(extra="forbid", strict=True)
    entity_column: str = Field(min_length=1, max_length=255)
    event_at_column: str = Field(min_length=1, max_length=255)
    filter_column: Optional[str] = Field(default=None, min_length=1, max_length=255)
    filter_value: Optional[str] = Field(default=None, min_length=1, max_length=512)

    @model_validator(mode="after")
    def validate_event(self):
        if _key(self.entity_column) == _key(self.event_at_column):
            raise ValueError("Distingue la entidad y la fecha del evento.")
        if (self.filter_column is None) != (self.filter_value is None):
            raise ValueError("Indica tanto la columna como el valor del filtro de eventos.")
        if self.filter_column is not None:
            if _key(self.filter_column) in {_key(self.entity_column), _key(self.event_at_column)}:
                raise ValueError("El filtro del evento requiere otra columna.")
            if not self.filter_value.strip():
                raise ValueError("El valor del filtro de eventos no puede estar vacío.")
        return self


def generate_labels(observations: ObservationSource, events: EventLabel, horizon_days: int,
                    spine_path: Path, event_path: Path, output_path: Path) -> dict:
    """Emit one row per observed entity and cutoff, using (cutoff, cutoff + horizon]."""
    import polars as pl

    obs = observations
    if type(horizon_days) is not int or not 1 <= horizon_days <= 3650:
        raise ValueError("El horizonte debe ser de 1 a 3650 días.")
    if Path(output_path).resolve() in {Path(spine_path).resolve(), Path(event_path).resolve()}:
        raise ValueError("La etiqueta generada requiere un destino distinto de las fuentes.")
    controls = [obs.entity_column, obs.cutoff_column, obs.observed_through_column]
    if len({_key(name) for name in [*controls, obs.target_column]}) != 4:
        raise ValueError("Usa columnas distintas para la entidad, el corte, el fin de observación y la etiqueta.")
    base = pl.scan_parquet(spine_path, glob=False)
    log = pl.scan_parquet(event_path, glob=False)
    left = _schema(base, controls)
    if any(concept_key(col) == _key(obs.target_column) for col in left):
        raise ValueError("Elige un nombre nuevo para la etiqueta generada. La columna ya existe.")
    required = [events.entity_column, events.event_at_column]
    if events.filter_column:
        required.append(events.filter_column)
    right = _schema(log, required)
    entity = left[obs.entity_column]
    if entity != right[events.entity_column] or not (entity.is_integer() or entity == pl.String):
        raise ValueError("Ambas entidades requieren el mismo tipo de texto o entero.")
    if events.filter_column:
        dtype = right[events.filter_column]
        if not (dtype.is_numeric() or dtype in (pl.Boolean, pl.String)):
            raise ValueError("El filtro del evento admite columnas de texto, numéricas o booleanas.")
        log = log.filter(pl.col(events.filter_column).cast(pl.String) == pl.lit(events.filter_value))

    base = base.select(
        pl.col(obs.entity_column).alias("entity"),
        _instant(pl, left, obs.cutoff_column).alias("cutoff"),
        _instant(pl, left, obs.observed_through_column).alias("end"),
    )
    log = log.select(
        pl.col(events.entity_column).alias("entity"),
        _instant(pl, right, events.event_at_column).alias("event"),
    )
    maturity = pl.col("cutoff") + pl.duration(days=horizon_days, time_unit="ns")
    invalid = _invalid(pl, "entity", entity)
    checks, coverage = pl.collect_all([
        base.select(
            pl.len().alias("rows"), pl.struct("entity", "cutoff").n_unique().alias("keys"),
            (invalid | pl.col("cutoff").is_null() | pl.col("end").is_null()).any().alias("invalid"),
            ((pl.col("end") < maturity) | (maturity <= pl.col("cutoff"))).any().alias("immature"),
        ),
        log.select(pl.len().alias("events"), (invalid | pl.col("event").is_null()).any().alias("invalid")),
    ])
    counts = checks.row(0, named=True)
    if not counts["rows"] or counts["rows"] != counts["keys"] or counts["invalid"]:
        raise ValueError("Se requiere una observación única por entidad y corte, con claves y fechas válidas.")
    if counts["immature"]:
        raise ValueError("El fin de observación debe cubrir el horizonte completo antes de asignar etiquetas.")
    if coverage["invalid"][0]:
        raise ValueError("Hay eventos con entidad o fecha inválida. Revisa la fuente antes de generar etiquetas.")

    # Finding the first eligible event is sufficient and never multiplies rows,
    # even when there are repeated events at the same instant.
    labeled = base.sort("cutoff").join_asof(
        log.sort("event"), by="entity", left_on="cutoff", right_on="event",
        strategy="forward", allow_exact_matches=False, check_sortedness=False,
    ).select(
        pl.col("entity").alias(obs.entity_column),
        pl.col("cutoff").alias(obs.cutoff_column),
        pl.col("end").alias(obs.observed_through_column),
        (pl.col("event") <= maturity).fill_null(False).cast(pl.Int8).alias(obs.target_column),
    )
    labeled.sink_parquet(output_path)
    positives = pl.scan_parquet(output_path, glob=False).select(pl.col(obs.target_column).cast(pl.Int64).sum()).collect().item()
    return {"rows": counts["rows"], "positives": positives, "negatives": counts["rows"] - positives,
            "events": int(coverage["events"][0])}


_MAX_TRAIN = 20_000
_MAX_TEST = 10_000


def _split(frame, plan):
    """Purge overlapping horizons before sampling independently on each side."""
    import polars as pl

    obs = plan.observations
    fields = {f"v{i}": name for i, name in enumerate(f.output for h in plan.histories for f in h.features)}
    schema = frame.collect_schema()
    cutoff = _instant(pl, schema, obs.cutoff_column)
    data = frame.select(
        pl.col(obs.entity_column).alias("entity"), cutoff.alias("cutoff"), pl.col(obs.target_column).alias("target"),
        *(pl.col(output).alias(key) for key, output in fields.items()),
    )
    boundary = pl.col("cutoff").max().dt.convert_time_zone(APP_TIME_ZONE).dt.truncate("1d")
    data = data.with_columns(boundary.alias("holdout"))
    start = pl.col("holdout").dt.convert_time_zone("UTC")
    maturity = pl.col("cutoff") + pl.duration(days=plan.horizon_days, time_unit="ns")
    train = (maturity > pl.col("cutoff")) & (maturity < start)
    test = pl.col("cutoff") >= start
    counts = data.select(
        pl.col("holdout").first().dt.date().cast(pl.String).alias("holdout_date"),
        train.sum().alias("train_population"), test.sum().alias("test_population"),
        (~(train | test)).sum().alias("gap_rows"),
    ).collect().row(0, named=True)
    counts.update(train_rows=min(counts["train_population"], _MAX_TRAIN),
                  test_rows=min(counts["test_population"], _MAX_TEST),
                  sampled=counts["train_population"] > _MAX_TRAIN or counts["test_population"] > _MAX_TEST)

    def partition(mask, cap):
        part = data.filter(mask).with_columns(pl.struct("entity", "cutoff").hash(seed=42).alias("priority"))
        order = ["priority", "entity", "cutoff"]
        return part.bottom_k(cap, by=order).sort(order).select("target", *fields)

    return counts, fields, partition(train, _MAX_TRAIN), partition(test, _MAX_TEST)


def _numbers(series):
    """Return numeric values with NaNs for nulls, or None for nonnumeric data."""
    import numpy as np
    import polars as pl

    source = series.str.strip_chars() if series.dtype == pl.String else series
    values = source.cast(pl.Float64, strict=False)
    if values.null_count() != series.null_count() or not values.is_finite().all():
        return None
    return np.asarray(values.to_numpy(), dtype=np.float64)


def _prepare_feature(train, test, train_target):
    """Fit imputation and category vocabulary exclusively on the training partition."""
    import numpy as np
    import polars as pl

    if not train.count() or not test.count():
        raise ValueError("Sin valores observados en entrenamiento o prueba.")
    if train.drop_nulls().n_unique() < 2:
        raise ValueError("La variable es constante en entrenamiento.")
    if train.cast(pl.String).equals(train_target.cast(pl.String)):
        raise ValueError("Copia de la etiqueta en entrenamiento. Revisa una posible fuga.")
    values = _numbers(train)
    if values is not None:
        labels = _numbers(train_target)
        if labels is not None and np.array_equal(values, labels):
            raise ValueError("Copia de la etiqueta en entrenamiento. Revisa una posible fuga.")
        future = _numbers(test)
        if future is None:
            raise ValueError("La variable dejó de ser numérica en la prueba.")
        observed = values[~np.isnan(values)]
        if np.unique(observed).size < 2:
            raise ValueError("La precisión numérica no permite distinguir los valores en entrenamiento.")
        scale = max(abs(observed.min()), abs(observed.max()))
        median = np.median(observed / scale)

        def matrix(x):
            missing = np.isnan(x)
            with np.errstate(over="ignore"):
                scaled = np.clip(x / scale, -2.0, 2.0)
            return np.column_stack((np.where(missing, median, scaled), missing))

        return matrix(values), matrix(future), ""

    if train.dtype != pl.String or train.n_unique() > 64:
        raise ValueError("El diagnóstico de texto admite hasta 64 categorías de entrenamiento.")
    from sklearn.preprocessing import OneHotEncoder

    # None (missing) is encoded independently if present in training. Unseen
    # categories transform to zero indicators without expanding the vocabulary.
    encoder = OneHotEncoder(handle_unknown="ignore", sparse_output=False, dtype=np.float32)
    x_train = encoder.fit_transform(train.to_numpy().reshape(-1, 1))
    x_test = encoder.transform(test.to_numpy().reshape(-1, 1))
    warning = "La prueba contiene categorías nuevas." if (x_test.sum(axis=1) == 0).any() else ""
    return x_train, x_test, warning


def _target(train, test, task):
    import numpy as np

    y_train = _numbers(train)
    if task == "auto":
        task = "classification" if y_train is None or train.n_unique() <= 10 else "regression"
    if min(train.n_unique(), test.n_unique()) < 2:
        raise ValueError("Se necesitan etiquetas variadas en entrenamiento y en prueba.")
    if task == "classification":
        classes = train.unique().sort().to_list()
        if len(classes) > 32:
            raise ValueError("Hay más de 32 clases. Revisa la etiqueta o elige regresión para una cantidad.")
        lookup = {label: index for index, label in enumerate(classes)}
        train_ids = np.array([lookup[y] for y in train.to_list()])
        test_ids = np.array([lookup.get(y, -1) for y in test.to_list()])
        if np.bincount(train_ids).min() < 2:
            raise ValueError("Se requieren al menos dos ejemplos de cada clase en entrenamiento.")
        if np.min(test_ids) < 0 or len(np.unique(test_ids)) != len(classes):
            raise ValueError("La prueba debe incluir las mismas clases que el entrenamiento.")
        return task, train_ids, test_ids, 1.0 / len(classes)
    y_test = _numbers(test)
    if y_train is None or y_test is None:
        raise ValueError("La regresión requiere una etiqueta numérica.")
    if np.unique(y_train).size < 2 or np.unique(y_test).size < 2:
        raise ValueError("La precisión numérica no permite distinguir las etiquetas.")
    scale = max(abs(y_train.min()), abs(y_train.max()))
    baseline = np.median(y_train / scale) * scale
    with np.errstate(over="ignore"):
        error = float(np.mean(np.abs(y_test - baseline)))
    if not math.isfinite(error):
        raise ValueError("Ajusta la escala de la etiqueta antes de evaluar la regresión.")
    return task, y_train, y_test, error


def _score(task, x_train, x_test, y_train, y_test):
    import numpy as np
    from sklearn.metrics import balanced_accuracy_score
    from sklearn.tree import DecisionTreeClassifier, DecisionTreeRegressor

    params = {"max_depth": 3, "min_samples_leaf": max(2, len(y_train) // 100), "random_state": 42}
    if task == "classification":
        model = DecisionTreeClassifier(class_weight="balanced", **params).fit(x_train, y_train)
        return float(balanced_accuracy_score(y_test, model.predict(x_test)))
    scale = max(abs(y_train.min()), abs(y_train.max()))
    model = DecisionTreeRegressor(**params).fit(x_train, y_train / scale)
    with np.errstate(over="ignore"):
        return float(np.mean(np.abs(y_test - model.predict(x_test) * scale)))


def evaluate_utility(frame, plan: DatasetDefinition, task: str = "auto") -> dict:
    """Screen predictors individually against a majority-class or median baseline.

    Positive gain means higher balanced accuracy or lower mean absolute error
    on the holdout. A single day is diagnostic, not a model selection guarantee.
    """
    import polars as pl

    if task not in ("classification", "regression", "auto"):
        raise ValueError("La tarea debe ser clasificación, regresión o automática.")
    counts, fields, train, test = _split(frame, plan)
    report = {**counts, "task": task, "metric": "", "baseline": None, "status": "insufficient", "reason": "",
              "features": [{"output": output, "score": None, "gain": None, "warning": ""} for output in fields.values()]}
    if counts["train_rows"] < 20 or counts["test_rows"] < 10:
        report["reason"] = "Se requieren 20 filas maduras de entrenamiento y 10 filas de prueba en el último día de Bogotá."
        return report

    training, testing = pl.collect_all([train, test])
    try:
        task, y_train, y_test, baseline = _target(training["target"], testing["target"], task)
    except ValueError as exc:
        report["reason"] = str(exc)
        return report
    classification = task == "classification"
    report.update(task=task, metric="balanced_accuracy" if classification else "mae", baseline=baseline)
    for key, item in zip(fields, report["features"]):
        try:
            x_train, x_test, warning = _prepare_feature(training[key], testing[key], training["target"])
        except ValueError as exc:
            item["warning"] = str(exc)
            continue
        score = _score(task, x_train, x_test, y_train, y_test)
        gain = score - baseline if classification else baseline - score
        if not math.isfinite(score) or not math.isfinite(gain):
            item["warning"] = "Ajusta la escala antes de evaluar esta variable."
            continue
        if score == (1.0 if classification else 0.0):
            warning = (warning + " Resultado perfecto. Revisa posibles fugas de información.").strip()
        item.update(score=score, gain=gain, warning=warning)
        report["status"] = "ok"
    if report["status"] == "insufficient":
        report["reason"] = "Ninguna variable se pudo evaluar. Revisa los avisos individuales."
    return report
