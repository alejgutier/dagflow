"""Offline Semantic 4 walk-through. Only the horizon changes between runs."""
from __future__ import annotations

from datetime import date, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

from .semantic_dataset import build_dataset
from .semantic_graph import propose
from .semantic_knowledge import KnowledgePlan, public_review
from .semantic_outcomes import evaluate_utility, generate_labels
from .semantic_plans import _file_digest


def _samples():
    # Repeat the same mix of outcomes at each tenure. Usage carries a partial
    # signal, but tenure alone cannot distinguish the classes in any cohort.
    profiles = {4: (7, 15, 30, None), 11: (13, 25, None, None), 22: (60, None, None, None)}
    population, history, events = [], [], []
    for cutoff in (date(2026, 2, 1), date(2026, 5, 1), date(2026, 9, 1)):
        for tenure in (3, 6, 12, 24, 36):
            for usage, delays in profiles.items():
                for delay in delays:
                    client = len(population) + 1
                    population.append({"cliente": client, "corte": cutoff, "observado": cutoff + timedelta(days=60)})
                    history.append({"cliente": client, "disponible": cutoff - timedelta(days=1),
                                    "uso_mensual": usage, "antiguedad": tenure})
                    if delay is not None:
                        events.append({"cliente": client, "fecha_cancelacion": cutoff + timedelta(days=delay)})
    return {"demo_poblacion": population, "demo_actividad": history, "demo_cancelaciones": events}


def example_knowledge(horizon_days: int) -> dict:
    if type(horizon_days) is not int or horizon_days not in (15, 30, 60):
        raise ValueError("Elige un horizonte de 15, 30 o 60 días para la demostración.")

    import polars as pl

    question = (f"Quiero predecir la cancelación de clientes en los próximos {horizon_days} días "
                "usando uso mensual y antigüedad")
    with TemporaryDirectory(prefix="dagflow-semantic4-demo-") as directory:
        sources, paths, lineage = [], {}, {}
        for index, (name, rows) in enumerate(_samples().items(), 1):
            frame = pl.DataFrame(rows)
            paths[name] = Path(directory) / (name + ".parquet")
            frame.write_parquet(paths[name])
            reference = {"workflow_id": index, "workflow": "Demostración de cancelación",
                         "execution_id": index, "node_key": name, "metadata": {}}
            sources.append({**reference, "node": name.removeprefix("demo_"),
                            "schema": {key: str(dtype) for key, dtype in frame.schema.items()}})
            lineage[name] = {**reference, "sha256": _file_digest(paths[name])}

        proposal = {**propose(question, sources, []), "truncated": False, "skipped_previews": 0, "skipped_tables": 0}
        plan = KnowledgePlan(name="Demostración de cancelación", question=question, task="classification",
                             horizon_days=proposal["horizon_days"], observations=proposal["observations"],
                             histories=proposal["histories"], events=proposal["events"])
        if not plan.events:
            raise ValueError("La demostración requiere una fuente de eventos de cancelación.")
        labeled = Path(directory) / "labels.parquet"
        labels = generate_labels(plan.observations, plan.events, plan.horizon_days,
                                 paths[plan.observations.node_key], paths[plan.events.node_key], labeled)
        frame, validation = build_dataset(plan, [labeled, *(paths[h.node_key] for h in plan.histories)])
        references = [plan.observations, *plan.histories, plan.events]
        report = public_review({"validation": validation, "labels": labels,
                                "lineage": [lineage[ref.node_key] for ref in references],
                                "utility": evaluate_utility(frame, plan, plan.task)})
        return {"proposal": proposal, "plan": plan.model_dump(mode="json"), "report": report}
