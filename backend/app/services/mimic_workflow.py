"""Compile a reviewed Mimic recipe into a new private, editable ETL graph.

The source nodes resolve the pinned application inputs under the original
account. Learning examples and expected outputs never enter the generated DAG.
"""
from __future__ import annotations

from sqlalchemy import select, update

from ..crud import workflow_versions, workflows
from ..engine.graph_validation import validate_graph_payload
from ..models.mimic import MimicWorkflow
from ..models.node import NodeType
from ..models.user import User
from ..models.workflow import Workflow
from ..schemas.workflow import EdgeIn, GraphPayload, NodeIn
from .development_nodes import MIMIC_REVISION, active_development_nodes
from .semantic_plans import _digest
from .semantic_workflow import _new_name
from .variable_resolver import contains_variable_reference
from .xcom import contains_xcom_reference


_ARITHMETIC = {"add": "+", "subtract": "−", "multiply": "×", "divide": "÷"}
_AGGREGATES = {"sum": "suma", "mean": "promedio", "min": "mínimo", "max": "máximo",
               "count": "recuento de valores presentes", "count_rows": "recuento de filas"}


def _unsupported(reason):
    raise ValueError(f"{reason} Puedes ejecutar la receta directamente en Mimic.")


def _input(key, side="input"):
    return {f"{side}_node_key": key, f"{side}_path": "{{ xcom." + key + ".output_path }}"}


def _column(name):
    if (not isinstance(name, str) or not name or name.strip() != name or "*" in name
            or (name.startswith("^") and name.endswith("$"))):
        _unsupported("Un nombre no se puede trasladar literalmente a los nodos ETL.")
    return name


def _filter(frame, rule):
    """An ETL equality can interpret text as money, a number or a date."""
    import polars as pl
    from ..engine.etl import _filter_expr

    column, value = _column(rule["column"]), rule["value"]
    original = pl.col(column).is_null() if value is None else (pl.col(column) == value)
    item = {"column": column, "op": "is_null" if value is None else "=="}
    if value is not None:
        # Stringify zero and false so they stay editable in the filter controls.
        item["value"] = str(value) if not value else value
    try:
        native = _filter_expr(pl, {"filters": [item]}, frame.collect_schema())
        mismatch = original.fill_null(False) != native.fill_null(False)
        if not frame.select(mismatch.any()).collect().item():
            return item, frame.filter(original)
    except (RuntimeError, ValueError, TypeError, pl.exceptions.PolarsError):
        pass
    _unsupported("El filtro ETL interpretaría de otra forma los valores de la fuente fijada.")


