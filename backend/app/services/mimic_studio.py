"""Mimic R2. The server re-derives and verifies every approved plan from its evidence."""
from __future__ import annotations

from time import perf_counter
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import delete, func, select, update

from ..models.mimic import MimicPreference, MimicStudioPlan, MimicPatternVote
from ..models.user import User
from . import mimic_reasoning as reasoning
from .mimic_files import Source, Sources, access
from .mimic_sources import content_key
from .semantic_plans import _digest


class Request(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Inputs(Request):
    inputs: list[Source] = Field(min_length=1, max_length=4)

    @model_validator(mode="after")
    def distinct(self):
        if len(set(self.inputs)) != len(self.inputs):
            raise ValueError("Usa fuentes distintas en cada entrada.")
        return self


class Pair(Inputs):
    expected: Source


class Application(Inputs):
    latest: bool = False

    @model_validator(mode="after")
    def updates(self):
        if self.latest and any(not r.execution_id for r in self.inputs):
            raise ValueError("Las actualizaciones automáticas requieren publicaciones de Dagflow.")
        return self


class Learn(Request):
    examples: list[Pair] = Field(min_length=1, max_length=4)
    instruction: str = Field(default="", max_length=500)
    use_memory: bool = False
    deep_search: bool = False

    @model_validator(mode="after")
    def separate(self):
        pairs = self.examples + ([self.holdout] if isinstance(self, Validate) else [])
        all_inputs = pairs + ([self.application] if isinstance(self, Validate) else [])
        targets = {p.expected for p in pairs}
        if len({len(p.inputs) for p in all_inputs}) != 1:
            raise ValueError("Usa la misma cantidad de entradas en el mismo orden.")
        if len(targets) != len(pairs) or any(targets.intersection(p.inputs) for p in all_inputs):
            raise ValueError("Separa los resultados esperados de todas las entradas y usa uno distinto por ejemplo.")
        return self


class Validate(Learn):
    replaces: Optional[str] = Field(default=None, pattern=r"^[a-f0-9]{64}$")
    fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")
    candidate_id: str = Field(pattern=r"^[a-f0-9]{64}$")
    holdout: Pair
    application: Application


class Pin(Validate):
    validation_fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")
    strategy: str = Field(pattern="^(eager|lazy|compact)$")
    name: str = Field(min_length=1, max_length=160)


def _schema(frame):
    return {k: str(v) for k, v in frame.schema.items()}


def _sample(snapshot, pair):
    sources = [snapshot.read(ref) for ref in pair.inputs]
    target = snapshot.read(pair.expected)
    return ([s.frame for s in sources], target.frame), [s.identity for s in [*sources, target]]


def _keys(frames):
    # Independent evidence must change the underlying records, not just the filenames.
    return tuple(sorted(content_key(f) for f in frames))


def evidence_key(recipe, frames):
    # A renamed file, reordered input or a repartitioned stack is the same evidence.
    if recipe["combine"]["kind"] == "stack":
        return content_key(combine(frames, recipe, "eager"))
    return content_key(frames[0])


def _project(frame, transform):
    if transform.get("kind") != "basic" or transform["recipe"]["deduplicate"]:
        return frame
    basic = transform["recipe"]
    needed = set(basic.get("group_by") or [])
    for item in basic["outputs"]:
        needed.add(item["column"])
        if "right" in item:
            needed.add(item["right"])
    if basic.get("filter"):
        needed.add(basic["filter"]["column"])
    keep = [c for c in frame.columns if c in needed]
    return frame.select(keep) if keep and len(keep) < frame.width else frame


def combine(frames, recipe, strategy):
    from .mimic_combine import apply_recipe
    if "chain" in recipe:
        from .mimic_chain_ops import prepare
        frames = prepare(frames, recipe["chain"])
        if strategy == "compact":
            strategy = "eager"
    return apply_recipe(frames, recipe["combine"], strategy=strategy)


def intermediate(frames, recipe, strategy):
    frame = combine(frames, recipe, strategy)
    if "chain" in recipe:
        from .mimic_chain_ops import replay
        return replay(frame, recipe["chain"])
    return frame


def _run(frames, recipe, strategy):
    if strategy == "compact" and "chain" in recipe:
        from .mimic_optimizer import run
        return run(frames, recipe)
    from .mimic_transform import apply_recipe
    from .mimic_synthesis import _check
    frame = intermediate(frames, recipe, strategy)
    if strategy == "lazy":
        frame = _project(frame, recipe["transform"])
    if "chain" in recipe:
        from .mimic_chain_ops import period_orders
        output = apply_recipe(frame, recipe["transform"], period_orders=period_orders(recipe["chain"]["stages"]))
    else:
        output = apply_recipe(frame, recipe["transform"])
    _check(output)
    return output, frame.estimated_size() + output.estimated_size()


def execute(frames, recipe, strategy="eager"):
    return _run(frames, recipe, strategy)[0]


def discover(examples, instruction="", scores=None, *, deep_search=False):
    """Only consider exact explanations. Personal preferences can rank, never certify."""
    if deep_search:
        from .mimic_deep import discover as search_chains
        return search_chains(examples, instruction, scores)
    import polars as pl
    from . import mimic_combine, mimic_transform
    from .mimic_synthesis import compare_frames

    requested, labels = reasoning.interpret(instruction)
    options = mimic_combine.propose(examples)
    notes = reasoning.diagnostics(examples)
    if labels:
        notes.append("La instrucción limita las reglas a las operaciones reconocidas. Comprueba las columnas y los criterios.")
    truncated = options["truncated"]
    results, prompts = {}, []
    for combination in options["candidates"]:
        if not (requested & {"temporal", "join", "stack", "inner", "left"}) <= set(combination["tags"]):
            continue
        try:
            staged = [(mimic_combine.apply_recipe(frames, combination["recipe"]), expected)
                      for frames, expected in examples]
            choices = mimic_transform.infer(staged, intent_tags=requested)
        except (ValueError, pl.exceptions.PolarsError):
            continue
        truncated |= choices["truncated"]
        ids = []
        for transform in choices["candidates"]:
            recipe = {"combine":combination["recipe"], "transform":transform["recipe"]}
            candidate = {"recipe":recipe, "tags":sorted(set(combination["tags"] + list(transform["tags"]))),
                         "steps":combination["steps"] + list(transform["steps"])}
            key = _digest(recipe)
            ids.append(key)
            if not reasoning.consistent(requested, candidate, instruction):
                continue
            if all(compare_frames(mimic_transform.apply_recipe(frame, transform["recipe"]), expected)["exact"]
                   for frame, expected in staged):
                results[key] = candidate
        if choices.get("witness") and len(ids) == len(choices["witness"]["answers"]):
            prompts.append((dict(zip(ids, choices["witness"]["answers"])), choices["witness"]["question"]))
    scores = scores or {}
    rank = sorted(results, key=lambda k: -scores.get(k, 0))
    if len(rank) > 8:
        truncated = True
        rank = rank[:8]
    witness = None
    if len(rank) > 1:
        for answers, question in prompts:
            if set(rank) <= answers.keys() and len({answers[k] for k in rank}) > 1:
                witness = {"question":question, "answers":[answers[k] for k in rank]}
                break
        if not witness:
            witness = reasoning.challenge([results[k] for k in rank], examples[0], execute)
        notes.append("Varias reglas coinciden. Reserva un caso en el que produzcan resultados diferentes.")
    elif not rank:
        notes.append("Comprueba claves repetidas, valores faltantes, columnas calculadas y la instrucción. "
                     "No se guardará una aproximación.")
    winner = rank[0] if rank and scores.get(rank[0], 0) else None
    if winner:
        notes.append("Tu preferencia viene de versiones que aprobaste con el mismo esquema. Vuelve a comprobarla.")
    public = {"candidates":[{"id":k, "steps":results[k]["steps"], "preferred":k == winner} for k in rank],
              "rows":sum(sum(frame.height for frame in inputs) for inputs,_ in examples),
              "recognized":labels, "witness":witness, "truncated":truncated, "notes":notes}
    return public, {k: results[k] for k in rank}


def _learn(snapshot, payload):
    samples, evidence = zip(*[_sample(snapshot, p) for p in payload.examples])
    keys = [_keys(frames) for frames,_ in samples]
    if len(set(keys)) != len(keys):
        raise ValueError("Hay ejemplos repetidos o contradictorios. Revisa las entradas y sus resultados.")
    context = reasoning.signature(samples)
    scores = reasoning.preference(snapshot.db, snapshot.owner_id, context) if payload.use_memory else {}
    data, candidates = discover(samples, payload.instruction, scores, deep_search=payload.deep_search)
    if payload.deep_search and payload.use_memory:
        from .mimic_learning import recover, rerank
        if not candidates:
            data, candidates = recover(snapshot.db, snapshot.owner_id, samples, payload.instruction, scores, data)
        rerank(snapshot.db, snapshot.owner_id, samples[0], context, scores, data, candidates)
    # Ordering and the dynamic preferred badge are deliberately not evidence.
    proof = [2, evidence, payload.instruction, payload.use_memory, sorted(candidates)]
    if payload.deep_search:
        proof.append("chain-v1")
    data["fingerprint"] = _digest(proof)
    return data, candidates, context, samples


def learn(db, owner, payload):
    access(db, owner)
    snapshot = Sources(db, owner)
    data = _learn(snapshot, payload)[0]
    snapshot.check()
    return data


def _evaluate(frames, candidate, evidence=()):
    import polars as pl
    from .mimic_synthesis import compare_frames

    recipe = candidate["recipe"]
    if "chain" in recipe:
        from .mimic_optimizer import evaluate
        return evaluate(frames, candidate, evidence)
    strategies, reference = [], None
    for strategy in ("eager", "lazy"):
        if strategy == "lazy" and len(frames) == 1 and _project(frames[0], recipe["transform"]).width == frames[0].width:
            continue
        start = perf_counter()
        try:
            result, size = _run(frames, recipe, strategy)
        except (ValueError, pl.exceptions.PolarsError):
            if reference is not None:
                continue
            raise
        ms = (perf_counter() - start) * 1000
        if reference is None:
            reference = result
        elif reference.schema != result.schema or not reference.equals(result):
            continue
        if strategy != "eager":
            try:
                if not all(compare_frames(execute(batch, recipe, strategy), target)["exact"]
                           for batch, target in evidence):
                    continue
            except (ValueError, pl.exceptions.PolarsError):
                continue
        strategies.append({"id":strategy, "name":"Directa" if strategy == "eager" else "Proyección temprana" if len(frames) == 1 else "Por lotes",
                           "ms":round(ms, 3), "bytes":size, "steps":len(candidate["steps"]), "recommended":False})
    # Prefer a smaller materialized intermediate, then the measured time for comparable plans.
    best = min(strategies, key=lambda item: (item["bytes"], item["ms"]))
    best["recommended"] = True
    return reference, strategies


def _verify(snapshot, payload):
    from .mimic_synthesis import compare_frames
    data, candidates, context, samples = _learn(snapshot, payload)
    candidate = candidates.get(payload.candidate_id)
    if data["fingerprint"] != payload.fingerprint or not candidate:
        raise ValueError("La propuesta cambió. Aprende otra vez antes de validar.")
    vote = None
    if payload.deep_search and payload.use_memory:
        from .mimic_learning import decision
        vote = decision(samples[0], candidates, payload.candidate_id, payload.replaces)
    elif payload.replaces is not None:
        raise ValueError("Activa la búsqueda profunda y las preferencias para aprender de una corrección.")
    (frames, target), held = _sample(snapshot, payload.holdout)
    exclusions = [evidence_key(candidate["recipe"], f) for f,_ in samples]
    key = evidence_key(candidate["recipe"], frames)
    if key in exclusions:
        raise ValueError("La validación repite un ejemplo. Usa datos independientes.")
    exclusions.append(key)
    observed = execute(frames, candidate["recipe"])
    score = compare_frames(observed, target)
    app = payload.application
    inputs = [snapshot.read(ref, example=False) for ref in app.inputs]
    if app.latest:
        targets = [snapshot.read(p.expected).identity for p in [*payload.examples, payload.holdout]]
        producers = [(s.identity["workflow_id"], r.node_key) for s,r in zip(inputs,app.inputs)]
        if len(producers) != len(set(producers)) or set(producers) & {(t["workflow_id"], t["node_key"]) for t in targets}:
            raise ValueError("Selecciona productores diferentes entre sí y de los resultados esperados.")
        runs = {}
        for ref, item in zip(app.inputs, inputs):
            identity = item.identity
            if runs.setdefault(identity["workflow_id"], identity["execution_id"]) != identity["execution_id"]:
                raise ValueError("Las fuentes de un mismo flujo deben venir de una ejecución completa común.")
            snapshot.ensure_latest(ref, item)
    records = [s.identity for s in inputs]
    result, strategies = _evaluate([s.frame for s in inputs], candidate, [*samples, (frames, target)])
    if _schema(result) != _schema(observed):
        raise ValueError("El esquema de aplicación difiere del caso reservado.")
    notes = reasoning.risk_notes(set(candidate["tags"]), result)
    if not score["exact"]:
        notes.append("La regla falló en el caso reservado. Revisa las diferencias antes de elegir otra regla.")
    if payload.deep_search and len(strategies) > 1:
        notes.append("Se comprobaron los resultados, el orden y los tipos. Se prioriza el menor tamaño estimado "
                     "de las tablas por etapa, después las celdas procesadas y el tiempo mediano.")
    elif len(strategies) > 1:
        notes.append("Se compararon resultados completos y ordenados. La recomendación prioriza menor tamaño intermedio y luego tiempo.")
    report = {**score, "rows":result.height, "columns":result.columns, "notes":notes, "strategies":strategies}
    report["fingerprint"] = _digest([data["fingerprint"], payload.candidate_id, held, records, app.latest,
                                     score, _schema(result), content_key(result), [s["id"] for s in strategies]])
    if payload.replaces:
        report["fingerprint"] = _digest([report["fingerprint"], payload.replaces])
    extra = {"deep_search":True, "trace":candidate["trace"], "vote":vote} if payload.deep_search else {}
    return {**extra, "recipe":candidate["recipe"], "steps":candidate["steps"], "report":report, "exclusions":exclusions,
            "examples":[p.model_dump() for p in payload.examples], "holdout":payload.holdout.model_dump(),
            "application":app.model_dump(), "app_sources":records, "output_schema":_schema(result),
            "context":context, "choice":payload.candidate_id}


def validate(db, owner, payload):
    access(db, owner)
    snapshot = Sources(db, owner)
    result = _verify(snapshot, payload)
    snapshot.check()
    return result["report"]


def public_plan(row):
    capability = {}
    if row.definition.get("deep_search"):
        from .mimic_scale import supported
        capability["scale_supported"] = supported(row.definition)
    return {**capability, "id":row.id, "name":row.name, "version":row.version,
            **{k:row.definition[k] for k in ("trace","deep_search") if k in row.definition},
            **{k:row.definition[k] for k in ("steps","application","examples","holdout","report","strategy")}}


def pin(db, owner, payload):
    access(db, owner)
    name = payload.name.strip()
    if not name:
        raise ValueError("Escribe el nombre de la receta.")
    snapshot = Sources(db, owner)
    data = _verify(snapshot, payload)
    report = data["report"]
    if (not report["exact"] or report["fingerprint"] != payload.validation_fingerprint
            or payload.strategy not in {item["id"] for item in report["strategies"]}):
        raise ValueError("Repite la validación y elige una estrategia verificada con coincidencia exacta.")
    db.execute(update(User).where(User.id == owner).values(id=User.id))
    snapshot.check()
    data["strategy"] = payload.strategy
    vote = data.pop("vote", None)
    context, choice = data.pop("context"), data.pop("choice")
    previous = db.scalar(select(MimicStudioPlan).where(MimicStudioPlan.owner_id == owner, MimicStudioPlan.name == name)
                         .order_by(MimicStudioPlan.version.desc()).limit(1))
    if (previous and previous.definition["report"]["fingerprint"] == report["fingerprint"]
            and previous.definition["strategy"] == payload.strategy):
        db.commit()
        return public_plan(previous)
    row = MimicStudioPlan(owner_id=owner, name=name, version=previous.version + 1 if previous else 1, definition=data)
    db.add(row)
    db.flush()
    if payload.use_memory:
        db.add(MimicPreference(owner_id=owner, plan_id=row.id, context=context, choice=choice))
        if vote:
            db.add(MimicPatternVote(owner_id=owner, plan_id=row.id, **vote))
    db.commit()
    return public_plan(row)


def memory(db, owner, *, clear=False):
    access(db, owner)
    if clear:
        db.execute(delete(MimicPatternVote).where(MimicPatternVote.owner_id == owner))
        db.execute(delete(MimicPreference).where(MimicPreference.owner_id == owner))
        db.commit()
        return
    return {"count":db.scalar(select(func.count()).select_from(MimicPreference).where(MimicPreference.owner_id == owner))}


def example():
    """A real, reproducible, offline demonstration; no persisted example records."""
    import polars as pl
    from .mimic_synthesis import compare_frames

    instruction = "Cuando haya duplicados, conserva el registro más reciente por cliente."

    def pair(values, dates, expected):
        data = pl.DataFrame({"cliente":["A", "B", "A", "B", "A"], "fecha":dates, "saldo":values})
        return data, data[expected]

    training, target = pair([4,8,10,2,5], ["2026-03-01","2026-02-01","2026-01-01","2026-04-01","2026-02-01"], [0,3])
    held, wanted = pair([12,8,11,14,17], ["2026-02-01","2026-05-01","2026-04-01","2026-02-01","2026-03-01"], [2,1])
    public, options = discover([([training],target)], instruction)
    public["fingerprint"] = _digest(["demo",public])
    reports = []
    for item in options.values():
        result, strategies = _evaluate([held], item)
        reports.append({**compare_frames(result, wanted), "rows":result.height, "columns":result.columns,
                        "fingerprint":_digest(["demo",item]), "strategies":strategies,
                        "notes":reasoning.risk_notes(set(item["tags"]), result)})

    def tables(before, after):
        return {"primary":before.to_dicts(), "lookup":None, "expected":after.to_dicts()}

    return {"instruction":instruction, "examples":[tables(training,target)], "holdout":tables(held,wanted),
            "discovery":public, "reports":reports}


class Audit(Request):
    cases: list[Pair] = Field(min_length=1, max_length=4)


def _audit_case(db, owner, spec, pair, used, index):
    import polars as pl
    from .mimic_synthesis import compare_frames

    snapshot = Sources(db, owner)
    start = perf_counter()
    def bound(frame):
        if frame.height > 50000 or frame.height * frame.width > 1000000:
            raise ValueError("Cada tabla de evaluación admite 50.000 filas y un millón de celdas.")
        return frame

    frames = [bound(snapshot.read(ref, example=False).frame) for ref in pair.inputs]
    target = bound(snapshot.read(pair.expected, example=False).frame)
    key = evidence_key(spec["recipe"], frames)
    if key in used:
        raise ValueError("El caso repite datos de enseñanza, validación u otra prueba. Usa datos nuevos.")
    used.add(key)
    try:
        actual = bound(execute(frames, spec["recipe"], spec["strategy"]))
        if _schema(actual) != spec["output_schema"]:
            raise ValueError("Esquema incompatible.")
        score = {**compare_frames(actual, target), "error":False}
    except (ValueError, ArithmeticError, pl.exceptions.PolarsError):
        score = {"matched":0, "missing":0, "extra":0, "error":True, "exact":False}
    snapshot.check()
    return {"index":index, **score, "ms":round((perf_counter()-start)*1000, 2)}


def audit(db, owner, plan_id, payload):
    """Score an immutable version. Neither examples nor audit outcomes affect its preferences."""
    from .mimic_automation import plan

    start = perf_counter()
    spec = plan(db, owner, plan_id).definition
    original = [Pair.model_validate(p) for p in [*spec["examples"],spec["holdout"]]]
    app = Application.model_validate(spec["application"])
    pairs = [*original, *payload.cases]
    targets = {p.expected for p in pairs}
    if len(targets) != len(pairs) or any(targets.intersection(p.inputs) for p in [*pairs,app]):
        raise ValueError("Cada caso necesita su propio resultado, separado de las entradas.")
    if any(len(p.inputs) != len(app.inputs) for p in payload.cases):
        raise ValueError("Selecciona las mismas fuentes que exige la receta.")
    used = set(spec["exclusions"])
    results = [_audit_case(db, owner, spec, pair, used, index) for index,pair in enumerate(payload.cases,1)]
    exact, errors = sum(item["exact"] for item in results), sum(item["error"] for item in results)
    return {"cases":len(results), "exact":exact, "wrong":len(results)-exact-errors, "errors":errors,
            "ms":round((perf_counter()-start)*1000,2), "results":results}
