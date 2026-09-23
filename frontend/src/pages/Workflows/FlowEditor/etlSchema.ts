import type { Edge, Node } from "@xyflow/react";
import type { EtlSchema, NodeType } from "../../../lib/types";
import { ETL_DATA_SOURCE_NODE_TYPES, isEtlNodeType } from "./nodeContracts";
import { resolveEtlDatasetSources } from "./etlConnectionGraph";

export interface EtlNodeDataLike extends Record<string, unknown> {
  label: string;
  type: NodeType;
  config: Record<string, unknown>;
}

export interface EtlNodeSchema {
  columns: string[];
  schema: Record<string, string>;
  source: "file" | "cache" | "derived" | "unknown";
  message?: string;
  executionId?: number | null;
}

// Inspect only the files needed by the current selection, including its
// upstream datasets. Selecting a Join must not discard its input schemas.
export function etlSourcesForSelection(nodes: Node[], edges: Edge[], focusedNodeId?: string | null) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const parents = new Map<string, string[]>();
  for (const edge of edges) {
    parents.set(edge.target, [...(parents.get(edge.target) ?? []), edge.source]);
  }
  const pending = nodes.filter((node) => node.selected || node.id === focusedNodeId).map((node) => node.id);
  const visited = new Set<string>();
  while (pending.length) {
    const id = pending.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    pending.push(...(parents.get(id) ?? []));
    const config = (byId.get(id)?.data as EtlNodeDataLike | undefined)?.config ?? {};
    for (const [key, value] of Object.entries(config)) {
      if (key.endsWith("_node_key") && typeof value === "string" && byId.has(value)) pending.push(value);
      for (const candidate of Array.isArray(value) ? value : [value]) {
        if (typeof candidate !== "string") continue;
        const source = xcomNodeId(candidate);
        if (source && byId.has(source)) pending.push(source);
      }
    }
  }
  return nodes.flatMap((node) => {
    const data = node.data as EtlNodeDataLike;
    if (!visited.has(node.id) || !["etl_read_csv", "etl_read_excel", "etl_read_parquet"].includes(data.type)) return [];
    if (!String(data.config?.path ?? "").trim()) return [];
    return [{ nodeId: node.id, type: data.type, config: data.config ?? {} }];
  });
}

function stringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item ?? "").trim()).filter(Boolean);
  if (typeof value === "string") {
    return value
      .replace(/\n/g, ",")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

function mapping(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.entries(value as Record<string, unknown>).reduce((acc, [key, raw]) => {
    const left = key.trim();
    const right = String(raw ?? "").trim();
    if (left && right) acc[left] = right;
    return acc;
  }, {} as Record<string, string>);
}

function xcomNodeId(value: unknown): string {
  const match = String(value ?? "").match(/\{\{\s*xcom\.([^.}\s]+)\.output_path\s*\}\}/);
  return match?.[1] ?? "";
}

function empty(message = "Sin esquema disponible"): EtlNodeSchema {
  return { columns: [], schema: {}, source: "unknown", message };
}

function fromApiSchema(value: EtlSchema): EtlNodeSchema {
  return {
    columns: value.columns,
    schema: value.schema ?? {},
    source: value.execution_id ? "cache" : "file",
    executionId: value.execution_id,
  };
}

function pickSchema(input: EtlNodeSchema | undefined, columns: string[]): EtlNodeSchema {
  if (!input) return empty();
  const selected = columns.filter((column) => input.columns.includes(column));
  return {
    columns: selected,
    schema: selected.reduce((acc, column) => {
      acc[column] = input.schema[column] ?? "Unknown";
      return acc;
    }, {} as Record<string, string>),
    source: "derived",
    message: selected.length ? undefined : "Selecciona columnas existentes",
  };
}

function renameSchema(input: EtlNodeSchema | undefined, config: Record<string, unknown>): EtlNodeSchema {
  if (!input) return empty();
  const rename = mapping(config.columns ?? config.mapping);
  const columns = input.columns.map((column) => rename[column] || column);
  const schema = input.columns.reduce((acc, column) => {
    acc[rename[column] || column] = input.schema[column] ?? "Unknown";
    return acc;
  }, {} as Record<string, string>);
  return { columns, schema, source: "derived" };
}

