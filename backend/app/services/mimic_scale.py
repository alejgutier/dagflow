"""Bounded, read-only audit of a single large Dagflow publication.

Run the pinned rule on complete batches, merging only associative integer
reductions whose full keys are retained. Never silently split windows, joins
or deduplication. No paths, row values or sample predictions in the report.
"""
from __future__ import annotations

from time import perf_counter

import polars as pl
import pyarrow.parquet as pq

from . import mimic_sources as sources
from .mimic_files import Sources, access
from .mimic_studio import Pair, _schema, execute
from .mimic_synthesis import compare_frames, _name
from .semantic_plans import _file_digest

MAX_ROWS = 100_000_000
MAX_GROUPS = 50_000
BATCH_ROWS = 200_000
MAX_BYTES = 4 << 30
_INCOMPATIBLE = ("La prueba por lotes exige una sola fuente, operaciones por fila y una agrupación "
                 "final con todas sus claves y medidas enteras de suma, mínimo, máximo o conteo.")


def _metadata(path, *, example=False):
    if path.stat().st_size > MAX_BYTES:
        raise ValueError("La publicación supera los 4 GiB.")
    meta = pq.read_metadata(path)
    if (not 5000 < meta.num_rows <= MAX_ROWS or not 1 <= meta.num_columns <= 32 or
            meta.num_row_groups > 10000 or
            sum(meta.row_group(i).total_byte_size for i in range(meta.num_row_groups)) > MAX_BYTES):
        raise ValueError("Usa una publicación de 5.001 a 100 millones de filas, hasta 32 columnas y 4 GiB.")
    schema = pl.read_parquet_schema(path)
    if len(schema) != meta.num_columns or any(
            not _name(k) or dt.is_nested() or dt == pl.Binary for k, dt in schema.items()):
        raise ValueError("Revisa las columnas de la publicación.")
    return meta.num_rows, {k:str(v) for k,v in schema.items()}


def publications(db, owner):
    access(db, owner)
    return sources.list_sources(db, owner, metadata=_metadata)


def _layout(spec):
    recipe = spec["recipe"]
    chain = recipe.get("chain", {})
    if (not spec.get("deep_search") or recipe["combine"]["kind"] != "single" or
            chain.get("prepare") or recipe["transform"]["kind"] != "basic"):
        raise ValueError(_INCOMPATIBLE)
    for stage in chain["stages"]:
        if stage["kind"] in ("clean", "calculate", "filter"):
            continue
        if stage["kind"] == "feature" and stage["term"]["op"] in (
                "period", "year", "quarter", "month", "day", "weekday"):
            # ISO text can be uniform within each batch but change format
            # across batches, which a single full-table replay would reject.
            dtype = recipe["combine"]["schemas"][0].get(stage["term"]["column"], "")
            if dtype != "Date" and not dtype.startswith("Datetime("):
                raise ValueError("Para evaluar por lotes convierte primero la columna a fecha o fecha y hora.")
            continue
        raise ValueError(_INCOMPATIBLE)
    rule = recipe["transform"]["recipe"]
    if not rule["group_by"] or rule["deduplicate"] or rule["join"]:
        raise ValueError(_INCOMPATIBLE)
    keys, metrics = {}, {}
    for term in rule["outputs"]:
        name, op = term["output"], term["op"]
        if op == "copy" and term["column"] in rule["group_by"]:
            if term["column"] in keys:
                raise ValueError(_INCOMPATIBLE)
            keys[term["column"]] = name
        elif (op in ("sum", "count", "count_rows", "min", "max") and
              spec["output_schema"][name] in {f"{kind}{n}" for kind in ("Int","UInt") for n in (8,16,32,64)}):
            metrics[name] = op
        else:
            raise ValueError(_INCOMPATIBLE)
    if not metrics or set(keys) != set(rule["group_by"]):
        raise ValueError(_INCOMPATIBLE)
    return list(keys.values()), metrics


def supported(spec):
    try:
        _layout(spec)
        return True
    except ValueError:
        return False


