import { api } from "./api";

export type SourceRef = { execution_id: number; node_key: string };
export type ColumnRole = "" | "entity" | "cutoff" | "target" | "observed_through" | "available_at" | "feature" | "exclude" | "event_at" | "event_type";
export type ColumnMeaning = { role: ColumnRole; description: string; aliases: string[]; entity: string };
export type Source = SourceRef & {
  workflow_id: number; workflow: string; node: string; schema: Record<string, string>; metadata: Record<string, ColumnMeaning>;
};
export type Feature = {
  column: string; output: string; operation: "latest" | "mean" | "sum" | "min" | "max" | "count"; window_days: number | null;
};
export type History = SourceRef & { entity_column: string; available_at_column: string; features: Feature[] };
export type Observations = SourceRef & {
  entity_column: string; cutoff_column: string; target_column: string; observed_through_column: string;
};
export type Dataset = { name: string; question: string; horizon_days: number; observations: Observations; histories: History[] };
type PlanSummary = { id: number; name: string; version: number };
export type Proposal = {
  objective: string; entity: string; horizon_days: number | null; questions: string[]; missing: string[];
  observations: Observations | null; histories: History[]; sources: Source[]; truncated: boolean; skipped_previews: number;
  recommendations: (SourceRef & { column: string; reason: string; kind: "requested" | "related" | "derived" | "excluded" })[];
  similar: (PlanSummary & { question: string })[];
};
export type DatasetReport = {
  validation: {
    rows: number; matched: number; target_distinct: number;
    sources: (SourceRef & { rows: number; matched: number })[];
    features: { output: string; non_null: number; nulls: number; distinct: number; warnings: string[] }[];
    temporal: { holdout_date: string; train_rows: number; test_rows: number; gap_rows: number; train_targets: number; test_targets: number };
  };
  lineage: (SourceRef & { workflow_id: number; workflow: string; sha256: string; metadata: Record<string, ColumnMeaning> })[];
};
export type DatasetPlan = Dataset & PlanSummary & DatasetReport;
export type ExampleDataset = {
  question: string; missing: string[]; excluded: string[]; matched: number;
  rows: { cliente: number; corte: string; cancela: number; uso_mensual: number | null; antiguedad: number | null;
    [key: `saldo_mean_${number}d`]: number | null }[];
  events: { cliente: number; disponible: string; saldo: number }[];
};
export const datasetKey = ["semantic-dataset-plans"] as const;
const base = "/development-nodes/semantic/datasets";
const compute = { timeout: 310_000 };

export const datasetApi = {
  example: (days: number) => api.get<ExampleDataset>(base + "/example", { params: { window_days: days } }).then(r => r.data),
  discover: (question: string) => api.post<Proposal>(base + "/discover", { question }, compute).then(r => r.data),
  describe: (patch: SourceRef & { columns: Record<string, ColumnMeaning | null> }) =>
    api.patch(base + "/dictionary", patch).then(r => r.data),
  validate: (plan: Dataset) =>
    api.post<DatasetReport & { fingerprint: string }>(base + "/preview", plan, compute).then(r => r.data),
  pin: (payload: { plan: Dataset; fingerprint: string }) =>
    api.post<DatasetPlan>(base + "/plans", payload, compute).then(r => r.data),
  plans: () => api.get<PlanSummary[]>(base + "/plans").then(r => r.data),
  plan: (id: number) => api.get<DatasetPlan>(base + "/plans/" + id).then(r => r.data),
};

export const sourceKey = (s: SourceRef) => s.execution_id ? s.execution_id + ":" + s.node_key : "";
export const sourceRef = (s?: SourceRef): SourceRef => ({ execution_id: s?.execution_id ?? 0, node_key: s?.node_key ?? "" });
export const sourceName = (s: Source) => s.workflow + " / " + s.node + " (#" + s.execution_id + ")";
export const emptyObservations = (source?: Source): Observations => ({
  ...sourceRef(source), entity_column: "", cutoff_column: "", target_column: "", observed_through_column: "",
});
export const emptyHistory = (source?: Source): History => ({
  ...sourceRef(source), entity_column: "", available_at_column: "", features: [],
});
export function isComplete(plan: Dataset) {
  const daysValid = (n: number) => Number.isInteger(n) && n >= 1 && n <= 3650;
  return !!plan.name.trim() && !!plan.question.trim() && daysValid(plan.horizon_days)
    && Object.values(plan.observations).every(Boolean)
    && plan.histories.length > 0 && plan.histories.every(h => h.execution_id && h.entity_column && h.available_at_column
      && h.features.length > 0 && h.features.every(f => f.column && f.output.trim() && (f.operation === "latest" || daysValid(f.window_days ?? 0))));
}
