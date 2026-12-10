const DETAIL_LABEL_ZOOM = 0.9;
const ROUTING_LABEL_ZOOM = 0.55;

const ROUTING_LABELS = new Set(["TRUE", "FALSE", "ALWAYS", "ERROR"]);

export function canvasEdgeLabelZoomStep(zoom: number): number {
  if (zoom >= DETAIL_LABEL_ZOOM) return DETAIL_LABEL_ZOOM;
  return zoom >= ROUTING_LABEL_ZOOM ? ROUTING_LABEL_ZOOM : 0;
}

export interface EdgeLabelVisibilityInput {
  enabled: boolean;
  zoom: number;
  label?: unknown;
  selected?: boolean;
  highlighted?: boolean;
  executionActive?: boolean;
}

/** Keeps routing semantics readable while removing repetitive labels from dense views. */
export function shouldShowCanvasEdgeLabel({
  enabled,
  zoom,
  label,
  selected = false,
  highlighted = false,
  executionActive = false,
}: EdgeLabelVisibilityInput): boolean {
  if (!enabled || label === undefined || label === null || label === "") return false;
  if (selected || highlighted || executionActive) return true;
  if (zoom >= DETAIL_LABEL_ZOOM) return true;
  return zoom >= ROUTING_LABEL_ZOOM && ROUTING_LABELS.has(String(label).trim().toUpperCase());
}

export const ACTIVE_EXECUTION_NODE_STATUSES = new Set(["queued", "running", "checking"]);
export const EXECUTION_ROUTE_NODE_STATUSES = new Set([
  "queued",
  "running",
  "checking",
  "waiting",
  "success",
  "condition_met",
]);

/** A framed selection represents a subflow, so only edges fully contained by it belong to the focus. */
export function edgeBelongsToFocusedSelection(
  source: string,
  target: string,
  focusedNodeIds: ReadonlySet<string>,
): boolean {
  return focusedNodeIds.has(source) && focusedNodeIds.has(target);
}

export interface DirectedCanvasEdge {
  id: string;
  source: string;
  target: string;
}

/** Returns the complete lineage feeding the selected nodes, across converging branches and cycles. */
export function upstreamEdgeIds(
  edges: readonly DirectedCanvasEdge[],
  selectedNodeIds: ReadonlySet<string>,
): Set<string> {
  const incoming = new Map<string, DirectedCanvasEdge[]>();
  for (const edge of edges) {
    const current = incoming.get(edge.target) ?? [];
    current.push(edge);
    incoming.set(edge.target, current);
  }

  const result = new Set<string>();
  const visitedNodes = new Set(selectedNodeIds);
  const pendingNodes = [...selectedNodeIds];
  while (pendingNodes.length > 0) {
    const target = pendingNodes.shift();
    if (!target) continue;
    for (const edge of incoming.get(target) ?? []) {
      result.add(edge.id);
      if (visitedNodes.has(edge.source)) continue;
      visitedNodes.add(edge.source);
      pendingNodes.push(edge.source);
    }
  }
  return result;
}

/** Returns every edge reachable after the selected nodes, including branches and cycles. */
export function downstreamEdgeIds(
  edges: readonly DirectedCanvasEdge[],
  selectedNodeIds: ReadonlySet<string>,
): Set<string> {
  const outgoing = new Map<string, DirectedCanvasEdge[]>();
  for (const edge of edges) {
    const current = outgoing.get(edge.source) ?? [];
    current.push(edge);
    outgoing.set(edge.source, current);
  }

  const result = new Set<string>();
  const visitedNodes = new Set(selectedNodeIds);
  const pendingNodes = [...selectedNodeIds];
  while (pendingNodes.length > 0) {
    const source = pendingNodes.shift();
    if (!source) continue;
    for (const edge of outgoing.get(source) ?? []) {
      result.add(edge.id);
      if (visitedNodes.has(edge.target)) continue;
      visitedNodes.add(edge.target);
      pendingNodes.push(edge.target);
    }
  }
  return result;
}

/** The focused route is the complete lineage entering and leaving a selection. */
export function lineageEdgeIds(
  edges: readonly DirectedCanvasEdge[],
  selectedNodeIds: ReadonlySet<string>,
): Set<string> {
  return new Set([
    ...upstreamEdgeIds(edges, selectedNodeIds),
    ...downstreamEdgeIds(edges, selectedNodeIds),
  ]);
}