class _Compiler:
    def __init__(self, plan):
        self.plan = plan
        self.graph = GraphPayload(nodes=[], edges=[], comment=f"Mimic · receta #{plan.id} v{plan.version}")
        self.previous = None
        self.x = 60

    def source(self, role, label, y):
        self.graph.nodes.append(NodeIn(
            node_key=role, name=label, type=NodeType.MIMIC.value, position_x=60, position_y=y,
            config={"development_revision": MIMIC_REVISION, "mimic_plan_id": self.plan.id, "role": role},
            description=f"{label} de la receta #{self.plan.id} v{self.plan.version}. Verifica su publicación fijada.",
        ))

    def append(self, key, kind, label, description, **config):
        self.x += 340
        parents = [self.previous]
        if kind == NodeType.ETL_JOIN:
            parents.append("lookup")
            config.update(_input(self.previous, "left"))
            config.update(_input("lookup", "right"))
        else:
            config.update(_input(self.previous))
        self.graph.nodes.append(NodeIn(node_key=key, name=label, type=kind.value, config=config,
                                       position_x=self.x, position_y=200, description=description))
        self.graph.edges.extend(EdgeIn(source_node_key=parent, target_node_key=key) for parent in parents)
        self.previous = key

    def inputs(self, inputs, recipe):
        join = recipe.get("join")
        self.source("primary", "Entrada principal", 95 if join else 200)
        self.previous = "primary"
        frame = inputs[0].frame.lazy()
        if join:
            left, right = _column(join["left"]), _column(join["right"])
            if len(inputs) != 2 or join["how"] not in {"inner", "left"}:
                _unsupported("Revisa la segunda fuente y las claves del cruce.")
            self.source("lookup", "Tabla de referencia", 305)
            # Mimic enforces the many-to-one contract on these fixed publications.
            self.append("cruce", NodeType.ETL_JOIN, "Cruzar referencia",
                        f"Cruce {join['how']} por «{left}» y «{right}» con referencia única.",
                        left_on=[left], right_on=[right], how=join["how"], suffix="_right")
            frame = frame.join(inputs[1].frame.lazy(), left_on=left, right_on=right,
                               how=join["how"], suffix="_right")
        if recipe.get("filter"):
            item, frame = _filter(frame, recipe["filter"])
            self.append("filtro", NodeType.ETL_FILTER_ROWS, "Filtrar filas",
                        f"Conserva las filas que cumplen la condición de «{item['column']}».", filters=[item])
        if recipe.get("deduplicate"):
            self.append("unicos", NodeType.ETL_DROP_DUPLICATES, "Quitar duplicados",
                        "Conserva una sola copia de cada fila completa.", subset=[], keep="first")
        return frame

    def group(self, keys, outputs, recipe):
        fields = [item for item in outputs if item["op"] != "copy"]
        operations = {item["op"] for item in fields}
        if any(o["op"] == "copy" and o["column"] not in keys for o in outputs):
            _unsupported("Solo las claves se pueden conservar sin agregar.")
        if not fields or operations in ({"first"}, {"last"}):
            # Native distinct supports first/last, but a previous join or
            # distinct may reorder rows. Never guess the original ordering.
            if fields and (recipe.get("join") or recipe.get("deduplicate")):
                _unsupported("No se puede garantizar el orden tras el cruce o la deduplicación.")
            keep = fields[0]["op"] if fields else "first"
            which = "última" if keep == "last" else "primera"
            self.append("grupo", NodeType.ETL_DROP_DUPLICATES, "Una fila por clave",
                        f"Conserva la {which} fila por {', '.join(keys)}.", subset=keys, keep=keep)
            return [item["column"] for item in outputs]
        if not operations <= _AGGREGATES.keys():
            _unsupported("La combinación de agregaciones no tiene un equivalente ETL exacto.")
        aliases = set(keys)
        names, aggregations = [], []
        for item in outputs:
            if item["op"] == "copy":
                names.append(item["column"])
                continue
            alias = _available(item["output"], aliases)
            names.append(alias)
            count_rows = item["op"] == "count_rows"
            aggregations.append({"op": "count" if count_rows else item["op"],
                                 "column": "" if count_rows else item["column"], "alias": alias})
        descriptions = [
            f"«{item['output']}» como {_AGGREGATES[item['op']]}" +
            (f" de «{item['column']}»" if item["op"] != "count_rows" else "") for item in fields]
        self.append("grupo", NodeType.ETL_GROUP_BY, "Agrupar y calcular",
                    f"Agrupa por {', '.join(keys)} y calcula " + ", ".join(descriptions) + ".",
                    keys=keys, aggregations=aggregations)
        return names

    def calculate(self, frame, outputs, reserved):
        import polars as pl

        names = []
        for index, item in enumerate(outputs):
            op, left = item["op"], item["column"]
            if op == "copy":
                names.append(left)
                continue
            if op not in _ARITHMETIC:
                _unsupported(f"La transformación de «{item['output']}» requiere el motor de Mimic.")
            right = _column(item["right"])
            if op == "divide" and frame.select((pl.col(right) == 0).any()).collect().item():
                _unsupported("La división de Mimic devuelve nulos ante ceros y la operación ETL difiere.")
            target = _available(item["output"], reserved)
            self.append(f"calculo_{index}", NodeType.ETL_ADD_COLUMN, f"Calcular {item['output']}"[:255],
                        f"Calcula «{item['output']}» con «{left}» {_ARITHMETIC[op]} «{right}».",
                        mode=op, name=target, left=left, right=right, right_kind="column")
            names.append(target)
        return names

    def project(self, names, outputs, reserved):
        # Copy repeated inputs before selecting, then rename simultaneously.
        # This preserves aliases, swaps and calculated fields shadowing an input.
        selected, rename = [], {}
        for index, (name, item) in enumerate(zip(names, outputs)):
            if name in selected:
                target = _available(item["output"], reserved)
                self.append(f"copia_{index}", NodeType.ETL_ADD_COLUMN, "Copiar columna",
                            f"Reutiliza «{name}» como «{item['output']}».", mode="copy", name=target, source=name)
                name = target
            selected.append(name)
            if name != item["output"]:
                rename[name] = item["output"]
        self.append("columnas" if rename else "salida", NodeType.ETL_SELECT_COLUMNS, "Seleccionar columnas",
                    "Conserva las columnas en el orden del resultado esperado.", columns=selected)
        if rename:
            self.append("salida", NodeType.ETL_RENAME_COLUMNS, "Nombres finales",
                        "Aplica los nombres del resultado esperado.", columns=rename)

    def compile(self, inputs):
        recipe = self.plan.definition["recipe"]
        if contains_xcom_reference(recipe) or contains_variable_reference(recipe):
            _unsupported("Una columna o regla se interpretaría como referencia dinámica.")
        outputs = recipe["outputs"]
        keys = [_column(k) for k in recipe.get("group_by", [])]
        targets = {_column(item["output"]) for item in outputs}
        if not targets or len(targets) != len(outputs):
            _unsupported("Revisa las columnas de salida.")
        frame = self.inputs(inputs, recipe)
        reserved = set(frame.collect_schema().names())
        if not set(keys) <= reserved or any(_column(item["column"]) not in reserved for item in outputs):
            _unsupported("La aplicación no contiene todas las columnas de la receta.")
        if keys:
            names = self.group(keys, outputs, recipe)
        else:
            names = self.calculate(frame, outputs, reserved)
        self.project(names, outputs, reserved | set(names))
        for issue in validate_graph_payload(workflow_id=-1, nodes=self.graph.nodes, edges=self.graph.edges):
            if issue.severity == "error":
                raise ValueError(issue.message)
        return self.graph


