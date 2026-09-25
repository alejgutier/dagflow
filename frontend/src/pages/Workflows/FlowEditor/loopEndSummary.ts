import type { NodeXCom } from "../../../lib/types";

export interface LoopIterationTiming {
  iteration: number;
  value: unknown;
  status: string;
  duration_ms: number;
}

export interface LoopEndSummary {
  totalDurationMs: number | null;
  totalIterations: number | null;
  successfulIterations: number | null;
  failedIterations: number | null;
  timings: LoopIterationTiming[];
}

function nonnegativeNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function isLoopIterationTiming(value: unknown): value is LoopIterationTiming {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return Number.isInteger(row.iteration)
    && Number(row.iteration) > 0
    && typeof row.status === "string"
    && nonnegativeNumber(row.duration_ms) !== null;
}

export function readLoopEndSummary(xcoms: NodeXCom[]): LoopEndSummary {
  const values = new Map(xcoms.map((item) => [item.key, item.value]));
  const rawTimings = values.get("loop_iteration_timings");
  return {
    totalDurationMs: nonnegativeNumber(values.get("loop_total_duration_ms")),
    totalIterations: nonnegativeNumber(values.get("iterations_total")),
    successfulIterations: nonnegativeNumber(values.get("iterations_success")),
    failedIterations: nonnegativeNumber(values.get("iterations_failed")),
    timings: Array.isArray(rawTimings)
      ? rawTimings.filter(isLoopIterationTiming).sort((a, b) => a.iteration - b.iteration)
      : [],
  };
}

export function loopIterationName(timing: LoopIterationTiming): string {
  if (timing.value === null || timing.value === undefined || timing.value === "") {
    return `#${timing.iteration}`;
  }
  return String(timing.value);
}
