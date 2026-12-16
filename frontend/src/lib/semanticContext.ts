import { api } from "./api";
import { getStoredUser } from "./auth";
import { sourceKey, type Feature, type SourceRef } from "./semanticDataset";
import { studyApi, studyValid, type Study, type StudyProposal } from "./semanticEnterprise";
import { addCandidate, type ImpalaScope } from "./semanticKnowledge";

const base = "/development-nodes/semantic/context";
const compute = { timeout: 310_000 };
export const contextKey = ["semantic-context"] as const;
export const accountKey = () => [...contextKey, String(getStoredUser()?.id ?? "desktop")] as const;
type Decision = "useful" | "discard" | "clear";
type Match = StudyProposal["neural"]["matches"][number];
type Learned = SourceRef & Omit<Feature, "output"> & { concept: string; score: number; reason: string };
export type ContextProposal = StudyProposal & {
  understanding: { objective: string; entity: string; horizon_days: number | null; windows: number[];
    exclusions: string[]; ambiguous: boolean; questions: string[]; model: string; truncated: boolean;
    objectives: { name: string; score: number; reason: string }[]; matches: Match[] };
  learning: { studies: number; decisions: number; truncated: boolean; ranking: Learned[] };
};
type WorkflowDraft = {
  variant: "full" | "compact"; name: string; reason: string; compact_available: boolean; fingerprint: string;
  nodes: { node_key: string; name: string; description: string }[]; kept: string[]; removed: string[]; workflow_id: number | null;
};
type Term = { concept: string; origin: string; column: string; source: string; workflow_id: number | null;
  bound: boolean; related: string[]; description: string; objectives: string[]; role: string };
type Mapping = { text: string; mapping: Record<string, string> };
type Validation = {
  summary: { cases: number; passed: number; k: number; synthetic: boolean; sources: number; skipped_previews: number;
    truncated: boolean; catalog_version: number; hits: number; expected: number; returned: number;
    precision: number | null; recall: number | null; objective_accuracy: number | null;
    abstention_accuracy: number | null; abstention_cases: number; forbidden_hits: number; p50_ms: number; p95_ms: number;
    timed_pairs: number; median_minutes_saved: number | null };
  results: { case: number; passed: boolean; abstained: boolean; matched_context: boolean; missing: string[];
    unexpected: string[]; forbidden: string[]; elapsed_ms: number }[];
};
export const contextApi = {
  ...studyApi(base),
  discover: (input: {question: string; impala: ImpalaScope | null; objective?: string}) =>
    api.post<ContextProposal>(base + "/discover", input, compute).then(r => r.data),
  catalog: () => api.get<{version: number; entries: Omit<Term, "bound">[]}>(base + "/catalog").then(r => r.data),
  columns: (text: string) => api.post<{ headers: string[]; rows: number; mapping: Mapping["mapping"] }>(
    base + "/catalog/columns", { text }).then(r => r.data),
  inspect: (input: Mapping) => api.post<{ version: number; bound: number; total: number; previous: number; sample: Term[];
    unresolved: string[]; truncated: boolean; fingerprint: string; relations: number; missing_count: number;
    missing_relations: string[] }>(base + "/catalog/preview", input).then(r => r.data),
  activate: (input: Mapping & {fingerprint: string}) =>
    api.put<{version: number; total: number}>(base + "/catalog", input).then(r => r.data),
  validate: (text: string | null) => text === null
    ? api.get<Validation>(base + "/validation/example", compute).then(r => r.data)
    : api.post<Validation>(base + "/validation", JSON.parse(text), compute).then(r => r.data),
  feedback: (id: number) => api.get<Record<string, Decision>>(base + "/plans/" + id + "/feedback").then(r => r.data),
  decide: (data: {plan_id: number; output: string; decision: Decision}) => api.put(base + "/feedback", data),
  workflow: (id: number, variant: WorkflowDraft["variant"]) =>
    api.get<WorkflowDraft>(base + "/plans/" + id + "/workflow", {params: {variant}}).then(r => r.data),
  generate: (id: number, {variant, fingerprint}: WorkflowDraft) =>
    api.post<{workflow_id: number; name: string; created: boolean}>(base + "/plans/" + id + "/workflow",
      {variant, fingerprint}).then(r => r.data),
};

// Keep the original source column and aggregation, and let the graph validate
// the history key and availability timestamp before changing the draft.
export function addContextFeature(proposal: ContextProposal, plan: Study, item: Match | Learned): Study | null {
  const operation = "operation" in item ? item.operation : "latest";
  const days = "window_days" in item ? item.window_days : null;
  const output = operation === "latest" ? item.column : item.column + "_" + operation + "_" + days + "d";
  if (output.length > 255 || plan.histories.some(h => sourceKey(h) === sourceKey(item)
      && h.features.some(f => f.column === item.column && f.operation === operation && f.window_days === days))) return null;
  const next = addCandidate(proposal, plan, { ...item, signal: "signal" in item ? item.signal : item.concept, column: output });
  if (!next) return null;
  const histories = next.histories.map(h => sourceKey(h) !== sourceKey(item) ? h : { ...h, features: h.features.map(f =>
    f.output !== output ? f : { ...f, column: item.column, operation, window_days: days }) });
  const study = { ...plan, histories };
  return studyValid(study) ? study : null;
}
