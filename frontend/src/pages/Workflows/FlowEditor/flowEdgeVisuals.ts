import type { CSSProperties } from "react";
import type { Edge } from "@xyflow/react";

import type { EdgeIn, NodeType } from "../../../lib/types";
import { normalizeSensorOutputMode } from "./nodeConfig/sensorLoopConfig";

export function defaultSourceCondition(type: NodeType, config?: Record<string, unknown>): EdgeIn["condition"] {
  return type === "sensor" && normalizeSensorOutputMode(config) === "false" ? "on_failure" : "on_success";
}

export const EDGE_CONDITIONS: Array<{ value: EdgeIn["condition"]; label: string; color: string }> = [
  { value: "on_success", label: "OK", color: "rgb(var(--color-success))" },
  { value: "on_failure", label: "Error", color: "rgb(var(--color-error))" },
  { value: "always", label: "Always", color: "rgb(var(--ink-muted))" },
];

export function edgeConditionsForSource(sourceType?: NodeType) {
  if (sourceType === "flow_control") return EDGE_CONDITIONS.filter((condition) => condition.value === "on_success");
  return sourceType === "sensor" || sourceType === "human_approval"
    ? EDGE_CONDITIONS.filter((condition) => condition.value !== "always")
    : EDGE_CONDITIONS;
}

/**
 * Sensor routes are defined by their physical TRUE/FALSE output handles.
 * A regular click may select the edge, but must never move it to the other
 * handle because the inactive output can be hidden by the Sensor config.
 */
export function nextEdgeConditionForClick(
  current: EdgeIn["condition"],
  sourceType?: NodeType,
): EdgeIn["condition"] {
  if (sourceType === "sensor" || sourceType === "human_approval") return current;
  const availableConditions = edgeConditionsForSource(sourceType);
  const currentIndex = availableConditions.findIndex((condition) => condition.value === current);
  return availableConditions[(currentIndex + 1) % availableConditions.length]?.value ?? current;
}

export function canSetEdgeConditionInBulk(edge: Edge, sourceType?: NodeType): boolean {
  return Boolean(sourceType && !edge.sourceHandle && !sourceHandleForEdge("on_success", sourceType)
    && sourceType !== "loop_start" && sourceType !== "loop_end");
}

export const EDGE_STATUS_COLORS: Record<EdgeIn["condition"], string> = {
  on_success: "rgb(var(--color-success))",
  always: "rgb(var(--ink-muted))",
  on_failure: "rgb(var(--color-error))",
};

export function colorForEdge(condition: EdgeIn["condition"], _sourceType?: NodeType, _targetType?: NodeType) {
  return EDGE_STATUS_COLORS[condition] ?? EDGE_STATUS_COLORS.on_success;
}

export function labelColorForEdge(condition: EdgeIn["condition"], sourceType?: NodeType, targetType?: NodeType) {
  return condition === "always" ? "rgb(var(--ink-secondary))" : colorForEdge(condition, sourceType, targetType);
}

export function styleForCondition(cond: EdgeIn["condition"], sourceType?: NodeType, targetType?: NodeType): CSSProperties {
  const c = colorForEdge(cond, sourceType, targetType);
  const style: CSSProperties = {
    stroke: c,
    strokeWidth: cond === "always" ? 2.7 : 2.35,
    strokeLinecap: "round",
  };
  if (cond === "always") style.strokeDasharray = "8 6";
  return style;
}

export function edgeIdFromPayload(edge: EdgeIn, seen: Map<string, number>) {
  const base = `e_${edge.source_node_key}_${edge.target_node_key}`;
  const count = seen.get(base) ?? 0;
  seen.set(base, count + 1);
  return count === 0 ? base : `${base}_${count}`;
}