def _available(name, taken):
    """Use a temporary name when writing directly would destroy another input."""
    candidate = name
    while candidate in taken:
        candidate = "_" + candidate
    taken.add(candidate)
    return candidate


def _verify(graph, inputs, expected):
    """Replay the actual ETL configs without publishing any intermediate files.

    Native arithmetic and text filters can have different coercion or overflow
    semantics. Equality must include column order, dtypes and every duplicate.
    """
    import polars as pl
    from ..engine import etl

    frames = {"primary": inputs[0].frame.lazy()}
    if len(inputs) == 2:
        frames["lookup"] = inputs[1].frame.lazy()
    try:
        for node in graph.nodes:
            config = node.config
            kind = NodeType(node.type)
            if kind == NodeType.MIMIC:
                continue
            if kind == NodeType.ETL_JOIN:
                frames[node.node_key] = frames[config["left_node_key"]].join(
                    frames[config["right_node_key"]], left_on=config["left_on"],
                    right_on=config["right_on"], how=config["how"], suffix=config["suffix"])
                continue
            frame = frames[config["input_node_key"]]
            if kind == NodeType.ETL_FILTER_ROWS:
                frame = etl.filter_dataset_rows(pl, frame, config)
            elif kind == NodeType.ETL_DROP_DUPLICATES:
                frame = frame.unique(subset=config["subset"] or None, keep=config["keep"])
            elif kind == NodeType.ETL_ADD_COLUMN:
                frame = etl.add_dataset_column(pl, frame, config)
            elif kind == NodeType.ETL_GROUP_BY:
                frame = etl._group_by(frame, config)
            elif kind == NodeType.ETL_SELECT_COLUMNS:
                frame = etl.select_dataset_columns(frame, config)
            elif kind == NodeType.ETL_RENAME_COLUMNS:
                frame = etl.rename_dataset_columns(frame, config)
            else:
                _unsupported("Hay un paso ETL sin verificación.")
            frames[node.node_key] = frame
        actual = frames["salida"].collect(engine="streaming")
        if (actual.schema == expected.schema and actual.shape == expected.shape
                and (actual.equals(expected) or actual.sort(expected.columns).equals(expected.sort(expected.columns)))):
            return
    except (RuntimeError, TypeError, KeyError, pl.exceptions.PolarsError):
        pass
    _unsupported("Los pasos ETL no reproducen exactamente las filas y los tipos de la aplicación fijada.")


