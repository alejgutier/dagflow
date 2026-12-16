import { api } from "./api";
import type { TeachingPair } from "./mimicTeaching";

export type MimicRef = { execution_id: number; node_key: string };
export type MimicSource = MimicRef & { workflow_id: number; workflow: string; node: string; schema: Record<string, string>; rows: number };
export type MimicPair = { primary: MimicRef; lookup: MimicRef | null; expected: MimicRef };
export type MimicInput = { primary: MimicRef; lookup: MimicRef | null; latest: boolean };
export type Discovery = {
  fingerprint: string; candidates: { id: string; steps: string[] }[]; truncated: boolean; rows: number;
  witness: { question: string; answers: string[] } | null;
};
export type Report = {
  fingerprint: string; matched: number; missing: number; extra: number; exact: boolean; columns: string[]; rows: number;
};
type Validation = { examples: MimicPair[] | TeachingPair[]; fingerprint: string; candidate_id: string;
  holdout: MimicPair | TeachingPair; application: MimicInput };
type Summary = { id: number; name: string; version: number };
export type MimicPlan = Summary & { steps: string[]; application: MimicInput; report: Report; examples: MimicPair[];
  holdout: MimicPair | null; taught?: boolean };
export type DemoRows = Record<string, string | number | boolean | null>[];
export type DemoPair = { primary: DemoRows; expected: DemoRows; lookup: DemoRows | null };
type Demo = { discovery: Discovery; reports: Report[]; examples: DemoPair[]; holdout: DemoPair };
type WorkflowPreview = { name: string; steps: string[]; fingerprint: string; workflow_id: number | null };

const base = "/development-nodes/mimic";
const compute = { timeout: 310_000 };
export const mimicKey = ["mimic"] as const;
export const mimicApi = {
  sources: () => api.get<MimicSource[]>(base + "/sources").then(r => r.data),
  example: () => api.get<Demo>(base + "/example", compute).then(r => r.data),
  learn: (examples: MimicPair[] | TeachingPair[]) => api.post<Discovery>(base + "/learn", { examples }, compute).then(r => r.data),
  validate: (payload: Validation) => api.post<Report>(base + "/validate", payload, compute).then(r => r.data),
  pin: (payload: Validation & { name: string; validation_fingerprint: string }) =>
    api.post<MimicPlan>(base + "/plans", payload, compute).then(r => r.data),
  plans: () => api.get<Summary[]>(base + "/plans").then(r => r.data),
  plan: (id: number) => api.get<MimicPlan>(base + "/plans/" + id).then(r => r.data),
  workflow: (id: number) => api.get<WorkflowPreview>(base + "/plans/" + id + "/workflow", compute).then(r => r.data),
  generate: (id: number, fingerprint: string) => api.post<{ workflow_id: number; name: string; created: boolean }>(
    base + "/plans/" + id + "/workflow", { fingerprint }, compute).then(r => r.data),
};

export const emptyPair = (): MimicPair => ({primary: {execution_id: 0, node_key: ""}, expected: {execution_id: 0, node_key: ""}, lookup: null});
export const refKey = (ref?: MimicRef | null) => ref?.execution_id ? ref.execution_id + ":" + ref.node_key : "";
export const refOf = (source?: MimicSource): MimicRef => source
  ? { execution_id: source.execution_id, node_key: source.node_key } : { execution_id: 0, node_key: "" };

// When teaching from publications only their references are sent. The
// held-out pair and future inputs stay separate from the learning request.
export function completePairs(pairs: MimicPair[], lookup: boolean, available: Set<string>): boolean {
  if (!pairs.length) return false;
  const unique = new Set<string>();
  for (const pair of pairs) {
    for (const source of [pair.primary, pair.expected]) {
      const key = refKey(source);
      if (!available.has(key) || unique.has(key)) return false;
      unique.add(key);
    }
  }
  return pairs.every(pair => lookup
    ? available.has(refKey(pair.lookup)) && !unique.has(refKey(pair.lookup))
    : !pair.lookup);
}

export function readyToValidate(
  examples: MimicPair[], holdout: MimicPair, input: MimicInput, lookup: boolean, available: Set<string>,
): boolean {
  const pairs = [...examples, holdout];
  if (!completePairs(pairs, lookup, available)) return false;
  const allowed = (key: string) => available.has(key) && !pairs.some(pair => refKey(pair.expected) === key);
  return allowed(refKey(input.primary)) && (lookup
    ? allowed(refKey(input.lookup)) && refKey(input.primary) !== refKey(input.lookup)
    : !input.lookup);
}
