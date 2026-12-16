"""Private, opt-in resolution of two authorized Nexo publications.

The browser can choose comparisons and a projection, never a match, row number
or path. A preview and a pinned run each derive the assignments from the data.
Only aggregate evidence and a reproducibility proof persist in the plan.
"""
from __future__ import annotations

from typing import Literal, Optional

import polars as pl
from pydantic import Field, model_validator

from . import development_publications as publications, nexo, nexo_engine
from .mimic_files import Source
from .mimic_synthesis import _name
from .semantic_plans import _digest

ENGINE = "nexo-identity-1"
_CHANGED = "Cambió la revisión de identidades. Vuelve a evaluar las fuentes antes de fijar la versión."
_STATUS, _PROBABILITY = "nexo_estado", "nexo_probabilidad"


class Comparison(nexo.Strict):
    left: str
    right: str
    kind: Literal["name", "email", "phone", "document", "date", "address", "exact"]


class Policy(nexo.Strict):
    comparisons: list[Comparison] = Field(min_length=2, max_length=6)
    output_columns: list[str] = Field(min_length=1, max_length=32)
    threshold: float = Field(default=0.98, ge=0.95, le=0.9999)
    margin: float = Field(default=0.10, ge=0.05, le=0.50)
    prior: float = Field(default=0.50, ge=0.05, le=0.95)

    @model_validator(mode="after")
    def valid_fields(self):
        if len({c.kind for c in self.comparisons}) < 2:
            raise ValueError("Elige al menos dos tipos de señal independientes.")
        for group in ([c.left for c in self.comparisons], [c.right for c in self.comparisons], self.output_columns):
            if any(not _name(k) for k in group) or len(set(group)) != len(group):
                raise ValueError("Cada campo debe ser válido y usarse una sola vez por lado.")
        return self


class Review(nexo.Scope):
    sources: list[Source] = Field(min_length=2, max_length=2)
    identity: Policy
    intent: str = Field(default="", max_length=500)
    dates: list[Optional[str]] = Field(default_factory=lambda:[None, None], min_length=2, max_length=2)
    connected_node_key: Optional[str] = Field(default=None, min_length=1, max_length=64)

    @model_validator(mode="after")
    def valid_inputs(self):
        if self.connected_node_key is not None and (self.context != "nexo" or not _name(self.connected_node_key)):
            raise ValueError("La identidad conectada se guarda en el nodo Nexo del flujo.")
        if self.sources[0] == self.sources[1]:
            raise ValueError("Elige dos publicaciones independientes.")
        self.intent = self.intent.strip()
        if "\x00" in self.intent:
            raise ValueError("Revisa el objetivo de la relación.")
        if self.dates != [None, None]:
            if not all(_name(field) for field in self.dates):
                raise ValueError("Indica el corte de la base y la disponibilidad del catálogo.")
            if any(c.left == self.dates[0] or c.right == self.dates[1] for c in self.identity.comparisons):
                raise ValueError("Las fechas de corte y disponibilidad no pueden usarse como señales de identidad.")
        return self


class Pin(Review):
    name: str = Field(min_length=1, max_length=160)
    review_fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")


def descriptors(items, *, public=False):
    """Polars Enum type strings contain the entire value dictionary.

    Keep type names for the picker, and a digest for schema drift in the
    private plan. Never copy category values from a schema into evidence.
    """
    def describe(dtype):
        family, sep, _ = dtype.partition("(")
        if not sep or family not in ("Enum", "Categorical"):
            return dtype
        return family if public else f"{family}({_digest(dtype)})"

    return [{**item, "schema":{key:describe(dtype) for key,dtype in item["schema"].items()}}
            for item in items]


def _fields(identities, policy, dates):
    left, right = (item["schema"] for item in identities)
    for index, (schema, side) in enumerate(((left, "left"), (right, "right"))):
        if (dates[index] and dates[index] not in schema or
                any(item[side] not in schema for item in policy["comparisons"])):
            raise ValueError("Faltan señales o fechas en las publicaciones elegidas.")
    if any(field not in right for field in policy["output_columns"]):
        raise ValueError("Elige las columnas de salida de la segunda publicación.")
    extra = [_STATUS, _PROBABILITY, *("t2__"+c for c in policy["output_columns"])]
    if any(not _name(k) or k in left for k in extra):
        raise ValueError("Hay nombres de salida reservados, repetidos o demasiado largos. Revisa las columnas.")


def _meaning(db, owner, identities, config, dates, intent, expected=None):
    from .nexo_identity_semantics import assess

    _fields(identities, config, dates)
    meaning = assess(db, owner, identities, config, dates, intent)
    if meaning["blocked"]:
        raise ValueError("Conflicto semántico. " + " ".join(meaning["evidence"]))
    if expected and (expected["fingerprint"] != meaning["fingerprint"] or expected["revisions"] != meaning["revisions"]):
        raise ValueError("Cambió el diccionario de Semantic o el acceso a sus revisiones. Revisa las señales.")
    return meaning