function castSchema(input: EtlNodeSchema | undefined, config: Record<string, unknown>): EtlNodeSchema {
  if (!input) return empty();
  const casts = mapping(config.types ?? config.columns);
  const schema = input.columns.reduce((acc, column) => {
    acc[column] = casts[column] || input.schema[column] || "Unknown";
    return acc;
  }, {} as Record<string, string>);
  return { columns: input.columns, schema, source: "derived" };
}

function inferLiteralType(value: unknown): string {
  if (value === null || value === undefined) return "Null";
  if (typeof value === "boolean") return "Boolean";
  if (typeof value === "number") return Number.isInteger(value) ? "Int64" : "Float64";
  const raw = String(value).trim();
  if (!raw) return "String";
  if (/^(true|false)$/i.test(raw)) return "Boolean";
  if (/^-?\d+$/.test(raw)) return "Int64";
  if (/^-?\d+\.\d+$/.test(raw)) return "Float64";
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return "Date";
  return "String";
}

function dtypeLooksNumeric(dtype?: string): boolean {
  return /int|float|double|decimal|number/i.test(String(dtype ?? ""));
}

function passthroughWithColumnCheck(
  input: EtlNodeSchema | undefined,
  columns: string[],
  emptyMessage: string,
): EtlNodeSchema {
  if (!input) return empty();
  const requested = columns.filter(Boolean);
  const missing = requested.filter((column) => !input.columns.includes(column));
  return {
    ...input,
    source: "derived",
    message: missing.length
      ? `Columnas no disponibles: ${missing.slice(0, 4).join(", ")}`
      : requested.length
        ? undefined
        : emptyMessage,
  };
}

function filterSchema(input: EtlNodeSchema | undefined, config: Record<string, unknown>): EtlNodeSchema {
  const filters = Array.isArray(config.filters) ? config.filters : [];
  const columns = filters
    .map((item) => String((item as Record<string, unknown> | null)?.column ?? "").trim())
    .filter(Boolean);
  return passthroughWithColumnCheck(input, columns, "Agrega al menos una condicion");
}

function sortSchema(input: EtlNodeSchema | undefined, config: Record<string, unknown>): EtlNodeSchema {
  return passthroughWithColumnCheck(input, stringList(config.columns ?? config.by), "Selecciona columnas para ordenar");
}

function dropDuplicatesSchema(input: EtlNodeSchema | undefined, config: Record<string, unknown>): EtlNodeSchema {
  const subset = stringList(config.subset);
  if (!subset.length && input) return { ...input, source: "derived" };
  return passthroughWithColumnCheck(input, subset, "Usa todas las columnas o elige subset");
}

function modelScoringSchema(input: EtlNodeSchema | undefined, config: Record<string, unknown>): EtlNodeSchema {
  if (!input) return empty();
  const features = stringList(config.feature_columns ?? config.columns ?? config.features);
  const checked = features.length
    ? passthroughWithColumnCheck(input, features, "Selecciona variables en el orden del modelo")
    : { ...input, source: "derived" as const };
  const predictionColumn = String(config.prediction_column ?? "prediction").trim() || "prediction";
  const scoreColumn = String(config.proba_column ?? config.score_column ?? "score").trim();
  const columns = [...checked.columns];
  const schema = { ...checked.schema };
  if (!columns.includes(predictionColumn)) columns.push(predictionColumn);
  schema[predictionColumn] = "Int64";
  if (scoreColumn && scoreColumn !== predictionColumn) {
    if (!columns.includes(scoreColumn)) columns.push(scoreColumn);
    schema[scoreColumn] = "Float64";
  }
  return { ...checked, columns, schema, source: "derived" };
}