export function edgeLabelProps(condition: EdgeIn["condition"], sourceType?: NodeType, targetType?: NodeType) {
  const color = colorForEdge(condition, sourceType, targetType);
  const labelColor = labelColorForEdge(condition, sourceType, targetType);
  return {
    label: EDGE_CONDITIONS.find((c) => c.value === condition)?.label ?? condition,
    labelStyle: { fill: labelColor, fontSize: 9, fontWeight: 800 },
    labelShowBg: true,
    labelBgPadding: [6, 4] as [number, number],
    labelBgBorderRadius: 6,
    labelBgStyle: {
      fill: "rgb(var(--bg-panel))",
      fillOpacity: 0.92,
      stroke: color,
      strokeOpacity: condition === "always" ? 0.52 : 0.24,
      strokeWidth: 1,
    },
  };
}

export function edgePathOptions() {
  return {
    offset: 42,
  };
}

export function edgeRoutingOptions() {
  return edgePathOptions();
}

export function edgeLabelPropsForSource(condition: EdgeIn["condition"], sourceType?: NodeType, targetType?: NodeType) {
  if (sourceType !== "branch" && sourceType !== "sensor" && sourceType !== "human_approval") {
    return edgeLabelProps(condition, sourceType, targetType);
  }
  const label = sourceType === "human_approval"
    ? condition === "on_success"
      ? "APROBADO"
      : condition === "on_failure"
        ? "RECHAZADO"
        : "ALWAYS"
    : condition === "on_success"
      ? "TRUE"
      : condition === "on_failure"
        ? "FALSE"
        : "ALWAYS";
  const color =
    condition === "on_success"
      ? EDGE_STATUS_COLORS.on_success
      : condition === "on_failure"
        ? EDGE_STATUS_COLORS.on_failure
        : "rgb(var(--ink-secondary))";
  return {
    label,
    labelStyle: {
      fill: color,
      fontSize: 9,
      fontWeight: 800,
    },
    labelShowBg: true,
    labelBgPadding: [6, 4] as [number, number],
    labelBgBorderRadius: 6,
    labelBgStyle: {
      fill: "rgb(var(--bg-panel))",
      fillOpacity: 0.92,
      stroke: color,
      strokeOpacity: 0.24,
      strokeWidth: 1,
    },
  };
}

export function sourceHandleForEdge(
  condition: EdgeIn["condition"],
  sourceType?: NodeType,
  sourceConfig: Record<string, unknown> = {},
  outgoingOrdinal = 0,
) {
  if (sourceType === "branch") {
    if (condition === "on_failure") return "branch-false";
    if (condition === "on_success") return "branch-true";
  }
  if (sourceType === "sensor") {
    if (condition === "on_failure") return "sensor-false";
    if (condition === "on_success") return "sensor-true";
  }
  if (sourceType === "human_approval") {
    if (condition === "on_failure") return "approval-false";
    if (condition === "on_success") return "approval-true";
  }
  if (sourceType === "flow_control") {
    if (String(sourceConfig.mode ?? "join") !== "split") return "flow-joined";
    const count = Math.max(2, Math.min(5, Math.trunc(Number(sourceConfig.branch_count ?? 2) || 2)));
    return `flow-output-${Math.min(count, outgoingOrdinal + 1)}`;
  }
  return undefined;
}

export function conditionForSourceHandle(
  sourceType: NodeType | undefined,
  sourceHandle: string | null | undefined,
): EdgeIn["condition"] | null {
  if (sourceType === "branch") {
    if (sourceHandle === "branch-false") return "on_failure";
    if (sourceHandle === "branch-true") return "on_success";
    return null;
  }
  if (sourceType === "sensor") {
    if (sourceHandle === "sensor-false") return "on_failure";
    if (sourceHandle === "sensor-true") return "on_success";
    return null;
  }
  if (sourceType === "human_approval") {
    if (sourceHandle === "approval-false") return "on_failure";
    if (sourceHandle === "approval-true") return "on_success";
    return null;
  }
  return null;
}

export function conditionForFlowEdge(edge: Edge, sourceType?: NodeType): EdgeIn["condition"] {
  const handleCondition = conditionForSourceHandle(sourceType, edge.sourceHandle);
  if (handleCondition) return handleCondition;
  return ((edge.data as any)?.condition as EdgeIn["condition"]) ?? "on_success";
}