def _merge(total, part, keys, metrics):
    if part.height > MAX_GROUPS or part.estimated_size() > 64 << 20:
        raise ValueError("El resumen supera los 50.000 grupos o los 64 MiB.")
    # Keep wide accumulators until the final merge. A positive subtotal
    # from several batches can be offset by a later negative subtotal.
    wide = [pl.col(k).cast(pl.Int128) for k, op in metrics.items() if op not in ("min", "max")]
    if wide:
        part = part.with_columns(wide)
    if total is None:
        return part
    stacked = pl.concat([total, part])
    aggregations = []
    for name, op in metrics.items():
        col = pl.col(name)
        if op in ("min", "max"):
            expr = col.min() if op == "min" else col.max()
        else:
            expr = col.sum()
        aggregations.append(expr.alias(name))
    merged = stacked.group_by(keys, maintain_order=True).agg(aggregations).select(part.columns)
    if merged.height > MAX_GROUPS or merged.estimated_size() > 64 << 20:
        raise ValueError("El resumen supera los 50.000 grupos o los 64 MiB.")
    return merged


def measure(spec, path, target):
    start = perf_counter()
    keys, metrics = _layout(spec)
    rows, schema = _metadata(path)
    if schema != spec["recipe"]["combine"]["schemas"][0]:
        raise ValueError("El esquema no coincide con el de la receta.")
    if target.height > MAX_GROUPS or target.height * target.width > 1_000_000:
        raise ValueError("El resultado de referencia admite 50.000 filas y un millón de celdas.")
    total, count, batches, peak = None, 0, 0, 0
    # Cap batch size also by width, regardless of Parquet row-group boundaries.
    size = min(BATCH_ROWS, 2_000_000 // len(schema))
    with pq.ParquetFile(path) as parquet:
        for batch in parquet.iter_batches(batch_size=size):
            if batch.nbytes > 128 << 20:
                raise ValueError("Un lote supera los 128 MiB.")
            source = pl.from_arrow(batch)
            if source.estimated_size() > 128 << 20:
                raise ValueError("Un lote supera los 128 MiB.")
            part = execute([source], spec["recipe"], spec["strategy"])
            if _schema(part) != spec["output_schema"]:
                raise ValueError("Cambió el esquema de salida.")
            total = _merge(total, part, keys, metrics)
            peak = max(peak, source.estimated_size())
            count += source.height
            batches += 1
    if count != rows or total is None:
        raise ValueError("La publicación cambió durante la lectura.")
    try:
        total = total.cast(part.schema, strict=True)
    except pl.exceptions.PolarsError:
        raise ValueError("La agregación global excede el rango del tipo aprobado.") from None
    score = compare_frames(total, target)
    return {**score, "input_rows":count, "output_rows":total.height, "batches":batches,
            "max_batch_bytes":peak, "ms":round((perf_counter()-start)*1000,2)}


def audit(db, owner, plan_id, pair: Pair):
    from .mimic_automation import plan

    spec = plan(db, owner, plan_id).definition
    _layout(spec)
    if len(pair.inputs) != 1 or not pair.inputs[0].execution_id or pair.inputs[0] == pair.expected:
        raise ValueError("Selecciona una publicación completa y una referencia independiente.")
    original = [Pair.model_validate(v) for v in [*spec["examples"],spec["holdout"]]]
    forbidden = {ref for case in original for ref in [*case.inputs, case.expected]}
    if (forbidden.intersection([pair.inputs[0],pair.expected]) or
            pair.expected.model_dump() in spec["application"]["inputs"]):
        raise ValueError("Reserva una publicación y un resultado distintos de los ejemplos.")
    snapshot = Sources(db, owner)
    ref = sources.Reference.model_validate(pair.inputs[0].model_dump())
    _, path = snapshot._resolve(ref, None)
    _metadata(path)
    digest = _file_digest(path)
    expected = snapshot.read(pair.expected, example=False)
    if expected.identity["sha256"] == digest or getattr(expected, "path", None) == path:
        raise ValueError("Elige un resultado independiente.")
    report = measure(spec, path, expected.frame)
    snapshot.check()
    if snapshot._resolve(ref, None)[1] != path or _file_digest(path) != digest:
        raise ValueError("La publicación cambió durante la evaluación. Repite la prueba.")
    access(db, owner)
    return report
