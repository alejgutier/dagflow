import type { NodeType } from "../../../../lib/types";
import { isEtlNodeType } from "../nodeContracts";
import type { EtlDatasetOption } from "./types";

export function isEtlNode(type: NodeType): boolean {
  return isEtlNodeType(type);
}

export function csvList(value: unknown): string {
  if (Array.isArray(value)) return value.join(", ");
  return String(value ?? "");
}

export function textInputValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(textInputValue).filter(Boolean).join(" ");
  return "";
}

export function clampBacktestingThreshold(value: unknown): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 0.5;
  return Math.min(1, Math.max(0, numeric));
}

export function formatBacktestingThreshold(value: unknown): string {
  return String(Number(clampBacktestingThreshold(value).toFixed(8)));
}

export function parseCsvList(value: string): string[] {
  return value
    .replace(/\n/g, ",")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function durationSummary(seconds: number): string {
  const safeSeconds = Math.max(0, Math.round(Number(seconds) || 0));
  if (safeSeconds === 0) return "0s";
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const restSeconds = safeSeconds % 60;
  return [
    hours ? `${hours}h` : "",
    minutes ? `${minutes}m` : "",
    restSeconds ? `${restSeconds}s` : "",
  ].filter(Boolean).join(" ");
}

export function moveListItem<T>(items: T[], index: number, direction: -1 | 1): T[] {
  const nextIndex = index + direction;
  if (nextIndex < 0 || nextIndex >= items.length) return items;
  const next = items.slice();
  [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
  return next;
}

export function toggleListItem(items: string[], value: string): string[] {
  return items.includes(value)
    ? items.filter((item) => item !== value)
    : [...items, value];
}

export function mappingEntries(value: unknown): Array<{ left: string; right: string }> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [{ left: "", right: "" }];
  const entries = Object.entries(value as Record<string, unknown>).map(([left, right]) => ({
    left,
    right: String(right ?? ""),
  }));
  return entries.concat({ left: "", right: "" });
}

export function entriesToMapping(entries: Array<{ left: string; right: string }>): Record<string, string> {
  return entries.reduce((acc, item) => {
    const left = item.left.trim();
    const right = item.right.trim();
    if (left) acc[left] = right;
    return acc;
  }, {} as Record<string, string>);
}

export function completeEntriesToMapping(entries: Array<{ left: string; right: string }>): Record<string, string> {
  return entries.reduce((acc, item) => {
    const left = item.left.trim();
    const right = item.right.trim();
    if (left && right) acc[left] = right;
    return acc;
  }, {} as Record<string, string>);
}

export function listRows(value: unknown): string[] {
  const rows = Array.isArray(value) ? value.map((item) => String(item ?? "")) : [];
  return rows.length ? rows : [""];
}

export const UNION_MAX_INPUT_ROWS = 3;

export function unionInputRows(value: unknown): string[] {
  const rows = Array.isArray(value) ? value.map((item) => String(item ?? "")) : [];
  const padded = rows.length >= 2 ? rows : rows.concat(Array.from({ length: 2 - rows.length }, () => ""));
  return padded.slice(0, UNION_MAX_INPUT_ROWS);
}

export function filterRows(value: unknown): Array<{ column: string; op: string; value: unknown }> {
  const rows = Array.isArray(value)
    ? value.map((item) => ({
        column: String((item as any)?.column ?? ""),
        op: String((item as any)?.op ?? "=="),
        value: (item as any)?.value ?? "",
      }))
    : [];
  return rows.length ? rows : [{ column: "", op: "==", value: "" }];
}

export function joinKeyRows(config: Record<string, unknown>): Array<{ left: string; right: string }> {
  if (Array.isArray(config.join_key_rows)) {
    const rows = config.join_key_rows.map((item) => ({
      left: String((item as any)?.left ?? ""),
      right: String((item as any)?.right ?? ""),
    }));
    return rows.length ? rows : [{ left: "", right: "" }];
  }
  const left = parseCsvList(csvList(config.left_on ?? config.on));
  const right = parseCsvList(csvList(config.right_on ?? config.on));
  const length = Math.max(left.length, right.length, 1);
  return Array.from({ length }, (_, index) => ({
    left: left[index] ?? "",
    right: right[index] ?? left[index] ?? "",
  }));
}

export function applyJoinKeyRows(
  rows: Array<{ left: string; right: string }>,
  options: { preserveDraftRows?: boolean } = {},
): Record<string, unknown> {
  const normalizedRows = rows.map((row) => ({
    left: row.left.trim(),
    right: row.right.trim(),
  }));
  const clean = normalizedRows.filter((row) => row.left && row.right);
  const draftRows = options.preserveDraftRows ? rows : normalizedRows;
  if (!clean.length) return { on: [], left_on: [], right_on: [], join_key_rows: draftRows };
  const sameNames = clean.every((row) => row.left === row.right);
  if (sameNames) return { on: clean.map((row) => row.left), left_on: [], right_on: [], join_key_rows: draftRows };
  return {
    on: [],
    left_on: clean.map((row) => row.left),
    right_on: clean.map((row) => row.right),
    join_key_rows: draftRows,
  };
}

export function sortRows(config: Record<string, unknown>): Array<{ column: string; descending: boolean }> {
  if (Array.isArray(config.sort_rows)) {
    const rows = config.sort_rows.map((item) => ({
      column: String((item as any)?.column ?? ""),
      descending: Boolean((item as any)?.descending),
    }));
    return rows.length ? rows : [{ column: "", descending: false }];
  }
  const columns = parseCsvList(csvList(config.columns ?? config.by));
  const descendingRaw = config.descending;
  const descending = Array.isArray(descendingRaw)
    ? descendingRaw.map(Boolean)
    : columns.map(() => Boolean(descendingRaw));
  const length = Math.max(columns.length, 1);
  return Array.from({ length }, (_, index) => ({
    column: columns[index] ?? "",
    descending: descending[index] ?? false,
  }));
}

export function applySortRows(rows: Array<{ column: string; descending: boolean }>): Record<string, unknown> {
  const clean = rows.filter((row) => row.column.trim());
  return {
    columns: clean.map((row) => row.column.trim()),
    descending: clean.map((row) => Boolean(row.descending)),
    sort_rows: rows,
  };
}

export function cleanFilterRows(rows: Array<{ column: string; op: string; value: unknown }>) {
  return rows.length ? rows : [{ column: "", op: "==", value: "" }];
}

export function completeFilterRows(rows: Array<{ column: string; op: string; value: unknown }>) {
  return rows.filter((row) => row.column.trim());
}

export function etlOutputToken(nodeId: string): string {
  return `{{ xcom.${nodeId}.output_path }}`;
}

export function etlNodeIdFromPath(value: unknown): string {
  const match = String(value ?? "").match(/\{\{\s*xcom\.([^.}\s]+)\.output_path\s*\}\}/);
  return match?.[1] ?? "";
}

