import { APP_TIME_ZONE } from "./workflowParameters";
import { formatBogotaDate } from "./bogotaTime";

const ISO_WITHOUT_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/;

export function parseApiDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const normalized = ISO_WITHOUT_ZONE.test(value) ? `${value}Z` : value;
  const date = new Date(normalized);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function formatDate(
  value: string | null | undefined,
  language: "es" | "en" = "es",
): string {
  if (!value) return "—";
  try {
    const d = parseApiDate(value);
    if (!d) return value;
    return d.toLocaleString(language === "en" ? "en-US" : "es-CO", {
      timeZone: APP_TIME_ZONE,
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return value;
  }
}

export function formatDuration(start?: string | null, end?: string | null): string {
  if (!start) return "—";
  const startMs = parseApiDate(start)?.getTime() ?? NaN;
  const endMs = end ? (parseApiDate(end)?.getTime() ?? NaN) : Date.now();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return "—";
  let s = Math.max(0, Math.floor((endMs - startMs) / 1000));
  const h = Math.floor(s / 3600);
  s = s % 3600;
  const m = Math.floor(s / 60);
  s = s % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

const WEEKDAYS_ES = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

export function describeFrequency(s: {
  frequency: string;
  run_at_time?: string | null;
  day_of_week?: number | null;
  day_of_month?: number | null;
  cron_expression?: string | null;
  run_once_at?: string | null;
}): string {
  const t = s.run_at_time || "00:00";
  switch (s.frequency) {
    case "once":
      return s.run_once_at ? `Una sola vez · ${formatBogotaDate(s.run_once_at)}` : "Una sola vez";
    case "hourly":
      return `Cada hora al :${t.split(":")[1] ?? "00"}`;
    case "daily":
      return `Diario a las ${t}`;
    case "weekly":
      return `Cada ${WEEKDAYS_ES[s.day_of_week ?? 0]} a las ${t}`;
    case "biweekly":
      return `Cada 2 semanas (${WEEKDAYS_ES[s.day_of_week ?? 0]}) a las ${t}`;
    case "monthly":
      return `Mensual el día ${s.day_of_month ?? 1} a las ${t}`;
    case "cron":
      return `cron: ${s.cron_expression ?? ""}`;
    default:
      return s.frequency;
  }
}
