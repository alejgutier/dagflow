"""Paradox. Private, versioned counterfactuals on immutable Dagflow publications."""
from __future__ import annotations

from datetime import date, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace

import polars as pl
from sqlalchemy import select, update

from ..models.paradox import ParadoxPlan, ParadoxWorkflow
from ..models.user import User
from ..models.workflow import Workflow
from . import development_publications, mimic_sources, paradox_scenarios as scenarios, paradox_stress as limits
from .development_nodes import PARADOX_REVISION, active_development_nodes, development_graph_error
from .development_publications import _allowed, _schema, _output_hash
from .paradox_request import Config, Experiment, Pin, Regression, Variant, expand
from .published_tables import is_table_source, table_snapshot, table_sources
from .semantic_plans import _digest

_ENGINE = "paradox-1"
_MISSING = "Elige un experimento privado de tu cuenta."
_CHANGED = "La publicación o el experimento cambió. Vuelve a comparar antes de continuar."


def access(db, owner):
    if type(owner) is not int or PARADOX_REVISION not in active_development_nodes(db, owner).get("paradox", ()):
        raise ValueError("Habilita Paradox en la consola de desarrollo de tu cuenta.")


def publications(db, owner):
    access(db, owner)
    items = table_sources(db, owner) + development_publications.publications(db, owner)
    return sorted(items, key=lambda item: item["execution_id"], reverse=True)[:200]


class Snapshot(development_publications.Snapshot):
    def authorize(self):
        access(self.db, self.owner_id)

    def _resolve(self, ref, latest):
        if is_table_source(ref.node_key):
            item, path = table_snapshot(self.db, self.owner_id, ref, destination=self.destination)
            return SimpleNamespace(**item), path
        return super()._resolve(ref, latest)


def _pick(report, selected):
    for row in report["scenarios"]:
        if row["variant"]["id"] == selected:
            return row
    raise ValueError("Elige un escenario de la comparación vigente.")


def _proof(owner, identity, config, instruction, report):
    # Measured durations are not evidence. Only server-derived data enters
    # the proof. The reviewed experiment can be reproduced on a busy machine.
    rows = [{k:v for k,v in row.items() if k != "ms"} for row in report["scenarios"]]
    return _digest([_ENGINE, owner, identity, config, instruction.strip(), rows, report["recommended"]])


def _compare(snapshot, payload):
    source = snapshot.source(payload.source)
    config = expand(payload.config, payload.instruction)
    report = scenarios.compare(source.frame, config)
    if payload.instruction.strip():
        report["notes"].insert(0, "La instrucción local solo añade las alternativas idea_ que ves aquí. "
                               "Revisa ventana, retraso, tratamiento de nulos y población antes de fijar.")
    report["fingerprint"] = _proof(snapshot.owner_id, source.identity, config, payload.instruction, report)
    return source, config, report


def _stress(frame, config, report, selected, reference=None):
    row = _pick(report, selected)
    report["stress_variant"] = selected
    report["stress"] = limits.stress(frame, config, row["variant"], reference=reference)
    return report["stress"]


def compare(db, owner, payload: Experiment):
    snapshot = Snapshot(db, owner)
    source, config, report = _compare(snapshot, payload)
    _stress(source.frame, config, report, report["recommended"] or "original")
    snapshot.check()
    return report


def _review(snapshot, payload):
    source, config, report = _compare(snapshot, payload)
    if report["fingerprint"] != payload.fingerprint:
        raise ValueError(_CHANGED)
    _stress(source.frame, config, report, payload.selected)
    snapshot.check()
    return source, config, report


def stress(db, owner, payload):
    return _review(Snapshot(db, owner), payload)[2]["stress"]


def plan(db, owner, plan_id):
    access(db, owner)
    if type(plan_id) is not int or not 0 < plan_id < 2**63:
        raise ValueError(_MISSING)
    row = db.scalar(select(ParadoxPlan).where(ParadoxPlan.id == plan_id, ParadoxPlan.owner_id == owner))
    if not row:
        raise ValueError(_MISSING)
    return row


def public_plan(row):
    identity = row.definition["identity"]
    publication = {key: identity[key] for key in ("table", "cutoff", "producer") if key in identity}
    return {"id":row.id, "name":row.name, "version":row.version,
            **{k:row.definition[k] for k in ("source","config","instruction","selected","report")},
            **({"publication": publication} if publication else {})}


def _output(frame, config, report, selected):
    choice = _pick(report, selected)
    if not choice["feasible"] or not choice["rows"]:
        raise ValueError("El escenario debe cumplir los límites en todos los cortes.")
    output = scenarios.simulate(frame, config, choice["variant"])
    computed = scenarios.metrics(output, config)
    if any(computed[k] != choice[k] for k in ("rows","null_pct","auc","bytes")):
        raise ValueError("La salida difiere de la comparación. Repite el experimento.")
    return output


def pin(db, owner, payload: Pin):
    name = payload.name.strip()
    if not name:
        raise ValueError("Indica un nombre para el experimento.")
    snapshot = Snapshot(db, owner)
    source, config, report = _review(snapshot, payload)
    output = _output(source.frame, config, report, payload.selected)
    spec = {"engine":_ENGINE, "source":payload.source.model_dump(), "identity":source.identity,
            "config":payload.config.model_dump(), "compiled":config, "instruction":payload.instruction.strip(),
            "selected":payload.selected, "report":report, "schema":_schema(output),
            "output_hash":_output_hash(output)}
    db.execute(update(User).where(User.id == owner).values(id=User.id))
    snapshot.check()
    previous = db.scalar(select(ParadoxPlan).where(ParadoxPlan.owner_id == owner, ParadoxPlan.name == name)
                         .order_by(ParadoxPlan.version.desc()).limit(1))
    if (previous and previous.definition["report"]["fingerprint"] == report["fingerprint"]
            and previous.definition["selected"] == payload.selected):
        db.commit()
        return public_plan(previous)
    row = ParadoxPlan(owner_id=owner, name=name, version=previous.version + 1 if previous else 1, definition=spec)
    db.add(row)
    db.commit()
    return public_plan(row)


