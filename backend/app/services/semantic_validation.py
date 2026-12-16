"""Blind retrieval checks over one metadata snapshot. Expected answers never enter the ranker."""
from __future__ import annotations

import math
from collections import Counter
from statistics import median
from time import perf_counter
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .semantic_advisor import _plain, entity_key
from .semantic_context import ContextBrief, context_sources, propose_context


class ValidationCase(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True, allow_inf_nan=False)
    question: str = Field(min_length=1, max_length=2000)
    objective: str = Field(default="", max_length=160)
    entity: str = Field(default="", max_length=100)
    horizon_days: Optional[int] = Field(default=None, ge=1, le=3650)
    expected: list[str] = Field(default_factory=list, max_length=64)
    forbidden: list[str] = Field(default_factory=list, max_length=64)
    abstain: bool = False
    manual_minutes: Optional[float] = Field(default=None, gt=0, le=100000)
    assisted_minutes: Optional[float] = Field(default=None, gt=0, le=100000)

    @model_validator(mode="after")
    def complete(self):
        if self.abstain and (self.expected or self.objective or self.entity or self.horizon_days):
            raise ValueError("Un caso de abstención solo admite exclusiones.")
        if not self.abstain and (not self.expected or not _plain(self.objective)):
            raise ValueError("Indica el objetivo y la lista de variables esperadas o marca abstain.")
        refs = self.expected + self.forbidden
        if len(set(refs)) != len(refs) or any(not r or len(r) > 400 for r in refs):
            raise ValueError("Revisa las referencias repetidas, vacías o contradictorias.")
        if (self.manual_minutes is None) != (self.assisted_minutes is None):
            raise ValueError("Indica ambos tiempos medidos o deja ambos vacíos.")
        return self


