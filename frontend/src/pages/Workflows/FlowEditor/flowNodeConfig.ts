import type { NodeType } from "../../../lib/types";
import { DEFAULT_CONFIG } from "./nodeTypes";

export const SENSOR_STATS_DATE_CONFIG_VERSION = 2;

const LEGACY_SENSOR_STATS_DATE_DEFAULT = "fecha_ingestion";

function migratedSensorStatsExpression(
  config: Record<string, unknown>,
  canonicalKey: string,
  legacyKeys: string[],
) {
  const rawValue = [canonicalKey, ...legacyKeys]
    .map((key) => config[key])
    .find((value) => String(value ?? "").trim());
  const value = String(rawValue ?? "").trim();
  return value.toLowerCase() === LEGACY_SENSOR_STATS_DATE_DEFAULT ? "" : value;
}

export function normalizeNodeConfigForEdit(
  type: NodeType,
  rawConfig: Record<string, unknown>,
): Record<string, unknown> {
  if (type !== "sensor") return rawConfig;

  const config = { ...rawConfig };
  const currentVersion = Number(config.stats_date_config_version ?? 0);
  if (currentVersion < SENSOR_STATS_DATE_CONFIG_VERSION) {
    config.date_expression = migratedSensorStatsExpression(
      config,
      "date_expression",
      ["date_column", "stats_date_expression"],
    );
    config.source_date_expression = migratedSensorStatsExpression(
      config,
      "source_date_expression",
      ["source_date_column"],
    );
    config.target_date_expression = migratedSensorStatsExpression(
      config,
      "target_date_expression",
      ["target_date_column"],
    );
    delete config.date_column;
    delete config.stats_date_expression;
    delete config.source_date_column;
    delete config.target_date_column;
  }
  config.stats_date_config_version = SENSOR_STATS_DATE_CONFIG_VERSION;
  return config;
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export function cloneDefaultConfig(type: NodeType): Record<string, unknown> {
  const config = DEFAULT_CONFIG[type] ?? {};
  if (typeof structuredClone === "function") return structuredClone(config);
  return JSON.parse(JSON.stringify(config)) as Record<string, unknown>;
}

export function remapNodeReferences(value: unknown, nodeKeyMap: Map<string, string>): unknown {
  if (nodeKeyMap.size === 0) return value;
  if (Array.isArray(value)) return value.map((item) => remapNodeReferences(item, nodeKeyMap));
  if (isPlainRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        typeof item === "string" && nodeKeyMap.has(item)
          ? nodeKeyMap.get(item)
          : remapNodeReferences(item, nodeKeyMap),
      ]),
    );
  }
  if (typeof value !== "string") return value;
  if (nodeKeyMap.has(value)) return nodeKeyMap.get(value);
  return value
    .replace(/(\{\{\s*xcom\.)([A-Za-z0-9_-]+)(?=\.|\s*\}\})/g,
      (reference, prefix, key) => nodeKeyMap.has(key) ? `${prefix}${nodeKeyMap.get(key)}` : reference)
    .replace(/\bxcom\.([A-Za-z0-9_-]+)\.output_path\b/g,
      (reference, key) => nodeKeyMap.has(key) ? `xcom.${nodeKeyMap.get(key)}.output_path` : reference)
    .replace(/\$([A-Za-z0-9_-]+)(\.(?:true|false))(?![A-Za-z0-9_.-])/g,
      (reference, key, route) => nodeKeyMap.has(key) ? `$${nodeKeyMap.get(key)}${route}` : reference);
}

export function normalizeForStableStringify(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeForStableStringify);
  if (!isPlainRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, normalizeForStableStringify(item)]),
  );
}

export function stableStringify(value: unknown): string {
  return JSON.stringify(normalizeForStableStringify(value));
}
