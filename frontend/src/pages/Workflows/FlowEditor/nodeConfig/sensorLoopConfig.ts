export const SENSOR_INTERVAL_UNITS = [
  { labelEs: "segundos", labelEn: "seconds", value: 1 },
  { labelEs: "minutos", labelEn: "minutes", value: 60 },
  { labelEs: "horas", labelEn: "hours", value: 3600 },
  { labelEs: "días", labelEn: "days", value: 86400 },
];
export const SENSOR_TIMING_DEFAULTS = {
  poke_interval_seconds: 300,
  sensor_timeout_minutes: 60,
  query_timeout_seconds: 60,
} as const;
export const SENSOR_INGESTION_MODES = ["reference_table", "table_has_date", "compare_tables", "parameters"] as const;
export const SENSOR_OUTPUT_MODES = ["true", "false", "both"] as const;
export const TABLE_CONDITION = "table_condition";
export const LOOP_ITERATION_MODES = ["range", "list", "dates", "dataset_column"] as const;

export type SensorOutputMode = (typeof SENSOR_OUTPUT_MODES)[number];

export function normalizeSensorType(value: unknown) {
  if (value === TABLE_CONDITION || value === "recurrence") return value;
  return "query_lz_ingestion";
}

export function sensorUsesExpectedDate(config: Record<string, unknown>) {
  return Boolean(config.condition_date_column || config.condition_date);
}

export function normalizeSensorOutputMode(config: Record<string, unknown> | undefined): SensorOutputMode {
  const explicit = String(config?.sensor_output_mode ?? "").trim().toLowerCase();
  if (SENSOR_OUTPUT_MODES.includes(explicit as SensorOutputMode)) return explicit as SensorOutputMode;
  if (config?.sensor_type === TABLE_CONDITION) return "both";
  return String(config?.date_selection_mode ?? "matched").trim().toLowerCase() === "missing"
    ? "false"
    : "true";
}

export function splitSensorInterval(rawSeconds: unknown) {
  const seconds = Math.max(1, Number(rawSeconds) || SENSOR_TIMING_DEFAULTS.poke_interval_seconds);
  const unit =
    SENSOR_INTERVAL_UNITS.slice()
      .reverse()
      .find((option) => seconds >= option.value && seconds % option.value === 0) ??
    SENSOR_INTERVAL_UNITS[0];
  return {
    value: Math.max(1, Math.floor(seconds / unit.value)),
    unit: unit.value,
  };
}

export function normalizeSensorIngestionMode(value: unknown): (typeof SENSOR_INGESTION_MODES)[number] {
  const mode = String(value ?? "").trim();
  return SENSOR_INGESTION_MODES.includes(mode as (typeof SENSOR_INGESTION_MODES)[number])
    ? (mode as (typeof SENSOR_INGESTION_MODES)[number])
    : "reference_table";
}

export function normalizeLoopIterationMode(value: unknown): (typeof LOOP_ITERATION_MODES)[number] {
  const mode = String(value ?? "").trim().toLowerCase();
  return LOOP_ITERATION_MODES.includes(mode as (typeof LOOP_ITERATION_MODES)[number])
    ? (mode as (typeof LOOP_ITERATION_MODES)[number])
    : "range";
}
