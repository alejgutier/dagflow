"""Compile R2 into ordinary ETL where exact. Keep operations without a native equivalent in Mimic."""
from __future__ import annotations

from types import SimpleNamespace

from sqlalchemy import select, update

from ..crud import workflow_versions, workflows
from ..engine.graph_validation import validate_graph_payload
from ..models.mimic import MimicStudioPlan, MimicStudioWorkflow
from ..models.node import NodeType
from ..models.user import User
from ..models.workflow import Workflow
from ..schemas.workflow import EdgeIn, GraphPayload, NodeIn
from .development_nodes import development_graph_error
from .mimic_files import Sources, access
from .mimic_studio import Application, combine, execute, _schema
from .mimic_workflow import _Compiler, _input, _verify
from .semantic_plans import _digest
from .semantic_workflow import _new_name
from .variable_resolver import contains_variable_reference
from .xcom import contains_xcom_reference


def plan(db, owner, plan_id):
    access(db, owner)
    row = db.get(MimicStudioPlan, plan_id, populate_existing=True) if type(plan_id) is int and 0 < plan_id < 2**63 else None
    if not row or row.owner_id != owner:
        raise ValueError("Elige una receta de Mimic revisión 2 de tu cuenta.")
    return row


def _inputs(snapshot, row, *, source_index=None):
    spec = row.definition
    app = Application.model_validate(spec["application"])
    if len(app.inputs) != len(spec["app_sources"]):
        raise ValueError("Faltan entradas de aplicación.")
    frames = []
    executions = {}
    for index, (ref, original) in enumerate(zip(app.inputs, spec["app_sources"])):
        if source_index is not None and index != source_index:
            frames.append(None)
            continue
        item = snapshot.read(ref, example=False, latest=original if app.latest else None)
        current = item.identity
        if current["schema"] != original["schema"]:
            raise ValueError("Cambió el esquema de una entrada. Valida una nueva versión.")
        if (not app.latest or current["execution_id"] == original["execution_id"]) and current != original:
            raise ValueError("Cambió una entrada fija. Valida una nueva versión.")
        if app.latest and executions.setdefault(current["workflow_id"], current["execution_id"]) != current["execution_id"]:
            raise ValueError("Las fuentes de un mismo flujo deben venir de una ejecución completa común.")
        frames.append(item.frame)
    return frames


def _result(row, frames):
    spec = row.definition
    result = execute(frames, spec["recipe"], spec["strategy"])
    if _schema(result) != spec["output_schema"]:
        raise ValueError("La receta cambió los tipos de salida. Revisa la versión.")
    return result


def resolve_node(db, workflow, node, *, preflight=False):
    error = development_graph_error(db, workflow, [node])
    if error:
        raise ValueError(error)
    config = node.config or {}
    row = plan(db, workflow.owner_id, config.get("mimic_plan_id"))
    snapshot = Sources(db, workflow.owner_id, (workflow.id, node.node_key), metadata_only=preflight)
    role = config.get("role")
    if role is not None:
        record = db.get(MimicStudioWorkflow, (workflow.owner_id, row.id))
        if not record or record.workflow_id != workflow.id or role != node.node_key or role not in record.roles:
            raise ValueError("Esta etapa solo está disponible en el flujo privado que la creó.")
    index = int(role[3:]) if role and role.startswith("src") else None
    frames = _inputs(snapshot, row, source_index=index)
    if preflight:
        return row, snapshot, None
    spec = row.definition
    if role == "primary":
        result = combine(frames, spec["recipe"], spec["strategy"])
    elif index is not None:
        # Fixed verified inputs. Read-only role, bound to the exact generated graph and recipe.
        result = frames[index].select(list(spec["recipe"]["combine"]["schemas"][index]))
        if spec["recipe"]["combine"]["kind"] == "stack":
            result = result.select(list(spec["recipe"]["combine"]["schemas"][0]))
    else:
        result = _result(row, frames)
    return row, snapshot, result


def _source(row, key, label, y=200):
    return NodeIn(node_key=key, name=label, type="mimic", position_x=60, position_y=y,
                  config={"development_revision":2, "mimic_plan_id":row.id, "role":key},
                  description=f"{label} de la receta #{row.id} v{row.version}.")


def _edge(a, b):
    return EdgeIn(source_node_key=a, target_node_key=b)


