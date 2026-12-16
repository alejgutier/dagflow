"""Preview the current, pure ETL descendants and compile an isolated alternative."""
from __future__ import annotations

from collections import defaultdict, deque
import json

import polars as pl
from sqlalchemy import update

from ..crud import workflow_versions, workflows
from ..engine import etl
from ..engine.graph_validation import validate_graph_payload
from ..models.paradox import ParadoxWorkflow
from ..models.user import User
from ..models.workflow import Workflow
from ..schemas.workflow import EdgeIn, GraphPayload, NodeIn
from . import paradox, paradox_scenarios
from .development_nodes import PARADOX_REVISION
from .mimic_workflow import _input
from .semantic_plans import _digest
from .semantic_workflow import _new_name
from .variable_resolver import contains_variable_reference
from .xcom import contains_xcom_reference


# These operators only receive an in-memory LazyFrame. No workflow executor,
# template expansion, connection, user-supplied path or script is invoked.
_OPERATORS = {
    "etl_select_columns": ({"columns"}, etl.select_dataset_columns),
    "etl_rename_columns": ({"columns", "mapping"}, etl.rename_dataset_columns),
    "etl_filter_rows": ({"filters", "combine"}, lambda f, c: etl.filter_dataset_rows(pl, f, c)),
    "etl_add_column": ({"name", "column", "mode", "value", "source", "left", "right", "right_kind",
                        "right_mode"}, lambda f, c: etl.add_dataset_column(pl, f, c)),
    "etl_cast_types": ({"types", "columns", "strict"}, lambda f, c: etl._cast_types(pl, f, c)),
    "etl_group_by": ({"keys", "by", "aggregations"}, etl._group_by),
    "etl_sort_rows": ({"columns", "by", "descending"},
                      lambda f, c: f.sort(etl._string_list(c.get("columns") or c.get("by")),
                                          descending=etl._bool_list(c.get("descending"), default=False))),
}


def _literal(values):
    if isinstance(values, dict):
        return _literal(list(values)) and _literal(list(values.values()))
    if isinstance(values, list):
        return all(_literal(v) for v in values)
    if isinstance(values, str):
        return (len(values) <= 512 and "*" not in values and "{{" not in values and
                not values.strip().startswith("^") and not contains_variable_reference(values)
                and not contains_xcom_reference(values))
    return True


def _prepare(node, parent):
    kind = node.type.value
    if kind not in _OPERATORS:
        raise ValueError("Paso fuera de la simulación ETL local.")
    allowed, operator = _OPERATORS[kind]
    cfg = dict(node.config or {})
    path = cfg.pop("input_path", None)
    if cfg.pop("input_node_key", parent) != parent or path != _input(parent)["input_path"]:
        raise ValueError("La entrada debe ser la publicación directa del paso anterior.")
    if set(cfg) - allowed or len(json.dumps(cfg)) > 16384 or not _literal(cfg):
        raise ValueError("Configuración adicional o dinámica. La rama se detiene aquí.")
    for field, keys in (("filters", {"column", "op", "operator", "value", "value_type", "valueType",
                                     "cast_as", "castAs"}),
                        ("aggregations", {"column", "op", "function", "alias"})):
        if field in cfg:
            rules = cfg[field]
            if (not isinstance(rules, list) or not rules or len(rules) > 64 or
                    any(not isinstance(rule, dict) or set(rule) - keys or
                        any(isinstance(v, dict) or (isinstance(v, list) and
                            any(isinstance(item, (dict, list)) for item in v)) for v in rule.values())
                        for rule in rules)):
                raise ValueError("Este paso contiene reglas que no se pueden aislar.")
    if kind == "etl_add_column" and any(isinstance(v, (list, dict)) for v in cfg.values()):
        raise ValueError("Usa valores escalares en la columna.")
    if kind == "etl_add_column" and str(cfg.get("mode", "literal")) not in {
            "literal", "copy", "add", "subtract", "multiply", "divide"}:
        raise ValueError("Esta operación de columna aún no se simula.")
    if kind == "etl_group_by" and (not isinstance(cfg.get("aggregations"), list) or len(cfg["aggregations"]) > 32):
        raise ValueError("Se admiten hasta 32 agregaciones por paso.")
    return cfg, operator


def _apply(frame, operator, config, kind):
    result = operator(frame.lazy(), config).collect()
    if result.estimated_size() > 64 << 20 or result.width > 96:
        raise ValueError("Se superó el límite de tamaño por paso.")
    if kind == "etl_group_by":
        # The order of hash groups can vary between equivalent executions.
        result = result.sort(etl._string_list(config.get("keys") or config.get("by")))
    return result


