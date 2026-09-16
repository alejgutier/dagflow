import {
  addEdge,
  type Connection,
  type Edge,
  type Node,
} from "@xyflow/react";

import type { SfNodeData } from "./flowEditorTypes";

function targetPortKey(target: string | null | undefined, targetHandle: string | null | undefined) {
  if (!target) return null;
  return `${target}::${targetHandle ?? "__default__"}`;
}

export function replaceEdgeForTargetPort(edges: Edge[], connection: Connection, nextEdge: Edge) {
  const nextKey = targetPortKey(connection.target, connection.targetHandle);
  const reusableEdges = nextKey
    ? edges.filter((edge) => targetPortKey(edge.target, edge.targetHandle) !== nextKey)
    : edges;
  return addEdge(nextEdge, reusableEdges);
}

export function replaceEdgeForFlowControlSourcePort(
  edges: Edge[],
  connection: Connection,
  nextEdge: Edge,
  nodes: Node[],
) {
  const sourceData = nodes.find((node) => node.id === connection.source)?.data as SfNodeData | undefined;
  const isSplitPort =
    sourceData?.type === "flow_control" &&
    String(sourceData.config?.mode ?? "join") === "split" &&
    /^flow-output-[1-3]$/.test(String(connection.sourceHandle ?? ""));
  if (!isSplitPort) return replaceEdgeForTargetPort(edges, connection, nextEdge);
  const reusable = edges.filter(
    (edge) => !(edge.source === connection.source && edge.sourceHandle === connection.sourceHandle),
  );
  return replaceEdgeForTargetPort(reusable, connection, nextEdge);
}

function numberedPortIndex(value: string | null | undefined): number {
  const match = String(value ?? "").match(/-(\d+)$/);
  return match ? Math.max(0, Number(match[1]) - 1) : Number.MAX_SAFE_INTEGER;
}

function unionInputCountFromConfig(config: Record<string, unknown> = {}): number {
  const configuredRows = Array.isArray(config.input_paths) ? config.input_paths.length : 0;
  const explicitCount = Number(config.input_count);
  const requestedCount = Number.isFinite(explicitCount) ? explicitCount : configuredRows;
  return Math.max(2, Math.min(3, Math.trunc(requestedCount || 2)));
}

export function unionHandleSignatureForNodes(nodes: Node[]): string {
  return nodes
    .filter((node) => {
      const type = (node.data as SfNodeData | undefined)?.type;
      return type === "etl_union" || type === "flow_control";
    })
    .map((node) => {
      const data = node.data as SfNodeData | undefined;
      const config = (data?.config ?? {}) as Record<string, unknown>;
      const count = data?.type === "etl_union"
        ? unionInputCountFromConfig(config)
        : Math.max(2, Math.min(3, Math.trunc(Number(config.branch_count ?? 2) || 2)));
      return `${node.id}:${String(config.mode ?? "")}:${count}`;
    })
    .sort()
    .join("|");
}

export function normalizeUnionTargetEdges(edges: Edge[], nodes: Node[]): Edge[] {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const normalizedHandles = new Map<string, string>();
  const normalizedSources = new Map<string, string>();
  const removedEdgeIds = new Set<string>();
  const sortedByTargetPort = (items: Edge[]) => items.slice().sort(
    (a, b) => numberedPortIndex(a.targetHandle) - numberedPortIndex(b.targetHandle) || a.id.localeCompare(b.id),
  );
  const sortedBySourcePort = (items: Edge[]) => items.slice().sort(
    (a, b) => numberedPortIndex(a.sourceHandle) - numberedPortIndex(b.sourceHandle) || a.id.localeCompare(b.id),
  );

  nodes.forEach((node) => {
    const data = node.data as SfNodeData | undefined;
    const config = (data?.config ?? {}) as Record<string, unknown>;
    if (data?.type === "etl_union") {
      const count = unionInputCountFromConfig(config);
      sortedByTargetPort(edges.filter((edge) => edge.target === node.id)).forEach((edge, index) => {
        if (index >= count) removedEdgeIds.add(edge.id);
        else normalizedHandles.set(edge.id, `etl-input-${index + 1}`);
      });
      return;
    }
    if (data?.type !== "flow_control") return;
    const mode = String(config.mode ?? "join") === "split" ? "split" : "join";
    const count = Math.max(2, Math.min(3, Math.trunc(Number(config.branch_count ?? 2) || 2)));
    const incoming = sortedByTargetPort(edges.filter((edge) => edge.target === node.id));
    const outgoing = sortedBySourcePort(edges.filter((edge) => edge.source === node.id));
    const maxIncoming = mode === "join" ? count : 1;
    const maxOutgoing = mode === "split" ? count : 1;
    incoming.forEach((edge, index) => {
      if (index >= maxIncoming) removedEdgeIds.add(edge.id);
      else normalizedHandles.set(edge.id, mode === "join" ? `flow-input-${index + 1}` : "flow-trigger");
    });
    outgoing.forEach((edge, index) => {
      if (index >= maxOutgoing) removedEdgeIds.add(edge.id);
      else normalizedSources.set(edge.id, mode === "split" ? `flow-output-${index + 1}` : "flow-joined");
    });
  });

  if (normalizedHandles.size === 0 && normalizedSources.size === 0 && removedEdgeIds.size === 0) return edges;
  return edges.filter((edge) => !removedEdgeIds.has(edge.id)).map((edge) => {
    const targetHandle = normalizedHandles.get(edge.id);
    const sourceHandle = normalizedSources.get(edge.id);
    if ((!targetHandle || edge.targetHandle === targetHandle) && (!sourceHandle || edge.sourceHandle === sourceHandle)) return edge;
    return { ...edge, ...(targetHandle ? { targetHandle } : {}), ...(sourceHandle ? { sourceHandle } : {}) };
  });
}
