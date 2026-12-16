"""Interactive, isolated walk-through using the same advisor and engine as a real plan."""
from __future__ import annotations

import tempfile
from pathlib import Path

from ..config import APP_TIME_ZONE
from .semantic_advisor import advise
from .semantic_dataset import DatasetDefinition, build_dataset


def example_dataset(window_days: int):
    import polars as pl

    question = ("Predecir la cancelación de clientes en los próximos 30 días usando uso mensual, "
                f"antigüedad, promedio de saldo de los últimos {window_days} días y reclamos")
    samples = {
        "etiquetas": {"cliente": [1, 1, 2], "corte": ["2026-10-01", "2026-11-01", "2026-10-01"],
                      "cancela": [0, 1, 0], "observado": ["2026-11-01", "2026-12-01", "2026-11-01"]},
        "actividad": {"cliente": [1, 1, 1, 2], "disponible": ["2026-09-01", "2026-10-02", "2026-11-02", "2026-10-02"],
                      "uso_mensual": [10, 30, 999, 888], "antiguedad": [11, 12, 13, 99], "cancelacion_futura": [0, 1, 0, 1]},
        "saldos": {"cliente": [1, 1, 1, 1, 1, 2],
                   "disponible": ["2026-07-03", "2026-07-04", "2026-10-01", "2026-10-02", "2026-11-02", "2026-10-02"],
                   "saldo": [5000, 10, 30, 90, 9000, 8000]},
    }
    with tempfile.TemporaryDirectory(prefix="dagflow-semantic-demo-") as directory:
        sources, paths = [], {}
        for index, (name, data) in enumerate(samples.items(), 1):
            frame = pl.DataFrame(data)
            paths[name] = Path(directory) / (name + ".parquet")
            frame.write_parquet(paths[name])
            sources.append({"execution_id": index, "node_key": name, "workflow": "Demo", "node": name,
                            "metadata": {}, "schema": {key: str(dtype) for key, dtype in frame.schema.items()}})
        proposal = advise(question, sources)
        plan = DatasetDefinition(name="Demo", question=question, observations=proposal["observations"],
                                 horizon_days=proposal["horizon_days"], histories=proposal["histories"])
        result, validation = build_dataset(plan, [paths[item.node_key] for item in [plan.observations, *plan.histories]])
        rows = result.with_columns(pl.col("corte").dt.convert_time_zone(APP_TIME_ZONE).dt.strftime("%Y-%m-%d")).collect()
        return {"question": question, "rows": rows.sort(["cliente", "corte"]).to_dicts(),
                "events": pl.DataFrame(samples["saldos"]).to_dicts(), "matched": validation["matched"],
                "missing": proposal["missing"], "excluded": [item["column"] for item in proposal["recommendations"]
                                                           if item["kind"] == "excluded"]}
