"""Preview and atomically create an editable, private graph from a pinned Semantic 6 plan."""
from __future__ import annotations

import math
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, update

from ..crud import workflow_versions, workflows
from ..engine.graph_validation import validate_graph_payload
from ..models.node import NodeType
from ..models.semantic_workflow import SemanticGeneratedWorkflow
from ..models.user import User
from ..models.workflow import Workflow
from ..schemas.workflow import EdgeIn, GraphPayload, NodeIn
from .development_nodes import SEMANTIC_CONTEXT_REVISION, active_development_nodes
from .semantic_plans import _digest
from .variable_resolver import contains_variable_reference
from .xcom import contains_xcom_reference


class GenerateWorkflow(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    variant: Literal["full", "compact"] = "full"
    fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")


def _compact_choice(experiment, outputs):
    """Compare policies on the same folds. Their last selected sets can differ from earlier folds."""
    folds = experiment.get("valid_folds", 0)
    if experiment.get("status") != "ok" or folds < 2:
        return None, "La opción compacta requiere al menos dos cortes temporales evaluables."
    available = set(outputs)
    candidates = []
    for policy in experiment.get("combinations", []):
        names, gain = policy["outputs"], policy["gain"]
        if (policy["folds"] != folds or not math.isfinite(gain) or gain <= 0
                or not names or len(names) != len(set(names)) or not set(names) < available):
            continue
        candidates.append(policy)
    if not candidates:
        return None, "Ninguna estrategia evaluada redujo las columnas con una mejora media positiva."
    chosen = max(candidates, key=lambda p: (p["gain"], -len(p["outputs"])))
    metric = ("reducción del error absoluto medio" if experiment["metric"] == "mae"
              else "mejora de la exactitud balanceada")
    reason = (f"La selección compacta usa {len(chosen['outputs'])} de {len(outputs)} variables del último "
              f"corte evaluable. La estrategia obtuvo una {metric} de {chosen['gain']:.4g} frente a la referencia "
              f"en promedio sobre {folds} cortes. Las variables elegidas pueden variar entre cortes.")
    baseline = next((p for p in experiment["combinations"] if p.get("name") == "all"), None)
    if baseline and baseline is not chosen:
        reason += f" Con todas las variables evaluables la mejora media fue de {baseline['gain']:.4g}."
        if chosen["gain"] < baseline["gain"]:
            reason += " La opción compacta reduce columnas a costa de un menor desempeño medio."
    if experiment.get("sampled"):
        reason += " Las métricas se calcularon sobre una muestra."
    return set(chosen["outputs"]), reason


def _graph(plan_id, version, columns):
    # Column names enter the runtime config as literals. Reject references that
    # the variable/XCom resolvers would otherwise reinterpret during execution.
    if (contains_variable_reference(columns) or contains_xcom_reference(columns)
            or any(c.strip() != c for c in columns)):
        raise ValueError("Revisa los nombres de columna. Evita referencias dinámicas y espacios en los extremos.")
    payload = GraphPayload(
        nodes=[
            NodeIn(node_key="semantic", name="Semantic", type=NodeType.SEMANTIC.value,
                   position_x=60, position_y=120,
                   config={"development_revision": SEMANTIC_CONTEXT_REVISION, "context_plan_id": plan_id},
                   description=f"Valida las fuentes y reproduce el dataset completo del plan #{plan_id} v{version}."),
            NodeIn(node_key="entrenamiento", name="Tabla de entrenamiento", type=NodeType.ETL_SELECT_COLUMNS.value,
                   position_x=410, position_y=120,
                   config={"input_node_key": "semantic", "input_path": "{{ xcom.semantic.output_path }}",
                           "columns": columns},
                   description="Separa la etiqueta y las variables de entrenamiento de la entidad y la fecha de corte."),
            NodeIn(node_key="calidad", name="Perfil de calidad", type=NodeType.ETL_DATA_QUALITY_PROFILE.value,
                   position_x=760, position_y=120,
                   config={"input_node_key": "entrenamiento", "input_path": "{{ xcom.entrenamiento.output_path }}",
                           "selected_reports": ["profile", "missing"]},
                   description="Revisa tipos, cardinalidad y valores faltantes de la tabla de entrenamiento."),
        ],
        edges=[
            EdgeIn(source_node_key="semantic", target_node_key="entrenamiento"),
            EdgeIn(source_node_key="entrenamiento", target_node_key="calidad"),
        ],
        comment=f"Generado desde Semantic 6, plan #{plan_id} v{version}.",
    )
    for issue in validate_graph_payload(workflow_id=-1, nodes=payload.nodes, edges=payload.edges):
        if issue.severity == "error":
            raise ValueError(issue.message)
    return payload


def _new_name(db, owner_id, base):
    existing = set(db.scalars(select(Workflow.name).where(
        Workflow.owner_id == owner_id, Workflow.name.startswith(base, autoescape=True))))
    name = base
    number = 1
    while name in existing:
        number += 1
        name = f"{base} ({number})"
    return name


def _review(db, owner_id, plan_id, variant):
    from .semantic_context import resolve_context

    if variant not in ("full", "compact"):
        raise ValueError("Elige la tabla completa o la compacta.")
    if (type(owner_id) is not int
            or SEMANTIC_CONTEXT_REVISION not in active_development_nodes(db, owner_id).get("semantic", ())):
        raise ValueError("Habilita la revisión 6 de Semantic en tu consola.")
    if type(plan_id) is not int or not 0 < plan_id < 2**63:
        raise ValueError("El plan no está disponible para esta cuenta.")
    row, plan, _ = resolve_context(db, owner_id, plan_id)
    outputs = [feature.output for history in plan.histories for feature in history.features]
    outputs.extend(f.output for f in plan.derived)
    compact, explanation = _compact_choice(row.definition["experiment"], outputs)
    if variant == "compact" and not compact:
        raise ValueError(explanation)
    selected = compact if variant == "compact" else set(outputs)
    obs = plan.observations
    kept = [obs.target_column, *(name for name in outputs if name in selected)]
    removed = [obs.entity_column, obs.cutoff_column, *(name for name in outputs if name not in selected)]
    graph = _graph(plan_id, row.version, kept)
    generation = db.get(SemanticGeneratedWorkflow, (owner_id, plan_id, variant), populate_existing=True)
    if generation:
        name = db.scalar(select(Workflow.name).where(
            Workflow.id == generation.workflow_id, Workflow.owner_id == owner_id, Workflow.development_mode.is_(True)))
        if name is None:
            raise ValueError("El flujo privado generado ya no está disponible para esta cuenta.")
        fingerprint = generation.fingerprint
    else:
        suffix = " · Compacta" if variant == "compact" else ""
        name = _new_name(db, owner_id, f"Semantic · {plan.name.strip()} v{row.version}{suffix}")
        fingerprint = _digest({"owner_id": owner_id, "variant": variant, "name": name, "definition": row.definition,
                               "graph": workflow_versions.snapshot_from_payload(graph)})
    reason = (f"La tabla conserva «{obs.target_column}» como etiqueta y {len(selected)} variables. "
              "La entidad y el corte siguen en la salida completa de Semantic. " + explanation)
    if generation:
        reason += " El flujo ya existe. Se conservan las ediciones que hayas guardado."
    return {
        "plan_id": plan_id, "variant": variant, "name": name, "fingerprint": fingerprint,
        "workflow_id": generation.workflow_id if generation else None, "compact_available": bool(compact),
        "nodes": [n.model_dump(include={"node_key", "name", "type", "description"}) for n in graph.nodes],
        "edges": [edge.model_dump(include={"source_node_key", "target_node_key"}) for edge in graph.edges],
        "kept": kept, "removed": removed, "reason": reason,
    }, graph


def preview_workflow(db, owner_id, plan_id, variant="full"):
    return _review(db, owner_id, plan_id, variant)[0]


def create_workflow(db, owner_id, plan_id, payload: GenerateWorkflow):
    """Commit graph, first version and idempotency key together. Never modify an existing graph."""
    try:
        # Same per-owner serialization as ordinary graph creation, including SQLite.
        db.execute(update(User).where(User.id == owner_id).values(id=User.id))
        review, graph = _review(db, owner_id, plan_id, payload.variant)
        if payload.fingerprint != review["fingerprint"]:
            raise ValueError("Cambió la propuesta de flujo. Vuelve a revisarla antes de crearla.")
        workflow_id = review["workflow_id"]
        created = workflow_id is None
        if created:
            workflow = Workflow(owner_id=owner_id, name=review["name"], development_mode=True,
                                graph_revision=1, description=review["reason"])
            db.add(workflow)
            db.flush()
            workflow_id = workflow.id
            workflows.replace_graph(db, workflow, graph, commit=False)
            workflow_versions.create_workflow_version(
                db, workflow_id=workflow_id, graph_snapshot=workflow_versions.snapshot_from_payload(graph),
                saved_by=owner_id, comment=graph.comment, source="save")
            db.add(SemanticGeneratedWorkflow(owner_id=owner_id, plan_id=plan_id, variant=payload.variant,
                                             workflow_id=workflow_id, fingerprint=payload.fingerprint))
        db.commit()
        return {"workflow_id": workflow_id, "name": review["name"], "created": created}
    except Exception:
        db.rollback()
        raise
