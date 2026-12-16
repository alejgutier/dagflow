import { api } from "./api";
import { sourceKey, type History, type SourceRef } from "./semanticDataset";
import { type ImpalaScope, type KnowledgePlan, type KnowledgeProposal, type KnowledgeReport, type KnowledgeRecord } from "./semanticKnowledge";

export type Computation = { output: string; left: string; right: string; operation: "ratio" | "mean" | "relative_change" | "difference" };
export type Recipe = { title: string; formula: string; reason: string; histories: History[]; derived: Computation[] };
export type Study = KnowledgePlan & { objective: string; entity: string; catalog_version: number; derived: Computation[] };
type Signal = { concept: string; metric: string; origin: string; studies: number; positive: number; median_importance: number;
  match: (SourceRef & { column: string }) | null };
export type StudyProposal = KnowledgeProposal & {
  catalog_version: number; unbound: string[]; domain_matches: { name: string; score: number }[];
  engineering: { suggestions: Recipe[]; missing: string[]; sql: { database: string; table: string; sql: string; reason: string }[] };
  memory: { local: number; imported: number; signals: Signal[] };
};
type TeamReport = { objective: string; entity: string; horizon_days: number; metric: string; features: {concept: string; importance: number; folds: number}[] };
export type Experiment = {
  metric: string; status: string; reason: string; valid_folds: number; sampled: boolean; warnings: string[];
  cost: { fits: number; permutations: number; peak_matrix_bytes: number };
  folds: { holdout_date: string; train_rows: number; test_rows: number; gap_rows: number; score: number | null;
    gain: number | null; reason: string; baseline: number | null }[];
  combinations: { name: "all" | "compact" | "single"; outputs: string[]; score: number; gain: number; stability: number | null;
    deterioration: number | null }[];
  features: { output: string; warning: string; importance: number | null; folds: number }[];
  redundancy: { left: string; right: string; correlation: number }[];
};
export type StudyReport = KnowledgeReport & { experiment: Experiment; derived_stats: {
  output: string; formula: string; non_null: number; nulls: number; warnings: string[];
}[]; contribution?: TeamReport | null };
type StudyRecord = KnowledgeRecord & Study & StudyReport;
type Monitor = {
  id: number; scope: ImpalaScope; enabled: boolean; interval_minutes: number; last_check: string | null; next_check: string | null;
  status: "pending" | "running" | "ok" | "partial" | "error" | "paused" | "unavailable"; table_count: number;
  column_count: number; change_count: number; changed_at: string | null; changes: {
    kind: "added" | "removed" | "changed"; table: string; column: string; before: string | null; after: string | null; opportunity: string;
  }[];
};
const base = "/development-nodes/semantic/enterprise";
export const studyKey = ["semantic-enterprise"] as const;
const compute = { timeout: 310_000 };
export const studyApi = (base: string) => ({
  example: (days: number) => api.get<{ proposal: StudyProposal; plan: Study; report: StudyReport }>(
    base + "/example", { params: { horizon_days: days } }).then(r => r.data),
  connections: () => api.get<{ id: number; name: string }[]>(base + "/connections").then(r => r.data),
  discover: (input: { question: string; impala: ImpalaScope | null }) =>
    api.post<StudyProposal>(base + "/discover", input, compute).then(r => r.data),
  describe: (patch: unknown) => api.patch(base + "/dictionary", patch).then(r => r.data),
  preview: (plan: KnowledgePlan) => api.post<StudyReport & { fingerprint: string }>(base + "/preview", plan, compute).then(r => r.data),
  pin: (input: { plan: KnowledgePlan; fingerprint: string }) => api.post<StudyRecord>(base + "/plans", input, compute).then(r => r.data),
  plans: () => api.get<{ id: number; name: string; version: number }[]>(base + "/plans").then(r => r.data),
  plan: (id: number) => api.get<StudyRecord>(base + "/plans/" + id).then(r => r.data),
});
export const enterpriseApi = {
  ...studyApi(base),
  catalog: () => api.get<{version: number; entries: unknown[]}>(base + "/catalog").then(r => r.data),
  inspect: (text: string) => api.post<{version: number; total: number; previous: number; bound: number; unresolved: string[];
    sample: {concept: string; column: string; source: string; workflow_id: number; bound: boolean}[];
    fingerprint: string}>(base + "/catalog/preview", {text}).then(r => r.data),
  activate: (payload: {text: string; fingerprint: string}) =>
    api.put<{ version: number; total: number }>(base + "/catalog", payload).then(r => r.data),
  contributions: () => api.get<(TeamReport & {digest: string})[]>(base + "/memory").then(r => r.data),
  contribute: (text: string) => api.post(base + "/memory", JSON.parse(text)).then(r => r.data),
  forget: (digest: string) => api.delete(base + "/memory/" + digest).then(r => r.data),
  monitors: () => api.get<Monitor[]>(base + "/monitors").then(r => r.data),
  subscribe: (payload: {scope: ImpalaScope; interval_minutes: number}) => api.post(base + "/monitors", payload).then(r => r.data),
  monitor: ({ id, action }: {id: number; action: "pause" | "resume" | "check" | "delete"}) => {
    const path = base + "/monitors/" + id;
    if (action === "delete") return api.delete(path);
    if (action === "check") return api.post(path + "/refresh", {}, compute);
    return api.patch(path, { enabled: action === "resume" });
  },
};

const key = (name: string) => name.normalize("NFKC").trim().toLowerCase();
export function studyValid(plan: Study) {
  const outputs = new Set(plan.histories.flatMap(h => h.features.map(f => f.output)));
  const used = new Set([...outputs].map(key));
  if (!plan.entity.trim() || !plan.objective.trim() || plan.derived.length > 32) return false;
  for (const item of plan.derived) {
    if (!key(item.output) || used.has(key(item.output)) || item.left === item.right ||
      !outputs.has(item.left) || !outputs.has(item.right)) return false;
    used.add(key(item.output));
  }
  return used.size <= 64;
}

export function withRecipe(draft: Study, proposal: StudyProposal, recipe: Recipe): Study | null {
  if (!proposal.observations || sourceKey(proposal.observations) !== sourceKey(draft.observations)
      || draft.observations.entity_column !== proposal.observations.entity_column) return null;
  const histories = draft.histories.map(h => ({ ...h, features: [...h.features] }));
  let changed = false;
  for (const next of recipe.histories) {
    if (draft.events && sourceKey(next) === sourceKey(draft.events)) return null;
    const history = histories.find(h => sourceKey(h) === sourceKey(next));
    if (!history) {
      histories.push({ ...next, features: [...next.features] });
      changed = true;
      continue;
    }
    if (history.entity_column !== next.entity_column || history.available_at_column !== next.available_at_column) return null;
    for (const item of next.features) {
      const present = history.features.find(f => key(f.output) === key(item.output));
      if (!present) { history.features.push(item); changed = true; }
      else if (present.column !== item.column || present.operation !== item.operation ||
        present.window_days !== item.window_days || present.output !== item.output) return null;
    }
  }
  const result = { ...draft, histories, derived: [...draft.derived, ...recipe.derived] };
  const names = histories.flatMap(h => h.features.map(f => key(f.output)));
  if (new Set(names).size !== names.length || histories.length > 8 || (!changed && !recipe.derived.length)) return null;
  return studyValid(result) ? result : null;
}
