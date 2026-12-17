import type { Connection, Edge, Node } from "@xyflow/react";
import { nanoid } from "nanoid";

import type { EdgeIn, NodeType } from "../../../lib/types";
import { compactNodeVisualSize } from "./canvasGeometry";
import { patchEtlConnectionConfig, patchLoopStartDatasetConfig, targetHandleForEtlEdge } from "./etlConnectionGraph";
import { defaultSourceCondition, edgeLabelPropsForSource, edgePathOptions, conditionForFlowEdge, sourceHandleForEdge, styleForCondition } from "./flowEdgeVisuals";
import type { SfNodeData } from "./flowEditorTypes";
import { normalizeUnionTargetEdges } from "./flowUnionEdges";

const DEFAULT_INSERTION_CLEARANCE = 48;

function insertionClearance(nodes: Node[], edges: Edge[], original: Edge, axis: "x" | "y", direction: 1 | -1): number {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const sizeKey = axis === "x" ? "width" : "height";
  const otherAxis = axis === "x" ? "y" : "x";
  const otherSizeKey = axis === "x" ? "height" : "width";
  const gaps: number[] = [];
  for (const edge of edges) {
    if (edge.id === original.id) continue;
    if (edge.target !== original.source && edge.source !== original.target) continue;
    const from = nodeById.get(edge.source);
    const to = nodeById.get(edge.target);
    if (!from || !to) continue;
    if ((from.data as SfNodeData).type === "loop_end" && (to.data as SfNodeData).type === "loop_start") continue;
    const fromSize = compactNodeVisualSize(from);
    const toSize = compactNodeVisualSize(to);
    const fromCrossCenter = from.position[otherAxis] + fromSize[otherSizeKey] / 2;
    const toCrossCenter = to.position[otherAxis] + toSize[otherSizeKey] / 2;
    if (Math.abs(fromCrossCenter - toCrossCenter) > Math.min(fromSize[otherSizeKey], toSize[otherSizeKey]) / 2) continue;
    const gap = direction === 1
      ? to.position[axis] - (from.position[axis] + fromSize[sizeKey])
      : from.position[axis] - (to.position[axis] + toSize[sizeKey]);
    if (gap > 0) gaps.push(gap);
  }
  if (gaps.length === 0) return DEFAULT_INSERTION_CLEARANCE;
  gaps.sort((a, b) => a - b);
  const midpoint = Math.floor(gaps.length / 2);
  const typical = gaps.length % 2 === 0 ? (gaps[midpoint - 1] + gaps[midpoint]) / 2 : gaps[midpoint];
  return Math.max(24, Math.min(96, typical));
}

function makeRoomForInsertedNode(nodes: Node[], edges: Edge[], original: Edge, insertedId: string): Node[] {
  const source = nodes.find((node) => node.id === original.source);
  const target = nodes.find((node) => node.id === original.target);
  const inserted = nodes.find((node) => node.id === insertedId);
  if (!source || !target || !inserted) return nodes;

  const sourceSize = compactNodeVisualSize(source);
  const targetSize = compactNodeVisualSize(target);
  const insertedSize = compactNodeVisualSize(inserted);
  const sourceCenter = {
    x: source.position.x + sourceSize.width / 2,
    y: source.position.y + sourceSize.height / 2,
  };
  const targetCenter = {
    x: target.position.x + targetSize.width / 2,
    y: target.position.y + targetSize.height / 2,
  };
  const axis = Math.abs(targetCenter.x - sourceCenter.x) >= Math.abs(targetCenter.y - sourceCenter.y) ? "x" : "y";
  const direction: 1 | -1 = targetCenter[axis] >= sourceCenter[axis] ? 1 : -1;
  const clearance = insertionClearance(nodes, edges, original, axis, direction);
  const sizeKey = axis === "x" ? "width" : "height";
  const sourceStart = source.position[axis];
  const targetStart = target.position[axis];
  const sourceEnd = sourceStart + sourceSize[sizeKey];
  const targetEnd = targetStart + targetSize[sizeKey];
  const availableSpace = direction === 1 ? targetStart - sourceEnd : sourceStart - targetEnd;
  const requiredSpace = insertedSize[sizeKey] + clearance * 2;
  const displacement = Math.max(0, requiredSpace - availableSpace) * direction;

  // Move the target's continuation as a unit. A loop return is a control edge,
  // not a reason to pull Loop Start (and its upstream nodes) along with it.
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const successors = new Map<string, string[]>();
  for (const edge of edges) {
    const from = nodeById.get(edge.source);
    const to = nodeById.get(edge.target);
    if (!from || !to) continue;
    const fromType = (from.data as SfNodeData).type;
    const toType = (to.data as SfNodeData).type;
    if (fromType === "loop_end" && toType === "loop_start") continue;
    successors.set(edge.source, [...(successors.get(edge.source) ?? []), edge.target]);
  }
  const shifted = new Set<string>();
  const addContinuation = (startId: string) => {
    const pending = [startId];
    while (pending.length > 0) {
      const id = pending.pop()!;
      if (id === original.source || id === insertedId || shifted.has(id)) continue;
      shifted.add(id);
      pending.push(...(successors.get(id) ?? []));
    }
  };
  if (displacement !== 0) {
    addContinuation(target.id);
    // Preserve spacing if the moved continuation would land on another node
    // in the same lane, even when that node belongs to a different branch.
    let added = true;
    while (added) {
      added = false;
      for (const moving of nodes) {
        if (!shifted.has(moving.id)) continue;
        const movingSize = compactNodeVisualSize(moving);
        for (const other of nodes) {
          if (other.id === original.source || other.id === insertedId || shifted.has(other.id)) continue;
          if ((other.position[axis] - targetStart) * direction < 0) continue;
          const otherSize = compactNodeVisualSize(other);
          const xClearance = axis === "x" ? clearance : 0;
          const yClearance = axis === "y" ? clearance : 0;
          const overlapsX = moving.position.x + (axis === "x" ? displacement : 0) < other.position.x + otherSize.width + xClearance
            && moving.position.x + (axis === "x" ? displacement : 0) + movingSize.width + xClearance > other.position.x;
          const overlapsY = moving.position.y + (axis === "y" ? displacement : 0) < other.position.y + otherSize.height + yClearance
            && moving.position.y + (axis === "y" ? displacement : 0) + movingSize.height + yClearance > other.position.y;
          if (!overlapsX || !overlapsY) continue;
          addContinuation(other.id);
          added = true;
        }
      }
    }
  }

  const movedTargetStart = targetStart + displacement;
  const movedTargetEnd = targetEnd + displacement;
  const lower = direction === 1 ? sourceEnd + clearance : movedTargetEnd + clearance;
  const upper = direction === 1
    ? movedTargetStart - insertedSize[sizeKey] - clearance
    : sourceStart - insertedSize[sizeKey] - clearance;
  const insertedStart = Math.max(lower, Math.min(upper, inserted.position[axis]));
  return nodes.map((node) => {
    if (node.id === insertedId) return { ...node, position: { ...node.position, [axis]: insertedStart } };
    if (shifted.has(node.id)) return { ...node, position: { ...node.position, [axis]: node.position[axis] + displacement } };
    return node;
  });
}

