import type { Edge, Node } from "@xyflow/react";

import { compactNodeVisualSize } from "./canvasGeometry";
import type { SfNodeData } from "./flowEditorTypes";
import { conditionForFlowEdge } from "./flowEdgeVisuals";
import { isDatasetProducerNodeType } from "./flowRuntimeState";

export type NodeDeletionPlan = {
  hasExternalConnections: boolean;
  bridge: { incoming: Edge; outgoing: Edge } | null;
  tailBridge: { incoming: Edge; outgoing: Edge } | null;
  additionalNodeIds: string[];
};

/** Only offer a bypass when the selection is one unambiguous, linear path. */
export function planNodeDeletion(nodes: Node[], edges: Edge[], nodeIds: ReadonlySet<string>): NodeDeletionPlan {
  const selected = new Set(nodes.filter((node) => nodeIds.has(node.id)).map((node) => node.id));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const isLoopReturn = (edge: Edge) =>
    (byId.get(edge.source)?.data as SfNodeData | undefined)?.type === "loop_end" &&
    (byId.get(edge.target)?.data as SfNodeData | undefined)?.type === "loop_start";
  const incoming = edges.filter((edge) => !selected.has(edge.source) && selected.has(edge.target) && !isLoopReturn(edge));
  const outgoing = edges.filter((edge) => selected.has(edge.source) && !selected.has(edge.target));
  const hasExternalConnections = edges.some((edge) => selected.has(edge.source) !== selected.has(edge.target));
  const unavailable: NodeDeletionPlan = { hasExternalConnections, bridge: null, tailBridge: null, additionalNodeIds: [] };
  if (selected.size === 0 || incoming.length !== 1 || outgoing.length !== 1) return unavailable;

  const excludedTypes = new Set(["loop_end", "flow_control", "sensor", "human_approval"]);
  if ([...selected].some((id) => excludedTypes.has(String((byId.get(id)?.data as SfNodeData | undefined)?.type)))) return unavailable;
  const selectedBranches = [...selected].filter((id) => (byId.get(id)?.data as SfNodeData | undefined)?.type === "branch");
  // A Branch can be bypassed only when its sole connected continuation is the
  // true route and it is the final selected node. Other branch shapes remain ambiguous.
  if (selectedBranches.length > 0 &&
      (selectedBranches.length !== 1 || selectedBranches[0] !== outgoing[0].source ||
       conditionForFlowEdge(outgoing[0], "branch") !== "on_success")) return unavailable;
  if (incoming[0].source === outgoing[0].target) return unavailable;
  if (edges.some((edge) => edge.source === incoming[0].source && edge.target === outgoing[0].target)) return unavailable;
  if (edges.some((edge) => !selected.has(edge.source) && edge.target === outgoing[0].target && edge.id !== outgoing[0].id)) return unavailable;

  const internal = edges.filter((edge) => selected.has(edge.source) && selected.has(edge.target));
  if (internal.length !== selected.size - 1) return unavailable;
  if ([...internal, outgoing[0]].some((edge) => {
    const sourceType = (byId.get(edge.source)?.data as SfNodeData | undefined)?.type;
    return conditionForFlowEdge(edge, sourceType) !== "on_success";
  })) return unavailable;

  const nextBySource = new Map<string, string>();
  for (const edge of internal) {
    if (nextBySource.has(edge.source)) return unavailable;
    nextBySource.set(edge.source, edge.target);
  }
  const traversed = new Set<string>();
  let cursor: string | undefined = incoming[0].target;
  while (cursor && !traversed.has(cursor)) {
    traversed.add(cursor);
    cursor = nextBySource.get(cursor);
  }
  if (traversed.size !== selected.size || !traversed.has(outgoing[0].source)) return unavailable;

  const targetData = byId.get(outgoing[0].target)?.data as SfNodeData | undefined;
  const sourceData = byId.get(incoming[0].source)?.data as SfNodeData | undefined;
  const selectedLoopStarts = [...selected].filter((id) => (byId.get(id)?.data as SfNodeData | undefined)?.type === "loop_start");
  if (selectedLoopStarts.length > 1 || (selectedLoopStarts.length === 1 && incoming[0].target !== selectedLoopStarts[0])) return unavailable;
  if (sourceData?.type === "loop_end" && targetData?.type === "loop_start") return unavailable;
  if (targetData?.type === "loop_start" &&
      String(targetData.config?.iteration_mode ?? "").toLowerCase() === "dataset_column" &&
      !isDatasetProducerNodeType(sourceData?.type)) return unavailable;

  // A loop return is intentional; other reverse paths would create a new cycle.
  const remaining = edges.filter((edge) => !selected.has(edge.source) && !selected.has(edge.target));
  const pending = [outgoing[0].target];
  const reached = new Set<string>();
  while (pending.length > 0) {
    const id = pending.pop()!;
    if (id === incoming[0].source) return unavailable;
    if (reached.has(id)) continue;
    reached.add(id);
    for (const edge of remaining) {
      if (edge.source !== id) continue;
      const fromType = (byId.get(edge.source)?.data as SfNodeData | undefined)?.type;
      const toType = (byId.get(edge.target)?.data as SfNodeData | undefined)?.type;
      if (fromType !== "loop_end" || toType !== "loop_start") pending.push(edge.target);
    }
  }
  if (selectedLoopStarts.length === 0) {
    return { hasExternalConnections, bridge: { incoming: incoming[0], outgoing: outgoing[0] }, tailBridge: null, additionalNodeIds: [] };
  }

  // Removing Loop Start also requires removing its matching Loop End. Follow
  // the surviving single path so the dialog can state this additional deletion.
  let previous: Edge = outgoing[0];
  let currentId = outgoing[0].target;
  const loopPath = new Set<string>();
  while (true) {
    if (loopPath.has(currentId)) return unavailable;
    loopPath.add(currentId);
    const currentData = byId.get(currentId)?.data as SfNodeData | undefined;
    if (!currentData || currentData.type === "loop_start") return unavailable;
    if (edges.filter((edge) => edge.target === currentId && !isLoopReturn(edge)).length !== 1) return unavailable;
    if (currentData.type === "loop_end") break;
    const next = edges.filter((edge) => edge.source === currentId && !isLoopReturn(edge));
    if (next.length !== 1 || conditionForFlowEdge(next[0], currentData.type) !== "on_success") return unavailable;
    previous = next[0];
    currentId = next[0].target;
  }
  const endId = currentId;
  const afterEnd = edges.filter((edge) => edge.source === endId && !isLoopReturn(edge));
  if (afterEnd.length > 1) return unavailable;
  if (afterEnd.length === 1 &&
      (conditionForFlowEdge(afterEnd[0], "loop_end") !== "on_success" ||
       edges.some((edge) => edge.source !== endId && edge.target === afterEnd[0].target))) return unavailable;
  if (outgoing[0].target === endId) {
    // There is no surviving body node between the deleted start and end.
    if (afterEnd.length !== 1) return unavailable;
    return {
      hasExternalConnections,
      bridge: { incoming: incoming[0], outgoing: afterEnd[0] },
      tailBridge: null,
      additionalNodeIds: [endId],
    };
  }
  return {
    hasExternalConnections,
    bridge: { incoming: incoming[0], outgoing: outgoing[0] },
    tailBridge: afterEnd.length === 1 ? { incoming: previous, outgoing: afterEnd[0] } : null,
    additionalNodeIds: [endId],
  };
}

