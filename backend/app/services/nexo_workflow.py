"""Compile a verified Nexo route into an owner-only graph or a static SQL template."""
from __future__ import annotations

import re

import polars as pl
from sqlalchemy import update

from ..crud import workflow_versions, workflows
from ..engine import etl
from ..engine.graph_validation import validate_graph_payload
from ..models.nexo import NexoWorkflow
from ..models.user import User
from ..models.workflow import Workflow
from ..schemas.workflow import EdgeIn, GraphPayload, NodeIn
from .development_nodes import NEXO_REVISION, development_graph_error
from .mimic_workflow import _input
from .semantic_workflow import _new_name
from .variable_resolver import contains_variable_reference
from .xcom import contains_xcom_reference


def _alias(index):
    return f"t{index + 1}"


def _name(index, column):
    return f"{_alias(index)}__{column}" if index else column


def _literal(columns):
    # References are resolved before ETL execution. Even column names must
    # remain inert through variable and XCom expansion and Polars selectors.
    return (not contains_variable_reference(columns) and not contains_xcom_reference(columns)
            and all(c and c.strip() == c and "*" not in c and "{{" not in c and "," not in c and "\n" not in c
                    and not c.startswith("^") and "\x00" not in c for c in columns))


def _static(frames, route, dates):
    """Conservatively admit exact static paths. Never materialize an expanding join."""
    steps = route.get("steps")
    if (not steps or route.get("identity_policy") or not route.get("safe") or not frames
            or (dates and len(dates) != len(frames))):
        return False
    left = 0
    seen = {0}
    for edge in steps:
        right = edge.get("right")
        if (type(right) is not int or not 0 < right < len(frames) or right in seen
                or edge.get("left") != left or edge.get("temporal") or edge.get("safe") is False
                or (dates and dates[right])):
            return False
        lhs, rhs = edge.get("left_on"), edge.get("right_on")
        if not lhs or not rhs or len(lhs) != len(rhs):
            return False
        for index, names in ((left, lhs), (right, rhs)):
            frame = frames[index]
            if len(set(names)) != len(names) or not set(names) <= set(frame.columns):
                return False
            for name in names:
                key = frame[name]
                if key.dtype == pl.String:
                    # Nexo rejects blank IDs. Native joins can match them.
                    if (key.str.strip_chars() == "").any():
                        return False
                elif not key.dtype.is_integer():
                    return False
        # A unique right-hand key bounds both memory and the number of rows.
        # The only coercion below (integer to decimal text) is injective.
        if frames[right].select(rhs).drop_nulls().is_duplicated().any():
            return False
        seen.add(right)
        left = right
    return route.get("target", left) == left


def native_join(frames, route, dates=None):
    """Whether a single existing Join control can use the keys unchanged."""
    steps = route.get("steps") or []
    if len(steps) != 1 or steps[0].get("right") != 1 or not _static(frames, route, dates):
        return False
    left, right = frames[:2]
    lhs, rhs = steps[0]["left_on"], steps[0]["right_on"]
    if not _literal(lhs + rhs) or any(left[a].dtype != right[b].dtype for a, b in zip(lhs, rhs)):
        return False
    try:
        # Resolve suffix collisions before offering a Join suggestion.
        left.lazy().join(right.lazy(), left_on=lhs, right_on=rhs, how="left", suffix="_right").collect_schema()
    except pl.exceptions.PolarsError:
        return False
    return True


def sql(frames, route, dates=None):
    """Read-only Impala template for the pinned inputs. Rows have no SQL order.

    Identifiers are a narrow subset, even when quoted. Never interpolate
    values, workflow titles, file paths, connection names or SQL expressions.
    """
    if not _static(frames, route, dates):
        return None
    fields, aliases = [], set()
    for index in [0, *(edge["right"] for edge in route["steps"])]:
        for column in frames[index].columns:
            output = _name(index, column)
            if (not re.fullmatch(r"[A-Za-z_][A-Za-z_0-9]{0,127}", column)
                    or len(output) > 128 or output.lower() in aliases):
                return None
            aliases.add(output.lower())
            fields.append(f"{_alias(index)}.`{column}` AS `{output}`")
    lines = ["SELECT\n  " + ",\n  ".join(fields), "FROM `t1` t1"]
    for edge in route["steps"]:
        left, right = edge["left"], edge["right"]
        conditions = []
        for a, b in zip(edge["left_on"], edge["right_on"]):
            first, second = frames[left][a].dtype, frames[right][b].dtype
            if any(t not in (pl.String, pl.Int8, pl.Int16, pl.Int32, pl.Int64) for t in (first, second)):
                return None
            lhs, rhs = f"{_alias(left)}.`{a}`", f"{_alias(right)}.`{b}`"
            # Avoid coercing '001' to 1 or comparing large integers as floats.
            if first != second:
                lhs, rhs = f"CAST({lhs} AS STRING)", f"CAST({rhs} AS STRING)"
            conditions.append(f"{lhs} = {rhs}")
        lines.append(f"LEFT JOIN `{_alias(right)}` {_alias(right)} ON " + " AND ".join(conditions))
    return "\n".join(lines)