export function canInsertPaletteNodeOnEdge(type: NodeType, edge: Edge, nodes: Node[], insideSuperNode = false): boolean {
  if (insideSuperNode && type === "super_node") return false;
  const source = nodes.find((node) => node.id === edge.source);
  const target = nodes.find((node) => node.id === edge.target);
  if (!source || !target || source.id === target.id) return false;
  const sourceType = (source.data as SfNodeData).type;
  const targetData = target.data as SfNodeData;
  // The return edge controls iteration; splitting it would destroy the loop.
  if (sourceType === "loop_end" && targetData.type === "loop_start") return false;
  return true;
}

export function canInsertExistingNodeOnEdge(nodeId: string, edge: Edge, nodes: Node[], edges: Edge[], insideSuperNode = false): boolean {
  const existing = nodes.find((node) => node.id === nodeId);
  if (!existing || edge.source === nodeId || edge.target === nodeId) return false;
  // Repositioning a connected node would silently change its existing routes.
  // An isolated node can be spliced into the chosen connection unambiguously.
  if (edges.some((item) => item.source === nodeId || item.target === nodeId)) return false;
  return canInsertPaletteNodeOnEdge((existing.data as SfNodeData).type, edge, nodes, insideSuperNode);
}

export function insertExistingNodeOnEdge(nodes: Node[], edges: Edge[], nodeId: string, edgeId: string, insideSuperNode = false) {
  const existing = nodes.find((node) => node.id === nodeId);
  const original = edges.find((edge) => edge.id === edgeId);
  if (!existing || !original || !canInsertExistingNodeOnEdge(nodeId, original, nodes, edges, insideSuperNode)) return null;
  return insertPaletteNodeOnEdge(nodes.filter((node) => node.id !== nodeId), edges, existing, edgeId);
}

