export type QualityRange = { grain: "month" | "day" | "year"; selection: "recent" | "fixed"; count: number | string; start: string; end: string };
export const qualityRange = (config: Record<string, unknown>): QualityRange => ({ grain: "month", selection: "recent", count: 6, start: "", end: "", ...(config.period_range as Partial<QualityRange> ?? {}) });
export const isQualityRange = (config: Record<string, unknown>) => config.period_mode === "range";

export function qualityRangePreview(config: Record<string, unknown>, now = new Date()): { labels: string[]; error: string } {
  if (![undefined, "pair", "range"].includes(config.period_mode as string | undefined)) return { labels: [], error: "Selecciona una modalidad de períodos válida." };
  if (!isQualityRange(config)) return { labels: [], error: "" };
  const { grain, selection, count, start, end } = qualityRange(config);
  const error = "Elige de 1 a 60 períodos, sin fechas futuras y con Desde anterior o igual a Hasta.";
  if (!["day", "month", "year"].includes(grain) || !["recent", "fixed"].includes(selection)) return { labels: [], error };
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Bogota", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const value = (key: string) => Number(parts.find((part) => part.type === key)?.value);
  const today = new Date(Date.UTC(value("year"), value("month") - 1, value("day")));
  const shift = (base: Date, offset: number) => grain === "day" ? new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate() + offset)) : grain === "month" ? new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + offset, 1)) : new Date(Date.UTC(base.getUTCFullYear() + offset, 0, 1));
  const parse = (raw: string) => {
    const pattern = grain === "day" ? /^\d{4}-\d{2}-\d{2}$/ : grain === "month" ? /^\d{4}-\d{2}$/ : /^\d{4}$/;
    const iso = raw + (grain === "day" ? "" : grain === "month" ? "-01" : "-01-01");
    const date = new Date(`${iso}T00:00:00Z`);
    return pattern.test(raw) && Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? date : null;
  };
  let last: Date | null, first: Date | null;
  if (selection === "recent") {
    if (!Number.isInteger(Number(count)) || Number(count) < 1 || Number(count) > 60) return { labels: [], error };
    last = shift(today, -1); first = shift(last, 1 - Number(count));
  } else { first = parse(start); last = parse(end); }
  if (!first || !last || first > last || last > today || first.getUTCFullYear() < 1000) return { labels: [], error };
  const labels: string[] = [];
  for (let current = first; current <= last && labels.length <= 60; current = shift(current, 1)) labels.push(current.toISOString().slice(0, grain === "day" ? 10 : grain === "month" ? 7 : 4));
  return labels.length <= 60 ? { labels, error: "" } : { labels: [], error };
}
