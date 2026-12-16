import { bogotaDayKey } from "./bogotaTime";

export function validScheduleDay(day: string | null) {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const parsed = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(day) ? day : null;
}

export function scheduleActivityHref(id: number, day = bogotaDayKey(new Date()), executionId?: number) {
  const params = new URLSearchParams({ activity: String(id), day });
  if (executionId) params.set("run", String(executionId));
  return `/schedules?${params}`;
}

export function scheduleExecutionReturnState(id: number, day: string) {
  return { returnToSchedule: { id, day } };
}

export function readScheduleExecutionReturn(state: unknown, scheduleId: number | null) {
  if (!scheduleId || !state || typeof state !== "object" || !("returnToSchedule" in state)) return null;
  const value = state.returnToSchedule;
  if (!value || typeof value !== "object" || !("id" in value) || !("day" in value) || value.id !== scheduleId) return null;
  const day = typeof value.day === "string" ? validScheduleDay(value.day) : null;
  return day ? scheduleActivityHref(scheduleId, day) : null;
}
