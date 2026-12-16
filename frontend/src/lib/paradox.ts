import { api } from "./api";
import { bogotaDayKey } from "./bogotaTime";
import type { MimicRef, MimicSource } from "./mimic";

export type Publication = MimicSource & { table?: string; cutoff?: string; cutoff_column?: string | null; producer?: string };
export type SourceRef = MimicRef;
export type Imputation = "keep" | "median" | "zero" | "drop";
export type Variant = { id: string; days: number; impute: Imputation; lag: number;
  exclude?: {column: string; value: string} | null };
export type ScenarioConfig = {
  date: string; available: string | null; value: string; target: string | null;
  cutoff: string; periods: number; scenarios: Variant[]; auto: boolean;
  min_rows: number; max_null_pct: number; min_auc: number | null; max_bytes: number | null;
};
export type Experiment = { source: SourceRef; config: ScenarioConfig; instruction: string };
export type Selection = Experiment & { fingerprint: string; selected: string };
type Metrics = { rows: number; null_pct: number; auc: number | null; bytes: number };
export type Scenario = Metrics & {
  variant: Variant; stability: number; ms: number; feasible: boolean; pareto: boolean;
  delta?: {rows: number; null_pct:number; auc:number | null; bytes:number};
  observed_rows?:number; auc_rows?:number;
  coverage?: {
    original_pairs:number; common_pairs:number; removed_pairs:number; added_pairs:number;
    common_auc:number | null; composition_only:boolean;
  } | null;
  reasons: string[]; history: (Metrics & {cutoff: string})[];
};
export type Stress = {
  kind: string; unit: string; first_failure: number | null; previous_pass: number | null;
  reasons: string[]; probes: (Metrics & {level: number; passed: boolean})[]; note: string;
};
export type Report = {
  fingerprint: string; scenarios: Scenario[]; recommended: string | null; cutoffs: string[];
  quality?: {input_rows:number; future_rows:number; late_rows:number};
  notes: string[]; stress: Stress[]; stress_variant: string;
};
type Summary = { id: number; name: string; version: number };
export type Plan = Experiment & Summary & { report: Report; selected: string; workflow?: Workflow | null;
  publication?: {table:string; cutoff:string; producer:string} };
type Example = { config: ScenarioConfig; report: Report };
type Impact = { fingerprint:string; supported:number; skipped:number;
  nodes:{name:string; original_rows:number | null; selected_rows:number | null; changed:boolean | null; reason:string | null}[] };
type Workflow = { workflow_id: number; created: boolean; name: string };
export type Regression = { passed: boolean; same_source: boolean; selected: string; reasons: string[]; report: Report };

const base = "/development-nodes/paradox";
const compute = { timeout: 310_000 };
export const paradoxKey = ["paradox"] as const;

// Use the account-scoped publication reference only. Names, paths and
// historical output data are never an input to a simulation or approval.
const ref = ({execution_id, node_key}: SourceRef) => ({execution_id, node_key});
export const sourceKey = (source: SourceRef) => source.node_key ? source.execution_id + ":" + source.node_key : "";
const experiment = ({source, config, instruction}: Experiment) => ({source:ref(source), config, instruction:instruction.trim()});
const selection = (choice: Selection) => ({
  ...experiment(choice), fingerprint:choice.fingerprint, selected:choice.selected,
});
export const paradox = {
  sources: () => api.get<Publication[]>(base + "/sources").then(r => r.data),
  example: () => api.get<Example>(base + "/example", compute).then(r => r.data),
  compare: (draft: Experiment) => api.post<Report>(base + "/compare", experiment(draft), compute).then(r => r.data),
  stress: (choice: Selection) => api.post<Stress[]>(base + "/stress", selection(choice), compute).then(r => r.data),
  pin: (choice: Selection & {name: string}) =>
    api.post<Plan>(base + "/plans", {...selection(choice), name:choice.name.trim()}, compute).then(r => r.data),
  plans: () => api.get<Summary[]>(base + "/plans").then(r => r.data),
  plan: (id: number) => api.get<Plan>(base + "/plans/" + id).then(r => r.data),
  impact: (id: number) => api.get<Impact>(base + "/plans/" + id + "/impact", compute).then(r => r.data),
  workflow: (id: number, fingerprint: string, impactFingerprint?: string) =>
    api.post<Workflow>(base + "/plans/" + id + "/workflow",
      impactFingerprint ? {fingerprint, impact_fingerprint:impactFingerprint} : {fingerprint}, compute).then(r => r.data),
  regression: (id: number, source: SourceRef, cutoff: string) =>
    api.post<Regression>(base + "/plans/" + id + "/regression", {source:ref(source), cutoff}, compute).then(r => r.data),
};

export function newExperiment(now = new Date()): Experiment {
  return {source:{execution_id:0, node_key:""}, instruction:"", config:{
    date:"", available:null, value:"", target:null, cutoff:bogotaDayKey(now), periods:1,
    scenarios:[{id:"original", days:0, impute:"keep", lag:0}], auto:true,
    min_rows:1, max_null_pct:100, min_auc:null, max_bytes:null,
  }};
}