def _analyze(db, row, source, output):
    spec = row.definition
    flow = db.get(Workflow, spec["identity"]["workflow_id"], populate_existing=True)
    root = spec["source"]["node_key"]
    nodes = {n.node_key:n for n in flow.nodes}
    children, parents = defaultdict(list), defaultdict(list)
    for edge in sorted(flow.edges, key=lambda e:(e.source_node_key, e.target_node_key)):
        children[edge.source_node_key].append(edge)
        parents[edge.target_node_key].append(edge)
    original = paradox_scenarios.simulate(source, spec["compiled"], spec["report"]["scenarios"][0]["variant"])
    pending = deque([(root, original, output, "salida", 0)])
    seen, results, steps = {root}, [], []
    budget = 256 << 20
    if root not in nodes:
        table = spec["identity"].get("table")
        results.append(dict(name=table or root, original_rows=None, selected_rows=None, changed=None,
                            reason="La tabla publicada empieza una rama de análisis independiente." if table else
                            "El nodo de entrada ya no está en el flujo actual."))
        pending.clear()
    while pending:
        parent, left, right, previous, depth = pending.popleft()
        for edge in children[parent]:
            key = edge.target_node_key
            if key in seen:
                continue
            if len(results) >= 40:
                results.append(dict(name="…", original_rows=None, selected_rows=None, changed=None,
                                    reason="Se llegó al límite de 40 pasos del análisis."))
                pending.clear()
                break
            seen.add(key)
            node = nodes[key]
            item = dict(name=node.name, original_rows=None, selected_rows=None, changed=None, reason=None)
            results.append(item)
            if len(parents[key]) != 1 or edge.condition != "on_success":
                item["reason"] = "La rama tiene varias entradas o requiere una condición."
                continue
            try:
                config, operator = _prepare(node, parent)
            except ValueError as exc:
                item["reason"] = str(exc)
                continue
            try:
                kind = node.type.value
                a = _apply(left, operator, config, kind)
                b = _apply(right, operator, config, kind)
                if a.estimated_size() + b.estimated_size() > budget:
                    item["reason"] = "Se agotó el presupuesto de datos de la simulación."
                    continue
                budget -= a.estimated_size() + b.estimated_size()
                item.update(original_rows=a.height, selected_rows=b.height,
                            changed=a.schema != b.schema or not a.equals(b))
            except (RuntimeError, ValueError, TypeError, KeyError, AttributeError, OverflowError, pl.exceptions.PolarsError):
                item["reason"] = "El paso no se pudo reproducir en ambos escenarios."
                continue
            new_key = f"paso_{len(steps)+1}"
            steps.append(dict(key=new_key, parent=previous, depth=depth+1, name=node.name, kind=kind, config=config))
            pending.append((key, a, b, new_key, depth+1))
    fingerprint = _digest([row.owner_id, row.id, spec["report"]["fingerprint"], flow.graph_revision,
                           results, steps])
    return {"fingerprint":fingerprint, "nodes":results, "supported":len(steps),
            "skipped":len(results)-len(steps)}, steps


def impact(db, row):
    snapshot, source, output = paradox.frozen(db, row.owner_id, row)
    report, _ = _analyze(db, row, source, output)
    snapshot.check()
    return report


def _graph(row, output, steps):
    if not _literal(output.columns) or any(c != c.strip() for c in output.columns):
        raise ValueError("Algunos nombres de columna no se pueden representar literalmente en ETL.")
    graph = GraphPayload(comment=f"Paradox · experimento #{row.id} v{row.version}", nodes=[
        NodeIn(node_key="escenario", name="Paradox", type="paradox", position_x=50, position_y=80,
               config={"development_revision":PARADOX_REVISION, "paradox_plan_id":row.id, "role":"escenario"}),
        NodeIn(node_key="salida", name="Resultado del escenario", type="etl_select_columns",
               position_x=390, position_y=80, config={**_input("escenario"), "columns":output.columns}),
    ], edges=[EdgeIn(source_node_key="escenario", target_node_key="salida")])
    levels = defaultdict(int)
    for step in steps:
        key, parent, depth = step["key"], step["parent"], step["depth"]
        graph.nodes.append(NodeIn(node_key=key, name=step["name"], type=step["kind"],
                                  position_x=390+340*depth, position_y=80+210*levels[depth],
                                  config={**_input(parent), **step["config"]}))
        graph.edges.append(EdgeIn(source_node_key=parent, target_node_key=key))
        levels[depth] += 1
    for issue in validate_graph_payload(workflow_id=-1, nodes=graph.nodes, edges=graph.edges):
        if issue.severity == "error":
            raise ValueError(issue.message)
    return graph


def existing(db, row):
    link = db.get(ParadoxWorkflow, (row.owner_id, row.id))
    if link and paradox._allowed(db, row.owner_id, link.workflow_id):
        flow = db.get(Workflow, link.workflow_id)
        if flow and flow.development_mode:
            return {"workflow_id":flow.id, "name":flow.name, "created":False}
    return None


def create(db, row, payload):
    owner = row.owner_id
    try:
        db.execute(update(User).where(User.id == owner).values(id=User.id))
        paradox.access(db, owner)
        if payload.fingerprint != row.definition["report"]["fingerprint"]:
            raise ValueError("Vuelve a revisar el experimento fijado.")
        fingerprint = _digest([payload.fingerprint, payload.impact_fingerprint])
        link = db.get(ParadoxWorkflow, (owner, row.id))
        if link:
            info = existing(db, row)
            if info is None or link.fingerprint != fingerprint:
                raise ValueError("Ya existe una alternativa para esta versión con otra configuración.")
            db.commit()
            return info
        snapshot, source, output = paradox.frozen(db, owner, row)
        steps = []
        if payload.impact_fingerprint:
            report, steps = _analyze(db, row, source, output)
            if not steps or report["fingerprint"] != payload.impact_fingerprint:
                raise ValueError("Vuelve a medir el impacto sobre el flujo actual antes de incluir sus pasos.")
        graph = _graph(row, output, steps)
        flow = Workflow(owner_id=owner, name=_new_name(db, owner, f"Paradox · {row.name} v{row.version}"),
                        development_mode=True, graph_revision=1, description=graph.comment)
        db.add(flow)
        db.flush()
        workflows.replace_graph(db, flow, graph, commit=False)
        workflow_versions.create_workflow_version(db, workflow_id=flow.id, saved_by=owner,
            graph_snapshot=workflow_versions.snapshot_from_payload(graph), comment=graph.comment, source="save")
        db.add(ParadoxWorkflow(owner_id=owner, plan_id=row.id, workflow_id=flow.id, fingerprint=fingerprint))
        snapshot.check()
        db.commit()
        return {"workflow_id":flow.id, "name":flow.name, "created":True}
    except Exception:
        db.rollback()
        raise
