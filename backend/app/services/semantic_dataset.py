"""Validated, point-in-time materialization for Semantic revision 3."""
from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator

from ..config import APP_TIME_ZONE
from .semantic_development import SemanticSource, concept_key
from .semantic_training import ObservationSource as TrainingObservations, _timestamp


_STRICT = ConfigDict(extra="forbid", strict=True)


class ObservationSource(TrainingObservations):
    model_config = _STRICT


class Feature(BaseModel):
    model_config = _STRICT
    column: str = Field(min_length=1, max_length=255)
    output: str = Field(min_length=1, max_length=255)
    operation: Literal["latest", "mean", "sum", "min", "max", "count"] = "latest"
    window_days: Optional[int] = Field(default=None, ge=1, le=3650)

    @model_validator(mode="after")
    def validate_window(self):
        if (self.operation == "latest") != (self.window_days is None):
            raise ValueError("Usa una ventana en días solo para las operaciones de agregación.")
        return self


class History(SemanticSource):
    model_config = _STRICT
    entity_column: str = Field(min_length=1, max_length=255)
    available_at_column: str = Field(min_length=1, max_length=255)
    features: list[Feature] = Field(min_length=1, max_length=64)


def _key(name: str) -> str:
    # Polars interprets "*" and anchored patterns as selectors even in pl.col().
    key = concept_key(name)
    if not key or key == "*" or (key.startswith("^") and key.endswith("$")) or "\x00" in name:
        raise ValueError("Elige nombres de columna explícitos y sin comodines.")
    return key


class DatasetDefinition(BaseModel):
    model_config = _STRICT
    name: str = Field(min_length=1, max_length=160)
    question: str = Field(min_length=1, max_length=2000)
    horizon_days: int = Field(ge=1, le=3650)
    observations: ObservationSource
    histories: list[History] = Field(min_length=1, max_length=8)

    @model_validator(mode="after")
    def validate_roles(self):
        obs = self.observations
        controls = {_key(name) for name in (obs.entity_column, obs.cutoff_column,
                                           obs.target_column, obs.observed_through_column)}
        if not self.name.strip() or not self.question.strip() or len(controls) != 4:
            raise ValueError("Define el objetivo y columnas distintas para entidad, corte, etiqueta y fin de observación.")
        if len({(h.execution_id, h.node_key) for h in self.histories}) != len(self.histories):
            raise ValueError("Agrupa las variables de cada historial en una sola fuente.")
        outputs = set()
        for history in self.histories:
            keys = {_key(history.entity_column), _key(history.available_at_column)}
            if len(keys) != 2:
                raise ValueError("Distingue la entidad de la fecha de disponibilidad.")
            if (obs.execution_id, obs.node_key) == (history.execution_id, history.node_key):
                if history.entity_column != obs.entity_column or _key(history.available_at_column) in {
                    _key(obs.target_column), _key(obs.observed_through_column),
                }:
                    raise ValueError("La fuente de observaciones debe conservar su entidad y separar etiqueta y disponibilidad.")
            for feature in history.features:
                output = _key(feature.output)
                if {_key(feature.column), output} & (controls | keys):
                    raise ValueError("Excluye la etiqueta, los identificadores y las fechas de control de las variables.")
                if output in outputs:
                    raise ValueError(f"El nombre de salida '{feature.output}' está repetido.")
                outputs.add(output)
        if len(outputs) > 64:
            raise ValueError("El dataset admite hasta 64 variables.")
        return self


def _instant(pl, schema, name):
    """Normalize to UTC without rounding a post-cutoff event down to the cutoff."""
    dtype = schema[name]
    ns = pl.Datetime("ns", "UTC")
    col = pl.col(name)
    if dtype == pl.String:
        # Parse each ISO form independently so explicit offsets and Bogotá-local
        # dates can coexist in the same column without schema inference.
        text = col.str.strip_chars().str.replace("T", " ")
        parsed = pl.coalesce(
            text.str.to_datetime("%+", time_unit="ns", time_zone="UTC", strict=False),
            *(text.str.to_datetime(fmt, time_unit="ns", time_zone=APP_TIME_ZONE, strict=False).dt.convert_time_zone("UTC")
              for fmt in ("%Y-%m-%d %H:%M:%S%.f", "%Y-%m-%d %H:%M", "%Y-%m-%d")),
        )
        # Chrono may wrap an out-of-range nanosecond year. UTC conversion can
        # shift the calendar year by one, never by hundreds of years.
        year = text.str.slice(0, 4).cast(pl.Int32, strict=False)
        precise = ~text.str.contains(r"\.\d{10}")
        return pl.when(precise & ((parsed.dt.year() - year).abs() <= 1)).then(parsed)
    if dtype.base_type() == pl.Datetime and dtype.time_unit == "ns":
        if not dtype.time_zone:
            col = col.dt.replace_time_zone(APP_TIME_ZONE)
        return col.dt.convert_time_zone("UTC")
    return _timestamp(pl, schema, name).cast(ns)


