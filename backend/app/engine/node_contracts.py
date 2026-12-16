"""Node capability contracts.

This module is intentionally small and declarative. It gives backend code a
single place to ask what a node consumes, produces, which runtime it owns, and
what must be cleaned when the node or workflow disappears.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

from ..models.node import NodeType, coerce_node_type

DatasetIO = Literal["none", "single", "multiple"]
RuntimeScope = Literal["process", "global", "node", "external", "none"]
PreviewKind = Literal["none", "table", "terminal", "report"]
LogKind = Literal["none", "execution", "terminal"]
ValidationKind = Literal["none", "graph", "runtime"]
CleanupTarget = Literal["managed_cache", "model_scoring_runtime"]


@dataclass(frozen=True)
class NodeContract:
    node_type: NodeType
    input_datasets: DatasetIO = "none"
    output_dataset: bool = False
    preview: PreviewKind = "none"
    logs: LogKind = "execution"
    validation: ValidationKind = "graph"
    runtime_scope: RuntimeScope = "process"
    cleanup_targets: frozenset[CleanupTarget] = field(default_factory=frozenset)
    hides_runtime_details: bool = True


def _contract(
    node_type: NodeType,
    *,
    input_datasets: DatasetIO = "none",
    output_dataset: bool = False,
    preview: PreviewKind = "none",
    logs: LogKind | None = None,
    validation: ValidationKind = "graph",
    runtime_scope: RuntimeScope = "process",
    cleanup_targets: set[CleanupTarget] | None = None,
    hides_runtime_details: bool = True,
) -> NodeContract:
    targets = set(cleanup_targets or set())
    if output_dataset:
        targets.add("managed_cache")
    effective_logs = logs if logs is not None else ("terminal" if preview == "terminal" else "execution")
    return NodeContract(
        node_type=node_type,
        input_datasets=input_datasets,
        output_dataset=output_dataset,
        preview=preview,
        logs=effective_logs,
        validation=validation,
        runtime_scope=runtime_scope,
        cleanup_targets=frozenset(targets),
        hides_runtime_details=hides_runtime_details,
    )


DATASET_READERS = {
    NodeType.ETL_READ_CSV,
    NodeType.ETL_READ_EXCEL,
    NodeType.ETL_READ_PARQUET,
}
SINGLE_DATASET_TRANSFORMS = {
    NodeType.ETL_SELECT_COLUMNS,
    NodeType.ETL_RENAME_COLUMNS,
    NodeType.ETL_FILTER_ROWS,
    NodeType.ETL_SORT_ROWS,
    NodeType.ETL_CAST_TYPES,
    NodeType.ETL_ADD_COLUMN,
    NodeType.ETL_DROP_DUPLICATES,
    NodeType.ETL_GROUP_BY,
    NodeType.ETL_DATA_QUALITY_PROFILE,
    NodeType.ETL_MISSING_VALUES,
    NodeType.ETL_DUPLICATE_ANALYSIS,
    NodeType.ETL_PSI,
    NodeType.ETL_MODEL_BACKTESTING,
    NodeType.ETL_MODEL_SCORING,
    NodeType.ETL_WRITE_CSV,
    NodeType.ETL_WRITE_EXCEL,
    NodeType.ETL_WRITE_PARQUET,
    NodeType.ETL_TABLE_PREVIEW,
}
MULTI_DATASET_TRANSFORMS = {
    NodeType.ETL_JOIN,
    NodeType.ETL_UNION,
    NodeType.ETL_DATASET_COMPARISON,
}
REPORT_NODES = {
    NodeType.ETL_DATA_QUALITY_PROFILE,
    NodeType.ETL_MISSING_VALUES,
    NodeType.ETL_DUPLICATE_ANALYSIS,
    NodeType.ETL_PSI,
    NodeType.ETL_DATASET_COMPARISON,
    NodeType.ETL_MODEL_BACKTESTING,
}


NODE_CONTRACTS: dict[NodeType, NodeContract] = {
    NodeType.PYTHON_PROJECT: _contract(NodeType.PYTHON_PROJECT, preview="terminal", runtime_scope="external"),
    NodeType.PYTHON_SCRIPT: _contract(
        NodeType.PYTHON_SCRIPT,
        input_datasets="single",
        output_dataset=True,
        preview="terminal",
    ),
    NodeType.SHELL_COMMAND: _contract(NodeType.SHELL_COMMAND, preview="terminal", runtime_scope="external"),
    NodeType.WAIT: _contract(NodeType.WAIT),
    NodeType.HTTP_REQUEST: _contract(NodeType.HTTP_REQUEST, runtime_scope="external"),
    NodeType.SEND_EMAIL: _contract(NodeType.SEND_EMAIL, runtime_scope="external"),
    NodeType.SUB_WORKFLOW: _contract(NodeType.SUB_WORKFLOW, runtime_scope="external"),
    NodeType.EMAIL_TRIGGER: _contract(NodeType.EMAIL_TRIGGER, logs="none", validation="graph"),
    NodeType.ATLAS_GENERATOR_YAML: _contract(NodeType.ATLAS_GENERATOR_YAML, preview="terminal", runtime_scope="external"),
    NodeType.BRANCH: _contract(NodeType.BRANCH),
    NodeType.SENSOR: _contract(NodeType.SENSOR, preview="table", runtime_scope="external"),
    NodeType.SENSOR_CONTROL: _contract(NodeType.SENSOR_CONTROL, runtime_scope="external"),
    NodeType.FLOW_CONTROL: _contract(NodeType.FLOW_CONTROL),
    NodeType.HUMAN_APPROVAL: _contract(NodeType.HUMAN_APPROVAL, runtime_scope="external"),
    NodeType.TABLE_INGESTION_STATS: _contract(
        NodeType.TABLE_INGESTION_STATS,
        output_dataset=True,
        preview="table",
        runtime_scope="external",
    ),
    NodeType.DATA_QUALITY_LZ: _contract(NodeType.DATA_QUALITY_LZ, output_dataset=True, preview="report", runtime_scope="external"),
    NodeType.SUPER_NODE: _contract(NodeType.SUPER_NODE),
    NodeType.LOOP_START: _contract(NodeType.LOOP_START),
    NodeType.LOOP_END: _contract(NodeType.LOOP_END),
    **{
        node_type: _contract(node_type, output_dataset=True, preview="table")
        for node_type in DATASET_READERS
    },
    **{
        node_type: _contract(
            node_type,
            input_datasets="single",
            output_dataset=True,
            preview="report" if node_type in REPORT_NODES else "table",
        )
        for node_type in SINGLE_DATASET_TRANSFORMS
    },
    **{
        node_type: _contract(
            node_type,
            input_datasets="multiple",
            output_dataset=True,
            preview="report" if node_type in REPORT_NODES else "table",
        )
        for node_type in MULTI_DATASET_TRANSFORMS
    },
    NodeType.ETL_MODEL_SCORING: _contract(
        NodeType.ETL_MODEL_SCORING,
        input_datasets="single",
        output_dataset=True,
        preview="table",
        validation="runtime",
        runtime_scope="node",
        cleanup_targets={"model_scoring_runtime"},
    ),
    NodeType.SPARKY: _contract(
        NodeType.SPARKY,
        input_datasets="single",
        preview="terminal",
        runtime_scope="global",
    ),
    NodeType.QUERY_LZ: _contract(NodeType.QUERY_LZ, output_dataset=True, preview="table"),
    # Reads explicitly pinned sources outside the graph, like a dataset reader.
    NodeType.NEXO: _contract(NodeType.NEXO, output_dataset=True, preview="table"),
    NodeType.PARADOX: _contract(NodeType.PARADOX, output_dataset=True, preview="table"),
    NodeType.MIMIC: _contract(NodeType.MIMIC, output_dataset=True, preview="table"),
    NodeType.SEMANTIC: _contract(NodeType.SEMANTIC, output_dataset=True, preview="table"),
    NodeType.HARBOR: _contract(NodeType.HARBOR, preview="terminal", runtime_scope="external"),
    NodeType.RUN_CDP_JOB: _contract(NodeType.RUN_CDP_JOB, preview="terminal", runtime_scope="external"),
}


def node_contract(node_type: object) -> NodeContract | None:
    coerced = coerce_node_type(node_type)
    if isinstance(coerced, NodeType):
        return NODE_CONTRACTS.get(coerced)
    return None


def node_contract_manifest() -> dict[str, dict[str, object]]:
    """Return the stable, JSON-serializable contract surface for diagnostics."""
    return {
        node_type.value: {
            "input_datasets": contract.input_datasets,
            "output_dataset": contract.output_dataset,
            "preview": contract.preview,
            "logs": contract.logs,
            "validation": contract.validation,
            "runtime_scope": contract.runtime_scope,
            "cleanup_targets": sorted(contract.cleanup_targets),
            "hides_runtime_details": contract.hides_runtime_details,
        }
        for node_type, contract in sorted(NODE_CONTRACTS.items(), key=lambda item: item[0].value)
    }


def node_cleanup_targets(node_type: object) -> frozenset[CleanupTarget]:
    contract = node_contract(node_type)
    return contract.cleanup_targets if contract else frozenset()


def node_logs_kind(node_type: object) -> LogKind:
    contract = node_contract(node_type)
    return contract.logs if contract else "none"


def node_validation_kind(node_type: object) -> ValidationKind:
    contract = node_contract(node_type)
    return contract.validation if contract else "none"


def node_has_terminal_preview(node_type: object) -> bool:
    contract = node_contract(node_type)
    return bool(contract and (contract.preview == "terminal" or contract.logs == "terminal"))


def node_owns_model_scoring_runtime(node_type: object) -> bool:
    return "model_scoring_runtime" in node_cleanup_targets(node_type)