export function etlSingleInputPathKey(type: NodeType): string | null {
  if (
    [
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
      "etl_model_backtesting",
      "etl_model_scoring",
      "etl_psi",
      "etl_write_csv",
      "etl_write_excel",
      "etl_write_parquet",
      "etl_table_preview",
      "sparky",
    ].includes(type)
  ) {
    return "input_path";
  }
  return null;
}

export function inferOutputExtension(type: NodeType): string {
  if (type === "etl_write_csv") return "csv";
  if (type === "etl_write_excel") return "xlsx";
  return "parquet";
}

export const DATA_TYPE_OPTIONS = [
  "String",
  "Int64",
  "Float64",
  "Boolean",
  "Date",
  "Datetime",
];

export const MODEL_SCORING_FORMATS = [
  { value: "auto", labelEs: "Detectar automáticamente", labelEn: "Auto detect", hint: ".pkl, .joblib, .onnx, .keras, .pt, .json..." },
  { value: "pickle", labelEs: "Pickle", labelEn: "Pickle", hint: ".pkl, .pickle" },
  { value: "joblib", labelEs: "Joblib", labelEn: "Joblib", hint: ".joblib" },
  { value: "xgboost", labelEs: "XGBoost", labelEn: "XGBoost", hint: ".json, .ubj, .model" },
  { value: "lightgbm", labelEs: "LightGBM", labelEn: "LightGBM", hint: ".txt" },
  { value: "catboost", labelEs: "CatBoost", labelEn: "CatBoost", hint: ".cbm" },
  { value: "onnx", labelEs: "ONNX", labelEn: "ONNX", hint: ".onnx" },
  { value: "keras", labelEs: "Keras", labelEn: "Keras", hint: ".keras, .h5" },
  { value: "tensorflow_savedmodel", labelEs: "TensorFlow SavedModel", labelEn: "TensorFlow SavedModel", hint: "carpeta" },
  { value: "pytorch", labelEs: "PyTorch", labelEn: "PyTorch", hint: ".pt, .pth" },
  { value: "torchscript", labelEs: "TorchScript", labelEn: "TorchScript", hint: ".pt" },
  { value: "pmml", labelEs: "PMML", labelEn: "PMML", hint: ".pmml" },
  { value: "safetensors", labelEs: "SafeTensors", labelEn: "SafeTensors", hint: ".safetensors" },
] as const;