class ValidationSuite(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    cases: list[ValidationCase] = Field(min_length=1, max_length=50)
    k: int = Field(default=5, ge=1, le=24)

    @model_validator(mode="after")
    def unique(self):
        if len({_plain(c.question) for c in self.cases}) != len(self.cases):
            raise ValueError("Cada pregunta debe aparecer una sola vez.")
        return self


def _ref(source, field):
    return f"{source['workflow_id']}/{source['node_key']}/{field}"


def _candidates(proposal, by_source):
    # Only features actually offered on compatible paths. A label and an
    # unresolved contextual hint are not actionable suggestions.
    routes = {(r["execution_id"], r["node_key"]) for r in proposal["graph"]["routes"] if r["state"] == "direct"}
    options = [(h, feature["column"]) for h in proposal["histories"] for feature in h["features"]]
    for matches in (proposal["understanding"]["matches"], proposal["neural"]["matches"]):
        options.extend((m, m["column"]) for m in matches)
    refs = []
    for item, name in options:
        key = item["execution_id"], item["node_key"]
        if key in routes:
            refs.append(_ref(by_source[key], name))
    return list(dict.fromkeys(refs))


def _ratio(n, d):
    return round(n / d, 5) if d else None


def evaluate_suite(suite, sources, terms, version, *, synthetic=False, truncated=False, skipped=0):
    by_source = {(s["execution_id"], s["node_key"]): s for s in sources}
    counts = Counter(field for s in sources for field in s["schema"])
    names = {name: _ref(s, name) for s in sources for name in s["schema"]}
    partial = truncated
    results, timings, savings = [], [], []
    hits = returned = relevant = abstentions = correct_abstentions = objectives = complete = unsafe = 0
    def normalize(name):
        if counts[name] > 1 or (counts[name] and truncated):
            raise ValueError("Hay columnas sin identificar de forma unívoca. Usa id_flujo/nodo/columna.")
        return names.get(name, name)

    for index, case in enumerate(suite.cases, 1):
        expected = {normalize(n) for n in case.expected}
        denied = {normalize(n) for n in case.forbidden}
        if expected & denied or len(expected) != len(case.expected):
            raise ValueError(f"Revisa las referencias equivalentes del caso {index}.")
        start = perf_counter()
        proposal = propose_context(ContextBrief(question=case.question), sources, [], terms, version)
        choices = _candidates(proposal, by_source)
        timings.append((perf_counter() - start) * 1000)
        selected = set(choices[:suite.k])
        blocked = denied.intersection(choices)
        unsafe += len(blocked)
        abstained = not proposal["objective"] and not choices and not proposal["observations"]
        if case.abstain:
            abstentions += 1
            correct_abstentions += int(abstained)
            matched = abstained
        else:
            goal = _plain(proposal["objective"]) == _plain(case.objective)
            objectives += int(goal)
            matched = (goal and (not case.entity or entity_key(case.entity) == entity_key(proposal["entity"]))
                       and (not case.horizon_days or case.horizon_days == proposal["horizon_days"]))
        hits += len(selected & expected)
        returned += len(selected)
        relevant += len(expected)
        passed = matched and selected == expected and not blocked
        complete += int(passed)
        if case.manual_minutes is not None:
            savings.append(case.manual_minutes - case.assisted_minutes)
        results.append({"case": index, "passed": passed, "matched_context": matched,
                        "abstained": abstained, "missing": sorted(expected - selected),
                        "unexpected": sorted(selected - expected), "forbidden": sorted(blocked),
                        "elapsed_ms": round(timings[-1], 2)})
        partial |= proposal["understanding"]["truncated"]
    size = len(results)
    report = {"revision": 6, "synthetic": synthetic, "catalog_version": version, "k": suite.k,
              "cases": size, "passed": complete, "hits": hits, "expected": relevant, "returned": returned,
              "precision": _ratio(hits, returned), "recall": _ratio(hits, relevant),
              "objective_accuracy": _ratio(objectives, size - abstentions),
              "abstention_accuracy": _ratio(correct_abstentions, abstentions), "abstention_cases": abstentions,
              "forbidden_hits": unsafe, "p50_ms": round(median(timings), 2),
              "p95_ms": round(sorted(timings)[math.ceil(0.95 * size) - 1], 2),
              "timed_pairs": len(savings), "median_minutes_saved": round(median(savings), 2) if savings else None,
              "sources": len(sources), "skipped_previews": skipped, "truncated": partial}
    return {"summary": report, "results": results}


def validate_local(db, owner_id, suite):
    sources, truncated, skipped, version, terms = context_sources(db, owner_id)
    return evaluate_suite(suite, sources, terms, version, truncated=truncated, skipped=skipped)


def synthetic_suite():
    from .semantic_external import ExternalTerm

    def term(concept, column, source, role, **kwargs):
        key = 1 if source == "base" else 2
        item = ExternalTerm(concept=concept, column=column, source=source, role=role, workflow_id=key, **kwargs)
        return {**item.model_dump(), "bound": True}

    terms = [
        term("Punto", "k", "base", "entity", entity="punto", aliases=["sucursal"]),
        term("Corte", "corte", "base", "cutoff"),
        term("Cobertura", "observado", "base", "observed_through"),
        term("Agotamiento", "y9", "base", "target", aliases=["quiebre de inventario"],
             description="No quedan unidades disponibles para atender pedidos."),
        term("Punto", "k", "datos", "entity", entity="punto", aliases=["sucursal"]),
        term("Disponibilidad", "disponible", "datos", "available_at"),
        term("Nivel de stock", "z3", "datos", "feature", objectives=["Agotamiento"], aliases=["inventario"]),
        term("Surtido", "v5", "datos", "feature", objectives=["Agotamiento"], aliases=["variedad"]),
        term("Dato excluido", "x4", "datos", "exclude"),
    ]
    sources = []
    for i, key in enumerate(["base", "datos"], 1):
        notes = {t["column"]: {**t, "aliases": [t["concept"], *t["aliases"]]} for t in terms if t["source"] == key}
        schema = {c: "Date" if c in ("corte", "observado", "disponible") else "Int64" for c in notes}
        sources.append({"execution_id": i, "workflow_id": i, "workflow": "Demo", "node_key": key,
                        "node": key, "metadata": notes, "schema": schema})
    cases = [
        {"question": "Predecir agotamiento en cada punto a 30 días", "objective": "Agotamiento", "entity": "punto",
         "horizon_days": 30, "expected": ["z3", "v5"], "forbidden": ["x4", "y9"]},
        {"question": "Estimar quiebre de inventario por sucursal a 14 días", "objective": "Agotamiento",
         "horizon_days": 14, "expected": ["z3", "v5"], "forbidden": ["x4"]},
        {"question": "Predecir agotamiento a 30 días sin usar surtido", "objective": "Agotamiento",
         "expected": ["z3"], "forbidden": ["v5", "x4"]},
        {"question": "Predecir fatiga de materiales a 30 días", "abstain": True},
        {"question": "Predecir agotamiento o cancelación a 30 días", "abstain": True},
    ]
    return evaluate_suite(ValidationSuite(cases=cases), sources, terms, 0, synthetic=True)
