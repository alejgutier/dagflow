import { api } from "./api";
import type { DemoPair, Discovery, MimicRef, MimicSource, Report } from "./mimic";

export type Pair = { inputs: MimicRef[]; expected: MimicRef };
export type Application = { inputs: MimicRef[]; latest: boolean };
type Training = { examples: Pair[]; instruction: string; use_memory: boolean; deep_search?: boolean };
type Validation = Training & { replaces?: string; fingerprint: string; candidate_id: string; holdout: Pair; application: Application };
export type StageTrace = { title: string; rows: number; columns: number }[];
export type SearchResult = Omit<Discovery, "candidates" | "witness"> & {
  witness: (NonNullable<Discovery["witness"]> & {verified?: boolean; kind?: string;
    distinguished_pairs?: number; total_pairs?: number}) | null;
  candidates: { id: string; steps: string[]; preferred: boolean; transfer?: {approvals: number; corrections: number}; trace?: StageTrace }[];
  notes: string[]; recognized: string[];
  deep?: { explored: number; pruned: number; limit: number; depth?: number; depth_limit?: number;
    extensions?: number; stop_reason?: "exact" | "stalled" | "budget" | "depth" | "exhausted" };
};
type Strategy = { id: string; name: string; ms: number; bytes: number; steps: number; recommended: boolean;
  trials?: number; peak_bytes?: number; cells?: number };
export type Review = Report & { strategies: Strategy[]; notes: string[] };
type Summary = { id: number; name: string; version: number };
export type Recipe = Summary & { steps: string[]; examples: Pair[]; holdout: Pair; application: Application;
  report: Review; strategy: string; deep_search?: boolean; scale_supported?: boolean; trace?: StageTrace };
type Demo = { instruction: string; examples: DemoPair[]; holdout: DemoPair; discovery: SearchResult; reports: Review[] };
export type ScaleReport = { input_rows: number; output_rows: number; batches: number; max_batch_bytes: number;
  matched: number; missing: number; extra: number; exact: boolean; ms: number };

export function scaleMetricsJson(data: ScaleReport) {
  const num = (v: number) => Number.isFinite(v) ? v : null;
  return JSON.stringify({input_rows:num(data.input_rows), output_rows:num(data.output_rows),
    batches:num(data.batches), max_batch_bytes:num(data.max_batch_bytes),
    matched:num(data.matched), missing:num(data.missing), extra:num(data.extra),
    exact:Number(data.exact === true), ms:num(data.ms)}, null, 2);
}

type Counters = { cases: number; exact: number; abstained: number; wrong: number; errors: number };
export type Benchmark = Counters & {
  solved: number; ms: number; groups: (Counters & {name: string; guided: boolean; control: boolean})[];
};
export type AuditReport = {
  cases: number; exact: number; wrong: number; errors: number; ms: number;
  results: {index: number; exact: boolean; matched: number; missing: number; extra: number; error: boolean; ms: number}[];
};

// The download is an explicit allowlist. Never export sources, filenames,
// recipes, raw error details or unrecognized fields from future responses.
export function auditMetricsJson(report: AuditReport) {
  const numeric = (value: number) => Number.isFinite(value) ? value : null;
  const results = report.results.map(row => ({
    index: numeric(row.index), exact: Number(row.exact === true), matched: numeric(row.matched), missing: numeric(row.missing),
    extra: numeric(row.extra), error: Number(row.error === true), ms: numeric(row.ms),
  }));
  return JSON.stringify({cases: numeric(report.cases), exact: numeric(report.exact), wrong: numeric(report.wrong),
    errors: numeric(report.errors), ms: numeric(report.ms), results}, null, 2);
}

const onlyRef = ({execution_id, node_key}: MimicRef) => ({execution_id, node_key});

// Older R2 servers reject unknown fields. Keep the original wire format
// unless the user explicitly requests a chain search.
function searchBody<T extends Training>({deep_search, ...data}: T) {
  return deep_search === true ? {...data, deep_search: true} : data;
}

