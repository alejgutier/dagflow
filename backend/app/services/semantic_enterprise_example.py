"""No database, model history, DSN or permanent files are used in this demonstration."""
from datetime import timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

from .semantic_dataset import build_dataset
from .semantic_enterprise import EnterprisePlan, assess, propose_enterprise
from .semantic_knowledge_example import _samples
from .semantic_outcomes import generate_labels
from .semantic_plans import _file_digest


def example_enterprise(days):
    import polars as pl

    if days not in (15, 30, 60):
        raise ValueError("Selecciona 15, 30 o 60 días.")
    question = f"Quiero predecir la cancelación de clientes en los próximos {days} días usando uso mensual y antigüedad"
    data = _samples()
    # Four cohorts let the last three dates each have earlier mature labels.
    for rows in data.values():
        for row in list(rows):
            if row["cliente"] <= 60:
                rows.append({k: v - timedelta(days=100) if hasattr(v, "year") else v + 180 if k == "cliente" else v
                             for k, v in row.items()})
    history = data["demo_actividad"]
    for row in list(history):
        row["disponible"] -= timedelta(days=6)
        history.append({**row, "disponible": row["disponible"] - timedelta(days=28),
                        "uso_mensual": 5 + ((row["cliente"] * 7) % 17)})
    with TemporaryDirectory(prefix="dagflow-semantic5-example-") as directory:
        sources, paths, lineage = [], {}, {}
        for index, (name, rows) in enumerate(data.items(), 1):
            frame = pl.DataFrame(rows)
            paths[name] = Path(directory) / (name + ".parquet")
            frame.write_parquet(paths[name])
            ref = {"workflow_id": index, "workflow": "Datos sintéticos", "execution_id": index,
                   "node_key": name, "metadata": {}}
            sources.append({**ref, "node": name.removeprefix("demo_"),
                            "schema": {key: str(dtype) for key, dtype in frame.schema.items()}})
            lineage[name] = {**ref, "sha256": _file_digest(paths[name])}
        proposal = propose_enterprise(question, sources, [], [], 0)
        proposal.update(truncated=False, skipped_previews=0, skipped_tables=0,
                        memory={"signals": [], "imported": 0, "local": 0})
        recipe = next(item for item in proposal["engineering"]["suggestions"] if item["derived"])
        history = proposal["histories"][0]
        combined = {**history, "features": [*history["features"], *recipe["histories"][0]["features"]]}
        plan = EnterprisePlan(name="Demostración", question=question, task="classification",
                              objective=proposal["objective"], entity=proposal["entity"],
                              horizon_days=days, observations=proposal["observations"], histories=[combined],
                              events=proposal["events"], derived=recipe["derived"])
        labeled = Path(directory) / "labels.parquet"
        labels = generate_labels(plan.observations, plan.events, days, paths[plan.observations.node_key],
                                 paths[plan.events.node_key], labeled)
        frame, validation = build_dataset(plan, [labeled, paths[history["node_key"]]])
        report = {**assess(frame, plan), "labels": labels, "validation": validation,
                  "lineage": [lineage[ref.node_key] for ref in (plan.observations, *plan.histories, plan.events)]}
        return {"proposal": proposal, "plan": plan.model_dump(mode="json"), "report": report}
