"""Emit native ETL for an exact intermediate sequence, subject to the R2 equivalence check."""
from __future__ import annotations

from ..models.node import NodeType
from .mimic_chain_ops import apply_stage
from .mimic_workflow import _Compiler, _filter


class ChainCompiler(_Compiler):
    def __init__(self, plan, stages):
        super().__init__(plan)
        self.stages = stages

    def inputs(self, inputs, recipe):
        # Validate the same guarded combination as a regular R2 recipe. Only
        # immutable sources reach this compiler. Each stage below has an
        # independent ETL implementation which _verify replays on the inputs.
        super().inputs(inputs, {})
        frame = inputs[0].frame
        if any(term["op"] in ("first", "last") for term in recipe["outputs"]):
            raise ValueError("El orden de una cadena con primer o último valor debe preservarse en Mimic.")
        stages = list(self.stages)
        if recipe.get("filter"):
            stages.append({"kind":"filter", "rule":recipe["filter"]})
        if recipe.get("deduplicate"):
            stages.append({"kind":"distinct"})
        for i, step in enumerate(stages, 1):
            key, kind = f"etapa_{i}", step["kind"]
            if kind == "distinct":
                self.append(key, NodeType.ETL_DROP_DUPLICATES, "Eliminar filas idénticas",
                            "Conservar una copia de cada fila completa.", subset=[], keep="first")
            elif kind == "filter":
                rule, _ = _filter(frame.lazy(), step["rule"])
                self.append(key, NodeType.ETL_FILTER_ROWS, "Filtrar filas",
                            f"Aplicar el filtro sobre «{rule['column']}».", filters=[rule])
            elif kind == "calculate":
                if step["op"] == "divide" and (frame[step["right"]] == 0).any():
                    raise ValueError("La división por cero requiere Mimic.")
                self.append(key, NodeType.ETL_ADD_COLUMN, "Calcular columna",
                            f"Calcular «{step['output']}» con «{step['column']}» y «{step['right']}».",
                            name=step["output"], mode=step["op"], left=step["column"],
                            right=step["right"], right_kind="column")
            elif kind == "aggregate":
                measures = [{"column":"" if m["op"]=="count_rows" else m["column"], "alias":m["output"],
                             "op":"count" if m["op"]=="count_rows" else m["op"]} for m in step["measures"]]
                self.append(key, NodeType.ETL_GROUP_BY, "Agrupar filas",
                            "Agrupar por " + ", ".join(step["keys"]) + ".",
                            keys=step["keys"], aggregations=measures)
            else:
                raise ValueError("Una operación intermedia requiere el motor de Mimic.")
            frame = apply_stage(frame, step)
        return frame.lazy()
