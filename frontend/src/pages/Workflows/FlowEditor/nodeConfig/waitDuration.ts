export type WaitDurationUnit = 1 | 60 | 3600;

export function isValidWaitSeconds(value: unknown): boolean {
  if (typeof value !== "number" && typeof value !== "string") return false;
  if (typeof value === "string" && !value.trim()) return false;
  return Number.isFinite(Number(value)) && Number(value) >= 0;
}

export function waitDurationDraft(seconds: unknown): { value: string; unit: WaitDurationUnit } {
  if (!isValidWaitSeconds(seconds)) return { value: String(seconds ?? ""), unit: 1 };
  const numericSeconds = Number(seconds);
  const unit = numericSeconds >= 3600 && numericSeconds % 3600 === 0
    ? 3600
    : numericSeconds >= 60 && numericSeconds % 60 === 0 ? 60 : 1;
  return { value: String(numericSeconds / unit), unit };
}

export function waitDurationSeconds(value: string, unit: WaitDurationUnit): number | null {
  if (!isValidWaitSeconds(value)) return null;
  const seconds = Number(value) * unit;
  return Number.isFinite(seconds) ? seconds : null;
}
