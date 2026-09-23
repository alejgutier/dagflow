/** Preview only: the backend resolves these boundaries again on every run. */
export const usesMonthlyRange = (config: Record<string, unknown>) =>
  ["dates", "date_list"].includes(String(config.iteration_mode).toLowerCase()) && config.date_mode === "monthly_range";

export type MonthlyRangeEndMode = "current" | "previous" | "fixed" | "relative";

export type RelativePeriod = { mode: "relative"; offset: number | string; unit: "days" | "months" };
export function isRelativePeriod(value: unknown): value is RelativePeriod {
  return !!value && typeof value === "object" && (value as RelativePeriod).mode === "relative";
}

function bogotaParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Bogota",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  return {
    year: Number(parts.find((part) => part.type === "year")?.value),
    month: Number(parts.find((part) => part.type === "month")?.value),
    day: Number(parts.find((part) => part.type === "day")?.value),
  };
}

export function bogotaYearMonth(now = new Date()) {
  const { year, month } = bogotaParts(now);
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
}

/** Convert persisted compact values and the old month-only format for display/save. */
export function normalizeMonthlyStart(value: unknown, now = new Date()) {
  if (isRelativePeriod(value)) return value;
  const raw = String(value ?? "").trim();
  if (/^\d{4}-\d{2}$/.test(raw)) return raw;
  if (/^\d{6}$/.test(raw)) return `${raw.slice(0, 4)}-${raw.slice(4)}`;
  if (/^\d{1,2}$/.test(raw)) {
    const month = Number(raw);
    if (month >= 1 && month <= 12) {
      const { year } = bogotaParts(now);
      return `${year}-${String(month).padStart(2, "0")}`;
    }
  }
  return raw;
}

export function monthlyRangeEndMode(value: unknown): MonthlyRangeEndMode {
  if (isRelativePeriod(value)) return "relative";
  const raw = String(value ?? "now()").trim().toLowerCase();
  if (["now()", "today()"].includes(raw)) return "current";
  if (raw === "previous_month()") return "previous";
  return "fixed";
}

export function fixedMonthlyEnd(value: unknown, now = new Date()) {
  return monthlyRangeEndMode(value) === "fixed"
    ? normalizeMonthlyStart(value, now)
    : bogotaYearMonth(now);
}

export function normalizeMonthlyRangeConfig(config: Record<string, unknown>, now = new Date()) {
  if (!usesMonthlyRange(config)) return { ...config };
  const endMode = monthlyRangeEndMode(config.date_end);
  return {
    ...config,
    date_start: config.date_start === undefined
      ? bogotaYearMonth(now)
      : normalizeMonthlyStart(config.date_start, now),
    date_end:
      endMode === "current"
        ? "now()"
        : endMode === "previous"
          ? "previous_month()"
          : normalizeMonthlyStart(config.date_end, now),
  };
}

export function formatMonthlyPeriod(value: string, locale = "es-CO") {
  const match = /^(\d{4})(\d{2})$/.exec(value);
  if (!match) return value;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1, 12));
  const label = new Intl.DateTimeFormat(locale, { month: "short", year: "numeric", timeZone: "UTC" }).format(date);
  return label.replace(/\.? de /i, " ").replace(/^./, (letter) => letter.toUpperCase());
}

export function monthlyLoopPreview(config: Record<string, unknown>, now = new Date()): { values: string[]; error?: string } {
  const { year, month, day } = bogotaParts(now);
  const current = year * 12 + month - 1;
  const index = (value: unknown): number | null => {
    if (isRelativePeriod(value)) {
      if (!/^\d{1,7}$/.test(String(value.offset)) || !["days", "months"].includes(value.unit)) return null;
      const offset = Number(value.offset);
      const result = value.unit === "months"
        ? current - offset
        : (() => {
            const shifted = new Date(0);
            shifted.setUTCFullYear(year, month - 1, day);
            shifted.setUTCDate(shifted.getUTCDate() - offset);
            return shifted.getUTCFullYear() * 12 + shifted.getUTCMonth();
          })();
      return result >= 12 && result <= 119999 ? result : null;
    }
    const raw = String(value).trim().toLowerCase();
    if (["now()", "today()"].includes(raw)) return current;
    if (raw === "previous_month()") return current - 1;
    const match = /^(\d{4})-?(\d{2})$/.exec(raw);
    const y = match ? Number(match[1]) : year;
    const m = match ? Number(match[2]) : /^\d{1,2}$/.test(raw) ? Number(raw) : NaN;
    return y >= 1 && y <= 9999 && m >= 1 && m <= 12 ? y * 12 + m - 1 : null;
  };
  const start = index(config.date_start ?? bogotaYearMonth(now)), end = index(config.date_end ?? "now()");
  if (start === null || end === null) return { values: [], error: "Selecciona un período válido o una cantidad entera de días o meses desde hoy." };
  const limit = Number(config.max_iterations ?? 500);
  if (!Number.isInteger(limit) || limit < 1 || limit > 5000) return { values: [], error: "Máximo de iteraciones: usa un entero entre 1 y 5000." };
  const count = Math.max(0, end - start + 1);
  if (count > limit) return { values: [], error: `El rango contiene ${count} meses y supera el máximo de ${limit}.` };
  return { values: Array.from({ length: count }, (_, i) => `${String(Math.floor((start + i) / 12)).padStart(4, "0")}${String((start + i) % 12 + 1).padStart(2, "0")}`) };
}
