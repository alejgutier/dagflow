"""Mimic 1. Discover, independently verify and replay an approved transformation."""
from __future__ import annotations

import json
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Union

from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import select, update

from ..models.mimic import MimicPlan, MimicWorkflow
from ..models.user import User
from ..models.workflow import Workflow
from .development_nodes import MIMIC_REVISION, active_development_nodes, development_graph_error
from .mimic_sources import Application, Pair, Snapshot, content_key
from .mimic_teaching import Demonstration
from .semantic_plans import _digest


class Learn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    examples: list[Union[Pair, Demonstration]] = Field(min_length=1, max_length=4)

    @model_validator(mode="after")
    def distinct(self):
        pairs = self.examples + ([self.holdout] if isinstance(self, Validate) else [])
        if any(isinstance(p, Demonstration) for p in pairs):
            if not all(isinstance(p, Demonstration) for p in pairs):
                raise ValueError("Usa el mismo modo de enseñanza en el aprendizaje y la validación.")
            return self
        lookups = {p.lookup for p in pairs if p.lookup}
        single = [ref for p in pairs for ref in (p.primary, p.expected)]
        if len(single) != len(set(single)) or lookups.intersection(single):
            raise ValueError("Separa entradas y resultados. Reserva otro ejemplo para validar la regla.")
        if len({bool(p.lookup) for p in pairs}) > 1:
            raise ValueError("Los ejemplos deben usar la misma cantidad de fuentes.")
        return self


class Validate(Learn):
    fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")
    candidate_id: str = Field(pattern=r"^[a-f0-9]{64}$")
    holdout: Union[Pair, Demonstration]
    application: Application

    @model_validator(mode="after")
    def inputs(self):
        if isinstance(self.holdout, Demonstration):
            if self.application.lookup:
                raise ValueError("La demostración en tabla utiliza solo una entrada de aplicación.")
            return self
        if bool(self.application.lookup) != bool(self.holdout.lookup):
            raise ValueError("Aplica la regla con el mismo número de fuentes.")
        outputs = {p.expected for p in [*self.examples, self.holdout]}
        if outputs.intersection(self.application.refs()):
            raise ValueError("No uses resultados esperados como entradas de aplicación.")
        return self


class Pin(Validate):
    name: str = Field(min_length=1, max_length=160)
    validation_fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")


def _access(db, owner_id):
    if MIMIC_REVISION not in active_development_nodes(db, owner_id).get("mimic", ()):
        raise ValueError("Habilita la revisión de Mimic en tu consola.")


def _schema(frame):
    return {k: str(v) for k, v in frame.schema.items()}


def _pair(snapshot, pair):
    if isinstance(pair, Demonstration):
        return pair.input.frame(), None, pair.output.frame()
    primary = snapshot.read(pair.primary)
    lookup = snapshot.read(pair.lookup) if pair.lookup else None
    target = snapshot.read(pair.expected)
    return primary.frame, lookup.frame if lookup else None, target.frame


def _review_steps(candidate):
    # A literal is needed to distinguish two otherwise identical filters.
    # Show it only to the authorized reviewer. Engine logs and node configs
    # for Mimic carry only the plan id, never the demo or the filter literal.
    steps = list(candidate["steps"])
    rule = candidate["recipe"].get("filter")
    if rule:
        literal = json.dumps(rule["value"], ensure_ascii=False, allow_nan=False)
        index = int(bool(candidate["recipe"].get("join")))
        steps[index] = f"Conservar las filas donde «{rule['column']}» = {literal}."
    return steps


def _discover(examples, evidence):
    from .mimic_synthesis import infer

    hypotheses = infer(examples)
    candidates = [{"id": _digest(item["recipe"]), "steps": _review_steps(item)} for item in hypotheses["candidates"]]
    public = {"candidates": candidates, "truncated": hypotheses["truncated"], "witness": hypotheses.get("witness"),
              "rows": sum(primary.height for primary, _, _ in examples)}
    public["fingerprint"] = _digest([MIMIC_REVISION, evidence, candidates])
    return public, {item["id"]: candidate for item, candidate in zip(candidates, hypotheses["candidates"])}


def _evidence(snapshot, pair):
    if isinstance(pair, Demonstration):
        return _digest(pair.model_dump())
    return [snapshot.read(ref).identity for ref in [*pair.refs(), pair.expected]]


def _learn(snapshot, pairs):
    examples = [_pair(snapshot, pair) for pair in pairs]
    seen = [content_key(primary) for primary, _, _ in examples]
    if len(set(seen)) != len(seen):
        raise ValueError("Hay entradas repetidas. Usa ejemplos que aporten evidencia distinta.")
    evidence = [_evidence(snapshot, pair) for pair in pairs]
    return _discover(examples, evidence)


def learn(db, owner_id, payload):
    _access(db, owner_id)
    snapshot = Snapshot(db, owner_id)
    discovery, _ = _learn(snapshot, payload.examples)
    snapshot.check()
    return discovery


