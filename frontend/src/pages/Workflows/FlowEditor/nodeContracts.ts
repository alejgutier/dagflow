import type { NodeType } from "../../../lib/types";

export type DatasetIO = "none" | "single" | "multiple";
export type RuntimeScope = "process" | "global" | "node" | "external" | "none";
export type PreviewKind = "none" | "table" | "terminal" | "report";
export type LogKind = "none" | "execution" | "terminal";
export type ValidationKind = "none" | "graph" | "runtime";
export type CleanupTarget = "managed_cache" | "model_scoring_runtime";

export interface NodeContract {
  inputDatasets: DatasetIO;
  outputDataset: boolean;
  preview: PreviewKind;
  logs: LogKind;
  validation: ValidationKind;
  runtimeScope: RuntimeScope;
  cleanupTargets: readonly CleanupTarget[];
  hidesRuntimeDetails: boolean;
}

function contract({
  inputDatasets = "none",
  outputDataset = false,
  preview = "none",
  logs,
  validation = "graph",
  runtimeScope = "process",
  cleanupTargets = [],
  hidesRuntimeDetails = true,
}: Partial<NodeContract> = {}): NodeContract {
  const targets = new Set<CleanupTarget>(cleanupTargets);
  if (outputDataset) targets.add("managed_cache");
  return {
    inputDatasets,
    outputDataset,
    preview,
    logs: logs ?? (preview === "terminal" ? "terminal" : "execution"),
    validation,
    runtimeScope,
    cleanupTargets: [...targets],
    hidesRuntimeDetails,
  };
}

export const ETL_DATA_SOURCE_NODE_TYPES = new Set<NodeType>([
  "etl_read_csv",
  "etl_read_excel",
  "etl_read_parquet",
]);

const SINGLE_DATASET_TRANSFORMS: readonly NodeType[] = [
  "etl_select_columns",
  "etl_rename_columns",
  "etl_filter_rows",
  "etl_sort_rows",
  "etl_cast_types",
  "etl_add_column",
  "etl_drop_duplicates",
  "etl_group_by",
  "etl_data_quality_profile",
  "etl_missing_values",
  "etl_duplicate_analysis",
  "etl_psi",
  "etl_model_backtesting",
  "etl_model_scoring",
  "etl_write_csv",
  "etl_write_excel",
  "etl_write_parquet",
  "etl_table_preview",
];

const MULTI_DATASET_TRANSFORMS: readonly NodeType[] = [
  "etl_join",
  "etl_union",
  "etl_dataset_comparison",
];

const REPORT_NODES = new Set<NodeType>([
  "etl_data_quality_profile",
  "etl_missing_values",
  "etl_duplicate_analysis",
  "etl_psi",
  "etl_dataset_comparison",
  "etl_model_backtesting",
]);

export const NODE_CONTRACTS: Partial<Record<NodeType, NodeContract>> = {
  semantic: contract({ outputDataset: true, preview: "table" }),
  nexo: contract({ outputDataset: true, preview: "table" }),
  paradox: contract({ outputDataset: true, preview: "table" }),
  mimic: contract({ outputDataset: true, preview: "table" }),
  python_project: contract({ preview: "terminal", runtimeScope: "external" }),
  python_script: contract({ inputDatasets: "single", outputDataset: true, preview: "terminal" }),
  shell_command: contract({ preview: "terminal", runtimeScope: "external" }),
  wait: contract(),
  http_request: contract({ runtimeScope: "external" }),
  send_email: contract({ runtimeScope: "external" }),
  sub_workflow: contract({ runtimeScope: "external" }),
  email_trigger: contract({ logs: "none", validation: "graph" }),
  atlas_generator_yaml: contract({ preview: "terminal", runtimeScope: "external" }),
  branch: contract(),
  sensor: contract({ preview: "table", runtimeScope: "external" }),
  sensor_control: contract({ runtimeScope: "external" }),
  flow_control: contract(),
  human_approval: contract({ runtimeScope: "external" }),
  table_ingestion_stats: contract({ outputDataset: true, preview: "table", runtimeScope: "external" }),
  data_quality_lz: contract({ outputDataset: true, preview: "report", runtimeScope: "external" }),
  super_node: contract(),
  loop_start: contract(),
  loop_end: contract(),
  ...Object.fromEntries(
    [...ETL_DATA_SOURCE_NODE_TYPES].map((nodeType) => [
      nodeType,
      contract({ outputDataset: true, preview: "table" }),
    ]),
  ),
  ...Object.fromEntries(
    SINGLE_DATASET_TRANSFORMS.map((nodeType) => [
      nodeType,
      contract({
        inputDatasets: "single",
        outputDataset: true,
        preview: REPORT_NODES.has(nodeType) ? "report" : "table",
      }),
    ]),
  ),
  ...Object.fromEntries(
    MULTI_DATASET_TRANSFORMS.map((nodeType) => [
      nodeType,
      contract({
        inputDatasets: "multiple",
        outputDataset: true,
        preview: REPORT_NODES.has(nodeType) ? "report" : "table",
      }),
    ]),
  ),
  etl_model_scoring: contract({
    inputDatasets: "single",
    outputDataset: true,
    preview: "table",
    validation: "runtime",
    runtimeScope: "node",
    cleanupTargets: ["model_scoring_runtime"],
  }),
  sparky: contract({
    inputDatasets: "single",
    preview: "terminal",
    runtimeScope: "global",
  }),
  query_lz: contract({ outputDataset: true, preview: "table" }),
  harbor: contract({ preview: "terminal", runtimeScope: "external" }),
  run_cdp_job: contract({ preview: "terminal", runtimeScope: "external" }),
};

export function nodeContract(type?: NodeType | null): NodeContract | null {
  if (!type) return null;
  return NODE_CONTRACTS[type] ?? null;
}

export function nodeContractManifest(): Record<string, NodeContract> {
  return Object.fromEntries(
    Object.entries(NODE_CONTRACTS).sort(([left], [right]) => left.localeCompare(right)),
  ) as Record<string, NodeContract>;
}

export function isEtlNodeType(type?: NodeType | null): boolean {
  return Boolean(type?.startsWith("etl_"));
}

export function nodeProducesDataset(type?: NodeType | null): boolean {
  return nodeContract(type)?.outputDataset === true;
}

export function nodeAcceptsDatasetInput(type?: NodeType | null): boolean {
  return (nodeContract(type)?.inputDatasets ?? "none") !== "none";
}

export function nodePreviewKind(type?: NodeType | null): PreviewKind {
  return nodeContract(type)?.preview ?? "none";
}

export function nodeLogsKind(type?: NodeType | null): LogKind {
  return nodeContract(type)?.logs ?? "none";
}

export function nodeValidationKind(type?: NodeType | null): ValidationKind {
  return nodeContract(type)?.validation ?? "none";
}

export function nodeHasTerminalPreview(type?: NodeType | null): boolean {
  const contract = nodeContract(type);
  return Boolean(contract && (contract.preview === "terminal" || contract.logs === "terminal"));
}

export function nodeRuntimeScope(type?: NodeType | null): RuntimeScope {
  return nodeContract(type)?.runtimeScope ?? "process";
}

export function nodeCleanupTargets(type?: NodeType | null): readonly CleanupTarget[] {
  return nodeContract(type)?.cleanupTargets ?? [];
}