def _expand(graph, row, frames, combined):
    """Optionally expand fixed compositions into native joins/unions and replay them before adoption."""
    import polars as pl
    recipe = row.definition["recipe"]["combine"]
    if row.definition["recipe"].get("chain", {}).get("prepare"):
        return
    if recipe["kind"] == "single" or any(j["how"] == "asof" for j in recipe["joins"]):
        return
    transform = row.definition["recipe"]["transform"]
    if recipe["kind"] == "join" and any(o["op"] in {"first", "last"}
            for o in transform.get("recipe", {}).get("outputs", [])):
        # Native joins may reorder records between preview and execution.
        return
    nodes = [_source(row, f"src{i}", f"Entrada {i + 1}", 80 + i*195) for i in range(len(frames))]
    aligned = [f.select(list(schema)) for f,schema in zip(frames, recipe["schemas"])]
    edges = []
    previous = "src0"
    stage = aligned[0].lazy()
    for i in range(1, len(frames)):
        dest = "primary" if i == len(frames)-1 else f"union{i}"
        if recipe["kind"] == "stack":
            incoming = f"src{i}"
            config = {"how":"vertical", "input_paths":[_input(k)["input_path"] for k in [previous,incoming]],
                      "input_node_keys":[previous,incoming]}
            kind, title = NodeType.ETL_UNION, f"Apilar entrada {i + 1}"
            stage = pl.concat([stage, aligned[i].select(aligned[0].columns).lazy()], how="vertical")
        else:
            join = recipe["joins"][i-1]
            incoming = f"src{join['source']}"
            kind, title = NodeType.ETL_JOIN, f"Cruzar entrada {join['source'] + 1}"
            config = {**_input(previous, "left"), **_input(incoming, "right"), "left_on":[join["left"]],
                      "right_on":[join["right"]], "how":join["how"], "suffix":"_right"}
            stage = stage.join(aligned[join["source"]].lazy(), left_on=join["left"], right_on=join["right"],
                               how=join["how"], suffix="_right")
        nodes.append(NodeIn(node_key=dest, type=kind.value, name=title, config=config,
                            position_x=60+340*i, position_y=200, description=title + "."))
        edges.extend([_edge(previous,dest), _edge(incoming,dest)])
        previous = dest
    actual = stage.collect(engine="streaming")
    if actual.schema != combined.schema or not actual.equals(combined):
        return
    for node in graph.nodes[1:]:
        node.position_x += (len(frames)-1)*340
    graph.nodes = nodes + graph.nodes[1:]
    graph.edges = edges + graph.edges


def _native(row, frames, expected):
    import polars as pl
    recipe = row.definition["recipe"]
    if contains_variable_reference(recipe) or contains_xcom_reference(recipe):
        raise ValueError("Hay una referencia dinámica en la receta.")
    stages = recipe.get("chain", {}).get("stages")
    transform = recipe["transform"]
    if stages and transform["kind"] != "basic":
        raise ValueError("Esta cadena requiere el motor de Mimic.")
    combined = combine(frames, recipe, row.definition["strategy"])
    if transform["kind"] == "basic":
        proxy = SimpleNamespace(id=row.id, version=row.version, definition={"recipe":transform["recipe"]})
        inputs = [SimpleNamespace(frame=combined)]
        if stages:
            from .mimic_chain_workflow import ChainCompiler
            graph = ChainCompiler(proxy, stages).compile(inputs)
        else:
            graph = _Compiler(proxy).compile(inputs)
        _verify(graph, inputs, expected)
    elif transform["kind"] == "select_row":
        compiler = _Compiler(row)
        compiler.source("primary", "Entradas verificadas", 200)
        compiler.previous = "primary"
        descending = transform["keep"] == "latest"
        compiler.append("orden", NodeType.ETL_SORT_ROWS, "Ordenar", "Ordenar los registros por la columna temporal.",
                        columns=[transform["order"]], descending=descending)
        compiler.append("unicos", NodeType.ETL_DROP_DUPLICATES, "Elegir registro", "Conservar una fila por clave.",
                        subset=[transform["key"]], keep="first")
        columns = [item["column"] for item in transform["outputs"]]
        compiler.project(columns, transform["outputs"], set(combined.columns))
        selected = combined.sort(transform["order"], descending=descending).unique(subset=[transform["key"]], keep="first")
        computed = selected.select([pl.col(o["column"]).alias(o["output"]) for o in transform["outputs"]])
        if (len(set(columns)) != len(columns) or computed.schema != expected.schema or
                not computed.sort(expected.columns).equals(expected.sort(expected.columns))):
            raise ValueError("No se pudo trasladar el orden.")
        graph = compiler.graph
    else:
        raise ValueError("La operación requiere Mimic.")
    graph.nodes[0] = _source(row, "primary", "Entradas verificadas")
    _expand(graph, row, frames, combined)
    return graph


