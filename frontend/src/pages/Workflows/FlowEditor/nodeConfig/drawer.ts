import type { NodeType } from "../../../../lib/types";

export const NODE_CONFIG_DRAWER_WIDTH_KEY = "dagflow.nodeConfigDrawerWidth";

export function defaultNodeConfigDrawerWidth(
  type: NodeType,
  viewportWidth = typeof window === "undefined" ? 1440 : window.innerWidth,
) {
  if (type === "python_project") return Math.max(920, Math.round(viewportWidth * 0.72));
  if (type === "python_script") return 1040;
  if (type === "atlas_generator_yaml") return 860;
  if (type === "sparky") return 820;
  if (type === "harbor") return 760;
  if (type === "run_cdp_job") return 720;
  if (type === "query_lz") return 860;
  if (type === "data_quality_lz") return 900;
  if (type === "loop_start") return Math.max(960, Math.round(viewportWidth * 0.72));
  return 560;
}

export function clampNodeConfigDrawerWidth(width: number, fallback: number) {
  const viewportWidth = typeof window === "undefined" ? fallback + 80 : window.innerWidth;
  const minWidth = viewportWidth < 760 ? viewportWidth : 420;
  const maxWidth = Math.max(minWidth, viewportWidth - 32);
  const next = Number.isFinite(width) ? width : fallback;
  return Math.max(minWidth, Math.min(maxWidth, next));
}