def _policy_id(config):
    from .nexo_identity_engine import MODEL_VERSION

    return _digest([ENGINE, MODEL_VERSION, config])


def _project(frames, policy, positions, states, probabilities):
    """A deliberately narrow projection, with a byte budget before gathering repeated values."""
    base, master = frames
    width = base.width + 2 + len(policy["output_columns"])
    if width * base.height > 12_000_000:
        raise ValueError("La salida supera doce millones de celdas.")
    accepted = states == "matched"
    if (len(states) != base.height or len(positions) != base.height or len(probabilities) != base.height
            or not accepted.equals(positions.is_not_null()) or states.null_count()
            or (positions.max() is not None and positions.max() >= master.height)):
        raise ValueError(_CHANGED)
    released = probabilities.filter(accepted)
    if (released.null_count() or not released.is_finite().all() or
            not released.is_between(policy["threshold"], 1.0).all()):
        raise ValueError(_CHANGED)
    status = states.alias(_STATUS)
    probability = probabilities.set(~accepted, None).alias(_PROBABILITY)
    selected = master.select([pl.col(k) for k in policy["output_columns"]])
    budget = (128 << 20) - base.estimated_size() - status.estimated_size() - probability.estimated_size()
    payload, _ = nexo_engine._materialize(selected, positions, 1, budget)
    # Enum dictionaries survive gather and can contain values belonging to
    # rejected rows. Decode only the selected values after the byte check.
    payload = [s.cast(pl.String) if s.dtype.base_type() in (pl.Enum, pl.Categorical) else s for s in payload]
    output = base.hstack([status, probability, *payload])
    if output.height != base.height or output.estimated_size() > 128 << 20:
        raise ValueError("La resolución debe conservar las filas originales y ocupar hasta 128 MiB.")
    return output


def _calculate(frames, config, dates, meaning):
    from . import nexo_identity_engine as engine

    summary, positions, states, scores = engine.resolve(frames, config, dates)
    output = _project(frames, config, positions, states, scores)
    matched, coverage = summary["matched"], summary["coverage"]
    if (matched != frames[0].height - positions.null_count() or summary["model"] != engine.MODEL_VERSION
            or summary["rows"] != frames[0].height):
        raise ValueError(_CHANGED)
    # The relation is deliberately separate from exact keys, raw Join, SQL and bridge traversal.
    policy_id = _policy_id(config)
    comparisons = config["comparisons"]
    lhs, rhs = ([item[side] for item in comparisons] for side in ("left","right"))
    viable = matched > 0
    reasons = [] if viable else ["Ninguna identidad supera los controles. Revisa las señales antes de fijar."]
    step = {"left":0, "right":1, "left_on":lhs, "right_on":rhs, "cardinality":"N:1",
            "temporal":bool(dates[0]), "matched":matched, "coverage":coverage, "safe":viable,
            "expanded":0, "joined_rows":output.height, "reason":None if viable else reasons[0]}
    route = {"id":_digest([policy_id, dates])[:24], "identity_policy":policy_id,
             "target":1, "steps":[step], "matched":matched, "coverage":coverage, "safe":viable,
             "reasons":reasons, "memory":None, "semantic":meaning, "advice":[]}
    # Compare associated evidence under reordering of the master without
    # persisting identifiers, values, pair indexes or per-person hashes.
    signatures = frames[1].select([pl.col(k) for k in rhs]).hash_rows(seed=41).gather(positions)
    link_digest = publications._output_hash(signatures.alias("identity").to_frame())
    return output, summary, route, link_digest


def _prepare(db, owner, request, frames, identities):
    from . import nexo_connected

    config = request.identity.model_dump()
    dates = request.dates
    meaning = _meaning(db, owner, identities, config, dates, request.intent)
    output, summary, route, assignment = _calculate(frames, config, dates, meaning)
    out_hash = publications._output_hash(output)
    evidence = [ENGINE, owner, request.model_dump(include=set(Review.model_fields) - {"connected_node_key"}),
                identities, meaning["fingerprint"], route["identity_policy"], assignment, out_hash]
    connected = nexo_connected.contract(db, owner, request, frames, identities)
    if connected:
        evidence.append(connected)
    proof = _digest(evidence)
    reviewed = {"route":route, "identity":config, "resolution":summary, "rows":output.height,
                "columns":output.columns, "advice":route["reasons"], "sql":None, "native_join":False,
                "fingerprint":proof}
    if connected:
        reviewed["connected"] = connected
    return reviewed, out_hash, assignment


