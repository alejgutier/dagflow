export const APP_TIME_ZONE = "America/Bogota";

export const DATE_PARAMETER_FORMATS = [
  "yyyyMMdd",
  "yyyyMM",
  "yyyy",
  "mm",
  "dd",
  "yyyy-MM-dd",
  "yyyy/MM/dd",
] as const;

export type DateParameterFormat = (typeof DATE_PARAMETER_FORMATS)[number];
export type DateOffsetUnit = "days" | "months" | "years";

export interface DateOffsetParameterDefinition {
  __dagflow_param_type: "date_offset";
  amount: number;
  unit: DateOffsetUnit;
  format: DateParameterFormat;
}

export interface ParameterPreview {
  key: string;
  value: string;
  label: string;
  format: DateParameterFormat;
}

export const SYSTEM_DATE_PARAMETER_DEFINITIONS: Array<{
  key: string;
  label: string;
  format: DateParameterFormat;
}> = [
  { key: "año", label: "Año actual", format: "yyyy" },
  { key: "mes", label: "Mes actual", format: "mm" },
  { key: "dia", label: "Día actual", format: "dd" },
  { key: "añomes", label: "Periodo actual", format: "yyyyMM" },
  { key: "fechahoy", label: "Fecha actual", format: "yyyyMMdd" },
];

function bogotaDateParts(value = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: APP_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 1);
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
  };
}

function clampDay(year: number, month: number, day: number) {
  return Math.min(day, new Date(Date.UTC(year, month, 0)).getUTCDate());
}

function addMonths(parts: ReturnType<typeof bogotaDateParts>, amount: number) {
  const monthIndex = parts.month - 1 + amount;
  const year = parts.year + Math.floor(monthIndex / 12);
  const month = ((monthIndex % 12) + 12) % 12 + 1;
  return { year, month, day: clampDay(year, month, parts.day) };
}

function addYears(parts: ReturnType<typeof bogotaDateParts>, amount: number) {
  const year = parts.year + amount;
  return { year, month: parts.month, day: clampDay(year, parts.month, parts.day) };
}

function addDays(parts: ReturnType<typeof bogotaDateParts>, amount: number) {
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + amount, 12));
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

function applyOffset(
  parts: ReturnType<typeof bogotaDateParts>,
  amount: number,
  unit: DateOffsetUnit,
) {
  if (unit === "months") return addMonths(parts, amount);
  if (unit === "years") return addYears(parts, amount);
  return addDays(parts, amount);
}

function two(value: number) {
  return String(value).padStart(2, "0");
}

export function formatDateParameter(
  parts: ReturnType<typeof bogotaDateParts>,
  format: DateParameterFormat | string,
) {
  const yyyy = String(parts.year).padStart(4, "0");
  const mm = two(parts.month);
  const dd = two(parts.day);
  if (format === "yyyyMMdd") return `${yyyy}${mm}${dd}`;
  if (format === "yyyyMM") return `${yyyy}${mm}`;
  if (format === "yyyy") return yyyy;
  if (format === "mm") return mm;
  if (format === "dd") return dd;
  if (format === "yyyy-MM-dd") return `${yyyy}-${mm}-${dd}`;
  if (format === "yyyy/MM/dd") return `${yyyy}/${mm}/${dd}`;
  return String(format).replaceAll("yyyy", yyyy).replaceAll("mm", mm).replaceAll("dd", dd);
}

export function isDateOffsetParameter(value: unknown): value is DateOffsetParameterDefinition {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    (value as Record<string, unknown>).__dagflow_param_type === "date_offset"
  );
}

export function createDateOffsetDefinition(
  amount = -1,
  unit: DateOffsetUnit = "months",
  format: DateParameterFormat = "yyyyMM",
): DateOffsetParameterDefinition {
  return { __dagflow_param_type: "date_offset", amount, unit, format };
}

export function evaluateDateOffsetParameter(
  definition: DateOffsetParameterDefinition,
  now = new Date(),
) {
  return formatDateParameter(
    applyOffset(bogotaDateParts(now), Number(definition.amount) || 0, definition.unit),
    definition.format,
  );
}

export function systemDateParameters(now = new Date()): ParameterPreview[] {
  const current = bogotaDateParts(now);
  return SYSTEM_DATE_PARAMETER_DEFINITIONS.map((definition) => ({
    ...definition,
    value: formatDateParameter(current, definition.format),
  }));
}

export function evaluateWorkflowParameters(
  parameters: Record<string, unknown> | null | undefined,
  now = new Date(),
) {
  const evaluated: Record<string, unknown> = {};
  for (const item of systemDateParameters(now)) {
    evaluated[item.key] = item.value;
  }
  for (const [key, value] of Object.entries(parameters ?? {})) {
    evaluated[key] = isDateOffsetParameter(value)
      ? evaluateDateOffsetParameter(value, now)
      : value;
  }
  return evaluated;
}