/** Close the visual gap when the surviving continuation has no other upstream branch. */
export function compactAfterNodeDeletion(nodes: Node[], edges: Edge[], bridge: NonNullable<NodeDeletionPlan["bridge"]>, originalNodes: Node[]): Node[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const source = byId.get(bridge.incoming.source);
  const target = byId.get(bridge.outgoing.target);
  if (!source || !target) return nodes;
  const sourceSize = compactNodeVisualSize(source);
  const targetSize = compactNodeVisualSize(target);
  const horizontal = Math.abs(target.position.x - source.position.x) >= Math.abs(target.position.y - source.position.y);
  const axis = horizontal ? "x" : "y";
  const size = horizontal ? "width" : "height";
  const sourceEnd = source.position[axis] + sourceSize[size];
  if (target.position[axis] <= sourceEnd) return nodes;
  const originalById = new Map(originalNodes.map((node) => [node.id, node]));
  const selectedEntry = originalById.get(bridge.incoming.target);
  const selectedExit = originalById.get(bridge.outgoing.source);
  const gaps = [
    selectedEntry ? selectedEntry.position[axis] - sourceEnd : 0,
    selectedExit ? target.position[axis] - selectedExit.position[axis] - compactNodeVisualSize(selectedExit)[size] : 0,
  ].filter((gap) => gap >= 24 && gap <= 120);
  const clearance = gaps.length > 0 ? gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length : 48;
  const shift = sourceEnd + clearance - target.position[axis];
  if (shift >= -1) return nodes;

  const moving = new Set<string>();
  const pending = [target.id];
  while (pending.length > 0) {
    const id = pending.pop()!;
    if (id === source.id || moving.has(id)) continue;
    moving.add(id);
    for (const edge of edges) {
      if (edge.source !== id) continue;
      const fromType = (byId.get(edge.source)?.data as SfNodeData | undefined)?.type;
      const toType = (byId.get(edge.target)?.data as SfNodeData | undefined)?.type;
      if (fromType !== "loop_end" || toType !== "loop_start") pending.push(edge.target);
    }
  }
  if (edges.some((edge) => moving.has(edge.target) && !moving.has(edge.source) && edge.source !== source.id)) return nodes;
  const moved = nodes.map((node) => moving.has(node.id)
    ? { ...node, position: { ...node.position, [axis]: node.position[axis] + shift } }
    : node);
  for (const item of moved.filter((node) => moving.has(node.id))) {
    const itemSize = compactNodeVisualSize(item);
    for (const other of moved.filter((node) => !moving.has(node.id))) {
      if (other.id === source.id) continue;
      const otherSize = compactNodeVisualSize(other);
      if (item.position.x < other.position.x + otherSize.width + 16 &&
          item.position.x + itemSize.width + 16 > other.position.x &&
          item.position.y < other.position.y + otherSize.height + 16 &&
          item.position.y + itemSize.height + 16 > other.position.y) return nodes;
    }
  }
  return moved;
}