export const mimicV2Key = ["mimic-v2"] as const;
const base = "/development-nodes/mimic/v2";
const compute = { timeout: 310_000 };
export const mimicV2 = {
  sources: () => api.get<MimicSource[]>(base + "/sources").then(r => r.data),
  upload: (files: File[]) => {
    const form = new FormData();
    for (const file of files) form.append("files", file);
    return api.post<MimicSource[]>(base + "/files", form, {
      ...compute, headers: {"Content-Type": "multipart/form-data"},
    }).then(r => r.data);
  },
  remove: (key: string) => api.delete(base + "/files/" + encodeURIComponent(key)).then(() => undefined),
  example: () => api.get<Demo>(base + "/example", compute).then(r => r.data),
  deepExample: () => api.get<Demo>(base + "/example/deep", compute).then(r => r.data),
  benchmark: () => api.post<Benchmark>(base + "/benchmark", {}, compute).then(r => r.data),
  memory: () => api.get<{count: number}>(base + "/memory").then(r => r.data),
  forget: () => api.delete(base + "/memory").then(() => undefined),
  learn: ({examples, instruction, use_memory, deep_search}: Training) =>
    api.post<SearchResult>(base + "/learn", searchBody({examples, instruction, use_memory, deep_search}), compute).then(r => r.data),
  validate: (payload: Validation) => api.post<Review>(base + "/validate", searchBody(payload), compute).then(r => r.data),
  pin: (payload: Validation & { name: string; validation_fingerprint: string; strategy: string }) =>
    api.post<Recipe>(base + "/plans", searchBody(payload), compute).then(r => r.data),
  plans: () => api.get<Summary[]>(base + "/plans").then(r => r.data),
  plan: (id: number) => api.get<Recipe>(base + "/plans/" + id).then(r => r.data),
  largeSources: () => api.get<MimicSource[]>(base + "/scale/sources", compute).then(r => r.data),
  scale: (id: number, input: MimicRef, expected: MimicRef) =>
    api.post<ScaleReport>(base + "/plans/" + id + "/scale",
      {inputs: [onlyRef(input)], expected: onlyRef(expected)}, compute).then(r => r.data),
  audit: (id: number, cases: Pair[]) => api.post<AuditReport>(base + "/plans/" + id + "/audit", {
    cases: cases.map(item => ({inputs: item.inputs.map(onlyRef), expected: onlyRef(item.expected)})),
  }, compute).then(r => r.data),
  workflow: (id: number) => api.get<{name: string; steps: string[]; fingerprint: string; workflow_id: number | null}>(
    base + "/plans/" + id + "/workflow", compute).then(r => r.data),
  generate: (id: number, fingerprint: string) => api.post<{workflow_id: number; name: string; created: boolean}>(
    base + "/plans/" + id + "/workflow", { fingerprint }, compute).then(r => r.data),
};

// A file uses execution zero and an opaque key. Empty placeholders also use
// zero but never have a key. Neither is a valid publication in revision one.
export const keyOf = (ref: MimicRef) => ref.node_key ? ref.execution_id + ":" + ref.node_key : "";
export const emptyRef = (): MimicRef => ({execution_id: 0, node_key: ""});
export const newPair = (count = 1): Pair => ({inputs: Array.from({length: count}, emptyRef), expected: emptyRef()});
export const canUseLatest = (inputs: MimicRef[]) => inputs.length > 0 && inputs.every(s => s.execution_id > 0);

// Stable suffixes distinguish e.g. two monthly exports called ventas.csv.
// Keep the server data intact and submit only execution_id and node_key.
export function distinguishFiles(sources: MimicSource[]) {
  const filenames = new Map<string, string[]>();
  for (const item of sources) {
    if (item.execution_id) continue;
    const tokens = filenames.get(item.node) ?? [];
    tokens.push(item.node_key);
    filenames.set(item.node, tokens);
  }
  return sources.map(item => {
    const tokens = filenames.get(item.node);
    if (item.execution_id || !tokens || tokens.length < 2) return item;
    const token = item.node_key;
    let size = 6;
    while (size < token.length && tokens.some(t => t !== token && t.endsWith(token.slice(-size)))) size++;
    return {...item, node: item.node + " · " + token.slice(-size)};
  });
}

export function readyPairs(examples: Pair[], available: Set<string>, holdout?: Pair, application?: Application) {
  const count = examples[0]?.inputs.length;
  if (!count || count > 4 || examples.length > 4) return false;
  const pairs = holdout ? [...examples, holdout] : examples;
  const outputs = new Set(pairs.map(p => keyOf(p.expected)));
  if (outputs.size !== pairs.length || [...outputs].some(key => !key || !available.has(key))) return false;
  const valid = (refs: MimicRef[]) => {
    const keys = refs.map(keyOf);
    return keys.length === count && new Set(keys).size === count &&
      keys.every(key => !!key && available.has(key) && !outputs.has(key));
  };
  if (!pairs.every(pair => valid(pair.inputs))) return false;
  if (!holdout && !application) return true;
  return !!holdout && !!application && valid(application.inputs) && (!application.latest || canUseLatest(application.inputs));
}

export function validBatch(files: Pick<File, "name" | "size">[]) {
  return files.length > 0 && files.length <= 5 &&
    files.every(f => /\.(csv|xlsx)$/i.test(f.name) && f.size > 0 && f.size <= 16 * 1024 * 1024);
}
