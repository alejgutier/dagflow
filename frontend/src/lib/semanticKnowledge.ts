import { api } from "./api";
import { emptyHistory, emptyObservations, isComplete, sourceKey, type ColumnMeaning, type Dataset, type DatasetReport,
  type Proposal, type Source, type SourceRef } from "./semanticDataset";

export type EventLabel = SourceRef & {
  entity_column: string; event_at_column: string; filter_column: string | null; filter_value: string | null;
};
export type KnowledgePlan = Dataset & { events: EventLabel | null; task: "auto" | "classification" | "regression" };
export type ImpalaScope = { connection_id: number; database: string; tables: string[] };
type Route = SourceRef & {
  state: "remote" | "population" | "direct" | "bridge" | "unresolved" | "event"; chain: string[]; variables: string[];
  entity_column: string; available_at_column: string;
};
type Match = SourceRef & { column: string; reason: string; score: number; signal: string };
export type KnowledgeProposal = Proposal & {
  events: EventLabel | null; skipped_tables: number;
  graph: {
    entities: string[]; routes: Route[];
    links: (SourceRef & { entity: string; column: string; dtype: string; declared: boolean })[];
  };
  neural: { model: string; objective: string; dimensions: number; score: number; abstained: boolean; matches: Match[] };
  remote: (Source & { suggested: string[]; sql: string })[];
};
export type KnowledgeReport = DatasetReport & {
  labels: null | { positives: number; negatives: number; events: number };
  utility: {
    task: string; status: "ok" | "insufficient"; reason: string; metric: string; baseline: number | null; holdout_date: string;
    train_rows: number; test_rows: number; gap_rows: number; sampled: boolean;
    features: { output: string; gain: number | null; score: number | null; warning: string }[];
  };
};
type Summary = { name: string; id: number; version: number };
export type KnowledgeRecord = KnowledgePlan & KnowledgeReport & Summary;
export const knowledgeKey = ["semantic-knowledge"] as const;
const base = "/development-nodes/semantic/knowledge";
const compute = { timeout: 310_000 };
export const knowledgeApi = {
  example: (days: number) => api.get<{ proposal: KnowledgeProposal; plan: KnowledgePlan; report: KnowledgeReport }>(
    base + "/example", { params: { horizon_days: days } }).then(r => r.data),
  connections: () => api.get<{ id: number; name: string }[]>(base + "/connections").then(r => r.data),
  discover: (input: { question: string; impala: ImpalaScope | null }) =>
    api.post<KnowledgeProposal>(base + "/discover", input, compute).then(r => r.data),
  describe: (patch: SourceRef & { columns: Record<string, ColumnMeaning | null> }) =>
    api.patch(base + "/dictionary", patch).then(r => r.data),
  preview: (plan: KnowledgePlan) =>
    api.post<KnowledgeReport & { fingerprint: string }>(base + "/preview", plan, compute).then(r => r.data),
  pin: (input: { plan: KnowledgePlan; fingerprint: string }) =>
    api.post<KnowledgeRecord>(base + "/plans", input, compute).then(r => r.data),
  plans: () => api.get<Summary[]>(base + "/plans").then(r => r.data),
  plan: (id: number) => api.get<KnowledgeRecord>(base + "/plans/" + id).then(r => r.data),
};

export function fromProposal(proposal: KnowledgeProposal, question: string,
  prior?: KnowledgePlan & Pick<KnowledgeRecord, "lineage">): KnowledgePlan {
  if (prior && prior.question === question && prior.lineage.every(ref =>
    proposal.sources.some(s => sourceKey(ref) === sourceKey(s) && ref.workflow_id === s.workflow_id))) {
    const { name, observations, histories, horizon_days, events, task } = prior;
    return { name, observations, histories, horizon_days, events, task, question };
  }
  return { name: prior?.name ?? (proposal.objective || question).slice(0, 160), question, task: "auto",
    observations: proposal.observations ?? emptyObservations(), histories: proposal.histories,
    horizon_days: proposal.horizon_days ?? 0, events: proposal.events };
}

export function eventTypes(source?: Source) {
  return Object.keys(source?.schema ?? {}).filter(key => source?.metadata[key]?.role === "event_type");
}

export function ready(plan: KnowledgePlan, sources: Source[] = []) {
  const e = plan.events;
  if (e) {
    const types = eventTypes(sources.find(s => sourceKey(s) === sourceKey(e)));
    if (types.length && !types.includes(e.filter_column ?? "")) return false;
  }
  return isComplete(plan) && (!e || Boolean(e.execution_id && e.entity_column && e.event_at_column
    && (!e.filter_column || e.filter_value?.trim()) && sourceKey(plan.observations) !== sourceKey(e)
    && !plan.histories.some(h => sourceKey(h) === sourceKey(e))));
}

// A graph edge is a proposal. Never silently replace a manual key, formula or output.
export function addCandidate(proposal: KnowledgeProposal, draft: KnowledgePlan, match: Match): KnowledgePlan | null {
  const ref = sourceKey(match);
  const direct = proposal.graph.routes.find(r => sourceKey(r) === ref && r.state === "direct");
  if (!direct || !proposal.observations || sourceKey(proposal.observations) !== sourceKey(draft.observations)
      || proposal.observations.entity_column !== draft.observations.entity_column
      || (draft.events && sourceKey(draft.events) === ref)) return null;
  const existing = draft.histories.find(h => sourceKey(h) === ref);
  const outputs = draft.histories.flatMap(h => h.features.map(f => f.output.toLowerCase()));
  if (outputs.length >= 64 || outputs.includes(match.column.toLowerCase()) || (!existing && draft.histories.length >= 8)) return null;
  if (existing && (existing.entity_column !== direct.entity_column || existing.available_at_column !== direct.available_at_column)) return null;
  const history = existing ?? { ...emptyHistory(), execution_id: match.execution_id, node_key: match.node_key,
    entity_column: direct.entity_column, available_at_column: direct.available_at_column };
  const next = { ...history, features: [...history.features,
    { column: match.column, output: match.column, operation: "latest" as const, window_days: null }] };
  return { ...draft, histories: existing ? draft.histories.map(h => h === existing ? next : h) : [...draft.histories, next] };
}