export function insertPaletteNodeOnEdge(nodes: Node[], edges: Edge[], inserted: Node, edgeId: string): {
  nodes: Node[];
  edges: Edge[];
} | null {
  const original = edges.find((edge) => edge.id === edgeId);
  const insertedData = inserted.data as SfNodeData;
  if (!original || !canInsertPaletteNodeOnEdge(insertedData.type, original, nodes)) return null;
  const sourceData = nodes.find((node) => node.id === original.source)?.data as SfNodeData | undefined;
  const targetData = nodes.find((node) => node.id === original.target)?.data as SfNodeData | undefined;
  if (!sourceData || !targetData) return null;

  const firstCondition = conditionForFlowEdge(original, sourceData.type);
  const secondCondition = defaultSourceCondition(insertedData.type, insertedData.config);
  const firstConnection: Connection = {
    source: original.source,
    sourceHandle: original.sourceHandle ?? sourceHandleForEdge(firstCondition, sourceData.type, sourceData.config ?? {}) ?? null,
    target: inserted.id,
    targetHandle: targetHandleForEtlEdge({
      source_node_key: original.source,
      target_node_key: inserted.id,
      condition: firstCondition,
      label: null,
    }, insertedData.type, insertedData.config ?? {}, 0) ?? null,
  };
  const secondConnection: Connection = {
    source: inserted.id,
    sourceHandle: sourceHandleForEdge(secondCondition, insertedData.type, insertedData.config ?? {}) ?? null,
    target: original.target,
    targetHandle: original.targetHandle ?? null,
  };
  const originalPathOptions = (original as Edge & { pathOptions?: ReturnType<typeof edgePathOptions> }).pathOptions;
  const makeEdge = (connection: Connection, condition: EdgeIn["condition"], sourceType: NodeType, targetType: NodeType): Edge => ({
    ...connection,
    id: `e_${nanoid(8)}`,
    type: original.type ?? "smoothstep",
    data: { condition },
    ...edgeLabelPropsForSource(condition, sourceType, targetType),
    pathOptions: originalPathOptions ?? edgePathOptions(),
    animated: false,
    style: styleForCondition(condition, sourceType, targetType),
  } as Edge);
  const nextEdges = normalizeUnionTargetEdges([
    ...edges.filter((edge) => edge.id !== edgeId),
    makeEdge(firstConnection, firstCondition, sourceData.type, insertedData.type),
    makeEdge(secondConnection, secondCondition, insertedData.type, targetData.type),
  ], [...nodes, inserted]);
  const normalizedFirst = nextEdges.find((edge) => edge.source === firstConnection.source && edge.target === firstConnection.target);
  const normalizedSecond = nextEdges.find((edge) => edge.source === secondConnection.source && edge.target === secondConnection.target);
  let nextNodes = [...nodes, inserted];
  if (normalizedFirst) {
    const connection = {
      ...firstConnection,
      targetHandle: normalizedFirst.targetHandle ?? firstConnection.targetHandle,
    };
    nextNodes = patchEtlConnectionConfig(nextNodes, connection, nextEdges);
    nextNodes = patchLoopStartDatasetConfig(nextNodes, connection, nextEdges);
  }
  if (normalizedSecond) {
    const connection = {
      ...secondConnection,
      targetHandle: normalizedSecond.targetHandle ?? secondConnection.targetHandle,
    };
    nextNodes = patchEtlConnectionConfig(nextNodes, connection, nextEdges);
    nextNodes = patchLoopStartDatasetConfig(nextNodes, connection, nextEdges);
  }
  return { nodes: makeRoomForInsertedNode(nextNodes, edges, original, inserted.id), edges: nextEdges };
}

/** Locate the rendered path rather than guessing from node centers or straight lines. */
export function insertionEdgeAtClientPoint(
  surface: HTMLElement | null,
  clientX: number,
  clientY: number,
  eligibleEdgeIds: ReadonlySet<string>,
  radius = 26,
  draggedNodeId?: string,
): string | null {
  if (!surface || eligibleEdgeIds.size === 0) return null;
  const hit = surface.ownerDocument.elementFromPoint(clientX, clientY);
  if (hit && surface.contains(hit)) {
    if (hit.closest(".react-flow__panel")) return null;
    const hitNode = hit.closest<HTMLElement>(".react-flow__node[data-id]");
    if (hitNode && (!draggedNodeId || hitNode.dataset?.id !== draggedNodeId)) return null;
    const direct = hit.closest<SVGGElement>(".react-flow__edge[data-id]");
    const directId = direct?.dataset.id;
    if (directId && eligibleEdgeIds.has(directId)) return directId;
  }

  let nearestId: string | null = null;
  let nearestDistance = radius;
  for (const group of surface.querySelectorAll<SVGGElement>(".react-flow__edge[data-id]")) {
    const id = group.dataset.id;
    if (!id || !eligibleEdgeIds.has(id)) continue;
    const path = group.querySelector<SVGPathElement>(".react-flow__edge-path");
    if (!path) continue;
    const bounds = path.getBoundingClientRect();
    if (clientX < bounds.left - radius || clientX > bounds.right + radius || clientY < bounds.top - radius || clientY > bounds.bottom + radius) continue;
    const matrix = path.getScreenCTM();
    if (!matrix) continue;
    try {
      const length = path.getTotalLength();
      const samples = Math.max(12, Math.min(64, Math.ceil(length / 12)));
      for (let index = 0; index <= samples; index += 1) {
        const point = path.getPointAtLength((length * index) / samples);
        const x = matrix.a * point.x + matrix.c * point.y + matrix.e;
        const y = matrix.b * point.x + matrix.d * point.y + matrix.f;
        const distance = Math.hypot(clientX - x, clientY - y);
        if (distance < nearestDistance) {
          nearestDistance = distance;
          nearestId = id;
        }
      }
    } catch {
      // An edge can disappear while React Flow is reconciling the canvas.
    }
  }
  return nearestId;
}
