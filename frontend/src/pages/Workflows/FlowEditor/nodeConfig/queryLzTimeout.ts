export const QUERY_LZ_DEFAULT_TIMEOUT_MINUTES = 55;
export const QUERY_LZ_MAX_TIMEOUT_MINUTES = 10_080;
export const QUERY_LZ_METADATA_TIMEOUT_SECONDS = 30;

type QueryLzTimeoutConfig = Record<string, unknown>;

export function queryLzTimeoutEnabled(config: QueryLzTimeoutConfig): boolean {
  return config.query_timeout_enabled !== false;
}

export function queryLzTimeoutMinutes(config: QueryLzTimeoutConfig): number {
  const raw = config.query_timeout_minutes;
  const parsed = raw === null || raw === undefined || raw === "" ? Number.NaN : Number(raw);
  const minutes = Number.isFinite(parsed) ? Math.trunc(parsed) : QUERY_LZ_DEFAULT_TIMEOUT_MINUTES;
  return Math.max(1, Math.min(QUERY_LZ_MAX_TIMEOUT_MINUTES, minutes));
}

export function queryLzTimeoutSeconds(config: QueryLzTimeoutConfig): number | undefined {
  if (!queryLzTimeoutEnabled(config)) return undefined;
  return queryLzTimeoutMinutes(config) * 60;
}

export function normalizedQueryLzTimeoutConfig(config: QueryLzTimeoutConfig) {
  return {
    query_timeout_enabled: queryLzTimeoutEnabled(config),
    query_timeout_minutes: queryLzTimeoutMinutes(config),
  };
}
