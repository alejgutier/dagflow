import { parseApiDate } from "../../../lib/format";
import type { ExecutionCanvas, ExecutionCanvasGraph, ExecutionCanvasNode } from "../../../lib/types";
import type { CanvasRunSummary } from "./components/CanvasExecutionPicker";

export type CanvasReviewLocation = { path: string[]; nodeKey: string | null };
export type CanvasReviewRequest = CanvasReviewLocation & { run: CanvasRunSummary };

export function canvasAtPath(root: ExecutionCanvas | undefined, path: string[]) {
  const trail: ExecutionCanvasNode[] = [];
  let canvas = root;
  for (const key of path) {
    const container = canvas?.nodes.find((node) => node.node_key === key);
    if (!canvas || !container?.internal_graph) break;
    trail.push(container);
    canvas = { ...canvas, ...container.internal_graph };
  }
  return { canvas, trail, trailKeys: trail.map((node) => node.node_key) };
}

export function firstCanvasFailure(graph: ExecutionCanvasGraph): CanvasReviewLocation | null {
  const result: { first?: { at: number; location: CanvasReviewLocation } } = {};
  const visit = (level: ExecutionCanvasGraph, path: string[]) => {
    for (const node of level.nodes) {
      if (node.internal_graph) visit(node.internal_graph, [...path, node.node_key]);
      if (!node.failure) continue;
      const at = parseApiDate(node.run?.finished_at)?.getTime() ?? Infinity;
      if (!result.first || at < result.first.at) result.first = { at, location: { path, nodeKey: node.node_key } };
    }
  };
  visit(graph, []);
  return result.first?.location ?? null;
}

export function canvasSkipReason(
  graph: ExecutionCanvasGraph,
  node: ExecutionCanvasNode,
): { upstream: string; expected: "success" | "failure" | "true" | "false" } | null {
  if (node.run?.status !== "skipped" || node.type === "send_email" || node.type === "flow_control") return null;
  const incoming = graph.edges.filter((edge) => edge.target_node_key === node.node_key);
  if (incoming.length !== 1 || incoming[0].condition === "always" || incoming[0].route !== "unused") return null;
  const edge = incoming[0];
  const parent = graph.nodes.find((candidate) => candidate.node_key === edge.source_node_key);
  if (!parent?.run) return null;
  const onSuccess = edge.condition === "on_success";
  if (parent.type === "branch" && parent.decision) {
    if ((parent.decision === "true" && !onSuccess) || (parent.decision === "false" && onSuccess)) {
      return { upstream: parent.name, expected: onSuccess ? "true" : "false" };
    }
    return null;
  }
  if (parent.type === "sensor" || parent.type === "human_approval") return null;
  if ((onSuccess && parent.failure) || (!onSuccess && parent.run.status === "success")) {
    return { upstream: parent.name, expected: onSuccess ? "success" : "failure" };
  }
  return null;
}
