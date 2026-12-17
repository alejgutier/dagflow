import type { Connection, Edge, Node } from "@xyflow/react";

import type { NodeType } from "../../../lib/types";
import { canInsertExistingNodeOnEdge, canInsertPaletteNodeOnEdge } from "./edgeInsertion";
import { defaultSourceCondition, sourceHandleForEdge } from "./flowEdgeVisuals";
import type { SfNodeData } from "./flowEditorTypes";
import { downstreamNodeKeys, upstreamNodeKeys } from "./flowGraphAlgorithms";
import { targetPortsForNode } from "./nodeTypes";

export type QuickConnectPort = { nodeId: string; handleId: string | null; direction: "source" | "target" };
export type QuickConnectChoice = { kind: "new"; type: NodeType } | { kind: "existing"; nodeId: string };
type QuickConnectContext = { origin: Node; insertion: Edge | null };

export function quickConnectContext(port: QuickConnectPort, nodes: Node[], edges: Edge[]): QuickConnectContext | null {
  const origin = nodes.find((node) => node.id === port.nodeId && node.type === "dagflow" && !node.hidden);
  if (!origin) return null;
  const data = origin.data as SfNodeData;
  const occupied = port.direction === "target"
    ? edges.filter((edge) => edge.target === origin.id && (edge.targetHandle ?? null) === port.handleId)
    : data.type === "flow_control"
      ? edges.filter((edge) => edge.source === origin.id && (edge.sourceHandle ?? null) === port.handleId)
      : [];
  if (occupied.length > 1) return null;
  if (occupied.length === 0) {
    // The editor packs numbered ETL and Flow Control handles in order.
    if (port.direction === "target" && (data.type === "etl_union" || data.type === "flow_control")) {
      if (freeTargetHandle(origin, edges)?.id !== port.handleId) return null;
    }
    if (port.direction === "source" && data.type === "flow_control" && freeSourceHandle(origin, edges) !== port.handleId) return null;
  }
  return { origin, insertion: occupied[0] ?? null };
}

function freeTargetHandle(node: Node, edges: Edge[]) {
  const { type, config } = node.data as SfNodeData;
  const occupied = new Set(edges.filter((edge) => edge.target === node.id).map((edge) => edge.targetHandle ?? null));
  return targetPortsForNode(type, config).find((port) => !occupied.has(port.id ?? null));
}

function freeSourceHandle(node: Node, edges: Edge[]): string | null | undefined {
  const { type, config = {} } = node.data as SfNodeData;
  const output = defaultSourceCondition(type, config);
  if (type !== "flow_control") return sourceHandleForEdge(output, type, config) ?? null;
  const occupied = new Set(edges.filter((edge) => edge.source === node.id).map((edge) => edge.sourceHandle));
  const count = config.mode === "split" ? Math.max(2, Math.min(5, Math.trunc(Number(config.branch_count) || 2))) : 1;
  return Array.from({ length: count }, (_, index) => sourceHandleForEdge(output, type, config, index))
    .find((handle) => !occupied.has(handle));
}

export function quickPortConnection(port: QuickConnectPort, other: Node, edges: Edge[]): Connection | null {
  if (port.direction === "source") {
    const target = freeTargetHandle(other, edges);
    return target ? { source: port.nodeId, sourceHandle: port.handleId, target: other.id, targetHandle: target.id ?? null } : null;
  }
  const sourceHandle = freeSourceHandle(other, edges);
  return sourceHandle !== undefined ? { source: other.id, sourceHandle, target: port.nodeId, targetHandle: port.handleId } : null;
}

export function quickConnectExistingNodes(port: QuickConnectPort, nodes: Node[], edges: Edge[], insideSuperNode: boolean, context: QuickConnectContext) {
  const { insertion } = context;
  const portsByNode = new Map<string, Edge[]>();
  for (const edge of edges) {
    const id = port.direction === "source" ? edge.target : edge.source;
    const connected = portsByNode.get(id);
    if (connected) connected.push(edge);
    else portsByNode.set(id, [edge]);
  }
  const blocked = new Set(port.direction === "source"
    ? upstreamNodeKeys(port.nodeId, edges)
    : downstreamNodeKeys(port.nodeId, edges, true));
  return nodes.filter((node) => node.type === "dagflow" && !node.hidden && node.id !== port.nodeId && (insertion
    ? canInsertExistingNodeOnEdge(node.id, insertion, nodes, edges, insideSuperNode)
    : !blocked.has(node.id) && quickPortConnection(port, node, portsByNode.get(node.id) ?? [])));
}

export function canQuickConnectNewNode(type: NodeType, context: QuickConnectContext, nodes: Node[], insideSuperNode: boolean) {
  if (insideSuperNode && type === "super_node") return false;
  return !context.insertion || canInsertPaletteNodeOnEdge(type, context.insertion, nodes, insideSuperNode);
}