export const MODEL_SCORING_EXTENSIONS = [
  ".pkl",
  ".pickle",
  ".joblib",
  ".onnx",
  ".pmml",
  ".keras",
  ".h5",
  ".pt",
  ".pth",
  ".safetensors",
  ".json",
  ".ubj",
  ".model",
  ".txt",
  ".cbm",
];
export const FILTER_OPERATOR_OPTIONS = [
  { value: "==", labelEs: "Igual a", labelEn: "Equals" },
  { value: "!=", labelEs: "Distinto de", labelEn: "Not equal" },
  { value: ">", labelEs: "Mayor que", labelEn: "Greater than" },
  { value: ">=", labelEs: "Mayor o igual", labelEn: "Greater or equal" },
  { value: "<", labelEs: "Menor que", labelEn: "Less than" },
  { value: "<=", labelEs: "Menor o igual", labelEn: "Less or equal" },
  { value: "contains", labelEs: "Contiene", labelEn: "Contains" },
  { value: "in", labelEs: "Está en lista", labelEn: "Is in list" },
  { value: "is_null", labelEs: "Está vacío", labelEn: "Is empty" },
  { value: "is_not_null", labelEs: "No está vacío", labelEn: "Is not empty" },
] as const;
export const ADD_COLUMN_MODES = [
  {
    value: "literal",
    labelEs: "Valor fijo",
    labelEn: "Literal value",
    descriptionEs: "Crea la columna con el mismo valor en cada fila.",
    descriptionEn: "Creates the column with the same value in every row.",
  },
  {
    value: "copy",
    labelEs: "Copiar columna",
    labelEn: "Copy column",
    descriptionEs: "Duplica una columna existente conservando su tipo.",
    descriptionEn: "Duplicates an existing column and keeps its type.",
  },
  {
    value: "concat",
    labelEs: "Concatenar",
    labelEn: "Concatenate",
    descriptionEs: "Une varias columnas de texto con un separador.",
    descriptionEn: "Joins several text columns with a separator.",
  },
  {
    value: "add",
    labelEs: "Sumar",
    labelEn: "Add",
    descriptionEs: "Suma una columna con otra columna o un valor.",
    descriptionEn: "Adds a column to another column or value.",
  },
  {
    value: "subtract",
    labelEs: "Restar",
    labelEn: "Subtract",
    descriptionEs: "Resta una columna o valor a una columna base.",
    descriptionEn: "Subtracts a column or value from a base column.",
  },
  {
    value: "multiply",
    labelEs: "Multiplicar",
    labelEn: "Multiply",
    descriptionEs: "Multiplica una columna por otra columna o valor.",
    descriptionEn: "Multiplies a column by another column or value.",
  },
  {
    value: "divide",
    labelEs: "Dividir",
    labelEn: "Divide",
    descriptionEs: "Divide una columna entre otra columna o valor.",
    descriptionEn: "Divides a column by another column or value.",
  },
] as const;
export const UNION_HOW_OPTIONS = [
  {
    value: "vertical_relaxed",
    labelEs: "Vertical flexible",
    labelEn: "Relaxed vertical",
    descriptionEs: "Apila datasets con mismas columnas y suaviza tipos compatibles.",
    descriptionEn: "Stacks datasets with the same columns and relaxes compatible types.",
  },
  {
    value: "diagonal_relaxed",
    labelEs: "Diagonal flexible",
    labelEn: "Relaxed diagonal",
    descriptionEs: "Apila datasets aunque falten columnas, rellenando nulos.",
    descriptionEn: "Stacks datasets with missing columns, filling nulls.",
  },
  {
    value: "vertical",
    labelEs: "Vertical estricta",
    labelEn: "Strict vertical",
    descriptionEs: "Exige columnas y tipos alineados.",
    descriptionEn: "Requires aligned columns and types.",
  },
  {
    value: "diagonal",
    labelEs: "Diagonal estricta",
    labelEn: "Strict diagonal",
    descriptionEs: "Permite columnas distintas sin relajar tipos.",
    descriptionEn: "Allows different columns without relaxing types.",
  },
] as const;
export const JOIN_HOW_OPTIONS = [
  { value: "inner", labelEs: "Solo coincidencias", labelEn: "Matches only" },
  { value: "left", labelEs: "Todo izquierda", labelEn: "All left" },
  { value: "right", labelEs: "Todo derecha", labelEn: "All right" },
  { value: "full", labelEs: "Todo de ambos lados", labelEn: "All from both sides" },
  { value: "semi", labelEs: "Izquierda con match", labelEn: "Left with match" },
  { value: "anti", labelEs: "Izquierda sin match", labelEn: "Left without match" },
] as const;
export const KEEP_DUPLICATE_OPTIONS = [
  { value: "first", labelEs: "Conservar primera fila", labelEn: "Keep first row" },
  { value: "last", labelEs: "Conservar última fila", labelEn: "Keep last row" },
  { value: "none", labelEs: "Eliminar todos los duplicados", labelEn: "Drop all duplicates" },
] as const;
export const AGGREGATION_OPTIONS = [
  { value: "count", labelEs: "Contar filas", labelEn: "Count rows" },
  { value: "sum", labelEs: "Sumar", labelEn: "Sum" },
  { value: "avg", labelEs: "Promedio", labelEn: "Average" },
  { value: "min", labelEs: "Mínimo", labelEn: "Minimum" },
  { value: "max", labelEs: "Máximo", labelEn: "Maximum" },
  { value: "n_unique", labelEs: "Valores únicos", labelEn: "Unique values" },
] as const;
export const DATASET_COMPARISON_TOGGLES = [
  { key: "ignore_case", labelEs: "Ignorar mayúsculas/minúsculas", labelEn: "Ignore case" },
  { key: "trim_strings", labelEs: "Ignorar espacios al inicio/final", labelEn: "Trim strings" },
  { key: "null_equals_null", labelEs: "Tratar nulo = nulo como match", labelEn: "Treat null = null as match" },
] as const;
export const BACKTESTING_METRICS = [
  { key: "auc", label: "AUC" },
  { key: "gini", label: "Gini" },
  { key: "ks", label: "KS" },
  { key: "precision", label: "Precision" },
  { key: "recall", label: "Recall" },
  { key: "f1", label: "F1" },
  { key: "accuracy", label: "Accuracy" },
  { key: "specificity", label: "Specificity" },
] as const;
export const BACKTESTING_DEFAULT_METRIC_KEYS = BACKTESTING_METRICS.map((metric) => metric.key);
export const BACKTESTING_METRIC_KEY_SET = new Set<string>(BACKTESTING_DEFAULT_METRIC_KEYS);
export const BACKTESTING_ENGINE_OPTIONS = [
  { key: "polars", label: "Polars" },
  { key: "sklearn", label: "scikit-learn" },
] as const;
export const BACKTESTING_ENGINE_KEY_SET = new Set<string>(BACKTESTING_ENGINE_OPTIONS.map((option) => option.key));