function modelBacktestingSchema(config: Record<string, unknown>): EtlNodeSchema {
  const metricAliases: Record<string, string> = {
    f1: "f1_score",
    f1_score: "f1_score",
  };
  const metricDtypes: Record<string, string> = {
    auc: "Float64",
    gini: "Float64",
    ks: "Float64",
    precision: "Float64",
    recall: "Float64",
    f1_score: "Float64",
    accuracy: "Float64",
    specificity: "Float64",
    positive_rate: "Float64",
    negative_rate: "Float64",
    bad_rate: "Float64",
    tp: "Int64",
    fp: "Int64",
    tn: "Int64",
    fn: "Int64",
  };
  const defaultMetrics = ["auc", "gini", "ks", "precision", "recall", "f1_score", "accuracy", "specificity"];
  const selectedMetricsRaw = stringList(config.metrics);
  const selectedMetrics = (selectedMetricsRaw.length ? selectedMetricsRaw : defaultMetrics)
    .map((metric) => metricAliases[metric] ?? metric)
    .filter((metric) => Boolean(metricDtypes[metric]));
  const segmentColumns = stringList(config.segment_columns ?? config.segment_column).slice(0, 3);
  const columns = [
    "section",
    "scope",
    "period",
    "group",
    ...segmentColumns,
    "rows",
    "positive_rate",
    "negative_rate",
    "bad_rate",
    ...selectedMetrics,
    "tp",
    "fp",
    "tn",
    "fn",
  ].filter((column, index, items) => column && items.indexOf(column) === index);
  const schema = columns.reduce((acc, column) => {
    acc[column] =
      column === "rows"
        ? "Int64"
        : metricDtypes[column] ?? (segmentColumns.includes(column) ? "String" : "String");
    return acc;
  }, {} as Record<string, string>);
  return {
    columns,
    schema,
    source: "derived",
    message: "Salida de resumen del backtesting",
  };
}

function addColumnSchema(input: EtlNodeSchema | undefined, config: Record<string, unknown>): EtlNodeSchema {
  if (!input) return empty();
  const name = String(config.name ?? config.column ?? "").trim();
  if (!name) return { ...input, source: "derived", message: "Define el nombre de la nueva columna" };
  const mode = String(config.mode ?? "literal");
  const sourceColumn = String(config.source ?? "").trim();
  const leftColumn = String(config.left ?? "").trim();
  const dtype =
    mode === "literal"
      ? inferLiteralType(config.value)
      : mode === "copy" && sourceColumn
        ? input.schema[sourceColumn] ?? "Unknown"
        : mode === "concat"
          ? "String"
          : ["add", "subtract", "multiply", "divide"].includes(mode) && leftColumn
            ? mode === "divide"
              ? "Float64"
              : input.schema[leftColumn] ?? "Unknown"
            : "Unknown";
  const columns = input.columns.includes(name) ? input.columns : [...input.columns, name];
  return {
    columns,
    schema: { ...input.schema, [name]: dtype },
    source: "derived",
  };
}

function groupBySchema(input: EtlNodeSchema | undefined, config: Record<string, unknown>): EtlNodeSchema {
  if (!input) return empty();
  const keys = stringList(config.keys ?? config.by).filter((key) => input.columns.includes(key));
  const requestedKeys = stringList(config.keys ?? config.by);
  const missingKeys = requestedKeys.filter((key) => !input.columns.includes(key));
  const aggregations = Array.isArray(config.aggregations) ? config.aggregations : [];
  const schema: Record<string, string> = {};
  const warnings: string[] = [];
  for (const key of keys) schema[key] = input.schema[key] ?? "Unknown";
  for (const item of aggregations) {
    if (!item || typeof item !== "object") continue;
    const agg = item as Record<string, unknown>;
    const column = String(agg.column ?? "").trim();
    const op = String(agg.op ?? agg.function ?? "count").trim();
    const alias = String(agg.alias ?? `${column || "rows"}_${op}`).trim();
    if (!alias) continue;
    if (column && !input.columns.includes(column)) {
      warnings.push(`Agregacion usa columna inexistente: ${column}`);
    }
    if (["sum", "avg", "mean", "median", "min", "max"].includes(op) && column && !dtypeLooksNumeric(input.schema[column])) {
      warnings.push(`${op} sobre ${column} no parece numerico`);
    }
    schema[alias] =
      op === "count" || op === "n_unique"
        ? "Int64"
        : op === "avg" || op === "mean"
          ? "Float64"
          : input.schema[column] ?? "Unknown";
  }
  const columns = [...keys, ...Object.keys(schema).filter((column) => !keys.includes(column))];
  return {
    columns,
    schema,
    source: "derived",
    message: missingKeys.length
      ? `Llaves no disponibles: ${missingKeys.slice(0, 4).join(", ")}`
      : warnings[0] ?? (columns.length ? undefined : "Configura llaves y agregaciones"),
  };
}

