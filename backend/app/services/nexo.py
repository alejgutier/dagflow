"""Nexo. Discover, review and materialize private relationships without mutating any producer."""
from __future__ import annotations

from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Literal, Optional

import polars as pl
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import select, update

from ..models.mimic import MimicFile
from ..models.nexo import NexoDecision, NexoPlan, NexoWorkflow
from ..models.user import User
from ..models.workflow import Workflow
from . import development_publications as publications, mimic_files, mimic_sources, nexo_memory
from .development_nodes import (
    MIMIC_STUDIO_REVISION, NEXO_REVISION, active_development_nodes, development_graph_error,
)
from .mimic_files import Source
from .mimic_synthesis import _name
from .semantic_plans import _digest

_ENGINE = "nexo-1"
_CHANGED = "Las fuentes o las reglas de la ruta cambiaron. Vuelve a descubrir las relaciones."
_UNAVAILABLE = "Esta versión de Nexo no está disponible para tu cuenta."
_LIMIT = "Usa tablas de hasta 100.000 filas, 64 columnas y tres millones de celdas por tabla."
Context = Literal["nexo", "semantic", "mimic", "paradox", "etl_join", "query_lz", "python_script",
                  "etl_group_by", "etl_data_quality_profile"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


class Scope(Strict):
    workflow_id: int = Field(ge=1, le=2**63 - 1)
    context: Context = "nexo"
    revision: Optional[int] = Field(default=None, ge=1, le=1000)


class InspectPath(Scope):
    path_id: str = Field(pattern=r"^[a-f0-9]{64}$")


class Explore(Scope):
    intent: str = Field(default="", max_length=500)
    sources: list[Source] = Field(min_length=2, max_length=10)
    keys: list[list[str]] = Field(default_factory=list, max_length=10)
    dates: list[Optional[str]] = Field(default_factory=list, max_length=10)

    @model_validator(mode="after")
    def validate_tables(self):
        self.intent = self.intent.strip()
        if "\x00" in self.intent:
            raise ValueError("Revisa el objetivo de la relación.")
        n = len(self.sources)
        if len(set(self.sources)) != n:
            raise ValueError("Selecciona publicaciones diferentes.")
        if not self.keys:
            self.keys = [[] for _ in range(n)]
        if not self.dates:
            self.dates = [None] * n
        if len(self.dates) != n or len(self.keys) != n:
            raise ValueError("Revisa las fechas y las llaves de cada entrada.")
        if any(self.dates) and not self.dates[0]:
            raise ValueError("Selecciona el corte de la tabla base para los cruces temporales.")
        for group, day in zip(self.keys, self.dates):
            if (len(group) > 3 or len(set(group)) != len(group) or day in group or
                    any(not _name(k) for k in group) or (day is not None and not _name(day))):
                raise ValueError("Las llaves admiten hasta tres columnas distintas de la fecha.")
        return self


class Choice(Explore):
    fingerprint: str = Field(pattern=r"^[0-9a-f]{64}$")
    route_id: str = Field(min_length=1, max_length=64)


class Feedback(Choice):
    decision: Literal["confirmed", "rejected", "clear"]


class Review(Choice):
    repair_id: Optional[str] = Field(default=None, pattern=r"^[a-f0-9]{24}$")
    output_columns: Optional[list[str]] = Field(default=None, min_length=1, max_length=64)
    connected_node_key: Optional[str] = Field(default=None, min_length=1, max_length=64)

    @model_validator(mode="after")
    def valid_projection(self):
        if self.output_columns is not None and (
            self.context != "nexo" or len(self.sources) != 2 or self.repair_id
            or any(not _name(name) for name in self.output_columns)
            or len(set(self.output_columns)) != len(self.output_columns)
        ):
            raise ValueError("Selecciona columnas distintas de una segunda fuente directa de Nexo.")
        if self.connected_node_key is not None and not (
            self.output_columns and self.context == "nexo" and _name(self.connected_node_key)
        ):
            raise ValueError("Una integración conectada requiere dos tablas y las columnas que se van a añadir.")
        return self


class Pin(Review):
    name: str = Field(min_length=1, max_length=160)
    review_fingerprint: str = Field(pattern=r"^[0-9a-f]{64}$")


class Generate(Strict):
    fingerprint: str = Field(pattern=r"^[0-9a-f]{64}$")


def access(db, owner):
    active = active_development_nodes(db, owner) if type(owner) is int else {}
    if NEXO_REVISION not in active.get("nexo", ()):
        raise ValueError("Habilita Nexo en tu consola de desarrollo.")
    return active


def _context(db, owner, request):
    active = access(db, owner)
    flow = db.get(Workflow, request.workflow_id, populate_existing=True)
    if not flow or not flow.development_mode or flow.owner_id != owner:
        raise ValueError("Nexo requiere un flujo privado de prueba de tu cuenta.")
    host = request.context
    if host in ("semantic", "mimic", "paradox", "nexo"):
        revision = request.revision if request.revision is not None else (1 if host == "nexo" else None)
        if revision not in active.get(host, ()):
            raise ValueError("Habilita también la revisión del nodo desde el que consultas Nexo.")


def _fits(rows, columns):
    return 0 < rows <= 100_000 and 0 < columns <= 64 and rows * columns <= 3_000_000


def sources(db, owner):
    active = access(db, owner)
    items = publications.publications(db, owner)
    if MIMIC_STUDIO_REVISION in active.get("mimic", ()):
        # Do not load file contents to populate a picker.
        rows = db.execute(select(MimicFile.name, MimicFile.token, MimicFile.rows, MimicFile.columns)
                          .where(MimicFile.owner_id == owner).order_by(MimicFile.created_at.desc()))
        items.extend(mimic_files._info(row) for row in rows if _fits(row.rows, len(row.columns)))
    return items


class Snapshot(publications.Snapshot):
    """Uploads require their own active grant, including on every pinned replay."""
    uploads = None

    def authorize(self):
        access(self.db, self.owner_id)

    def source(self, ref):
        if ref.execution_id:
            return super().source(mimic_sources.Reference(**ref.model_dump()))
        self.authorize()
        mimic_files.access(self.db, self.owner_id)
        if self.uploads is None:
            self.uploads = mimic_files.Sources(self.db, self.owner_id, metadata_only=self.metadata_only)
        meta = self.db.execute(select(MimicFile.rows, MimicFile.columns).where(
            MimicFile.token == ref.node_key, MimicFile.owner_id == self.owner_id)).first()
        if not meta or not _fits(meta.rows, len(meta.columns)):
            raise ValueError("Falta un archivo privado o excede los límites de Nexo.")
        item = self.uploads.read(ref, example=False)
        if item.frame is not None and (item.frame.estimated_size() > 64 << 20 or
                                      item.frame.height != meta.rows or publications._schema(item.frame) != meta.columns):
            raise ValueError(_LIMIT)
        return item

    def check(self):
        super().check()
        if self.uploads is not None:
            self.uploads.check()


def _read(snapshot, refs, used=None):
    frames, identities = [], []
    size = cells = 0
    for i, ref in enumerate(refs):
        if used is not None and i not in used:
            frames.append(pl.DataFrame())
            identities.append(None)
            continue
        item = snapshot.source(ref)
        if item.frame is not None:
            size += item.frame.estimated_size()
            cells += item.frame.height * item.frame.width
            if size > 160 << 20 or cells > 9_000_000:
                raise ValueError("El conjunto de tablas supera nueve millones de celdas o 160 MiB.")
        frames.append(item.frame)
        identities.append(item.identity)
    locations = [item.path for item in snapshot.loaded.values()]
    if len(set(locations)) != len(locations):
        raise ValueError("Dos publicaciones utilizan el mismo archivo. Elige fuentes independientes.")
    return frames, identities


def _used(route):
    return [0, *(edge["right"] for edge in route["steps"])]


def _signature(route, identities, dates):
    # A relationship belongs to specific producers and schemas, not a pair
    # of common names. Order in the picker and execution IDs are incidental.
    path = [[identities[i]["workflow_id"], identities[i]["node_key"], identities[i]["schema"], dates[i]]
            for i in _used(route)]
    if route.get("identity_policy"):
        return _digest([_ENGINE, "identity", path, route["identity_policy"]])
    keys = [[e["left_on"], e["right_on"]] for e in route["steps"]]
    return _digest([_ENGINE, path, keys])


def _evidence(route):
    return {"coverage":route["coverage"], "matched":route["matched"],
            "cardinality":[e["cardinality"] for e in route["steps"]], "safe":route["safe"]}


def _store(db, owner, sig, route, decision, identities, dates, *, plan_id=None, repair=None, intent=""):
    from .nexo_graph import observation

    row = db.get(NexoDecision, (owner, sig), populate_existing=True)
    if decision == "clear":
        if row:
            db.delete(row)
    else:
        data = observation(row, route, decision, identities, dates, plan_id, repair, intent)
        if row:
            row.decision, row.evidence = decision, data
        else:
            db.add(NexoDecision(owner_id=owner, signature=sig, decision=decision, evidence=data))
    db.flush()


def _decorate(db, owner, request, identities, report, frames):
    from .nexo_advice import hints

    routes = report["routes"]
    signatures = [_signature(route, identities, request.dates) for route in routes]
    decisions = {}
    if db is not None and signatures:
        stmt = (select(NexoDecision).where(NexoDecision.owner_id == owner,
                NexoDecision.signature.in_(signatures)).execution_options(populate_existing=True))
        decisions = {row.signature:row for row in db.scalars(stmt)}
    for signature, route in zip(signatures, routes):
        past = decisions.get(signature)
        route["memory"] = past.decision if past else None
        route["advice"] = hints(request.context, route, frames, request.dates, past.evidence if past else None)
    routes.sort(key=lambda r: (not r["safe"], r["memory"] == "rejected",
                               r["semantic"]["status"] != "aligned", r["memory"] != "confirmed",
                               -(0.7 * r["score"] + 0.3 * r["semantic"]["score"]),
                               -r["coverage"], len(r["steps"]), r["id"]))
    return report


def _assess(db, owner, request, identities, report, frames):
    from .nexo_semantics import assess

    routes = report["routes"]
    evidence = assess(db, owner, frames, identities, routes, request.intent)
    for route in routes:
        route["semantic"] = meaning = evidence[route["id"]]
        if meaning["blocked"]:
            route["safe"] = False
            route["reasons"].append("Las llaves tienen significados incompatibles. Revisa la entidad y su rol.")
    if any(r["semantic"]["blocked"] for r in routes):
        report["notes"].append("Se bloquearon las incompatibilidades explícitas, incluso si coinciden todos los valores.")


def _discover(snapshot, request):
    from . import nexo_engine

    _context(snapshot.db, snapshot.owner_id, request)
    frames, identities = _read(snapshot, request.sources)
    report = nexo_engine.discover(frames, dates=request.dates, keys=request.keys)
    _assess(snapshot.db, snapshot.owner_id, request, identities, report, frames)
    # The signature is calculated from server-only evidence. Decisions
    # can change the display order, never the underlying eligibility.
    config = request.model_dump(include=set(Explore.model_fields))
    report["fingerprint"] = _digest([_ENGINE, snapshot.owner_id, config, identities,
                                     sorted(report["routes"], key=lambda r:r["id"])])
    _decorate(snapshot.db, snapshot.owner_id, request, identities, report, frames)
    snapshot.check()
    return report, frames, identities


def bridges(db, owner, request: Explore):
    _context(db, owner, request)
    return nexo_memory.bridges(db, owner, request, sources(db, owner))


def discover(db, owner, request: Explore):
    return _discover(Snapshot(db, owner), request)[0]


def _pick(snapshot, request):
    report, frames, identities = _discover(snapshot, request)
    if report["fingerprint"] != request.fingerprint:
        raise ValueError(_CHANGED)
    route = next((r for r in report["routes"] if r["id"] == request.route_id), None)
    if not route:
        raise ValueError("Elige una ruta presente en el análisis actual.")
    return report, frames, identities, route


def feedback(db, owner, request: Feedback):
    snapshot = Snapshot(db, owner)
    report, frames, identities, route = _pick(snapshot, request)
    if request.decision == "confirmed" and not route["safe"]:
        raise ValueError("No se puede confirmar una ruta que multiplica filas o tiene conflictos.")
    try:
        db.execute(update(User).where(User.id == owner).values(id=User.id))
        _context(db, owner, request)
        snapshot.check()
        if request.decision == "confirmed":
            _verify_meaning(db, owner, frames, identities, route, request.intent)
        _store(db, owner, _signature(route, identities, request.dates), route, request.decision, identities,
               request.dates, intent=request.intent)
        result = _decorate(db, owner, request, identities, report, frames)
        db.commit()
        return result
    except Exception:
        db.rollback()
        raise


def _repairable(route):
    if route["memory"] == "rejected":
        raise ValueError("La ruta está descartada. Revisa tu decisión antes de corregirla.")
    if route["semantic"]["blocked"]:
        raise ValueError("Una corrección de duplicados no resuelve el conflicto semántico.")
    if route["safe"]:
        raise ValueError("La ruta ya conserva las filas. No requiere una corrección.")


def repairs(db, owner, request: Choice):
    from . import nexo_repairs, nexo_semantics

    snapshot = Snapshot(db, owner)
    _, frames, identities, route = _pick(snapshot, request)
    _repairable(route)
    options = nexo_repairs.propose(frames, route, request.dates)
    approved = nexo_semantics.repair_contracts(db, owner, identities, options)
    filtered = len(approved) < len(options)
    options, guidance = nexo_repairs.rank([opt for opt in options if opt["id"] in approved], request.intent)
    if filtered:
        guidance.append("Se omitieron correcciones incompatibles con las definiciones de Semantic.")
    snapshot.check()
    return {"options":options, "notes":[*guidance,
        "Cada opción se probó con estas publicaciones. Revisa las columnas que se perderían y el nivel de detalle."
        if options else "No encontré una corrección verificable. Revisa las llaves o elige otra ruta."]}


def _calculate(snapshot, request):
    from . import nexo_advice, nexo_connected, nexo_engine, nexo_workflow

    report, frames, identities, route = _pick(snapshot, request)
    repair = contract = None
    if getattr(request, "repair_id", None):
        from . import nexo_repairs

        _repairable(route)
        repair, frames, verified = nexo_repairs.replay(frames, route, request.dates, request.repair_id)
        contract = _repair_contract(snapshot.db, snapshot.owner_id, identities, repair)
        if not verified["safe"] or verified["id"] != route["id"]:
            raise ValueError(_CHANGED)
        route = {**verified, "semantic":route["semantic"], "memory":None}
        route["advice"] = [repair["description"], *repair["warnings"],
                           *nexo_advice.hints(request.context, route, frames, request.dates, None)]
    if not route["safe"]:
        raise ValueError("Resuelve los conflictos de la ruta antes de materializarla.")
    output_columns = getattr(request, "output_columns", None)
    connected = (nexo_connected.contract(snapshot.db, snapshot.owner_id, request, frames, identities)
                 if getattr(request, "connected_node_key", None) is not None else None)
    result = nexo_engine.apply(frames, route, dates=request.dates, right_columns=output_columns)
    if result.height != frames[0].height or result.estimated_size() > 128 << 20:
        raise ValueError("La integración debe conservar las filas de la base y ocupar hasta 128 MiB.")
    # No equality join or SQL template over raw inputs can represent a repaired source.
    sql = None if repair or output_columns is not None else nexo_workflow.sql(frames, route, request.dates)
    native = not repair and output_columns is None and nexo_workflow.native_join(frames, route, request.dates)
    advice = list(route["advice"])
    if not repair:
        advice.extend(nexo_advice.alternatives(frames, request.dates, route, report["routes"]))
    if not sql:
        advice.append("La ruta se ejecutará en Dagflow. No hay una traducción SQL con equivalencia verificada.")
    out_hash = publications._output_hash(result)
    proof = [request.fingerprint, request.route_id, out_hash, sql, native, repair, contract]
    if output_columns is not None:
        proof.append(output_columns)
    if connected:
        proof.append(connected)
    fingerprint = _digest(proof)
    reviewed = {"route":route, "rows":result.height, "columns":result.columns, "advice":advice, "sql":sql,
                "fingerprint":fingerprint, "native_join":native}
    if repair:
        reviewed["repair"] = repair
        reviewed["repair_contract"] = contract
    if output_columns is not None:
        reviewed["output_columns"] = output_columns
    if connected:
        reviewed["connected"] = connected
    snapshot.check()
    return reviewed, identities, out_hash


def review(db, owner, request: Review):
    reviewed, _, _ = _calculate(Snapshot(db, owner), request)
    reviewed.pop("connected", None)
    return reviewed


def plan(db, owner, plan_id):
    access(db, owner)
    if type(plan_id) is not int or not 0 < plan_id < 2**63:
        raise ValueError(_UNAVAILABLE)
    row = db.scalar(select(NexoPlan).where(NexoPlan.owner_id == owner, NexoPlan.id == plan_id))
    if not row:
        raise ValueError(_UNAVAILABLE)
    return row


def public_plan(db, row):
    from .nexo_workflow import existing

    fields = ("sources", "keys", "dates", "route", "columns", "rows", "sql", "advice", "fingerprint")
    report = {key:row.definition[key] for key in fields}
    if "identity" in row.definition:
        report.update(identity=row.definition["identity"], resolution=row.definition["resolution"], native_join=False)
    if "output_columns" in row.definition:
        report["output_columns"] = row.definition["output_columns"]
    if row.definition.get("connected"):
        report["connected_node_key"] = row.definition["connected"]["node_key"]
    semantic = report["route"].get("semantic") or {}
    if semantic.get("revisions") and not set(semantic["revisions"]).issubset(access(db,row.owner_id).get("semantic",())):
        report["route"] = {k:v for k,v in report["route"].items() if k != "semantic"}
    return {"id":row.id, "name":row.name, "version":row.version, "workflow":existing(db, row),
            "intent":row.definition.get("intent",""), "repair":row.definition.get("repair"), **report}


def _verify_meaning(db, owner, frames, identities, route, intent):
    """Old plans carry no semantic contract and keep their original replay semantics."""
    from .nexo_semantics import assess

    previous = route.get("semantic")
    if previous is None:
        return
    current = assess(db, owner, frames, identities, [route], intent)[route["id"]]
    if current["blocked"] or (previous.get("fingerprint") and current["fingerprint"] != previous["fingerprint"]):
        raise ValueError("Cambió el significado de las llaves o el acceso a Semantic. Vuelve a revisar la relación.")


def _repair_contract(db, owner, identities, repair, expected=None):
    from .nexo_semantics import repair_contracts

    digest = repair_contracts(db, owner, identities, [repair]).get(repair["id"])
    if not digest or (expected and expected != digest):
        raise ValueError("Revisa la medida o la fecha elegida. Su definición en Semantic cambió o impide esta corrección.")
    return digest


def pin(db, owner, request: Pin):
    name = request.name.strip()
    if not name:
        raise ValueError("Indica el nombre de la integración.")
    snapshot = Snapshot(db, owner)
    reviewed, identities, out_hash = _calculate(snapshot, request)
    if reviewed["fingerprint"] != request.review_fingerprint:
        raise ValueError("La revisión de la ruta cambió. Vuelve a revisarla antes de fijar.")
    route = reviewed["route"]
    # Freeze only the publications used in this route. The original picker
    # can be restored even when an unused candidate is no longer available.
    used = set(_used(route))
    fixed = [v if i in used else None for i, v in enumerate(identities)]
    spec = {**reviewed, "engine":_ENGINE, "identities":fixed, "output_hash":out_hash, "intent":request.intent,
            "sources":[r.model_dump() for r in request.sources], "keys":request.keys, "dates":request.dates}
    return _save_version(db, owner, request, snapshot, name, spec)


def _save_version(db, owner, request, snapshot, name, spec):
    """Serialize checks, version allocation and graph evidence in one transaction."""
    route, fixed = spec["route"], spec["identities"]
    sig = _signature(route, fixed, request.dates)
    repair = spec.get("repair")
    try:
        db.execute(update(User).where(User.id == owner).values(id=User.id))
        _context(db, owner, request)
        snapshot.check()
        if spec.get("connected"):
            from . import nexo_connected

            nexo_connected.verify_graph(db, owner, spec["connected"], fixed)
        if "identity" in spec:
            from . import nexo_identity
            nexo_identity.validate(db, owner, spec, fixed)
        else:
            _verify_meaning(db, owner, [None] * len(fixed), fixed, route, request.intent)
        if repair:
            _repair_contract(db, owner, fixed, repair, spec["repair_contract"])
        current = db.get(NexoDecision, (owner, sig), populate_existing=True)
        if current and current.decision == "rejected":
            raise ValueError("La ruta está descartada. Revisa tu decisión antes de fijarla.")
        route["memory"] = "confirmed"
        previous = db.scalar(select(NexoPlan).where(NexoPlan.owner_id == owner, NexoPlan.name == name)
                             .order_by(NexoPlan.version.desc()).limit(1))
        if previous and previous.definition["fingerprint"] == spec["fingerprint"]:
            row = previous
        else:
            row = NexoPlan(owner_id=owner, name=name, version=previous.version+1 if previous else 1,
                           definition=spec)
            db.add(row)
            db.flush()
        # A confirmation of a transformation must never authorize its unsafe raw join.
        if repair:
            sig = _digest([sig, "repair", repair["id"]])
        _store(db, owner, sig, route, "confirmed", fixed, request.dates,
               plan_id=row.id, repair=repair, intent=request.intent)
        result = public_plan(db, row)
        db.commit()
        return result
    except Exception:
        db.rollback()
        raise


def frozen(db, owner, row, *, destination=None, preflight=False, execution_id=None, workflow=None):
    from . import nexo_connected, nexo_engine, nexo_identity

    access(db, owner)
    if row.owner_id != owner:
        raise ValueError(_UNAVAILABLE)
    spec = row.definition
    identity = "identity" in spec
    if spec["engine"] != (nexo_identity.ENGINE if identity else _ENGINE) or not spec["route"]["safe"]:
        raise ValueError(_CHANGED)
    refs = [Source.model_validate(r) for r in spec["sources"]]
    used = set(_used(spec["route"]))
    connected = spec.get("connected")
    if connected:
        if destination != (connected["workflow_id"], connected["node_key"]):
            raise ValueError("Abre el nodo original y revisa sus tablas conectadas para aplicar esta integración.")
        nexo_connected.verify_graph(db, owner, connected, spec["identities"], workflow=workflow)
        snapshot = nexo_connected.ConnectedSnapshot(db, owner, destination, connected, spec["identities"],
                                                    execution_id=execution_id, identity=identity, metadata_only=preflight)
    else:
        snapshot = Snapshot(db, owner, destination, metadata_only=preflight)
    try:
        frames, identities = _read(snapshot, refs, used)
    except ValueError as exc:
        if str(exc).startswith("Falta una publicación Parquet"):
            raise ValueError("Nexo ya no encuentra la publicación fijada. Usa Comprobar vigencia "
                             "y revisa las fuentes recientes antes de fijar otra versión.") from exc
        raise
    if identity and not connected:
        identities = nexo_identity.descriptors(identities)
    if identities != spec["identities"]:
        raise ValueError(_CHANGED)
    if identity and preflight:
        nexo_identity.validate(db, owner, spec, identities)
    if not identity and spec["route"].get("semantic", {}).get("revisions"):
        _verify_meaning(db, owner, frames, identities, spec["route"], spec.get("intent",""))
    if spec.get("repair"):
        _repair_contract(db, owner, identities, spec["repair"], spec["repair_contract"])
    if preflight:
        return snapshot, None, None
    dates = [value if i in used else None for i, value in enumerate(spec["dates"])]
    if spec.get("repair"):
        # Rule ID, input identity and output hash bind replay independently
        # of future changes to translated titles and explanatory text.
        _, frames, _ = _replay_repair(spec, frames, dates)
    if identity:
        _, output = nexo_identity.evaluate(db, owner, spec, frames, identities)
    else:
        output = nexo_engine.apply(frames, spec["route"], dates=dates, right_columns=spec.get("output_columns"))
    if (output.height != spec["rows"] or output.columns != spec["columns"]
            or publications._output_hash(output) != spec["output_hash"]):
        raise ValueError(_CHANGED)
    return snapshot, frames, output


def _replay_repair(spec, frames, dates):
    from . import nexo_engine, nexo_repairs

    # Reconstruct the conflict from the actual raw inputs. Never take a transformed
    # frame or a user-supplied aggregation expression as proof of equivalence.
    original = nexo_engine.remeasure(frames, spec["route"], dates=dates)
    if original["safe"]:
        raise ValueError("La publicación actual ya no repite las llaves. Revisa la ruta sin la corrección anterior.")
    return nexo_repairs.replay(frames, original, dates, spec["repair"]["id"])


def resolve_node(db, workflow, node, *, preflight=False, execution_id=None):
    error = development_graph_error(db, workflow, [node])
    if error:
        raise ValueError(error)
    cfg = node.config or {}
    owner = workflow.owner_id
    row = plan(db, owner, cfg.get("nexo_plan_id"))
    role = cfg.get("role")
    if role is not None:
        link = db.get(NexoWorkflow, (owner, row.id), populate_existing=True)
        roles = {"integracion", *(f"t{i+1}" for i in _used(row.definition["route"]))}
        if (type(role) is not str or role not in roles or not link or link.workflow_id != workflow.id or
                role not in link.roles or role != node.node_key or link.fingerprint != row.definition["fingerprint"]):
            raise ValueError("Este paso pertenece a otra integración privada.")
    snapshot, frames, output = frozen(db, owner, row, destination=(workflow.id, node.node_key), preflight=preflight,
                                      execution_id=execution_id, workflow=workflow)
    if not preflight and role and role != "integracion":
        from .nexo_workflow import ordered_base

        index = int(role[1:]) - 1
        output = ordered_base(frames[0]) if index == 0 else frames[index]
    return row, snapshot, output


def execute_nexo(ctx, node):
    from ..engine.etl import ETL_CONFIG_HASH_KEY, _emit, dataframe_cache_output_path, publish_prepared_dataframe_cache_output

    flow = ctx.db.get(Workflow, ctx.workflow_id)
    row, snapshot, output = resolve_node(ctx.db, flow, node, execution_id=ctx.execution_id)
    evidence = {"nexo":row.id, "version":row.version}
    config = {ETL_CONFIG_HASH_KEY:_digest([evidence, (node.config or {}).get("role")])}
    final = dataframe_cache_output_path(ctx, node, config)
    with TemporaryDirectory(prefix=".nexo-", dir=snapshot.root) as tmp:
        path = Path(tmp) / "output.parquet"
        output.write_parquet(path)
        snapshot.check()
        if "identity" in row.definition:
            from . import nexo_identity
            # A dictionary can be revoked while a large batch is scoring.
            nexo_identity.validate(ctx.db, flow.owner_id, row.definition, row.definition["identities"])
        code = publish_prepared_dataframe_cache_output(ctx, node, config, prepared_output_path=str(path),
            final_output_path=final, schema=publications._schema(output), row_count=output.height, source_label="Nexo")
    _emit(ctx, "nexo_plan", evidence)
    return code


def example():
    from . import nexo_engine

    frames = [
        pl.DataFrame({"cuenta":["A20","B72","C05","D10","A20"], "corte":["2026-11-30"]*4 + ["2026-12-10"],
                      "titular_declarado":[101,102,103,104,101]}),
        pl.DataFrame({"contrato":["A20","B72","C05","D10"], "persona":[101,102,104,103]}),
        pl.DataFrame({"cliente_id":[101,101,102,103,104,102],
                      "disponible":["2026-10-01","2026-12-05","2026-11-20","2026-11-15","2026-11-18","2026-12-20"],
                      "segmento":["uno","dos","uno","dos","tres","tres"]}),
        pl.DataFrame({"cuenta":["A20","A20","B72","C05","D10"], "importe":[8,12,20,13,17]}),
    ]
    names = ["Cortes de cuentas", "Titulares por contrato", "Segmentos históricos", "Movimientos"]
    entries = [{"workflow_id":0, "execution_id":i+1, "node_key":f"demo_{i+1}", "node":names[i],
                "workflow":"Ejemplo sintético", "schema":publications._schema(f), "rows":f.height}
               for i, f in enumerate(frames)]
    request = Explore(workflow_id=1, sources=[Source(execution_id=r["execution_id"], node_key=r["node_key"])
                                             for r in entries],
                      dates=["corte",None,"disponible",None])
    report = nexo_engine.discover(frames, dates=request.dates, keys=request.keys)
    _assess(None, 0, request, entries, report, frames)
    report["fingerprint"] = _digest([_ENGINE, "demo", report["routes"]])
    _decorate(None, 0, request, entries, report, frames)
    report["notes"].insert(0, "Observa la ruta de cuentas a segmentos a través de los titulares. "
                            "El cruce directo con movimientos repetiría cuentas.")
    return {"sources":entries, "dates":request.dates, "keys":request.keys, "report":report}


def check(db, owner, plan_id):
    """Recheck only the chosen keys against the latest successful runs of the same producers."""
    return _check_spec(db, owner, plan(db, owner, plan_id).definition)


def _check_spec(db, owner, spec):
    from . import nexo_connected, nexo_engine, nexo_identity

    refs = [Source.model_validate(r) for r in spec["sources"]]
    route = spec["route"]
    used = set(_used(route))
    snapshot = Snapshot(db, owner)
    result = {"status":"blocked", "previous_coverage":route["coverage"], "current_coverage":None,
              "previous_rows":spec["rows"], "current_rows":None, "sources":spec["sources"], "reasons":[]}
    reasons = result["reasons"]
    try:
        connected = spec.get("connected")
        if connected:
            nexo_connected.verify_graph(db, owner, connected, spec["identities"])
        for index in sorted(used):
            if refs[index].execution_id:
                row, _ = snapshot._resolve(refs[index], spec["identities"][index])
                refs[index] = Source(execution_id=row.execution_id, node_key=row.node_key)
        frames, identities = _read(snapshot, refs, used)
        if "identity" in spec:
            identities = nexo_identity.descriptors(identities)
        same_connected_data = bool(connected) and all(
            identities[i]["schema"] == spec["identities"][i]["schema"] and (
                identities[i]["sha256"] == spec["identities"][i]["sha256"]
                or publications._output_hash(frames[i]) == connected["content"][i]
            ) for i in used
        )
        for index in used:
            before, now = spec["identities"][index], identities[index]
            if (not same_connected_data and before["execution_id"] == now["execution_id"] and before.get("sha256")
                    and before["sha256"] != now["sha256"]):
                reasons.append(f"El contenido de t{index+1} cambió dentro de la misma publicación.")
            if before["schema"] != now["schema"]:
                reasons.append(f"Las columnas o los tipos de t{index+1} cambiaron. Revisa la integración.")
        result.update(sources=[ref.model_dump() for ref in refs], current_rows=frames[0].height)
        if not reasons:
            dates = [day if i in used else None for i, day in enumerate(spec["dates"])]
            output = None
            if "identity" in spec:
                refreshed, output = nexo_identity.evaluate(db, owner, spec, frames, identities)
            else:
                if spec.get("repair"):
                    _repair_contract(db, owner, identities, spec["repair"], spec["repair_contract"])
                    _, frames, refreshed = _replay_repair(spec, frames, dates)
                else:
                    refreshed = nexo_engine.remeasure(frames, route, dates=dates)
                _verify_meaning(db, owner, frames, identities, {**refreshed, "semantic":route.get("semantic")},
                                spec.get("intent",""))
            result["current_coverage"] = refreshed["coverage"]
            reasons.extend(refreshed["reasons"])
            for old, new in zip(route["steps"], refreshed["steps"]):
                if old["cardinality"] != new["cardinality"]:
                    reasons.append(f"La cardinalidad hacia t{new['right']+1} pasó de "
                                   f"{old['cardinality']} a {new['cardinality']}.")
            delta = refreshed["coverage"] - route["coverage"]
            if delta:
                reasons.append(f"La cobertura cambió {delta*100:+.2f} puntos porcentuales.")
            if refreshed["safe"]:
                # Also prove the materialized size is still within budget.
                if output is None:
                    output = nexo_engine.apply(frames, refreshed, dates=dates, right_columns=spec.get("output_columns"))
                if (identities == spec["identities"] or same_connected_data) and not reasons:
                    if spec.get("output_hash") and publications._output_hash(output) != spec["output_hash"]:
                        raise ValueError(_CHANGED)
                    result["status"] = "same"
                else:
                    result["status"] = "changed"
                    if connected and not same_connected_data:
                        reasons.append("Cambió el contenido de las tablas conectadas. Revisa y aplica una nueva versión.")
                    elif not reasons:
                        reasons.append("Hay publicaciones nuevas. La cobertura y la cardinalidad se mantienen.")
        snapshot.check()
        for index in used:
            if refs[index].execution_id:
                row, _ = snapshot._resolve(refs[index], identities[index])
                if row.execution_id != refs[index].execution_id:
                    raise ValueError("Llegó una nueva publicación durante el control. Repite la comprobación.")
    except (ValueError, OSError, pl.exceptions.PolarsError) as exc:
        access(db, owner)
        # If all newer sources were resolved before a rule failed, the user
        # can open those references for review. Never repoint the pinned plan.
        return {**result, "status":"blocked", "current_coverage":None, "current_rows":None,
                "reasons":[str(exc) if isinstance(exc, ValueError)
                                                      else "No se pudo leer la publicación más reciente."]}
    return result