export function aggregationAlias(column: string, op: string): string {
  const cleanColumn = column.trim();
  const cleanOp = op.trim() || "count";
  return `${cleanColumn || "rows"}_${cleanOp}`;
}

export function patchAggregationRow(
  rows: any[],
  index: number,
  patch: Record<string, unknown>,
): any[] {
  return rows.map((row, rowIndex) => {
    if (rowIndex !== index) return row;
    const previousColumn = String(row?.column ?? "");
    const previousOp = String(row?.op ?? "count");
    const previousAlias = String(row?.alias ?? "");
    const next = { ...row, ...patch };
    const previousSuggestedAlias = aggregationAlias(previousColumn, previousOp);
    if (!previousAlias || previousAlias === previousSuggestedAlias) {
      next.alias = aggregationAlias(String(next.column ?? ""), String(next.op ?? "count"));
    }
    return next;
  });
}

export function selectedUnionOptions(inputPaths: unknown, options: EtlDatasetOption[]): EtlDatasetOption[] {
  const selectedIds = unionInputRows(inputPaths)
    .map((path) => etlNodeIdFromPath(path) || path)
    .map((item) => item.trim())
    .filter(Boolean);
  if (!selectedIds.length) return options;
  return selectedIds
    .map((id) => options.find((option) => option.nodeId === id))
    .filter((option): option is EtlDatasetOption => Boolean(option));
}