def _schema(frame, columns):
    schema = frame.collect_schema()
    missing = [name for name in columns if name not in schema]
    if missing:
        raise ValueError(f"La fuente no contiene las columnas {', '.join(missing)}.")
    return schema


def _invalid(pl, name, dtype):
    column = pl.col(name)
    invalid = column.is_null()
    if dtype == pl.String:
        return invalid | (column.str.strip_chars() == "")
    if dtype.is_float():
        return invalid | ~column.is_finite()
    return invalid


def _spine(pl, plan, path):
    source = pl.scan_parquet(path, glob=False)
    obs = plan.observations
    schema = _schema(source, [obs.entity_column, obs.cutoff_column, obs.target_column, obs.observed_through_column])
    entity, target = schema[obs.entity_column], schema[obs.target_column]
    if not (entity.is_integer() or entity == pl.String):
        raise ValueError("La entidad debe ser de tipo texto o entero.")
    if not (target.is_numeric() or target in (pl.Boolean, pl.String)):
        raise ValueError("La etiqueta debe ser numérica, booleana o de texto.")
    spine = source.select(
        pl.col(obs.entity_column).alias("entity"), _instant(pl, schema, obs.cutoff_column).alias("cutoff"),
        pl.col(obs.target_column).alias("target"), _instant(pl, schema, obs.observed_through_column).alias("through"),
    )
    maturity = pl.col("cutoff") + pl.duration(days=plan.horizon_days, time_unit="ns")
    # Diagnostic only. Keep the entire last Bogotá day for validation, and
    # purge any earlier label whose horizon reaches or overlaps that day.
    start = pl.col("cutoff").max().dt.convert_time_zone(APP_TIME_ZONE).dt.truncate("1d")
    boundary = pl.col("holdout").dt.convert_time_zone("UTC")
    train, test = maturity < boundary, pl.col("cutoff") >= boundary
    stats = spine.with_columns(start.alias("holdout")).select(
        pl.len().alias("rows"), pl.struct("entity", "cutoff").n_unique().alias("keys"),
        (_invalid(pl, "entity", entity) | _invalid(pl, "target", target)
         | pl.col("cutoff").is_null() | pl.col("through").is_null()).any().alias("invalid"),
        ((pl.col("through") < maturity) | (maturity <= pl.col("cutoff"))).any().alias("immature"),
        pl.col("target").n_unique().alias("target_distinct"),
        pl.col("holdout").first().dt.date().cast(pl.String).alias("holdout_date"),
        train.sum().alias("train_rows"), test.sum().alias("test_rows"),
        pl.col("target").filter(train).n_unique().alias("train_targets"),
        pl.col("target").filter(test).n_unique().alias("test_targets"),
    ).collect().row(0, named=True)
    if stats["invalid"] or stats["keys"] != stats["rows"]:
        raise ValueError("Se requiere una fila única por entidad y corte con fechas y etiqueta válidas.")
    if stats["immature"]:
        raise ValueError("El período de observación de la etiqueta debe cubrir el horizonte completo.")
    if stats["target_distinct"] < 2:
        raise ValueError("El dataset requiere al menos dos valores distintos de la etiqueta.")
    return spine.drop("through"), entity, stats


