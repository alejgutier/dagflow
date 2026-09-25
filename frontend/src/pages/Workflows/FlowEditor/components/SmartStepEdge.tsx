import {
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  getStraightPath,
  type Edge,
  type EdgeProps,
  type EdgeTypes,
} from "@xyflow/react";

import type { EdgeIn } from "../../../../lib/types";

export const SMART_EDGE_TYPE = "smartstep";
export const STRAIGHT_EDGE_TYPE = "dagflow-straight";
export const STEP_EDGE_TYPE = "dagflow-step";

type FlowEdgeData = {
  condition?: EdgeIn["condition"];
  sourceLabel?: string;
  executionActive?: boolean;
  deemphasized?: boolean;
  insertionTarget?: boolean;
};

type FlowPoint = { x: number; y: number };

export function cleanEdgeData(edge: Edge, condition: EdgeIn["condition"]): FlowEdgeData {
  const current = (edge.data ?? {}) as FlowEdgeData;
  return {
    condition,
    ...(current.sourceLabel ? { sourceLabel: current.sourceLabel } : {}),
  };
}

function clampNumber(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function cubicPoint(p0: FlowPoint, p1: FlowPoint, p2: FlowPoint, p3: FlowPoint, t: number): FlowPoint {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return {
    x: mt2 * mt * p0.x + 3 * mt2 * t * p1.x + 3 * mt * t2 * p2.x + t2 * t * p3.x,
    y: mt2 * mt * p0.y + 3 * mt2 * t * p1.y + 3 * mt * t2 * p2.y + t2 * t * p3.y,
  };
}

function formatPathNumber(value: number) {
  return Number.isInteger(value) ? `${value}` : value.toFixed(2);
}

function smartEdgePath({
  sourceX,
  sourceY,
  targetX,
  targetY,
  pathOptions,
}: Pick<EdgeProps, "sourceX" | "sourceY" | "targetX" | "targetY" | "pathOptions">) {
  const offset = Math.max(34, Number((pathOptions as { offset?: number } | undefined)?.offset ?? 42));
  const horizontalGap = Math.abs(targetX - sourceX);
  const verticalGap = Math.abs(targetY - sourceY);
  const isBackward = sourceX > targetX;
  const naturalCurve =
    offset +
    horizontalGap * (isBackward ? 0.38 : 0.36) +
    verticalGap * (isBackward ? 0.12 : 0.10);
  const curve = clampNumber(naturalCurve, isBackward ? 92 : 68, isBackward ? 240 : 220);
  const start = { x: sourceX, y: sourceY };
  const sourceControl = { x: sourceX + curve, y: sourceY };
  const targetControl = { x: targetX - curve, y: targetY };
  const end = { x: targetX, y: targetY };
  const label = cubicPoint(start, sourceControl, targetControl, end, isBackward ? 0.54 : 0.52);
  return {
    path: [
      `M ${formatPathNumber(start.x)} ${formatPathNumber(start.y)}`,
      `C ${formatPathNumber(sourceControl.x)} ${formatPathNumber(sourceControl.y)}`,
      `${formatPathNumber(targetControl.x)} ${formatPathNumber(targetControl.y)}`,
      `${formatPathNumber(end.x)} ${formatPathNumber(end.y)}`,
    ].join(" "),
    labelX: label.x,
    labelY: label.y,
  };
}

function DagflowEdge(props: EdgeProps & { shape: "smooth" | "straight" | "step" }) {
  const smartPath = smartEdgePath({
    sourceX: props.sourceX,
    sourceY: props.sourceY,
    targetX: props.targetX,
    targetY: props.targetY,
    pathOptions: props.pathOptions,
  });
  const routedPath = props.shape === "straight"
    ? getStraightPath({ sourceX: props.sourceX, sourceY: props.sourceY, targetX: props.targetX, targetY: props.targetY })
    : props.shape === "step"
      ? getSmoothStepPath({
          sourceX: props.sourceX,
          sourceY: props.sourceY,
          sourcePosition: props.sourcePosition,
          targetX: props.targetX,
          targetY: props.targetY,
          targetPosition: props.targetPosition,
          borderRadius: 0,
          offset: (props.pathOptions as { offset?: number } | undefined)?.offset,
        })
      : null;
  const [path, labelX, labelY] = routedPath ?? [smartPath.path, smartPath.labelX, smartPath.labelY];
  const labelStyle = props.labelStyle as { fill?: string } | undefined;
  const labelBackgroundStyle = props.labelBgStyle as { fill?: string; stroke?: string } | undefined;
  const executionActive = Boolean((props.data as FlowEdgeData | undefined)?.executionActive);
  const deemphasized = Boolean((props.data as FlowEdgeData | undefined)?.deemphasized);
  const insertionTarget = Boolean((props.data as FlowEdgeData | undefined)?.insertionTarget);

  return (
    <>
      <BaseEdge
        id={props.id}
        path={path}
        markerStart={props.markerStart}
        markerEnd={props.markerEnd}
        interactionWidth={Math.max(32, Number(props.interactionWidth ?? 0))}
        style={props.style}
      />
      {executionActive && !deemphasized ? (
        <path
          d={path}
          className="dagflow-edge-activity"
          fill="none"
          aria-hidden="true"
        />
      ) : null}
      {insertionTarget ? (
        <EdgeLabelRenderer>
          <div
            className="dagflow-edge-insert-indicator nodrag nopan pointer-events-none flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-brand-500 text-lg font-bold leading-none text-white shadow-lg"
            style={{ position: "absolute", transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
            aria-hidden="true"
          >
            +
          </div>
        </EdgeLabelRenderer>
      ) : props.label ? (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan pointer-events-none rounded-md border px-1.5 py-0.5 text-[9px] font-extrabold leading-none shadow-sm"
            style={{
              position: "absolute",
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              color: labelStyle?.fill ?? "rgb(var(--ink-secondary))",
              background: labelBackgroundStyle?.fill ?? "rgb(var(--bg-panel))",
              borderColor: labelBackgroundStyle?.stroke ?? "rgb(var(--line))",
              opacity: 0.96,
            }}
          >
            {props.label}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

export const FLOW_EDGE_TYPES: EdgeTypes = {
  [SMART_EDGE_TYPE]: (props) => <DagflowEdge {...props} shape="smooth" />,
  [STRAIGHT_EDGE_TYPE]: (props) => <DagflowEdge {...props} shape="straight" />,
  [STEP_EDGE_TYPE]: (props) => <DagflowEdge {...props} shape="step" />,
};