export function normalizeColumnNameForMatch(column: string): string {
  return column
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/^(id|key|pk)[_-]+/, "")
    .replace(/[^\da-z]+/g, "");
}

export function suggestJoinKeyRows(leftColumns: string[], rightColumns: string[]): Array<{ left: string; right: string }> {
  const rows: Array<{ left: string; right: string }> = [];
  const usedRight = new Set<string>();
  for (const column of leftColumns) {
    if (!rightColumns.includes(column)) continue;
    rows.push({ left: column, right: column });
    usedRight.add(column);
  }

  const rightByNormalized = new Map<string, string[]>();
  for (const column of rightColumns) {
    const normalized = normalizeColumnNameForMatch(column);
    if (!normalized) continue;
    rightByNormalized.set(normalized, (rightByNormalized.get(normalized) ?? []).concat(column));
  }

  for (const left of leftColumns) {
    if (rows.some((row) => row.left === left)) continue;
    const normalized = normalizeColumnNameForMatch(left);
    const matches = (rightByNormalized.get(normalized) ?? []).filter((right) => !usedRight.has(right));
    if (matches.length !== 1) continue;
    rows.push({ left, right: matches[0] });
    usedRight.add(matches[0]);
  }

  return rows;
}

export function suggestComparableColumnRows(
  leftColumns: string[],
  rightColumns: string[],
  excludedLeft = new Set<string>(),
): Array<{ left: string; right: string }> {
  const rows: Array<{ left: string; right: string }> = [];
  const usedRight = new Set<string>();
  for (const column of leftColumns) {
    if (excludedLeft.has(column) || !rightColumns.includes(column)) continue;
    rows.push({ left: column, right: column });
    usedRight.add(column);
  }
  const rightByNormalized = new Map<string, string[]>();
  for (const column of rightColumns) {
    const normalized = normalizeColumnNameForMatch(column);
    if (!normalized) continue;
    rightByNormalized.set(normalized, (rightByNormalized.get(normalized) ?? []).concat(column));
  }
  for (const left of leftColumns) {
    if (excludedLeft.has(left) || rows.some((row) => row.left === left)) continue;
    const matches = (rightByNormalized.get(normalizeColumnNameForMatch(left)) ?? [])
      .filter((right) => !usedRight.has(right));
    if (matches.length !== 1) continue;
    rows.push({ left, right: matches[0] });
    usedRight.add(matches[0]);
  }
  return rows;
}

export function isNumericDataType(dtype?: string): boolean {
  return /^(u?int|float|decimal)/i.test(dtype ?? "");
}

export function compatibleDtypes(left?: string, right?: string): boolean {
  if (!left || !right || left === "Unknown" || right === "Unknown") return true;
  if (left === right) return true;
  if (isNumericDataType(left) && isNumericDataType(right)) return true;
  if (/^string/i.test(left) && /^string/i.test(right)) return true;
  if (/^date|^datetime/i.test(left) && /^date|^datetime/i.test(right)) return true;
  return false;
}

export function suggestedCastType(column: string, dtype?: string): string {
  const current = dtype && dtype !== "Unknown" ? dtype : "";
  const normalized = normalizeColumnNameForMatch(column);
  if (/datetime|timestamp|hora|time/.test(normalized)) return "Datetime";
  if (/fecha|date|vigencia|periodo|period/.test(normalized)) return "Date";
  if (/monto|amount|valor|price|score|rate|ratio|pct|percent|tasa|saldo|balance|quantity|qty|total|sum|count/.test(normalized)) {
    return "Float64";
  }
  if (/flag|bool|activo|active|enabled|valid/.test(normalized) || normalized.startsWith("is") || normalized.startsWith("has")) {
    return "Boolean";
  }
  return current || "String";
}

export function suggestedCastMapping(columns: string[], schema: Record<string, string>): Record<string, string> {
  return columns.reduce((acc, column) => {
    acc[column] = suggestedCastType(column, schema[column]);
    return acc;
  }, {} as Record<string, string>);
}