function joinPairs(config: Record<string, unknown>): Array<{ left: string; right: string }> {
  const on = stringList(config.on);
  if (on.length) return on.map((column) => ({ left: column, right: column }));
  const leftOn = stringList(config.left_on);
  const rightOn = stringList(config.right_on);
  const length = Math.max(leftOn.length, rightOn.length);
  return Array.from({ length }, (_, index) => ({
    left: leftOn[index] ?? "",
    right: rightOn[index] ?? leftOn[index] ?? "",
  })).filter((pair) => pair.left && pair.right);
}

function joinSchema(
  left: EtlNodeSchema | undefined,
  right: EtlNodeSchema | undefined,
  config: Record<string, unknown>,
): EtlNodeSchema {
  if (!left || !right) return empty("Conecta datasets left y right");
  const suffix = String(config.suffix ?? "_right");
  const pairs = joinPairs(config);
  const rightJoinKeys = new Set(pairs.map((pair) => pair.right));
  const schema: Record<string, string> = { ...left.schema };
  const columns = [...left.columns];
  for (const column of right.columns) {
    if (rightJoinKeys.has(column)) continue;
    const out = columns.includes(column) ? `${column}${suffix}` : column;
    if (!columns.includes(out)) columns.push(out);
    schema[out] = right.schema[column] ?? "Unknown";
  }
  return {
    columns,
    schema,
    source: "derived",
    message: pairs.length ? undefined : "Configura las llaves del join",
  };
}

function unionSchema(inputs: EtlNodeSchema[]): EtlNodeSchema {
  const schema: Record<string, string> = {};
  const columns: string[] = [];
  for (const input of inputs) {
    for (const column of input.columns) {
      if (!columns.includes(column)) columns.push(column);
      schema[column] = schema[column] ?? input.schema[column] ?? "Unknown";
    }
  }
  return {
    columns,
    schema,
    source: "derived",
    message: columns.length ? undefined : "Conecta datasets para unir",
  };
}

