import { api } from "./api";
import type { MimicRef, MimicSource } from "./mimic";
import type { NodeType } from "./types";

export type Source = MimicSource;
export type Ref = MimicRef;
export const hosts = ["nexo", "semantic", "mimic", "paradox", "etl_join", "query_lz", "python_script",
  "etl_group_by", "etl_data_quality_profile"] as const satisfies readonly NodeType[];
export type Host = typeof hosts[number];
export type RequestScope = {workflow_id: number; context: Host; revision?: number};
export type Tables = {sources: Ref[]; dates: (string | null)[]; keys: string[][]};
export type Explore = RequestScope & Tables & {intent?:string};
export type Bridge = Tables & {labels:string[]; links:{left_on:string[];right_on:string[]}[]};
export type Bridges = {paths:Bridge[]; notes:string[]};
export type GraphNode = {id:string; label:string; workflow:string; source:Ref};
export type GraphPath = {
  id:string; nodes:string[]; decision:"confirmed"|"rejected"; updated_at:string;
  coverage:number; links:Bridge["links"]; dates:Tables["dates"]; schema_changed:boolean;
  identity?:boolean; impacts:{id:number; name:string; indirect?:boolean}[]; plans:number; repair?:string|null;
  history?:{coverage:number; matched:number; decision:string; updated_at:string}[];
};
export type Graph = {nodes:GraphNode[]; paths:GraphPath[]; notes:string[]};
export type Repair = {
  id:string; kind:string; title:string; description:string; warnings:string[]; table:number;
  before_rows:number; after_rows:number; matched:number; coverage:number;
  columns:string[]; lost_columns:string[]; result_column?:string|null;
};
export type Repairs = {options:Repair[]; notes:string[]};
export type Edge = {
  left: number; right: number; left_on: string[]; right_on: string[]; cardinality: string;
  coverage: number; matched: number; expanded: number; score: number; safe: boolean;
  temporal: boolean; potential?: boolean; reason: string | null; joined_rows: number;
  left_nulls: number; right_nulls: number; left_duplicates: number; right_duplicates: number;
};
export type Decision = "confirmed" | "rejected" | "clear";
export type Route = {
  id: string; target: number; steps: Edge[]; matched: number; coverage: number; score: number;
  semantic?: {status:"aligned"|"conflict"|"uncertain"; score:number; evidence:string[]; blocked:boolean};
  safe: boolean; reasons: string[]; memory: Exclude<Decision, "clear"> | null; advice: string[];
};
export type Report = {fingerprint: string; edges: Edge[]; routes: Route[]; notes: string[]};
type Demo = Omit<Tables,"sources"> & {sources: Source[]; report: Report};
type Summary = {id: number; name: string; version: number};
type Generated = {workflow_id: number; name: string; created: boolean};
export const comparisonKinds = ["name","email","phone","document","date","address","exact"] as const;
export type Comparison = {left:string; right:string; kind:typeof comparisonKinds[number]};
export type Identity = {
  comparisons:Comparison[]; output_columns:string[]; threshold:number; margin:number; prior:number;
};
export type IdentityRequest = RequestScope & Pick<Tables,"sources"|"dates"> &
  {intent?:string; identity:Identity; connected_node_key?:string};
export const resolutionStates = ["matched","ambiguous","conflict","insufficient","unmatched","overflow"] as const;
export const signalLevels = ["exact","similar","different","missing","conflict"] as const;
export type Resolution = {
  model:string; rows:number; matched:number; coverage:number; compared:number; notes:string[];
  weights_log2?:Partial<Record<Comparison["kind"], Partial<Record<typeof signalLevels[number],number>>>>;
  counts: Record<typeof resolutionStates[number],number>;
  fields: ({index:number} & Record<typeof signalLevels[number],number>)[];
  examples: {
    row:number; state:typeof resolutionStates[number]; probability:number|null; runner_up:number|null; separation?:number|null; reason:string;
    signals:{index:number; level:typeof signalLevels[number]; weight:number}[];
  }[];
};
export type Review = {fingerprint: string; route: Route; columns: string[]; rows: number;
  advice: string[]; sql: string | null; native_join: boolean; repair?:Repair|null;
  identity?:Identity|null; resolution?:Resolution|null; output_columns?:string[]};
export type IdentityReview = Review & {identity:Identity; resolution:Resolution};
type IdentityDemo = Pick<IdentityRequest,"dates"|"identity"> & {sources:Source[]; review:IdentityReview};
export type Plan = Omit<Review,"native_join"> & Tables & Summary &
  {workflow?: Generated | null; intent?:string|null; connected_node_key?:string};
export type Check = {status:"same"|"changed"|"blocked"; reasons:string[]; previous_coverage:number;
  current_coverage:number|null; previous_rows:number; current_rows:number|null; sources:Ref[]};
export type GraphCheck = Pick<Check,"status"|"reasons"|"previous_coverage"|"current_coverage">;
export type Selection = Explore & {fingerprint: string; route_id: string};

type Candidate = Selection & {repair_id?:string; output_columns?:string[]; connected_node_key?:string};

export const nexoKey = ["nexo"] as const;
export const ref = ({execution_id, node_key}: Ref): Ref => ({execution_id, node_key});
export const sourceKey = (value: Ref) => value.node_key ? value.execution_id + ":" + value.node_key : "";
export const emptyRef = (): Ref => ({execution_id: 0, node_key: ""});

