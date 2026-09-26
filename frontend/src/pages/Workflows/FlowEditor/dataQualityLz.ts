import { isQualityRange, qualityRangePreview } from "./qualityPeriodRange";

// Keep saved loop-column choices readable when an older English quality cache
// is replaced by the Spanish dataframe schema used by Results and CSV.
export const QUALITY_DATASET_COLUMN_LABELS: Record<string, string> = {
  table: "Tabla", column: "Variable", control: "Control",
  current_period: "Período actual", reference_period: "Período de referencia",
  current_value: "Valor actual", reference_value: "Valor de referencia",
  change: "Variación o valor evaluado", comparison: "Tipo de comparación",
  limit: "Umbral", status: "Resultado", action: "Acción",
  current_rows: "Registros actuales", reference_rows: "Registros de referencia",
  reference_reused: "Referencia reutilizada", detail: "Detalle",
  direction: "Dirección evaluada", analysis_mode: "Modalidad",
};

export type QualityMetric = "row_count" | "null_pct" | "mean" | "stddev" | "min" | "max" | "zero_pct" | "negative_pct" | "range_pct" | "category_pct" | "ndv";
export type QualityMode = "value_max" | "change_pct" | "change_pp" | "change_abs";
export type QualityFilter = { column: string; op: "=" | ">=" | "<=" | ">" | "<" | "in"; value: string | string[] };
export type QualityScope = { label: string; filters: QualityFilter[] };
export type QualityRule = {
  metric: QualityMetric; columns: string[]; mode: QualityMode; limit: number | string;
  action: "warn" | "fail" | "report"; direction?: "both" | "increase" | "decrease";
  absolute_tolerance?: number | string; range_min?: number | string; range_max?: number | string; values?: string[];
};
export type QualityTable = { name: string; current: QualityScope; reference: QualityScope | null; rules: QualityRule[] };
export const QUALITY_METRICS: Array<{ key: QualityMetric; es: string; en: string; numeric?: boolean }> = [
  { key: "row_count", es: "Cantidad de registros", en: "Row count" },
  { key: "null_pct", es: "Porcentaje de nulos", en: "Null percentage" },
  { key: "mean", es: "Promedio", en: "Mean", numeric: true },
  { key: "stddev", es: "Desviación estándar", en: "Standard deviation", numeric: true },
  { key: "zero_pct", es: "Porcentaje de ceros", en: "Zero percentage", numeric: true },
  { key: "negative_pct", es: "Porcentaje de negativos", en: "Negative percentage", numeric: true },
  { key: "range_pct", es: "Porcentaje fuera de rango", en: "Out-of-range percentage", numeric: true },
  { key: "category_pct", es: "Participación de categorías", en: "Category share" },
  { key: "min", es: "Mínimo", en: "Minimum", numeric: true },
  { key: "max", es: "Máximo", en: "Maximum", numeric: true },
  { key: "ndv", es: "Valores distintos (aproximado)", en: "Distinct values (approximate)" },
];
export const QUALITY_MODES: Array<[QualityMode, string, string]> = [
  ["value_max", "Valor máximo permitido", "Maximum allowed value"],
  ["change_pct", "Cambio relativo (%)", "Relative change (%)"],
  ["change_pp", "Cambio en puntos porcentuales", "Change in percentage points"],
  ["change_abs", "Cambio absoluto (unidades)", "Absolute change (units)"],
];
const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const qualityTableNameValid = (name: string) => name.split(".").length === 2 && name.split(".").every((part) => identifier.test(part));
export const qualityProtectedTable = (name: string) => /^(resultados|s_)/i.test(name.split(".")[0]);
export const numericQualityType = (kind: string) => /^(tinyint|smallint|int|integer|bigint|float|double|real|decimal|numeric)\b/i.test(kind);
export const SIMPLE_QUALITY_CHECKS: Array<{ key: QualityMetric; es: string; en: string; description: string; descriptionEn: string }> = [
  { key: "row_count", es: "Cantidad de registros", en: "Row count", description: "Detectar aumentos o caídas.", descriptionEn: "Detect increases or drops." },
  { key: "null_pct", es: "Datos faltantes", en: "Missing values", description: "Revisar nulos en las columnas.", descriptionEn: "Check columns for nulls." },
  { key: "mean", es: "Cambios de promedio", en: "Mean changes", description: "Detectar cambios en valores numéricos.", descriptionEn: "Detect changes in numeric values." },
  { key: "stddev", es: "Cambios de dispersión", en: "Spread changes", description: "Revisar cuánto varían los valores.", descriptionEn: "Check how widely values vary." },
  { key: "zero_pct", es: "Valores en cero", en: "Zero values", description: "Medir la proporción de ceros.", descriptionEn: "Measure the share of zero values." },
  { key: "negative_pct", es: "Valores negativos", en: "Negative values", description: "Detectar valores menores que cero.", descriptionEn: "Detect values below zero." },
  { key: "min", es: "Cambios del mínimo", en: "Minimum changes", description: "Comparar el valor más bajo.", descriptionEn: "Compare the lowest value." },
  { key: "max", es: "Cambios del máximo", en: "Maximum changes", description: "Comparar el valor más alto.", descriptionEn: "Compare the highest value." },
  { key: "ndv", es: "Variedad de valores", en: "Value diversity", description: "Comparar valores distintos estimados.", descriptionEn: "Compare estimated distinct values." },
];
export const simpleQualityMode = (config: Record<string, unknown>) => config.configuration_mode === "simple" || (!config.configuration_mode && (!Array.isArray(config.tables) || !config.tables.length));
export function simpleQualityTableText(config: Record<string, unknown>): string {
  return typeof config.simple_tables === "string" ? config.simple_tables : (Array.isArray(config.tables) ? config.tables.map((table) => String(table?.name ?? "")).join("\n") : "");
}
export const simpleQualityTableNames = (config: Record<string, unknown>) => [...new Set(simpleQualityTableText(config).split(/[\n,;]+/).map((name) => name.trim().toLowerCase()).filter(Boolean))];
export function newQualityRule(metric: QualityMetric = "row_count"): QualityRule {
  return { metric, columns: [], mode: metric.endsWith("_pct") ? "value_max" : "change_pct", limit: metric.endsWith("_pct") ? 2 : 10, action: "warn", direction: "both", ...(metric === "range_pct" ? { range_min: "", range_max: "" } : {}), ...(metric === "category_pct" ? { values: [] } : {}) };
}
export function newQualityTable(name: string): QualityTable {
  return { name, current: { label: "Actual", filters: [] }, reference: { label: "Referencia", filters: [] }, rules: [newQualityRule()] };
}
export function qualityConfigErrors(config: Record<string, unknown>): string[] {
  const errors: string[] = [];
  const range = isQualityRange(config), periodError = qualityRangePreview(config).error;
  if (periodError) errors.push(periodError);
  if (!config.connection_id) errors.push("Selecciona una conexión Impala ODBC.");
  const batch = Number(config.batch_size ?? 25), timeout = Number(config.query_timeout_seconds ?? 300);
  if (!Number.isInteger(batch) || batch < 1 || batch > 50) errors.push("Usa entre 1 y 50 columnas por bloque.");
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 86400) errors.push("Usa entre 1 y 86400 segundos por consulta.");
  if (simpleQualityMode(config)) {
    const names = simpleQualityTableNames(config);
    if (!names.length || names.length > 100) errors.push("Escribe entre 1 y 100 tablas.");
    if (names.some((name) => !qualityTableNameValid(name))) errors.push("Usa nombres de tabla esquema.tabla.");
    const checks = config.simple_checks ?? ["row_count", "null_pct"];
    if (!Array.isArray(checks) || !checks.length || checks.some((key) => !SIMPLE_QUALITY_CHECKS.some((check) => check.key === key))) errors.push("Marca al menos un control para revisar.");
    for (const [key, value] of Object.entries({ change_limit: 10, null_limit: 2, zero_limit: 2, negative_limit: 0 })) {
      const limit = config[`simple_${key}`] ?? value;
      if (limit === "" || !Number.isFinite(Number(limit)) || Number(limit) < 0) errors.push("Ingresa umbrales no negativos.");
    }
    if (!["warn", "fail", "report"].includes(String(config.simple_action ?? "warn"))) errors.push("Revisa la acción del control.");
    return [...new Set(errors)];
  }
  const tables = (Array.isArray(config.tables) ? config.tables : []) as QualityTable[];
  if (!tables.length || tables.length > 100) errors.push("Agrega entre 1 y 100 tablas.");
  for (const table of tables) {
    if (!table || typeof table !== "object" || !qualityTableNameValid(String(table.name ?? ""))) { errors.push("Usa nombres de tabla esquema.tabla."); continue; }
    const prefix = `${table.name}: `;
    for (const scope of (range ? [] : [table.current, table.reference].filter(Boolean)) as QualityScope[]) {
      if (!Array.isArray(scope.filters)) { errors.push(prefix + "configura los filtros del periodo."); continue; }
      if (qualityProtectedTable(table.name) && !scope.filters.length) errors.push(prefix + "cada periodo necesita un filtro de partición.");
      if (scope.filters.some((f) => !identifier.test(f.column) || !["=", ">=", "<=", ">", "<", "in"].includes(f.op) || (Array.isArray(f.value) ? !f.value.length || f.value.some((v) => !String(v).trim()) : !String(f.value ?? "").trim()))) errors.push(prefix + "completa las columnas y valores de los filtros.");
    }
    if (!range && !table.current) errors.push(prefix + "configura el periodo actual.");
    if (!range && table.current && table.reference && JSON.stringify(table.current.filters) === JSON.stringify(table.reference.filters)) errors.push(prefix + "los filtros actual y de referencia deben ser diferentes.");
    if (!Array.isArray(table.rules) || !table.rules.length) { errors.push(prefix + "agrega al menos un control."); continue; }
    for (const rule of table.rules) {
      if (!rule || !QUALITY_METRICS.some((m) => m.key === rule.metric)) { errors.push(prefix + "control desconocido."); continue; }
      if (rule.metric !== "row_count" && (!Array.isArray(rule.columns) || !rule.columns.length || rule.columns.some((c) => !identifier.test(c)))) errors.push(prefix + "selecciona columnas válidas en cada control.");
      if (!QUALITY_MODES.some(([mode]) => mode === rule.mode) || !["warn", "fail", "report"].includes(rule.action)) errors.push(prefix + "revisa el modo y la acción del control.");
      if (rule.action !== "report" && (rule.limit === "" || !Number.isFinite(Number(rule.limit)) || Number(rule.limit) < 0)) errors.push(prefix + "ingresa un umbral no negativo.");
      if (!range && rule.mode !== "value_max" && !table.reference) errors.push(prefix + "este control requiere un periodo de referencia.");
      if (rule.metric === "category_pct" && (!rule.values?.length || rule.values.length > 30)) errors.push(prefix + "indica entre 1 y 30 categorías.");
      if (rule.metric === "range_pct" && (rule.range_min === "" || rule.range_max === "" || !Number.isFinite(Number(rule.range_min)) || !Number.isFinite(Number(rule.range_max)) || Number(rule.range_min) > Number(rule.range_max))) errors.push(prefix + "define un rango válido.");
    }
  }
  return [...new Set(errors)];
}

/** Explicit user action: last closed calendar period, in Bogota, not latest data. */
export function suggestedQualityPeriods(partitions: string[], now = new Date()): { current: QualityScope; reference: QualityScope } | null {
  const find = (part: string) => partitions.find((name) => new RegExp(`^(ingestion_)?${part}$`, "i").test(name));
  const year = find("year"), month = find("month"), day = find("day");
  if (!year || (day && !month)) return null;
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Bogota", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const value = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const base = new Date(Date.UTC(value("year"), value("month") - 1, value("day")));
  const scope = (offset: number): QualityScope => {
    const d = new Date(base);
    if (day) d.setUTCDate(d.getUTCDate() - offset);
    else if (month) { d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - offset); }
    else d.setUTCFullYear(d.getUTCFullYear() - offset);
    const fields: Array<[string, number]> = [[year, d.getUTCFullYear()]];
    if (month) fields.push([month, d.getUTCMonth() + 1]);
    if (day) fields.push([day, d.getUTCDate()]);
    return { label: fields.map(([, n], i) => i ? String(n).padStart(2, "0") : String(n)).join(""), filters: fields.map(([column, n]) => ({ column, op: "=", value: String(n) })) };
  };
  return { current: scope(1), reference: scope(2) };
}