export function aggregationWarning(dtype: string | undefined, op: string, column: string, tr: (es: string, en: string) => string): string | null {
  if (!column || !op) return null;
  if (["count", "n_unique"].includes(op)) return null;
  if (["sum", "avg", "mean"].includes(op) && !isNumericDataType(dtype)) {
    return tr(
      `La agregación ${op} espera una columna numérica. ${column} está detectada como ${dtype || "Unknown"}.`,
      `${op} expects a numeric column. ${column} is detected as ${dtype || "Unknown"}.`,
    );
  }
  if (!dtype || dtype === "Unknown") {
    return tr(
      "Valida el tipo antes de ejecutar; no hay dtype inferido para esta columna.",
      "Validate the type before running; no dtype was inferred for this column.",
    );
  }
  return null;
}

export function suggestedGroupAggregations(columns: string[], schema: Record<string, string>): Array<{ column: string; op: string; alias: string }> {
  const numericColumns = columns.filter((column) => isNumericDataType(schema[column])).slice(0, 4);
  const categoricalColumns = columns.filter((column) => !numericColumns.includes(column)).slice(0, 2);
  const aggregations: Array<{ column: string; op: string; alias: string }> = [
    { column: "", op: "count", alias: "rows_count" },
  ];
  for (const column of numericColumns) {
    aggregations.push({ column, op: "sum", alias: aggregationAlias(column, "sum") });
    aggregations.push({ column, op: "avg", alias: aggregationAlias(column, "avg") });
  }
  for (const column of categoricalColumns) {
    aggregations.push({ column, op: "n_unique", alias: aggregationAlias(column, "n_unique") });
  }
  return aggregations;
}

export function backtestingValidationMessages(
  config: Record<string, unknown>,
  columns: string[],
  schema: Record<string, string>,
  tr: (es: string, en: string) => string,
): string[] {
  const messages: string[] = [];
  const target = String(config.y_true_column ?? config.target_column ?? config.target ?? "").trim();
  const score = String(config.y_proba_column ?? config.score_column ?? config.proba_column ?? config.score ?? "").trim();
  const prediction = String(config.y_pred_column ?? config.prediction_column ?? config.pred_column ?? config.prediction ?? "").trim();
  const period = String(config.period_column ?? "").trim();
  const rawSegments =
    Array.isArray(config.segment_columns) && config.segment_columns.length
      ? config.segment_columns
      : config.segment_column;
  const segments = (
    Array.isArray(rawSegments)
      ? rawSegments.map((item) => String(item ?? "").trim()).filter(Boolean)
      : parseCsvList(csvList(rawSegments ?? ""))
  ).filter(Boolean);
  const threshold = Number(config.threshold ?? 0.5);
  if (!target) {
    messages.push(tr("Selecciona la variable objetivo del dataset.", "Select the target column from the dataset."));
  }
  if (!score) {
    messages.push(tr("Selecciona el score del modelo desde el dataset.", "Select the model score column from the dataset."));
  }
  if (columns.length && target && !columns.includes(target)) {
    messages.push(tr(`No se detecta la variable objetivo "${target}" en el dataset.`, `Target column "${target}" was not detected in the dataset.`));
  }
  if (columns.length && score && !columns.includes(score)) {
    messages.push(tr(`No se detecta el score "${score}" en el dataset.`, `Score column "${score}" was not detected in the dataset.`));
  }
  if (columns.length && prediction && !columns.includes(prediction)) {
    messages.push(tr(`No se detecta y_pred "${prediction}" en el dataset.`, `y_pred column "${prediction}" was not detected in the dataset.`));
  }
  if (columns.length && period && !columns.includes(period)) {
    messages.push(tr(`No se detecta el período "${period}" en el dataset.`, `Period column "${period}" was not detected in the dataset.`));
  }
  const selectedColumns = [target, score, prediction, period, ...segments].filter(Boolean);
  const duplicatedColumns = Array.from(new Set(selectedColumns.filter((column, index) => selectedColumns.indexOf(column) !== index)));
  if (duplicatedColumns.length) {
    messages.push(
      tr(
        `No repitas columnas en la configuración: ${duplicatedColumns.join(", ")}.`,
        `Do not reuse columns in the configuration: ${duplicatedColumns.join(", ")}.`,
      ),
    );
  }
  const targetType = schema[target];
  const scoreType = schema[score];
  const predictionType = schema[prediction];
  if (target && targetType && !isNumericDataType(targetType) && !/^bool/i.test(targetType)) {
    messages.push(tr(`La variable objetivo debería ser binaria o numérica; se detecta ${targetType}.`, `Target should be binary or numeric; detected ${targetType}.`));
  }
  if (score && scoreType && !isNumericDataType(scoreType)) {
    messages.push(tr(`El score debería ser numérico; se detecta ${scoreType}.`, `Score should be numeric; detected ${scoreType}.`));
  }
  if (prediction && predictionType && !isNumericDataType(predictionType) && !/^bool/i.test(predictionType)) {
    messages.push(tr(`y_pred debería ser binaria o numérica; se detecta ${predictionType}.`, `y_pred should be binary or numeric; detected ${predictionType}.`));
  }
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    messages.push(tr("El umbral debe estar entre 0 y 1.", "Threshold must be between 0 and 1."));
  }
  return messages;
}