def _free(name, columns):
    while name in columns:
        name = "_" + name
    return name


def _order_column(frame):
    return _free("_nexo_orden", frame.columns)


def ordered_base(frame):
    """Only the generated t1 role adds a temporary ordinal for streaming joins."""
    return frame.with_row_index(_order_column(frame))


class _Graph:
    def __init__(self, row):
        self.plan_id = row.id
        self.payload = GraphPayload(nodes=[], edges=[], comment=f"Nexo · ruta #{row.id} v{row.version}")

    def source(self, key, x, y):
        label = "Integración fijada" if key == "integracion" else f"Fuente fijada · {key}"
        self.payload.nodes.append(NodeIn(
            node_key=key, type="nexo", position_x=x, position_y=y, name=label,
            config={"development_revision": NEXO_REVISION, "nexo_plan_id": self.plan_id, "role": key},
        ))
        return key

    def add(self, key, kind, label, parents, x, y, **config):
        if len(parents) == 1:
            config.update(_input(parents[0]))
        else:
            config.update(_input(parents[0], "left"))
            config.update(_input(parents[1], "right"))
        self.payload.nodes.append(NodeIn(node_key=key, type=kind, config=config, name=label,
                                         position_x=x, position_y=y))
        self.payload.edges.extend(EdgeIn(source_node_key=p, target_node_key=key) for p in parents)
        return key

    def finish(self, parent, x, output):
        self.add("salida", "etl_select_columns", "Columnas de la integración", [parent], x, 80,
                 columns=output.columns)
        for issue in validate_graph_payload(workflow_id=-1, nodes=self.payload.nodes, edges=self.payload.edges):
            if issue.severity == "error":
                raise ValueError(issue.message)
        return self.payload


def _native_graph(row, frames, output):
    graph = _Graph(row)
    x = 60
    current = graph.source("t1", x, 80)
    order = _order_column(frames[0])
    reserved = set(output.columns) | {order}
    for step, edge in enumerate(row.definition["route"]["steps"], 1):
        left, right = edge["left"], edge["right"]
        key = _alias(right)
        other = graph.source(key, x, 310)
        x += 320
        rename = {name: _name(right, name) for name in frames[right].columns}
        other = graph.add(f"nombres_{key}", "etl_rename_columns", f"Identificar columnas de {key}",
                          [other], x, 310, columns=rename)
        lhs, rhs = [], []
        cast_left, cast_right = {}, {}
        for i, (a, b) in enumerate(zip(edge["left_on"], edge["right_on"]), 1):
            # Polars coalesces the right-hand key in a left join. Join on a
            # copy so the original right-hand value, type and nulls survive.
            x += 320
            left_name = _name(left, a)
            right_copy = _free(f"_nexo_der_{step}_{i}", reserved)
            other = graph.add(f"clave_{key}_{i}", "etl_add_column", f"Clave {i} de {key}",
                              [other], x, 310, mode="copy", source=rename[b], name=right_copy)
            rhs.append(right_copy)
            if frames[left][a].dtype != frames[right][b].dtype:
                # Only helper columns change type. Never cast an original ID.
                left_copy = _free(f"_nexo_izq_{step}_{i}", reserved)
                current = graph.add(f"clave_base_{step}_{i}", "etl_add_column", f"Clave {i} de la base",
                                    [current], x, 80, mode="copy", source=left_name, name=left_copy)
                reserved.add(left_copy)
                cast_left[left_copy] = cast_right[right_copy] = "string"
                left_name = left_copy
            lhs.append(left_name)
        if cast_left:
            x += 320
            current = graph.add(f"texto_base_{step}", "etl_cast_types", "Claves de la base en texto",
                                [current], x, 80, types=cast_left, strict=True)
            other = graph.add(f"texto_{key}", "etl_cast_types", f"Claves de {key} en texto",
                              [other], x, 310, types=cast_right, strict=True)
        x += 320
        current = graph.add(f"cruce_{step}", "etl_join", f"Cruzar {_alias(left)} con {key}",
                            [current, other], x, 80, how="left", left_on=lhs, right_on=rhs, suffix="_right")
        x += 320
    current = graph.add("orden", "etl_sort_rows", "Restaurar orden de la base", [current],
                        x, 80, columns=[order], descending=False)
    return graph.finish(current, x + 320, output)


