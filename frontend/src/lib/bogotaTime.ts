import { APP_TIME_ZONE } from "./workflowParameters";

const BOGOTA_OFFSET = "-05:00";
const NAIVE_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;

type BogotaDateParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

function partsFor(date: Date): BogotaDateParts {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: APP_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  return {
    year: value("year"),
    month: value("month"),
    day: value("day"),
    hour: value("hour"),
    minute: value("minute"),
    second: value("second"),
  };
}

/** Parse scheduler wall-clock values as Bogotá time, never as browser-local time. */
export function parseBogotaDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const normalized = NAIVE_DATE_TIME.test(value) ? `${value}${BOGOTA_OFFSET}` : value;
  const date = new Date(normalized);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function formatBogotaDate(
  value: string | null | undefined,
  language: "es" | "en" = "es",
  showSeconds = false,
): string {
  const date = parseBogotaDate(value);
  if (!date) return value || "—";
  return date.toLocaleString(language === "en" ? "en-US" : "es-CO", {
    timeZone: APP_TIME_ZONE,
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: showSeconds ? "2-digit" : undefined,
  });
}

export function bogotaDayKey(value: Date | string): string {
  const date = typeof value === "string" ? parseBogotaDate(value) : value;
  if (!date || !Number.isFinite(date.getTime())) return "";
  const parts = partsFor(date);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

export function bogotaTimeLabel(value: string, language: "es" | "en" = "es", showSeconds = false): string {
  const date = parseBogotaDate(value);
  if (!date) return value;
  return date.toLocaleTimeString(language === "en" ? "en-US" : "es-CO", {
    timeZone: APP_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    second: showSeconds ? "2-digit" : undefined,
  });
}

/** A UTC-backed Date used only as a timezone-neutral civil calendar value. */
export function bogotaTodayCivilDate(now = new Date()): Date {
  const parts = partsFor(now);
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
}

export function civilDateTimeFromBogotaNow(now = new Date()): Date {
  const parts = partsFor(now);
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second));
}

export function bogotaDateTimeInput(value: string | null | undefined): string {
  const date = parseBogotaDate(value);
  return date ? civilDateTimeFromBogotaNow(date).toISOString().slice(0, 19) : "";
}

export const BOGOTA_TIME_ZONE_LABEL = "UTC-5 · Bogotá";