def _graph(row, frames, result):
    import polars as pl
    if any(c != c.strip() for frame in [*frames, result] for c in frame.columns):
        raise ValueError("Quita los espacios al inicio y al final de los encabezados para generar un flujo.")
    graph = None
    # Native operations are certified only on immutable publications, because
    # future coercions, join cardinality and numeric overflows may differ.
    if not row.definition["application"]["latest"]:
        try:
            graph = _native(row, frames, result)
        except (ValueError, TypeError, RuntimeError, pl.exceptions.PolarsError):
            graph = None
    if graph is None:
        if contains_variable_reference(result.columns) or contains_xcom_reference(result.columns):
            raise ValueError("Un nombre de salida se interpretaría como referencia dinámica.")
        graph = GraphPayload(nodes=[_source(row, "resultado", "Aplicar receta validada"),
                                   NodeIn(node_key="salida", type=NodeType.ETL_SELECT_COLUMNS.value, name="Salida",
                                          config={**_input("resultado"), "columns":result.columns},
                                          position_x=400, position_y=200, description="Seleccionar columnas de salida.")],
                             edges=[_edge("resultado", "salida")])
    graph.comment = f"Mimic 2 · receta #{row.id} v{row.version}"
    for issue in validate_graph_payload(workflow_id=-1, nodes=graph.nodes, edges=graph.edges):
        if issue.severity == "error":
            raise ValueError(issue.message)
    return graph


def review(db, owner, plan_id):
    row = plan(db, owner, plan_id)
    existing = db.get(MimicStudioWorkflow, (owner, row.id), populate_existing=True)
    if existing:
        name = db.scalar(select(Workflow.name).where(Workflow.id == existing.workflow_id,
                         Workflow.development_mode.is_(True), Workflow.owner_id == owner))
        if name is None:
            raise ValueError("El flujo privado original ya no está disponible.")
        return {"name":name, "fingerprint":existing.fingerprint, "workflow_id":existing.workflow_id,
                "steps":["Abre el flujo existente para conservar tus ediciones."]}, None
    snapshot = Sources(db, owner)
    frames = _inputs(snapshot, row)
    graph = _graph(row, frames, _result(row, frames))
    snapshot.check()
    name = _new_name(db, owner, f"Mimic 2 · {row.name} v{row.version}")
    signature = _digest([owner, row.id, name, row.definition, workflow_versions.snapshot_from_payload(graph)])
    steps = [n.description for n in graph.nodes]
    if graph.nodes[0].node_key == "resultado":
        steps.insert(0, "El cálculo permanece en Mimic. La selección de columnas queda editable.")
    return {"name":name, "fingerprint":signature, "workflow_id":None, "steps":steps}, graph


def create(db, owner, plan_id, fingerprint):
    try:
        db.execute(update(User).where(User.id == owner).values(id=User.id))
        info, graph = review(db, owner, plan_id)
        if info["fingerprint"] != fingerprint:
            raise ValueError("La propuesta cambió. Vuelve a revisarla.")
        if graph is not None:
            flow = Workflow(owner_id=owner, name=info["name"], development_mode=True, graph_revision=1,
                            description=graph.comment)
            db.add(flow)
            db.flush()
            workflows.replace_graph(db, flow, graph, commit=False)
            workflow_versions.create_workflow_version(db, workflow_id=flow.id, saved_by=owner,
                graph_snapshot=workflow_versions.snapshot_from_payload(graph), comment=graph.comment, source="save")
            db.add(MimicStudioWorkflow(owner_id=owner, plan_id=plan_id, workflow_id=flow.id,
                roles=[n.node_key for n in graph.nodes if n.type == "mimic"], fingerprint=fingerprint))
            info["workflow_id"] = flow.id
        db.commit()
        return {"workflow_id":info["workflow_id"], "name":info["name"], "created":graph is not None}
    except Exception:
        db.rollback()
        raise