def _equivalent(graph, frames, expected):
    """Execute only locally compiled operations, in memory, in the same order as ETL."""
    live = {}
    for node in graph.nodes:
        cfg = node.config
        kind = node.type
        if kind == "nexo":
            index = int(cfg["role"][1:]) - 1
            live[node.node_key] = ordered_base(frames[0]) if index == 0 else frames[index]
            continue
        if kind == "etl_join":
            left = live.pop(cfg["left_node_key"])
            right = live.pop(cfg["right_node_key"])
            plan = left.lazy().join(right.lazy(), left_on=cfg["left_on"], right_on=cfg["right_on"],
                                    how=cfg["how"], suffix=cfg["suffix"])
        else:
            source = live.pop(cfg["input_node_key"]).lazy()
            if kind == "etl_rename_columns":
                plan = etl.rename_dataset_columns(source, cfg)
            elif kind == "etl_add_column":
                plan = etl.add_dataset_column(pl, source, cfg)
            elif kind == "etl_cast_types":
                plan = etl._cast_types(pl, source, cfg)
            elif kind == "etl_sort_rows":
                plan = source.sort(cfg["columns"], descending=cfg["descending"])
            elif kind == "etl_select_columns":
                plan = etl.select_dataset_columns(source, cfg)
            else:
                return False
        live[node.node_key] = plan.collect(engine="streaming")
    actual = live["salida"]
    return actual.schema == expected.schema and actual.equals(expected)


def _graph(row, frames, output):
    if not _literal(output.columns):
        raise ValueError("Hay nombres de columnas que el editor ETL no puede representar literalmente.")
    spec = row.definition
    if not spec["route"].get("safe"):
        raise ValueError("Revisa la ruta antes de generar la integración.")
    if (not spec.get("repair") and "output_columns" not in spec and _static(frames, spec["route"], spec.get("dates"))
            and all(_literal(f.columns) for f in frames)):
        try:
            native = _native_graph(row, frames, output)
            if _equivalent(native, frames, output):
                return native
        except (RuntimeError, ValueError, TypeError, KeyError, pl.exceptions.PolarsError):
            # A native operation can be unrepresentable even when the
            # reviewed route is valid. Fall back to Nexo's frozen operator.
            pass
    graph = _Graph(row)
    return graph.finish(graph.source("integracion", 60, 80), 380, output)


def existing(db, row):
    from .nexo import access

    access(db, row.owner_id)
    link = db.get(NexoWorkflow, (row.owner_id, row.id), populate_existing=True)
    if link:
        flow = db.get(Workflow, link.workflow_id, populate_existing=True)
        if (flow and flow.owner_id == row.owner_id and flow.development_mode
                and not development_graph_error(db, flow, flow.nodes)):
            return {"workflow_id": flow.id, "name": flow.name, "created": False}
    return None


def create(db, row, fingerprint):
    """One generated graph per immutable plan, without overwriting later edits."""
    from .nexo import access, frozen

    owner = row.owner_id
    try:
        db.execute(update(User).where(User.id == owner).values(id=User.id))
        access(db, owner)
        if fingerprint != row.definition["fingerprint"]:
            raise ValueError("Vuelve a revisar la versión fijada en Nexo.")
        link = db.get(NexoWorkflow, (owner, row.id), populate_existing=True)
        if link:
            info = existing(db, row)
            if info is None or link.fingerprint != fingerprint:
                raise ValueError("El flujo privado ya no está disponible para esta versión.")
            db.commit()
            return info
        snapshot, frames, output = frozen(db, owner, row)
        graph = _graph(row, frames, output)
        name = _new_name(db, owner, f"Nexo · {row.name} v{row.version}")
        flow = Workflow(owner_id=owner, name=name, development_mode=True, graph_revision=1,
                        description=graph.comment)
        db.add(flow)
        db.flush()
        workflows.replace_graph(db, flow, graph, commit=False)
        workflow_versions.create_workflow_version(db, workflow_id=flow.id, saved_by=owner,
            graph_snapshot=workflow_versions.snapshot_from_payload(graph), comment=graph.comment, source="save")
        roles = [n.node_key for n in graph.nodes if n.type == "nexo"]
        db.add(NexoWorkflow(owner_id=owner, plan_id=row.id, workflow_id=flow.id, roles=roles, fingerprint=fingerprint))
        snapshot.check()
        db.commit()
        return {"workflow_id": flow.id, "name": flow.name, "created": True}
    except Exception:
        db.rollback()
        raise