export function unionColumnMatrix(options: EtlDatasetOption[]): Array<{
  column: string;
  present: number;
  total: number;
  types: string[];
}> {
  const columns = new Set<string>();
  for (const option of options) {
    option.schema?.columns.forEach((column) => columns.add(column));
  }
  return [...columns].sort((a, b) => a.localeCompare(b)).map((column) => {
    const types = new Set<string>();
    let present = 0;
    for (const option of options) {
      if (!option.schema?.columns.includes(column)) continue;
      present += 1;
      types.add(option.schema.schema[column] ?? "Unknown");
    }
    return { column, present, total: options.length, types: [...types] };
  });
}

export function normalizeEtlConfigForSave(
  type: NodeType,
  config: Record<string, unknown>,
  detectedColumns: string[] = [],
): Record<string, unknown> {
  const next = { ...config };
  const hasDetectedColumns = detectedColumns.length > 0;
  const validColumns = new Set(detectedColumns);
  const keepColumn = (value: unknown) => {
    const column = String(value ?? "").trim();
    if (!column) return "";
    return !hasDetectedColumns || validColumns.has(column) ? column : "";
  };
  const keepColumnList = (value: unknown) =>
    parseCsvList(csvList(value)).filter((column) => Boolean(keepColumn(column)));
  const keepMappingWithKnownLeft = (value: unknown) =>
    completeEntriesToMapping(
      mappingEntries(value).filter((row) => {
        const left = row.left.trim();
        return left && (!hasDetectedColumns || validColumns.has(left));
      }),
    );
  if (type === "etl_rename_columns") {
    next.columns = keepMappingWithKnownLeft(next.columns);
  }
  if (type === "etl_cast_types") {
    next.types = keepMappingWithKnownLeft(next.types);
  }
  if (type === "etl_dataset_comparison") {
    next.key_map = completeEntriesToMapping(mappingEntries(next.key_map));
    next.column_map = completeEntriesToMapping(mappingEntries(next.column_map));
  }
  if (type === "etl_select_columns") {
    next.columns = keepColumnList(next.columns);
  }
  if (type === "etl_filter_rows") {
    next.filters = completeFilterRows(filterRows(next.filters)).filter((row) => Boolean(keepColumn(row.column)));
  }
  if (type === "etl_sort_rows") {
    Object.assign(next, applySortRows(sortRows(next).filter((row) => keepColumn(row.column))));
    delete next.sort_rows;
  }
  if (type === "etl_group_by") {
    next.keys = keepColumnList(next.keys ?? next.by);
    const aggregations = Array.isArray(next.aggregations) ? next.aggregations : [];
    const completeAggregations = aggregations.filter(
      (item) => {
        if (!item || typeof item !== "object" || !String((item as any).op ?? "").trim()) return false;
        const op = String((item as any).op ?? (item as any).function ?? "").trim().toLowerCase();
        const column = String((item as any).column ?? "").trim();
        if (op !== "count" && !column) return false;
        return !column || !hasDetectedColumns || validColumns.has(column);
      },
    );
    next.aggregations = completeAggregations.length
      ? completeAggregations
      : [{ column: "", op: "count", alias: "rows_count" }];
  }
  if (type === "etl_drop_duplicates" || type === "etl_duplicate_analysis") {
    next.subset = keepColumnList(next.subset);
  }
  if (type === "etl_data_quality_profile") {
    const selectedReports = parseCsvList(csvList(next.selected_reports ?? next.reports));
    next.selected_reports = selectedReports.length ? selectedReports : ["profile", "missing", "duplicates"];
    const analysisDateColumn = keepColumn(next.analysis_date_column ?? next.date_column ?? next.period_column);
    next.analysis_date_column = analysisDateColumn;
    next.date_column = analysisDateColumn;
    next.period_column = analysisDateColumn;
    next.psi_columns = keepColumnList(next.psi_columns ?? next.columns);
    next.duplicate_subset = keepColumnList(next.duplicate_subset ?? next.subset);
    next.psi_bins = Math.max(2, Math.min(50, Number(next.psi_bins ?? next.bins ?? 10) || 10));
  }
  if (type === "etl_join") {
    Object.assign(next, applyJoinKeyRows(joinKeyRows(next)));
    delete next.join_key_rows;
  }
  if (type === "etl_union") {
    next.input_paths = unionInputRows(next.input_paths).map((item) => item.trim()).slice(0, UNION_MAX_INPUT_ROWS);
  }
  if (type === "etl_psi") {
    const dateColumn = keepColumn(next.date_column ?? next.period_column);
    next.date_column = dateColumn;
    next.period_column = dateColumn;
    next.columns = keepColumnList(next.columns);
  }
  if (type === "etl_model_backtesting") {
    const used = new Set<string>();
    const takeColumn = (value: unknown) => {
      const column = String(value ?? "").trim();
      if (hasDetectedColumns && column && !validColumns.has(column)) return "";
      if (!column || used.has(column)) return "";
      used.add(column);
      return column;
    };
    const target = takeColumn(next.y_true_column ?? next.target_column ?? next.target);
    const score = takeColumn(next.y_proba_column ?? next.score_column ?? next.proba_column ?? next.score);
    const prediction = takeColumn(next.y_pred_column ?? next.prediction_column ?? next.pred_column ?? next.prediction);
    const period = takeColumn(next.period_column);
    const rawSegmentColumns =
      Array.isArray(next.segment_columns) && next.segment_columns.length
        ? next.segment_columns
        : next.segment_column;
    const columns = (
      Array.isArray(rawSegmentColumns)
        ? rawSegmentColumns.map((item) => String(item ?? "").trim())
        : parseCsvList(csvList(rawSegmentColumns ?? ""))
    ).filter(Boolean);
    const unique = columns.filter((column) => {
      if (used.has(column)) return false;
      used.add(column);
      return true;
    }).slice(0, 3);
    next.y_true_column = target;
    next.target_column = target;
    next.y_proba_column = score;
    next.score_column = score;
    next.y_pred_column = prediction;
    next.period_column = period;
    next.segment_columns = unique;
    next.segment_column = unique[0] ?? "";
    const rawMetrics = Array.isArray(next.metrics) ? next.metrics : BACKTESTING_DEFAULT_METRIC_KEYS;
    const metrics = rawMetrics
      .map((item) => String(item ?? "").trim().toLowerCase())
      .filter((item) => BACKTESTING_METRIC_KEY_SET.has(item));
    next.metrics = metrics.length ? Array.from(new Set(metrics)) : BACKTESTING_DEFAULT_METRIC_KEYS;
    const engine = String(next.engine ?? next.backtesting_engine ?? "polars").trim().toLowerCase();
    next.engine = BACKTESTING_ENGINE_KEY_SET.has(engine) ? engine : "polars";
    const aucMethod = String(next.auc_method ?? "approximate").trim().toLowerCase();
    next.auc_method = aucMethod === "exact" ? "exact" : "approximate";
    const rawAucBins = Number(next.auc_bins ?? 1000);
    next.auc_bins = Math.max(10, Math.min(100000, Math.round(Number.isFinite(rawAucBins) ? rawAucBins : 1000)));
    delete next.sklearn_sample_rows;
    delete next.sample_rows;
    delete next.sklearn_max_rows;
    delete next.max_sklearn_rows;
  }
  if (type === "etl_model_scoring") {
    const featureSource = String(next.feature_source ?? "").trim().toLowerCase();
    if (featureSource === "manual") {
      next.feature_columns = keepColumnList(next.feature_columns ?? next.columns);
    }
    const scoringMode = String(next.scoring_mode ?? "full").trim().toLowerCase();
    next.scoring_mode = ["batch", "batches", "batched", "por_lotes"].includes(scoringMode) ? "batch" : "full";
    next.bucket_column = keepColumn(next.bucket_column);
  }
  return next;
}