def _history(pl, spec, path, entity):
    source = pl.scan_parquet(path, glob=False)
    names = {feature.column: f"value_{i}" for i, feature in enumerate(spec.features)}
    schema = _schema(source, [spec.entity_column, spec.available_at_column, *names])
    if schema[spec.entity_column] != entity:
        raise ValueError(f"La entidad de '{spec.node_key}' debe tener el mismo tipo que la de las observaciones.")
    numeric_text = set()
    for feature in spec.features:
        dtype = schema[feature.column]
        if dtype == pl.String and feature.operation not in ("latest", "count"):
            numeric_text.add(names[feature.column])
        elif not dtype.is_numeric() and not (feature.operation in ("latest", "count") and dtype in (pl.Boolean, pl.String)):
            raise ValueError(f"El tipo de '{feature.column}' no admite la operación '{feature.operation}'.")
    # Query LZ publishes text, including empty strings for SQL NULLs. Keep
    # categories intact and only parse numbers for explicitly numeric aggregates.
    def cleaned(column):
        value = pl.col(column)
        return pl.when(value.str.strip_chars() != "").then(value) if schema[column] == pl.String else value

    history = source.select(
        pl.col(spec.entity_column).alias("entity"), _instant(pl, schema, spec.available_at_column).alias("available"),
        *(cleaned(name).alias(alias) for name, alias in names.items()),
    )
    latest = any(feature.operation == "latest" for feature in spec.features)
    floats = [alias for name, alias in names.items() if schema[name].is_float()]
    decimals = {names[f.column] for f in spec.features if f.operation == "sum" and schema[f.column].is_decimal()}
    stats = history.select(
        pl.len().alias("rows"),
        (pl.struct("entity", "available").n_unique() if latest else pl.len()).alias("keys"),
        (_invalid(pl, "entity", entity) | pl.col("available").is_null()).any().alias("invalid"),
        *((~pl.col(alias).is_finite().all()).alias(alias) for alias in floats),
        *((pl.col(alias).is_not_null() & ~pl.col(alias).str.strip_chars().cast(pl.Float64, strict=False)
           .is_finite().fill_null(False)).any().alias(alias) for alias in numeric_text),
        *(pl.col(alias).to_physical().abs().max().alias(alias) for alias in decimals),
    ).collect().row(0, named=True)
    for name, alias in names.items():
        if alias in numeric_text and stats[alias]:
            raise ValueError(f"«{name}» contiene texto no numérico o valores no finitos. Normaliza la columna antes de aplicar la operación.")
    if stats["invalid"]:
        raise ValueError(f"Revisa la entidad y la fecha de disponibilidad de '{spec.node_key}'.")
    if stats["keys"] != stats["rows"]:
        raise ValueError(f"El último valor exige una fila única por entidad e instante en '{spec.node_key}'.")
    if any(stats[alias] for alias in floats):
        raise ValueError(f"Las variables de '{spec.node_key}' contienen valores no finitos.")
    # Decimal128 accumulators can wrap silently. Require that even the
    # worst-case sum fits 38 digits at the original scale.
    if any((stats[alias] or 0) * stats["rows"] >= 10**38 for alias in decimals):
        raise ValueError(f"No se puede garantizar una suma decimal de 38 dígitos en '{spec.node_key}'. Ajusta la escala.")
    return history, names, schema, stats["rows"]


def _aggregate(pl, feature, column, dtype):
    value = pl.col(column)
    if feature.operation == "count":
        return pl.when(pl.col("event").count() > 0).then(value.count())
    if dtype == pl.String:
        value, dtype = value.str.strip_chars().cast(pl.Float64), pl.Float64
    if feature.operation == "sum":
        # Avoid a 32-bit sum or silent wrapping at the Int64 boundary.
        if dtype.is_integer():
            if dtype == pl.Int128:
                value = value.cast(pl.Int64)
            result = value.cast(pl.Int128).sum().cast(pl.UInt64 if dtype.is_unsigned_integer() else pl.Int64)
        else:
            result = value.cast(pl.Float64 if dtype.is_float() else pl.Decimal(38, dtype.scale)).sum()
        return pl.when(value.count() > 0).then(result)
    if feature.operation == "mean":
        return value.cast(pl.Float64).mean()
    return value.min() if feature.operation == "min" else value.max()


def _add_history(pl, frame, spine, spec, path, entity, index, aliases):
    history, names, schema, rows = _history(pl, spec, path, entity)
    latest, windows = [], {}
    for feature in spec.features:
        alias = f"feature_{len(aliases)}"
        aliases[alias] = feature
        if feature.operation == "latest":
            latest.append(pl.col(names[feature.column]).alias(alias))
        else:
            expr = _aggregate(pl, feature, names[feature.column], schema[feature.column])
            windows.setdefault(feature.window_days, []).append(expr.alias(alias))

    matches = []
    if latest:
        available = f"asof_{index}"
        right = history.select("entity", pl.col("available").alias(available), *latest)
        frame = frame.sort("cutoff").join_asof(
            right.sort(available), left_on="cutoff", right_on=available, by="entity",
            strategy="backward", check_sortedness=False,
        )
        matches.append(pl.col(available).is_not_null())
    if windows:
        # Insert a marker at every requested cutoff. A trailing window anchored
        # only at the latest event would keep stale values across gaps. Sorting
        # a single timeline avoids a many-to-many entity join on raw events.
        timeline = pl.concat([
            history.rename({"available": "cutoff"}).with_columns(pl.lit(True).alias("event")),
            spine.select("entity", "cutoff"),
        ], how="diagonal").sort(["entity", "cutoff", "event"], nulls_last=True)
        for days, terms in windows.items():
            present = f"window_{index}_{days}"
            values = timeline.rolling("cutoff", period=f"{days}d", closed="right", group_by="entity").agg(
                pl.col("event").last().is_null().alias("marker"),
                (pl.col("event").count() > 0).alias(present), *terms,
            )
            # Events exactly at the cutoff share the marker's window.
            values = values.filter(pl.col("marker")).drop("marker").unique(subset=["entity", "cutoff"])
            frame = frame.join(values, on=["entity", "cutoff"], how="left")
            matches.append(pl.col(present))
    frame = frame.with_columns(pl.any_horizontal(matches).alias(f"matched_{index}"))
    return frame, {"execution_id": spec.execution_id, "node_key": spec.node_key, "rows": rows}