def _review(db, owner_id, plan_id):
    from .mimic import _resolve

    if type(owner_id) is not int or MIMIC_REVISION not in active_development_nodes(db, owner_id).get("mimic", ()):
        raise ValueError("Habilita la revisión de Mimic en tu consola.")
    if type(plan_id) is not int or not 0 < plan_id < 2**63:
        raise ValueError("La receta no está disponible para esta cuenta.")
    row, snapshot, inputs, expected = _resolve(db, owner_id, plan_id, None)
    if row.definition.get("application", {}).get("latest"):
        raise ValueError("Fija la publicación de aplicación para generar pasos nativos independientes.")
    graph = _Compiler(row).compile(inputs)
    _verify(graph, inputs, expected)
    snapshot.check()
    generated = db.get(MimicWorkflow, (owner_id, plan_id), populate_existing=True)
    if generated:
        name = db.scalar(select(Workflow.name).where(
            Workflow.id == generated.workflow_id, Workflow.owner_id == owner_id, Workflow.development_mode.is_(True)))
        if name is None:
            raise ValueError("El flujo privado ya no está disponible para esta cuenta.")
        fingerprint = generated.fingerprint
    else:
        name = _new_name(db, owner_id, f"Mimic · {row.name} v{row.version}")
        fingerprint = _digest({"owner": owner_id, "name": name, "plan_id": plan_id, "definition": row.definition,
                               "graph": workflow_versions.snapshot_from_payload(graph)})
    steps = [node.description for node in graph.nodes]
    if generated:
        steps.insert(0, "Estos son los pasos originales. Al abrir el flujo se conservan tus ediciones.")
    return {"name": name, "fingerprint": fingerprint, "workflow_id": generated.workflow_id if generated else None,
            "steps": steps}, graph


def preview_workflow(db, owner_id, plan_id):
    return _review(db, owner_id, plan_id)[0]


def create_workflow(db, owner_id, plan_id, fingerprint: str):
    """Commit graph, version and idempotency key together under the console's owner lock."""
    try:
        db.execute(update(User).where(User.id == owner_id).values(id=User.id))
        review, graph = _review(db, owner_id, plan_id)
        if fingerprint != review["fingerprint"]:
            raise ValueError("Cambió la propuesta. Vuelve a revisarla antes de crear el flujo.")
        workflow_id = review["workflow_id"]
        created = workflow_id is None
        if created:
            workflow = Workflow(owner_id=owner_id, name=review["name"], development_mode=True,
                                graph_revision=1, description=graph.comment)
            db.add(workflow)
            db.flush()
            workflow_id = workflow.id
            workflows.replace_graph(db, workflow, graph, commit=False)
            workflow_versions.create_workflow_version(
                db, workflow_id=workflow_id, graph_snapshot=workflow_versions.snapshot_from_payload(graph),
                saved_by=owner_id, comment=graph.comment, source="save")
            db.add(MimicWorkflow(owner_id=owner_id, plan_id=plan_id, workflow_id=workflow_id, fingerprint=fingerprint))
        db.commit()
        return {"workflow_id": workflow_id, "name": review["name"], "created": created}
    except Exception:
        db.rollback()
        raise