// Never send row samples, server paths, host configuration or a client-supplied join plan.
const scope = ({workflow_id,context,revision}: RequestScope) => ({
  workflow_id, context, ...(revision !== undefined && {revision}),
});
const input = ({sources, dates, keys, intent, ...rest}: Explore) => ({
  ...scope(rest), sources:sources.map(ref), dates, keys, ...(intent?.trim() && {intent:intent.trim()}),
});
const selection = (choice: Selection) => ({...input(choice), fingerprint:choice.fingerprint, route_id:choice.route_id});
const candidate = (choice: Candidate) => ({
  ...selection(choice), ...(choice.repair_id && {repair_id:choice.repair_id}),
  ...(choice.output_columns && {output_columns:choice.output_columns}),
  ...(choice.connected_node_key && {connected_node_key:choice.connected_node_key}),
});
const identityInput = ({sources, dates, intent, identity, connected_node_key, ...rest}: IdentityRequest) => {
  const {comparisons,output_columns,threshold,margin,prior} = identity;
  return {
    ...scope(rest), sources:sources.map(ref), dates, ...(intent?.trim() && {intent:intent.trim()}),
    ...(connected_node_key && {connected_node_key}),
    identity:{comparisons:comparisons.map(({left,right,kind}) => ({left,right,kind})),output_columns,threshold,margin,prior},
  };
};
const base = "/development-nodes/nexo";
const compute = {timeout:310_000};
export const nexo = {
  sources: () => api.get<Source[]>(base+"/sources").then(r => r.data),
  example: () => api.get<Demo>(base+"/example", compute).then(r => r.data),
  identityExample: () => api.get<IdentityDemo>(base+"/identity/example",compute).then(r => r.data),
  identityReview: (request:IdentityRequest) =>
    api.post<IdentityReview>(base+"/identity/review",identityInput(request),compute).then(r => r.data),
  identityPin: (request:IdentityRequest & {review_fingerprint:string;name:string}) =>
    api.post<Plan>(base+"/identity/plans",{...identityInput(request),name:request.name.trim(),
      review_fingerprint:request.review_fingerprint},compute).then(r => r.data),
  graph: (request:RequestScope) => api.post<Graph>(base+"/graph",scope(request),compute).then(r => r.data),
  graphCheck: (request:RequestScope & {path_id:string}) =>
    api.post<GraphCheck>(base+"/graph/check",{...scope(request),path_id:request.path_id},compute).then(r => r.data),
  bridges: (request: Explore) => api.post<Bridges>(base+"/bridges",input(request),compute).then(r => r.data),
  discover: (request: Explore) => api.post<Report>(base+"/discover",input(request),compute).then(r => r.data),
  repairs: (choice: Selection) => api.post<Repairs>(base+"/repairs",selection(choice),compute).then(r => r.data),
  review: (choice: Candidate) => api.post<Review>(base+"/review",candidate(choice),compute).then(r => r.data),
  feedback: (choice: Selection & {decision: Decision}) =>
    api.post<Report>(base+"/feedback",{...selection(choice),decision:choice.decision},compute).then(r => r.data),
  pin: (choice: Candidate & {review_fingerprint: string; name: string}) =>
    api.post<Plan>(base+"/plans",{...candidate(choice),review_fingerprint:choice.review_fingerprint,name:choice.name.trim()},compute).then(r => r.data),
  plans: () => api.get<Summary[]>(base+"/plans").then(r => r.data),
  plan: (id: number) => api.get<Plan>(base+"/plans/"+id).then(r => r.data),
  check: (id: number) => api.post<Check>(base+"/plans/"+id+"/check",undefined,compute).then(r => r.data),
  workflow: ({id, fingerprint}: Plan) =>
    api.post<Generated>(base+"/plans/"+id+"/workflow",{fingerprint},compute).then(r => r.data),
};

export function tables(sources: Ref[], dates: (string | null)[] = []): Tables {
  const refs = sources.map(ref);
  while (refs.length < 2) refs.push(emptyRef());
  return {sources: refs, dates: refs.map((_, i) => dates[i] || null), keys: refs.map(() => [])};
}

export function validationError(draft: Tables, items: Source[], tr: (es:string,en:string) => string) {
  const {sources, dates, keys} = draft;
  if (sources.length < 2 || sources.length > 10 || sources.length !== dates.length || sources.length !== keys.length)
    return tr("Usa entre dos y diez fuentes.", "Choose between two and ten sources.");
  const ids = sources.map(sourceKey);
  if (ids.some(k => !k)) return tr("Elige una publicación por fuente.", "Choose one publication per source.");
  if (new Set(ids).size !== ids.length) return tr("Selecciona fuentes distintas.", "Choose distinct sources.");
  for (const [i, key] of ids.entries()) {
    const item = items.find(source => sourceKey(source) === key);
    if (!item) return tr(`La fuente ${i+1} ya no está disponible. Elige otra.`,`Source ${i+1} is unavailable. Pick another one.`);
    const date = dates[i], fields = keys[i];
    if ((date && !Object.hasOwn(item.schema, date)) || fields.some(k => k === date || !Object.hasOwn(item.schema, k)) ||
        fields.length > 3 || new Set(fields).size !== fields.length)
      return tr(`Revisa las llaves y la fecha de la fuente ${i+1}.`,`Check keys and date for source ${i+1}.`);
  }
  if (dates.slice(1).some(Boolean) && !dates[0]) return tr("Selecciona la fecha de corte de la base.", "Choose the base cutoff date.");
  return "";
}