def regression(db, owner, plan_id, payload: Regression):
    spec = plan(db, owner, plan_id).definition
    snapshot = Snapshot(db, owner)
    source = snapshot.source(payload.source)
    if source.identity["schema"] != spec["identity"]["schema"]:
        raise ValueError("La publicación de regresión debe conservar las columnas y los tipos aprobados.")
    config = {**spec["compiled"], "cutoff":payload.cutoff}
    original, selected = spec["report"], spec["selected"]
    variants = [r["variant"] for r in original["scenarios"]]
    report = scenarios.compare(source.frame, config, frozen_variants=variants)
    report["fingerprint"] = _proof(owner, source.identity, config, spec["instruction"], report)
    series = _stress(source.frame, config, report, selected, original["stress"])
    changes = limits.regression(original["stress"], series)
    reasons = list(_pick(report, selected)["reasons"])
    names = {"delay":"Retraso", "volume":"Volumen", "nulls":"Nulos", "drift":"Cambio de distribución",
             "baseline":"Control"}
    reasons.extend(f"{names[c['kind']]} · {c['level']} · {c['reason']}" for c in changes)
    same = source.identity["sha256"] == spec["identity"]["sha256"]
    if same and payload.cutoff == spec["config"]["cutoff"] and not reasons:
        output = _output(source.frame, config, report, selected)
        if _output_hash(output) != spec["output_hash"]:
            reasons.append("La publicación original produjo una salida diferente.")
    snapshot.check()
    return {"passed":not reasons, "reasons":reasons, "report":report, "same_source":same, "selected":selected}


def frozen(db, owner, row, *, destination=None, preflight=False):
    spec = row.definition
    snapshot = Snapshot(db, owner, destination, metadata_only=preflight)
    source = snapshot.source(mimic_sources.Reference.model_validate(spec["source"]))
    if source.identity != spec["identity"] or spec["engine"] != _ENGINE:
        raise ValueError(_CHANGED)
    if preflight:
        return snapshot, None, None
    output = _output(source.frame, spec["compiled"], spec["report"], spec["selected"])
    if _schema(output) != spec["schema"] or _output_hash(output) != spec["output_hash"]:
        raise ValueError(_CHANGED)
    return snapshot, source.frame, output


def resolve_node(db, workflow, node, *, preflight=False):
    error = development_graph_error(db, workflow, [node])
    if error:
        raise ValueError(error)
    cfg = node.config or {}
    row = plan(db, workflow.owner_id, cfg.get("paradox_plan_id"))
    if cfg.get("role") is not None:
        link = db.get(ParadoxWorkflow, (workflow.owner_id, row.id))
        if (cfg["role"] != "escenario" or node.node_key != "escenario" or
                not link or link.workflow_id != workflow.id):
            raise ValueError("Esta etapa pertenece a otra alternativa privada.")
    snapshot, _, output = frozen(db, workflow.owner_id, row,
                                 destination=(workflow.id, node.node_key), preflight=preflight)
    return row, snapshot, output


def execute_paradox(ctx, node):
    from ..engine.etl import ETL_CONFIG_HASH_KEY, _emit, dataframe_cache_output_path, publish_prepared_dataframe_cache_output

    flow = ctx.db.get(Workflow, ctx.workflow_id)
    row, snapshot, output = resolve_node(ctx.db, flow, node)
    key = {"paradox":row.id, "version":row.version}
    config = {ETL_CONFIG_HASH_KEY:_digest(key)}
    final = dataframe_cache_output_path(ctx, node, config)
    with TemporaryDirectory(prefix=".paradox-", dir=snapshot.root) as tmp:
        path = Path(tmp) / "output.parquet"
        output.write_parquet(path)
        snapshot.check()
        code = publish_prepared_dataframe_cache_output(ctx, node, config,
            prepared_output_path=str(path), final_output_path=final, schema=_schema(output),
            row_count=output.height, source_label="Paradox")
    _emit(ctx, "paradox_plan", key)
    return code


def example():
    end = date(2026,12,1)
    data = []
    for i in range(210):
        day = end - timedelta(days=i)
        for label in (0,1):
            score = (1-label if i > 80 and i % 3 else label) * 0.6 + (i % 10) / 30
            data.append((day, day + timedelta(days=i % 4), None if i % 7 == 2 else score, label,
                         "prueba" if i % 8 == 0 else "normal"))
    frame = pl.DataFrame(data, schema=["fecha","disponible","puntaje","objetivo","segmento"], orient="row")
    cfg = Config(date="fecha", available="disponible", value="puntaje", target="objetivo",
                 cutoff=end.isoformat(), periods=3, auto=True, min_rows=50, max_null_pct=20,
                 min_auc=0.62, max_bytes=14000, scenarios=[
                    Variant(id="original", days=0, impute="keep", lag=0),
                    Variant(id="mediana_60", days=60, impute="median", lag=0),
                    Variant(id="demora", days=90, impute="zero", lag=3)])
    config = expand(cfg, "")
    report = scenarios.compare(frame, config)
    report["fingerprint"] = _proof(0, {}, config, "", report)
    _stress(frame, config, report, report["recommended"] or "original")
    return {"config":cfg.model_dump(), "report":report}