export function inferEtlSchemas(
  nodes: Node[],
  edges: Edge[],
  sourceSchemas: Record<string, EtlSchema | undefined>,
): Map<string, EtlNodeSchema> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const incoming = new Map<string, string[]>();
  for (const edge of edges) {
    const list = incoming.get(edge.target) ?? [];
    list.push(edge.source);
    incoming.set(edge.target, list);
  }

  const schemas = new Map<string, EtlNodeSchema>();
  const resolving = new Set<string>();

  const resolve = (nodeId: string): EtlNodeSchema => {
    const cached = schemas.get(nodeId);
    if (cached) return cached;
    const node = byId.get(nodeId);
    const data = node?.data as EtlNodeDataLike | undefined;
    if (!node || !data) return empty();
    if (resolving.has(nodeId)) return empty("Ciclo de esquema detectado");
    resolving.add(nodeId);

    if (!isEtlNodeType(data.type)) {
      const sources = resolveEtlDatasetSources(nodes, edges, nodeId);
      const result = sourceSchemas[nodeId] ? fromApiSchema(sourceSchemas[nodeId]!)
        : sources.length === 1 && sources[0].nodeId !== nodeId ? resolve(sources[0].nodeId)
          : empty(sources.length > 1 ? "Hay varios datasets: selecciona el de entrada." : undefined);
      resolving.delete(nodeId);
      schemas.set(nodeId, result);
      return result;
    }

    const config = data.config ?? {};
    const schemaFromConfigPath = (keys: string[]): EtlNodeSchema | undefined => {
      for (const key of keys) {
        const sourceNodeId = xcomNodeId(config[key]);
        if (!sourceNodeId) continue;
        const existing = schemas.get(sourceNodeId);
        if (existing) return existing;
        if (byId.has(sourceNodeId)) return resolve(sourceNodeId);
      }
      return undefined;
    };
    const upstream = (incoming.get(nodeId) ?? []).map(resolve).filter((schema) => schema.source !== "unknown" || schema.columns.length);
    const first = schemaFromConfigPath(["input_path"]) ?? upstream[0];
    let result: EtlNodeSchema;
    const runtimeOutputSchema = sourceSchemas[nodeId] ? fromApiSchema(sourceSchemas[nodeId]!) : null;
    const isReadNode = ETL_DATA_SOURCE_NODE_TYPES.has(data.type);
    if (runtimeOutputSchema && !isReadNode) {
      resolving.delete(nodeId);
      schemas.set(nodeId, runtimeOutputSchema);
      return runtimeOutputSchema;
    }

    switch (data.type) {
      case "etl_read_csv":
      case "etl_read_excel":
      case "etl_read_parquet":
        result = runtimeOutputSchema
          ? runtimeOutputSchema
          : empty(String(config.path ?? "").trim() ? "No se pudo inferir el esquema del archivo" : "Selecciona un archivo para inferir esquema");
        break;
      case "etl_select_columns":
        result = pickSchema(first, stringList(config.columns));
        break;
      case "etl_rename_columns":
        result = renameSchema(first, config);
        break;
      case "etl_cast_types":
        result = castSchema(first, config);
        break;
      case "etl_add_column":
        result = addColumnSchema(first, config);
        break;
      case "etl_group_by":
        result = groupBySchema(first, config);
        break;
      case "etl_join": {
        const left = schemaFromConfigPath(["left_path"]) ?? upstream[0];
        const right = schemaFromConfigPath(["right_path"]) ?? upstream[1];
        result = joinSchema(left, right, config);
        break;
      }
      case "etl_union": {
        const paths = stringList(config.input_paths ?? config.paths).slice(0, 3);
        const pathSchemas = paths
          .map((path) => {
            const sourceNodeId = xcomNodeId(path);
            if (!sourceNodeId) return undefined;
            return schemas.get(sourceNodeId) ?? (byId.has(sourceNodeId) ? resolve(sourceNodeId) : undefined);
          })
          .filter(Boolean) as EtlNodeSchema[];
        result = unionSchema(pathSchemas.length ? pathSchemas : upstream);
        break;
      }
      case "etl_write_csv":
      case "etl_write_excel":
      case "etl_write_parquet":
      case "etl_table_preview":
      case "etl_data_quality_profile":
      case "etl_missing_values":
      case "etl_duplicate_analysis":
        result = first ? { ...first, source: "derived" } : empty();
        break;
      case "etl_model_backtesting":
        result = runtimeOutputSchema ?? modelBacktestingSchema(config);
        break;
      case "etl_model_scoring":
        result = modelScoringSchema(first, config);
        break;
      case "etl_filter_rows":
        result = filterSchema(first, config);
        break;
      case "etl_sort_rows":
        result = sortSchema(first, config);
        break;
      case "etl_drop_duplicates":
        result = dropDuplicatesSchema(first, config);
        break;
      case "etl_psi":
      case "etl_dataset_comparison":
        result = { columns: ["summary"], schema: { summary: "Report" }, source: "derived" };
        break;
      default:
        result = empty();
    }

    resolving.delete(nodeId);
    schemas.set(nodeId, result);
    return result;
  };

  for (const node of nodes) resolve(node.id);
  return schemas;
}