export function suggestScenarioFields(schema: Publication["schema"]): Pick<ScenarioConfig,"date"|"available"|"value"> {
  const normalize = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const entries = Object.entries(schema);
  const availableNames = new Set(["disponible", "fechadisponible", "fechadisponibilidad", "availableat", "availabledate"]);
  const dateNames = new Set(["fecha", "fechaevento", "fechadelevento", "eventdate", "eventat", "occurredat"]);
  const valueNames = new Set(["score", "puntaje", "puntuacion", "valor", "value", "prediction", "prediccion"]);
  const single = (values: string[]) => values.length === 1 ? values[0] : "";
  const dates = entries.filter(([, type]) => /^(date|datetime|string|str|utf8)\b/i.test(type));
  const namedDate = dates.filter(([name]) => dateNames.has(normalize(name)));
  const numeric = entries.filter(([, type]) => /^(u?int\d+|float\d+|decimal)\b/i.test(type));
  return {
    date: single(namedDate.map(([name]) => name)) ||
      (!namedDate.length ? single(dates.filter(([name, type]) =>
        /^(date|datetime)\b/i.test(type) && !availableNames.has(normalize(name))).map(([name]) => name)) : ""),
    available: single(dates.filter(([name]) => availableNames.has(normalize(name))).map(([name]) => name)) || null,
    value: single(numeric.filter(([name]) => valueNames.has(normalize(name))).map(([name]) => name)),
  };
}

export function addScenario(items: Variant[]): Variant[] {
  if (items.length >= 6) return items;
  let index = 1;
  while (items.some(v => v.id === "var_" + index)) index++;
  const days = [30,60,90,120,180].find(n => !items.some(v => v.days === n && v.lag === 0 && v.impute === "keep"));
  return [...items, {id:"var_" + index, days:days ?? 30, impute:"keep", lag:0}];
}

export function canSelect(row: Scenario) {
  return row.feasible && row.rows > 0;
}


export function validationError(draft: Experiment, sources: Publication[], tr: (es:string,en:string) => string) {
  const {source, config:c} = draft;
  const item = sources.find(s => sourceKey(s) === sourceKey(source));
  if (!item) return tr("Selecciona una publicación disponible.", "Choose an available publication.");
  const fields = [c.date, c.available, c.value, c.target].filter((f): f is string => f !== null);
  if (fields.some(f => !Object.hasOwn(item.schema, f))) return tr("Selecciona fecha y valor.", "Choose date and value columns.");
  if (new Set(fields).size !== fields.length) return tr("Usa columnas distintas para cada campo.", "Choose different columns for each field.");
  if (!c.cutoff || c.cutoff < '1900-01-01' || c.cutoff > '2200-12-31' || !Number.isInteger(c.periods) || c.periods < 1 || c.periods > 6) {
    return tr("Elige de 1 a 6 cortes y una fecha entre 1900 y 2200.", "Choose 1 to 6 cutoffs and a date between 1900 and 2200.");
  }
  const original = c.scenarios[0];
  if (!original || c.scenarios.length > 6 || original.id !== "original" || original.days || original.lag || original.impute !== "keep" || original.exclude) {
    return tr("Incluye el original y hasta cinco alternativas.", "Include the original and up to five alternatives.");
  }
  if (c.scenarios.some(s => !/^[a-zA-Z0-9_-]{1,32}$/.test(s.id) || /^(auto_|idea_)/i.test(s.id)) ||
      new Set(c.scenarios.map(v => v.id.toLowerCase())).size !== c.scenarios.length) {
    return tr("Usa nombres únicos de hasta 32 letras sin tildes, dígitos o guiones. Los prefijos auto_ e idea_ están reservados.",
      "Use unique IDs of up to 32 ASCII letters, digits, underscores or hyphens. Prefixes auto_ and idea_ are reserved.");
  }
  const within = (value:number, min:number, max:number) => Number.isInteger(value) && value >= min && value <= max;
  if (c.scenarios.some(s => !within(s.days, 0, 3650) || !within(s.lag, 0, 365))) {
    return tr("Ventanas de 0 a 3650 días y retrasos de 0 a 365 días, en números enteros.",
      "Use integer windows of 0 to 3650 days and delays of 0 to 365 days.");
  }
  if (new Set(c.scenarios.map(s => JSON.stringify([s.days,s.lag,s.impute,s.exclude?.column,s.exclude?.value]))).size !== c.scenarios.length) {
    return tr("Hay escenarios repetidos. Cambia la ventana, los nulos o el retraso.", "Duplicate scenarios. Change the window, null handling or delay.");
  }
  if (!within(c.min_rows,1,100000) || !Number.isFinite(c.max_null_pct) || c.max_null_pct < 0 || c.max_null_pct > 100 ||
      (c.max_bytes !== null && !within(c.max_bytes, 1, 2147483647)) ||
      (c.min_auc !== null && (!c.target || !Number.isFinite(c.min_auc) || c.min_auc < 0 || c.min_auc > 1))) {
    return tr("Revisa los límites de filas, nulos, AUC y bytes.", "Check rows, null rate, AUC and size limits.");
  }
  return "";
}