def _quality(pl, frame, aliases, sources, stats):
    schema = frame.collect_schema()
    hits = [pl.col(f"matched_{i}") for i in range(len(sources))]
    metrics = [pl.len().alias("rows"), pl.any_horizontal(hits).sum().alias("matched"),
               *(hit.sum() for hit in hits)]
    for alias in aliases:
        value, dtype = pl.col(alias), schema[alias]
        metrics.extend([value.count().alias(alias), value.drop_nulls().n_unique().alias(f"unique_{alias}")])
        if dtype.is_float():
            metrics.append(value.is_finite().all().alias(f"finite_{alias}"))
        if dtype == schema["target"] or (dtype.is_numeric() and schema["target"].is_numeric()):
            metrics.append(value.eq_missing(pl.col("target")).all().alias(f"copy_{alias}"))
    counts = frame.select(metrics).collect().row(0, named=True)
    rows = stats["rows"]
    if counts["rows"] != rows:
        raise ValueError("La combinación de fuentes alteró el número de observaciones.")
    if not any(counts[alias] for alias in aliases):
        raise ValueError("Ninguna variable tiene datos utilizables en los cortes y ventanas solicitados.")
    for i, source in enumerate(sources):
        source["matched"] = counts[f"matched_{i}"]
    features = []
    for alias, feature in aliases.items():
        if not counts.get(f"finite_{alias}", True):
            raise ValueError(f"La variable '{feature.output}' genera valores no finitos.")
        non_null, distinct = counts[alias], counts[f"unique_{alias}"]
        warnings = []
        if not non_null:
            warnings.append("Sin datos en los cortes evaluados.")
        elif non_null < rows:
            warnings.append(f"Faltan valores en {rows - non_null} de {rows} observaciones.")
        if distinct == 1:
            warnings.append("La variable es constante entre los valores disponibles.")
        if counts.get(f"copy_{alias}"):
            warnings.append("Coincide con la etiqueta en todas las filas. Revisa si hay fuga de información.")
        features.append({"output": feature.output, "non_null": non_null, "nulls": rows - non_null,
                         "distinct": distinct, "coverage": non_null / rows, "constant": distinct == 1, "warnings": warnings})
    temporal = {key: stats[key] for key in ("holdout_date", "train_rows", "test_rows", "train_targets", "test_targets")}
    temporal["gap_rows"] = rows - temporal["train_rows"] - temporal["test_rows"]
    return {"rows": rows, "matched": counts["matched"], "target_distinct": stats["target_distinct"], "temporal": temporal,
            "sources": sources, "features": features}


def build_dataset(plan: DatasetDefinition, paths):
    """Return the lazy training dataset and aggregate-only validation report."""
    import polars as pl

    if len(paths) != 1 + len(plan.histories):
        raise ValueError("Se requiere una fuente de observaciones y una ruta por historial.")
    spine, entity, stats = _spine(pl, plan, paths[0])
    frame, aliases, sources = spine, {}, []
    for index, (history, path) in enumerate(zip(plan.histories, paths[1:])):
        frame, counts = _add_history(pl, frame, spine, history, path, entity, index, aliases)
        sources.append(counts)
    validation = _quality(pl, frame, aliases, sources, stats)
    obs = plan.observations
    result = frame.sort(["cutoff", "entity"]).select(
        pl.col("entity").alias(obs.entity_column), pl.col("cutoff").alias(obs.cutoff_column),
        pl.col("target").alias(obs.target_column),
        *(pl.col(alias).alias(feature.output) for alias, feature in aliases.items()),
    )
    return result, validation
