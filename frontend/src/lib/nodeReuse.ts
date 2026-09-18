import type { NodeExecution } from "./types";

export function formatNodeDurationMs(value?: number | null): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return "";
  if (value < 1000) return `${Math.round(value)}ms`;
  if (value < 60_000) return `${(value / 1000).toFixed(value < 10_000 ? 1 : 0).replace(/\.0$/, "")}s`;
  const seconds = Math.round(value / 1000);
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export function canvasNodeReuseData(node?: NodeExecution, executionIsActive = false) {
  const reused = node?.cache_reused === true && node.status === "success";
  return {
    flow_execution_cache_reused: reused,
    flow_execution_show_reused: reused && executionIsActive,
    flow_execution_reused_duration_ms: reused ? node.reused_duration_ms ?? null : null,
    flow_execution_reused_from_execution_id: reused ? node.reused_from_execution_id ?? null : null,
  };
}