def _read(db, owner, request):
    nexo._context(db, owner, request)
    snapshot = nexo.Snapshot(db, owner)
    frames, identities = nexo._read(snapshot, request.sources)
    identities = descriptors(identities)
    result = _prepare(db, owner, request, frames, identities)
    snapshot.check()
    nexo._context(db, owner, request)
    _meaning(db, owner, identities, result[0]["identity"], request.dates, request.intent,
             expected=result[0]["route"]["semantic"])
    return snapshot, identities, result


def review(db, owner, request: Review):
    reviewed = _read(db, owner, request)[2][0]
    reviewed.pop("connected", None)
    return reviewed


def pin(db, owner, request: Pin):
    name = request.name.strip()
    if not name or "\x00" in name:
        raise ValueError("Indica el nombre de la integración.")
    snapshot, identities, (proposal, out_hash, assignment) = _read(db, owner, request)
    if request.review_fingerprint != proposal["fingerprint"]:
        raise ValueError(_CHANGED)
    if not proposal["route"]["safe"]:
        raise ValueError("Faltan coincidencias verificables para fijar una versión.")
    # Explanations for individual rows are preview-only.
    spec = {**proposal, "engine":ENGINE, "resolution":{**proposal["resolution"],"examples":[]},
            "sources":[source.model_dump() for source in request.sources], "keys":[[],[]],
            "dates":request.dates, "identities":identities, "intent":request.intent,
            "output_hash":out_hash, "assignment":assignment}
    return nexo._save_version(db, owner, request, snapshot, name, spec)


def validate(db, owner, spec, identities):
    if (spec["engine"] != ENGINE or spec["route"].get("identity_policy") != _policy_id(spec["identity"])
            or spec.get("repair") or spec["native_join"] or spec["sql"] is not None):
        raise ValueError(_CHANGED)
    return _meaning(db, owner, identities, spec["identity"], spec["dates"], spec["intent"],
                    expected=spec["route"]["semantic"])


def evaluate(db, owner, spec, frames, identities):
    meaning = validate(db, owner, spec, identities)
    output, summary, route, assignment = _calculate(frames, spec["identity"], spec["dates"], meaning)
    previous = spec["resolution"]
    if identities == spec["identities"] and (
            assignment != spec["assignment"] or summary["counts"] != previous["counts"]):
        raise ValueError(_CHANGED)
    if not route["safe"]:
        route["reasons"].append("La versión anterior permanece intacta.")
    if assignment != spec["assignment"] and identities[0]["sha256"] == spec["identities"][0]["sha256"]:
        route["reasons"].append("Para la misma base cambió la evidencia de las identidades asignadas.")
    for state, label in (("ambiguous","Ambiguas"), ("conflict","Con conflicto"), ("overflow","Sin evaluar por límite"),
                         ("insufficient","Sin evidencia suficiente"), ("unmatched","Sin coincidencia")):
        before, now = previous["counts"].get(state, 0), summary["counts"].get(state, 0)
        if before != now:
            route["reasons"].append(f"{label} · {before} → {now}")
    return route, output


def example():
    left = pl.DataFrame({
        "nombre":["María Fernnda Gómez", "Elías Díaz", "Eva Rojas", "Dana Campos", "Alan Ruiz", "Luz Pérez"],
        "correo":["maria.gomez@example.test", "elias@example.test", "eva@example.test", None,
                  "alan@example.test", "luz@example.test"],
        "documento":[None, "000102", None, None, "000105", "000106"],
    })
    right = pl.DataFrame({
        "nombre_completo":["Gomez Maria Fernanda", "Elías Díaz", "Eva Rojas", "Eva Rojas", "Dana Campos", "Alan Ruiz"],
        "email":["maria.gomez@example.test", "elias@example.test", "eva@example.test", "eva@example.test",
                 None, "alan@example.test"],
        "document":["000101", "000102", None, None, None, "000999"],
        "segmento":["A","B","C","D","E","F"],
    })
    frames = [left, right]
    sources = [{"workflow_id":0,"execution_id":i+1,"node_key":f"example_{i}","node":label,
                "workflow":"Ejemplo sintético","rows":frame.height,"schema":publications._schema(frame)}
               for i,(label,frame) in enumerate(zip(("Solicitudes","Perfiles"),frames))]
    config = Policy(comparisons=[Comparison(left=l,right=r,kind=k) for l,r,k in (
        ("nombre","nombre_completo","name"),("correo","email","email"),("documento","document","document"))],
        output_columns=["segmento"])
    request = Review(workflow_id=1, sources=[Source(execution_id=s["execution_id"], node_key=s["node_key"])
                                           for s in sources], identity=config)
    result, _, _ = _prepare(None, 0, request, frames, sources)
    return {"sources":sources, "identity":config.model_dump(), "dates":request.dates, "review":result}