def _apply(inputs, recipe):
    from .mimic_synthesis import apply_recipe

    primary = inputs[0].frame
    lookup = inputs[1].frame if len(inputs) == 2 else None
    return apply_recipe(primary, lookup, recipe)


def _score(candidate, holdout, output, evidence):
    from .mimic_synthesis import apply_recipe, compare_frames

    observed = apply_recipe(holdout[0], holdout[1], candidate["recipe"])
    score = compare_frames(observed, holdout[2])
    if _schema(observed) != _schema(output):
        raise ValueError("Los tipos de salida de la aplicación difieren de la validación. Revisa las fuentes.")
    report = {**score, "columns": output.columns, "rows": output.height}
    return {**report, "fingerprint": _digest([evidence, candidate["recipe"], report, _schema(output)])}


def _verify(snapshot, payload):
    # Re-derive using only the training pairs. The client cannot submit code,
    # transformations, measured counts or the solution to the held-out case.
    discovery, options = _learn(snapshot, payload.examples)
    candidate = options.get(payload.candidate_id)
    if payload.fingerprint != discovery["fingerprint"] or candidate is None:
        raise ValueError("Cambió un ejemplo o la regla elegida. Vuelve a aprender.")
    holdout = _pair(snapshot, payload.holdout)
    taught = isinstance(payload.holdout, Demonstration)
    key = content_key(holdout[0])
    if any(content_key(_pair(snapshot, p)[0]) == key for p in payload.examples):
        raise ValueError("La validación repite datos de aprendizaje. Usa una entrada independiente.")
    application = payload.application
    inputs = [snapshot.read(r, example=False) for r in application.refs()]
    if application.latest:
        targets = [] if taught else [snapshot.read(p.expected).identity for p in [*payload.examples, payload.holdout]]
        for ref, source in zip(application.refs(), inputs):
            if any((t["workflow_id"], t["node_key"]) == (source.identity["workflow_id"], ref.node_key)
                   for t in targets):
                raise ValueError("Elige un productor de entradas distinto al de los resultados esperados.")
            if snapshot.read(ref, example=False, latest=source.identity).identity != source.identity:
                raise ValueError("Actualiza las fuentes y elige la publicación más reciente.")
    output = _apply(inputs, candidate["recipe"])
    records = [item.identity for item in inputs]
    evidence = [payload.fingerprint, _evidence(snapshot, payload.holdout), records, application.latest]
    report = _score(candidate, holdout, output, evidence)
    return {"taught": taught, "examples": [] if taught else [p.model_dump() for p in payload.examples],
            "holdout": None if taught else payload.holdout.model_dump(),
            "application": application.model_dump(), "app_sources": records, "output_schema": _schema(output),
            "training_fingerprint": payload.fingerprint, "recipe": candidate["recipe"], "steps": _review_steps(candidate),
            "report": report}


def validate(db, owner_id, payload):
    _access(db, owner_id)
    snapshot = Snapshot(db, owner_id)
    data = _verify(snapshot, payload)
    snapshot.check()
    return data["report"]


def public_plan(row):
    visible = ("steps", "report", "examples", "holdout", "application")
    return {"id": row.id, "version": row.version, "name": row.name, "taught": row.definition.get("taught", False),
            **{k: row.definition[k] for k in visible}}


def pin(db, owner_id, payload):
    name = payload.name.strip()
    if not name:
        raise ValueError("Escribe un nombre para la receta.")
    _access(db, owner_id)
    snapshot = Snapshot(db, owner_id)
    data = _verify(snapshot, payload)
    if not data["report"]["exact"]:
        raise ValueError("La regla no reproduce todo el ejemplo reservado. Revisa las diferencias.")
    if data["report"]["fingerprint"] != payload.validation_fingerprint:
        raise ValueError("Cambiaron la regla o las fuentes. Repite la validación.")
    db.execute(update(User).where(User.id == owner_id).values(id=User.id))
    _access(db, owner_id)
    snapshot.check()
    previous = db.scalar(select(MimicPlan).where(MimicPlan.owner_id == owner_id, MimicPlan.name == name)
                         .order_by(MimicPlan.version.desc()).limit(1))
    if previous and previous.definition == data:
        db.commit()
        return public_plan(previous)
    row = MimicPlan(owner_id=owner_id, name=name, version=(previous.version + 1 if previous else 1), definition=data)
    db.add(row)
    db.commit()
    return public_plan(row)


