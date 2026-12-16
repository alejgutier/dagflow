"""Opt-in, deterministic search over intermediate Dagflow tables.

Only the training pairs are visible here. Paths contain typed operations, never
user SQL, sample rows, an expected output table or executable Python.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from hashlib import sha256
import re

import polars as pl

from . import mimic_combine as composition, mimic_reasoning as reasoning
from . import mimic_chain_ops as ops, mimic_transform as terminal
from .mimic_synthesis import compare_frames
from .semantic_plans import _digest

_SKIP = (ValueError, ArithmeticError, pl.exceptions.PolarsError)
_JOIN = {"join","temporal","stack","inner","left"}
_EXTRA = (
    ("headers", "homologar encabezados", r"(?:homologa|normaliza|unifica)(?:r)? (?:los )?(?:encabezados|nombres de columnas)"),
    ("date", "normalizar fechas", r"(?:normaliza|convierte|corrige)(?:r)? (?:las )?fechas"),
    ("period", "período mensual", r"(?:periodo mensual|ano y mes|mes calendario)"),
    ("group_by", "agrupar", r"agrupa(?:r)?"),
)


def _intent(instruction, inputs):
    phrase = reasoning._plain(instruction)
    # In "cuenta por cuenta" only the first occurrence is an operation.
    if any(reasoning._plain(c) == "cuenta" for f in inputs for c in f.columns):
        phrase = re.sub(r'\b(por\s+(?:cada\s+)?[«`"]?)cuenta\b', r'\1campo', phrase)
    extra = [(tag,label) for tag,label,pattern in _EXTRA if re.search(r"\b(?:" + pattern + r")\b", phrase)]
    if extra and not any(re.search(r"\b(?:" + pattern + r")\b", phrase) for _,_,pattern in reasoning._INTENTS):
        if re.search(r"\b(?:no|evita|nunca)\b", phrase):
            raise ValueError("Expresa la instrucción en positivo.")
        return frozenset(k for k,_ in extra), [v for _,v in extra]
    tags, labels = reasoning.interpret(phrase)
    return tags.union(k for k,_ in extra), labels + [v for _,v in extra]


def _trace(label, frame):
    return {"title":label, "rows":frame.height, "columns":frame.width}


def _stage_key(stages):
    # A full-row distinct commutes with equality filters and deterministic
    # calculations that keep every input column. Never move a step across a
    # window, cleanup or selection just because one sample happened to match.
    order = []
    distinct = False
    for step in stages:
        if step["kind"] == "distinct":
            distinct = True
            continue
        row_period = step["kind"] == "feature" and step["term"]["op"] == "period"
        if distinct and step["kind"] not in ("filter", "calculate") and not row_period:
            order.append({"kind":"distinct"})
            distinct = False
        order.append(step)
    if distinct:
        order.append({"kind":"distinct"})
    return _digest(order)


@dataclass
class Path:
    pairs: list
    prep: dict
    combine: dict
    tags: frozenset
    steps: list
    trace: list
    stages: list = field(default_factory=list)
    score: float = 0
    family: tuple = ()

    def extend(self, pairs, step):
        return Path(pairs, self.prep, self.combine, self.tags.union(step["tags"]),
                    self.steps + step["steps"], self.trace + [_trace(" ".join(step["steps"]),pairs[0][0])],
                    self.stages + [step["recipe"]])


class Search:
    def __init__(self, examples, instruction):
        self.requested, self.labels = _intent(instruction, examples[0][0])
        self.instruction = instruction
        self.examples = examples
        self.explored = self.pruned = 0
        self.truncated = False
        cells = sum(sum(f.width*f.height for f in tables) for tables,_ in examples)
        volume = sum(sum(f.estimated_size() for f in tables) for tables,_ in examples)
        # Never depend on wall-clock time. Re-learning before pinning must find
        # exactly the same hypotheses even under load.
        self.width, self.limit = ((10, 640) if cells <= 12_000 and volume < 2**21 else
                                  (6, 300) if cells <= 120_000 and volume < 2**24 else (3, 96))
        self.depth = self.extensions = 0
        self.depth_limit = ops.LEGACY_MAX_STAGES
        self.ceiling = {10: ops.MAX_STAGES, 6: 9, 3: 7}[self.width]
        self.stop_reason = "exhausted"
        self.seen = set()
        self.results = {}
        self.target = examples[0][1]
        self.numeric = {v for col in self.target if col.dtype.is_numeric() for v in col.to_list() if v is not None}
        self.domains = {col.name:set(col.to_list()) for col in self.target}

    def _room(self):
        if self.explored >= self.limit:
            self.truncated = True
            return False
        self.explored += 1
        return True

    def _rank(self, path):
        """Prioritize meaningful keys, measures and satisfied constraints; never certify by this score."""
        frame = path.pairs[0][0]
        delta = frame.height - self.target.height
        score = 5 * len(path.tags & self.requested) + 0.5 / (1 + delta)
        # A final aggregation still needs multiple observations per key.
        # Favor paths that preserve this option, even when the table sizes
        # would already match after dropping rows.
        if delta and self.requested.intersection({"sum","mean","count","pivot"}) - path.tags:
            score += 1
        for step in path.stages:
            kind = step["kind"]
            if kind == "filter":
                rule = step["rule"]
                score += 1.2 if isinstance(rule["value"], (str,bool)) else -0.7
            elif kind == "distinct":
                score += 1.7
            elif kind == "calculate" and step["op"] == "multiply":
                score += 0.8
            elif self.extensions and kind == "feature":
                # A window ordered by a field that later disappears is a
                # weaker explanation than one ordered by a visible key.
                order = step["term"].get("order")
                if order and order not in self.target.columns:
                    score -= 3
        for name in self.target.columns:
            if name in frame.columns:
                values = set(frame[name].to_list())
                if values == self.domains[name]:
                    score += 3
                elif self.domains[name].issubset(values):
                    score += 1
        if path.stages:
            stage = path.stages[-1]
            kind = stage["kind"]
            if kind in ("distinct","select","filter"):
                score += 1.2
            if kind == "clean" and stage["column"] in self.target.columns:
                score += 0.75
            if kind == "calculate":
                series = frame[stage["output"]]
                if stage["op"] == "multiply":
                    score += 0.75
                if self.numeric and series.dtype.is_numeric():
                    values = set(series.head(100).to_list())
                    score += min(2,len(values & self.numeric))
                    if series.sum() in self.numeric:
                        score += 2
            if kind == "aggregate" and delta == 0:
                derived = {s["output"] for s in path.stages if s["kind"] == "calculate"}
                if any(m["column"] in derived for m in stage["measures"]):
                    score += 2.5
                if self.requested.intersection({"running_sum","lag","lead","rank","running_mean"}):
                    score += 1.5
            if kind == "feature" and stage["term"]["output"] in self.target.columns:
                score += 1
        return score

    def _keep(self, beam, path):
        if any(not x.height or x.height < y.height or x.width > 64 for x,y in path.pairs):
            self.pruned += 1
            return
        # Identical intermediate records reached by commuting the same steps
        # need only one continuation. Distinct rules with coincident values
        # (e.g. different join modes) must remain visible.
        if path.stages:
            signature = (_digest(path.prep), _digest(path.combine), _stage_key(path.stages),
                         tuple((tuple(x.columns), sha256(x.hash_rows(seed=41).to_numpy()).digest()) for x,_ in path.pairs))
            if signature in self.seen:
                self.pruned += 1
                return
            self.seen.add(signature)
        path.score = self._rank(path)
        # Keep alternative operator families alive until a later stage can
        # consume them. Ten neighboring filters must not displace arithmetic.
        path.family = tuple(sorted(s["kind"] for s in path.stages))
        beam.append(path)
        beam.sort(key=lambda item: -item.score)
        if len(beam) > self.width:
            unique = {p.family for p in beam}
            if len(unique) > 1 and self.width > 2:
                # Preserve at most half of the beam for the leading families,
                # then fill remaining slots by score. No priority for weak
                # singleton families once enough diversity is present.
                keep = set()
                families = set()
                for i, item in enumerate(beam):
                    if item.family not in families:
                        families.add(item.family)
                        keep.add(i)
                    if len(keep) >= self.width // 2:
                        break
                beam.pop(next(i for i in range(len(beam)-1, -1, -1) if i not in keep))
            else:
                beam.pop()
            self.pruned += 1
            self.truncated = True

    def _roots(self):
        from . import mimic_prepare
        beam = []
        options = mimic_prepare.propose(self.examples, intent_tags=self.requested)
        self.truncated |= options["truncated"]
        raw = {"recipe":None, "steps":[], "tags":[]}
        for item in [raw,*options["candidates"]]:
            if not self._room():
                break
            try:
                prepared = [(mimic_prepare.apply_recipe(f,item["recipe"]) if item["recipe"] else f, t)
                            for f,t in self.examples]
                variants = composition.propose(prepared)
            except _SKIP:
                self.pruned += 1
                continue
            self.truncated |= variants["truncated"]
            if not variants["candidates"]:
                self.pruned += 1
            for variant in variants["candidates"]:
                if not self._room():
                    break
                tags = frozenset([*item["tags"], *variant["tags"]])
                if not self.requested.intersection(_JOIN | {"headers","date"}) <= tags:
                    self.pruned += 1
                    continue
                try:
                    recipe = variant["recipe"]
                    pairs = [(composition.apply_recipe(f,recipe),t) for f,t in prepared]
                    label = {"join":"Cruzar fuentes", "stack":"Apilar fuentes","single":"Entrada"}[recipe["kind"]]
                    trace = ([_trace("Preparar la fuente " + str(i+1),frame)
                              for i,frame in enumerate(prepared[0][0])] if item["recipe"] else [])
                    trace.append(_trace(label,pairs[0][0]))
                    self._keep(beam, Path(pairs,item["recipe"],recipe,tags,item["steps"]+variant["steps"],trace))
                except _SKIP:
                    self.pruned += 1
        return beam

    def _expand(self, beam, *, adaptive=False):
        next_beam = []
        for index,path in enumerate(beam):
            remaining = self.requested - path.tags
            try:
                children, partial = ops.propose(path.pairs, path.stages, remaining, adaptive=adaptive)
            except _SKIP:
                self.pruned += 1
                continue
            self.truncated |= partial
            # Give sibling paths room. Reserve part of the work for deeper stages.
            quota = max(6, min(42, (self.limit-self.explored) // max(2, 2*(len(beam)-index))))
            if adaptive:
                quota = min(32, (self.limit-self.explored) // (len(beam)-index))
            if len(children) > quota:
                self.truncated = True
            for child in children[:quota]:
                step = child["recipe"]
                if not self._room():
                    return next_beam
                if adaptive and step["kind"] == "aggregate":
                    # Once discarded by a group, an unused derived field can
                    # never appear in the final lineage. Check before beam
                    # selection so the invalid shortcut cannot crowd out a
                    # valid continuation.
                    body = {"group_by":step["keys"], "outputs":step["measures"]}
                    if not ops.relevant(path.stages, {"kind":"basic", "recipe":body}):
                        self.pruned += 1
                        continue
                try:
                    pairs = [(ops.apply_stage(f,step,learning=True),t) for f,t in path.pairs]
                    if all(after.equals(before) for (after,_),(before,_) in zip(pairs,path.pairs)):
                        self.pruned += 1
                        continue
                    self._keep(next_beam,path.extend(pairs,child))
                except _SKIP:
                    self.pruned += 1
        return next_beam

    def _consistent(self, path, final, tags):
        if not ops.relevant(path.stages, final):
            return False
        effective = set(tags)
        if "count_rows" in effective:
            effective.add("count")
        if "add" in effective:
            effective.add("sum")
        if not self.requested <= effective:
            return False
        # An explicit grouping/partition field must participate in that role.
        keys = set(final.get("recipe", {}).get("group_by", []))
        keys.update(o.get("partition") for o in final.get("outputs",[]) if "partition" in o)
        if final["kind"] in ("pivot","select_row"):
            keys.add(final.get("key",final.get("index")))
        for stage in path.stages:
            keys.update(stage.get("keys", []))
            if stage["kind"] == "select":
                keys.add(stage["key"])
            if stage["kind"] == "feature":
                keys.add(stage["term"].get("partition"))
        if path.prep:
            keys.update(s["key"] for s in path.prep["steps"] if s["op"] == "deduplicate")
        phrase = reasoning._plain(self.instruction)
        for name in {k for schema in path.combine["schemas"] for k in schema}:
            if name not in keys and re.search(
                    r"\b(?:suma|sumar|promedia|acumulad[oa]|agrupa|agrupar|reciente|antigu[oa])\s+por\s+(?:cada\s+)?"
                    + re.escape(reasoning._plain(name)) + r"\b", phrase):
                return False
        return True

    def _accept(self, path, candidate):
        from .mimic_studio import execute
        final = candidate["recipe"]
        tags = sorted(path.tags.union(candidate["tags"]))
        if not self._consistent(path,final,tags):
            return None
        version = 1 if len(path.stages) <= ops.LEGACY_MAX_STAGES else 2
        chain = {"version":version, "prepare":path.prep, "stages":path.stages}
        recipe = {"combine":path.combine,"transform":final,"chain":chain}
        key = _digest(recipe)
        if key in self.results:
            return key
        for inputs,target in self.examples:
            if not compare_frames(execute(inputs,recipe),target)["exact"]:
                return None
        trace = list(path.trace)
        frame = path.pairs[0][0]
        if final["kind"] == "basic":
            rule = final["recipe"]
            if rule["filter"]:
                from .mimic_synthesis import _filter
                frame = _filter(frame,rule["filter"])
                trace.append(_trace("Filtrar filas",frame))
            if rule["deduplicate"]:
                frame = frame.unique(maintain_order=True)
                trace.append(_trace("Eliminar filas idénticas",frame))
        title = {"pivot":"Pivotar", "select_row":"Seleccionar por orden", "transform":"Calcular columnas"}.get(
            final["kind"], "Agrupar y calcular" if "group_by" in candidate["tags"] else "Seleccionar y calcular")
        trace.append(_trace(title, self.target))
        self.results[key] = {"recipe":recipe, "steps":path.steps + candidate["steps"], "tags":tags, "trace":trace}
        return key

    def _test(self, beam):
        for path in beam:
            remaining = self.requested - path.tags
            # A terminal group cannot also compute the value it aggregates.
            if remaining.intersection({"sum","mean","min","max"}) and remaining.intersection({"multiply","divide","subtract"}):
                continue
            try:
                response = terminal.infer(path.pairs, intent_tags=remaining,
                                          period_orders=ops.period_orders(path.stages))
            except _SKIP:
                self.pruned += 1
                continue
            self.truncated |= response["truncated"]
            for item in response["candidates"]:
                try:
                    self._accept(path, item)
                except _SKIP:
                    continue
            if len(self.results) >= 8:
                self.truncated = True
                break

    def _progress(self, beam):
        # Track evidence relative to a goal, not elapsed time or path length.
        # Allow an extra step without gains so that intermediate operands can
        # be produced before a grouped measure consumes them.
        best = 0
        for path in beam:
            frame = path.pairs[0][0]
            covered = len(self.requested.intersection(path.tags))
            keys = sum(name in frame.columns and set(frame[name].to_list()) == values
                       for name, values in self.domains.items())
            reduced = sum(s["kind"] in ("filter", "distinct", "select", "aggregate") for s in path.stages)
            best = max(best, 2 * covered + keys + reduced + int(frame.height == self.target.height))
        return best

    def _adaptive(self, parents):
        # A narrow branch often applies a lossy aggregate too early. Revisit
        # the last fork with a diverse quota before going deeper. No previous
        # solutions are reordered: this pass runs only after a failed search.
        self.seen.clear()
        beam = parents
        best = self._progress(beam)
        stale = 0
        for depth in range(len(beam[0].stages) + 1, self.ceiling + 1):
            if depth > self.depth_limit or not self.extensions:
                self.extensions += 1
                self.depth_limit = min(self.ceiling, self.depth_limit + 2)
            # Each admitted layer increases work by at most width * 18. Wider
            # samples retain fewer paths and receive fewer extra stages.
            self.limit += self.width * 18
            beam = self._expand(beam, adaptive=True)
            if not beam:
                self.stop_reason = "budget" if self.explored >= self.limit else "exhausted"
                return
            self.depth = max(self.depth, depth)
            self._test(beam)
            if self.results:
                return
            progress = self._progress(beam)
            stale = 0 if progress > best else stale + 1
            best = max(best, progress)
            if stale >= 2:
                self.stop_reason = "stalled"
                return
        self.stop_reason = "depth"

    def run(self):
        beam = self._roots()
        parents = []
        for depth in range(ops.LEGACY_MAX_STAGES + 1):
            if not beam:
                break
            self.depth = depth
            self._test(beam)
            if self.results or depth == ops.LEGACY_MAX_STAGES:
                break
            parents = beam
            beam = self._expand(beam)
        limited = any(p.family.count("filter") >= 2 or p.family.count("calculate") >= 2 for p in parents)
        if not self.results and parents and (beam or self.explored >= self.limit or limited):
            self.truncated = True
            self._adaptive(parents)
        if self.results:
            self.stop_reason = "exact"
        elif not self.extensions and self.explored >= self.limit:
            self.stop_reason = "budget"
        return self.results

    def stats(self):
        return {"explored":self.explored, "pruned":self.pruned, "limit":self.limit,
                "depth":self.depth, "depth_limit":self.depth_limit, "extensions":self.extensions,
                "stop_reason":self.stop_reason}


def discover(examples, instruction, scores):
    search = Search(examples,instruction)
    search.run()
    return describe(search, scores)


def describe(search, scores):
    from .mimic_studio import execute
    examples, candidates = search.examples, search.results
    scores = scores or {}
    rank = sorted(candidates,key=lambda k:(-scores.get(k,0),len(candidates[k]["steps"])))[:8]
    notes = reasoning.diagnostics(examples)
    notes.append("Se revisaron rutas por etapas. La búsqueda se detiene en el primer nivel con soluciones exactas.")
    witness = None
    if not rank:
        notes.append("No se encontró una cadena verificable. Revisa los tipos y añade otro ejemplo o una instrucción más precisa.")
    elif len(rank) > 1:
        from .mimic_counterexample import challenge
        witness = challenge([candidates[k] for k in rank], examples[0], execute)
        if witness:
            notes.append("Varias rutas coinciden. Se ejecutó un caso nuevo para comparar sus resultados.")
        else:
            notes.append("Varias rutas coinciden. Agrega un ejemplo que las diferencie.")
    preferred = rank[0] if rank and scores.get(rank[0],0) else None
    public = {"deep":search.stats(),
              "rows":sum(f.height for frames,_ in examples for f in frames),
              "recognized":search.labels,"truncated":search.truncated,"witness":witness,"notes":notes,
              "candidates":[{"id":k,"steps":candidates[k]["steps"], "preferred":k==preferred,
                             "trace":candidates[k]["trace"]} for k in rank]}
    return public, {k:candidates[k] for k in rank}


def example():
    from .mimic_studio import _evaluate
    instruction = "Elimina duplicados, filtra, multiplica y suma por tienda."

    def pair(units, prices, totals):
        primary = pl.DataFrame({"tienda":["N","S","S","N","N","S","N"], "cantidad":units,
                                "precio":prices, "estado":["OK","OK","NO","OK","OK","OK","NO"]})
        target = pl.DataFrame({"tienda":["N","S"], "total":totals})
        return [primary],target

    training = pair([2,3,5,4,4,2,6], [8,5,9,3,3,6,7], [28,27])
    held = pair([6,5,3,2,2,7,1], [9,4,8,5,5,3,6], [64,41])
    public, options = discover([training], instruction, {})
    public["fingerprint"] = _digest(["cadena",public])
    reports = []
    for item in options.values():
        result, strategies = _evaluate(held[0], item)
        reports.append({**compare_frames(result,held[1]), "rows":result.height, "columns":result.columns,
                        "fingerprint":_digest(["cadena",item]), "strategies":strategies,
                        "notes":["Comprueba qué ocurre si una venta se repite o se anula."]})

    def tables(pair):
        return {"primary":pair[0][0].to_dicts(),"lookup":None,"expected":pair[1].to_dicts()}

    return {"instruction":instruction, "examples":[tables(training)],"holdout":tables(held),
            "discovery":public, "reports":reports}