def _resolve(db, owner_id, plan_id, destination, *, preflight=False, source_only=False):
    _access(db, owner_id)
    row = db.get(MimicPlan, plan_id, populate_existing=True) if type(plan_id) is int and 0 < plan_id < 2**63 else None
    if not row or row.owner_id != owner_id:
        raise ValueError("Valida y fija una versión de Mimic para esta cuenta.")
    spec = row.definition
    app = Application.model_validate(spec["application"])
    snapshot = Snapshot(db, owner_id, destination, metadata_only=preflight)
    inputs = []
    for ref, original in zip(app.refs(), spec["app_sources"]):
        source = snapshot.read(ref, example=False, latest=original if app.latest else None)
        current = source.identity
        if current["schema"] != original["schema"]:
            raise ValueError("Cambió el esquema de la entrada. Valida otra versión de la receta.")
        if (not app.latest or current["execution_id"] == original["execution_id"]) and current != original:
            raise ValueError("Cambió una publicación fijada. Vuelve a validar la receta.")
        inputs.append(source)
    if len(inputs) != len(app.refs()) or len(inputs) != len(spec["app_sources"]):
        raise ValueError("Faltan fuentes de la receta.")
    # Native source nodes need the pinned, verified inputs only. Preflight
    # checks schema and file digests without materializing or running the recipe.
    if preflight or source_only:
        return row, snapshot, inputs, None
    result = _apply(inputs, spec["recipe"])
    if _schema(result) != spec["output_schema"]:
        raise ValueError("La receta ya no reproduce los tipos de salida aprobados.")
    return row, snapshot, inputs, result


def resolve_mimic(db, owner_id, plan_id, *, destination=None):
    row, snapshot, inputs, _ = _resolve(db, owner_id, plan_id, destination)
    snapshot.check()
    return row, [item.path for item in inputs]


def resolve_node(db, workflow, node, *, preflight=False):
    error = development_graph_error(db, workflow, [node])
    if error:
        raise ValueError(error)
    config = node.config or {}
    if config.get("development_revision") == 2:
        from .mimic_automation import resolve_node as resolve_studio_node

        return resolve_studio_node(db, workflow, node, preflight=preflight)
    role = config.get("role")
    row, snapshot, inputs, output = _resolve(db, workflow.owner_id, config.get("mimic_plan_id"),
                                              (workflow.id, node.node_key), preflight=preflight,
                                              source_only=role is not None)
    if role is not None:
        generated = db.get(MimicWorkflow, (workflow.owner_id, row.id))
        if (role not in ("primary", "lookup") or node.node_key != role or not generated
                or generated.workflow_id != workflow.id or row.definition["application"]["latest"]
                or (role == "lookup" and len(inputs) < 2)):
            raise ValueError("Las fuentes de Mimic solo están disponibles en su flujo privado generado.")
        output = inputs[0 if role == "primary" else 1].frame
    return row, snapshot, output


def execute_mimic(ctx, node):
    from ..engine.etl import (ETL_CONFIG_HASH_KEY, _emit, dataframe_cache_output_path,
                              publish_prepared_dataframe_cache_output)

    workflow = ctx.db.get(Workflow, ctx.workflow_id)
    row, snapshot, output = resolve_node(ctx.db, workflow, node)
    role = node.config.get("role") or "result"
    key = {"mimic": row.id, "version": row.version, "role": role}
    advanced = node.config.get("development_revision") == 2
    if advanced:
        key["revision"] = 2
        key["strategy"] = row.definition["strategy"]
    config = {ETL_CONFIG_HASH_KEY: _digest(key)}
    final = dataframe_cache_output_path(ctx, node, config)
    with TemporaryDirectory(prefix=".mimic-", dir=snapshot.root) as tmp:
        prepared = Path(tmp) / "output.parquet"
        output.write_parquet(prepared)
        snapshot.check()
        if not advanced:
            _access(ctx.db, workflow.owner_id)
        code = publish_prepared_dataframe_cache_output(
            ctx, node, config, prepared_output_path=str(prepared), final_output_path=final,
            schema=_schema(output), row_count=output.height, source_label="Mimic",
        )
    if advanced:
        key["private_files"] = len(snapshot.files)
    _emit(ctx, "mimic_plan", {**key, "sources": [
        {"execution_id": item.identity["execution_id"], "node_key": item.identity["node_key"]}
        for item in snapshot.loaded.values()]})
    return code


def example():
    import polars as pl
    from .mimic_synthesis import apply_recipe

    def pair(values, totals):
        return (pl.DataFrame({"grupo": ["A", "A", "B", "B", "C", "C"], "importe": values}), None,
                pl.DataFrame({"grupo": ["A", "B", "C"], "total": totals}))

    training = pair([0, 7, 0, 11, 0, 16], [7, 11, 16])
    holdout = pair([4, 8, 6, 2, 1, 3], [12, 8, 4])
    discovery, options = _discover([training], "demo")
    reports = [_score(item, holdout, apply_recipe(holdout[0], None, item["recipe"]), "demo")
               for item in options.values()]

    def display(data):
        return {"primary": data[0].to_dicts(), "lookup": None, "expected": data[2].to_dicts()}

    return {"discovery": discovery, "reports": reports, "examples": [display(training)], "holdout": display(holdout)}
