import type { Edge, Node } from "@xyflow/react";

import type { EtlNodeRuntimeState, NodeType } from "../../../lib/types";
import type { GraphIssue } from "./graphValidation";
import { compactNodeVisualSize } from "./canvasGeometry";
import { acceptsEtlDatasetInput } from "./flowRuntimeState";
import { normalizeSensorOutputMode } from "./nodeConfig/sensorLoopConfig";
import type { SensorOutputParameterOption } from "./nodeConfig/types";

type EmailAttachmentKind = "html" | "report" | "unknown";

type FlowNodeDataForGraph = {
  label?: string;
  type: NodeType;
  config?: Record<string, unknown>;
};

function nodeIsReachable(
  sourceNodeId: string,
  targetNodeId: string,
  flowEdges: Pick<Edge, "source" | "target">[],
): boolean {
  if (sourceNodeId === targetNodeId) return true;
  const children = new Map<string, string[]>();
  flowEdges.forEach((edge) => {
    children.set(edge.source, [...(children.get(edge.source) ?? []), edge.target]);
  });
  const pending = [sourceNodeId];
  const seen = new Set<string>();
  while (pending.length > 0) {
    const current = pending.shift();
    if (!current || seen.has(current)) continue;
    seen.add(current);
    for (const child of children.get(current) ?? []) {
      if (child === targetNodeId) return true;
      pending.push(child);
    }
  }
  return false;
}

export function sensorOutputParametersForTarget(
  targetNodeId: string,
  flowNodes: Pick<Node, "id" | "data">[],
  flowEdges: Pick<Edge, "source" | "target" | "data">[],
): SensorOutputParameterOption[] {
  const result: SensorOutputParameterOption[] = [];
  for (const node of flowNodes) {
    const data = node.data as FlowNodeDataForGraph | undefined;
    if (!data || data.type !== "sensor" || node.id === targetNodeId) continue;
    const outputMode = normalizeSensorOutputMode(data.config);
    for (const route of ["true", "false"] as const) {
      if (outputMode !== "both" && outputMode !== route) continue;
      const condition = route === "true" ? "on_success" : "on_failure";
      const reachesTarget = flowEdges.some((edge) => {
        if (edge.source !== node.id) return false;
        const edgeCondition = String((edge.data as Record<string, unknown> | undefined)?.condition ?? "on_success");
        return edgeCondition === condition && nodeIsReachable(edge.target, targetNodeId, flowEdges);
      });
      if (!reachesTarget) continue;
      result.push({
        key: `${node.id}.${route}`,
        label: String(data.label || node.id),
        nodeId: node.id,
        route,
      });
    }
  }
  return result.sort((left, right) => left.key.localeCompare(right.key));
}

export function upstreamNodeKeys(targetNodeId: string, flowEdges: Pick<Edge, "source" | "target">[]): string[] {
  const parents = new Map<string, string[]>();
  flowEdges.forEach((edge) => {
    parents.set(edge.target, [...(parents.get(edge.target) ?? []), edge.source]);
  });
  const selected = new Set<string>();
  const visit = (nodeId: string) => {
    if (selected.has(nodeId)) return;
    selected.add(nodeId);
    (parents.get(nodeId) ?? []).forEach(visit);
  };
  visit(targetNodeId);
  return [...selected];
}

export function branchAwareRunUntilNodeKeys(
  targetNodeId: string,
  flowNodes: Pick<Node, "id" | "data">[],
  flowEdges: Pick<Edge, "source" | "target" | "data">[],
): string[] {
  const selected = new Set(upstreamNodeKeys(targetNodeId, flowEdges));
  const nodeTypeById = new Map(
    flowNodes.map((node) => [node.id, (node.data as FlowNodeDataForGraph | undefined)?.type]),
  );
  const conditionalEdges = flowEdges.filter((edge) => {
    const condition = String((edge.data as Record<string, unknown> | undefined)?.condition ?? "on_success");
    return condition === "on_success" || condition === "on_failure";
  });

  let changed = true;
  while (changed) {
    changed = false;
    for (const branchId of [...selected]) {
      if (nodeTypeById.get(branchId) !== "branch") continue;
      const exits = conditionalEdges.filter((edge) => edge.source === branchId);
      if (!exits.some((edge) => selected.has(edge.target))) continue;
      for (const edge of exits) {
        for (const nodeId of upstreamNodeKeys(edge.target, flowEdges)) {
          if (selected.has(nodeId)) continue;
          selected.add(nodeId);
          changed = true;
        }
      }
    }
  }
  return [...selected];
}

export function upstreamPipelineNodeKeys(targetNodeId: string, flowEdges: Pick<Edge, "source" | "target">[]): string[] {
  const parents = new Map<string, string[]>();
  flowEdges.forEach((edge) => {
    parents.set(edge.target, [...(parents.get(edge.target) ?? []), edge.source]);
  });
  const ordered: string[] = [];
  const seen = new Set<string>();
  const visit = (nodeId: string) => {
    (parents.get(nodeId) ?? []).forEach((parentId) => {
      if (seen.has(parentId)) return;
      seen.add(parentId);
      visit(parentId);
      ordered.push(parentId);
    });
  };
  visit(targetNodeId);
  return ordered;
}

export function nodeKeysFromUnknown(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  return raw
    .map((item) => String(item ?? "").trim())
    .filter(Boolean);
}

export const EMAIL_ATTACHMENT_REPORT_NODE_TYPES = new Set<NodeType>([
  "table_ingestion_stats",
  "data_quality_lz",
  "etl_data_quality_profile",
  "etl_missing_values",
  "etl_duplicate_analysis",
  "etl_psi",
  "etl_dataset_comparison",
  "etl_model_backtesting",
]);

export function valueLooksLikeHtmlPath(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(valueLooksLikeHtmlPath);
  if (typeof value !== "string") return false;
  const clean = value.trim().split(/[?#]/, 1)[0].toLowerCase();
  return clean.endsWith(".html") || clean.endsWith(".htm");
}

export function emailAttachmentRuntimePath(runtime?: EtlNodeRuntimeState): {
  path: string | null;
  bytes: number | null;
  reportBytes: number | null;
  kind: EmailAttachmentKind;
} {
  const htmlPath = String(runtime?.html_path ?? "").trim();
  const reportPath = String(runtime?.report_path ?? "").trim();
  const htmlBytes = typeof runtime?.html_bytes === "number" ? runtime.html_bytes : null;
  const reportBytes = typeof runtime?.report_bytes === "number" ? runtime.report_bytes : null;
  if (valueLooksLikeHtmlPath(htmlPath)) return { path: htmlPath, bytes: htmlBytes, reportBytes, kind: "html" };
  if (valueLooksLikeHtmlPath(reportPath)) return { path: reportPath, bytes: reportBytes, reportBytes, kind: "html" };
  if (reportPath) return { path: null, bytes: null, reportBytes, kind: "report" };
  return { path: null, bytes: null, reportBytes: null, kind: "unknown" };
}

export function nodeMayProduceEmailAttachment(data: FlowNodeDataForGraph, runtime?: EtlNodeRuntimeState): boolean {
  const config = data.config ?? {};
  if (EMAIL_ATTACHMENT_REPORT_NODE_TYPES.has(data.type)) return true;
  if (valueLooksLikeHtmlPath(config.html_path) || valueLooksLikeHtmlPath(config.report_path) || valueLooksLikeHtmlPath(config.output_path)) return true;
  const detected = emailAttachmentRuntimePath(runtime);
  if (detected.kind === "html" || detected.kind === "report") return true;
  return data.type === "python_script" || data.type === "python_project" || data.type === "atlas_generator_yaml";
}

export function objectFromUnknown(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function scopedActiveRunNodeKeys(
  runConfig: Record<string, unknown> | undefined | null,
  nodeIds: string[],
  flowEdges: Pick<Edge, "source" | "target">[],
): string[] {
  const knownNodeIds = new Set(nodeIds);
  const uniqueKnown = (keys: string[]) => [...new Set(keys)].filter((key) => knownNodeIds.has(key));
  const config = runConfig ?? {};
  const dispatch = objectFromUnknown(config._dagflow_dispatch);
  const scope = String(config.dagflow_scope ?? "").trim();
  if (scope === "run_until_super_node_child") {
    return uniqueKnown(nodeKeysFromUnknown(dispatch.node_keys));
  }
  if (scope === "run_selected_nodes") {
    const selected = uniqueKnown(
      nodeKeysFromUnknown(config.target_node_keys).concat(nodeKeysFromUnknown(config.node_keys)),
    );
    if (selected.length > 0) return selected;
  }

  const runUntilTarget = String(
    config.target_node_key ?? config.node_key ?? dispatch.start_node_key ?? "",
  ).trim();
  if (scope === "run_until_node" && runUntilTarget && knownNodeIds.has(runUntilTarget)) {
    return [runUntilTarget];
  }

  const reservedNodeKeys = uniqueKnown(nodeKeysFromUnknown(config._dagflow_reserved_node_keys));
  if (reservedNodeKeys.length > 0) return reservedNodeKeys;

  const dispatchNodeKeys = uniqueKnown(nodeKeysFromUnknown(dispatch.node_keys));
  if (dispatchNodeKeys.length > 0) return dispatchNodeKeys;

  const dispatchStartNodeKey = String(dispatch.start_node_key ?? "").trim();
  if (dispatchStartNodeKey && knownNodeIds.has(dispatchStartNodeKey)) {
    return uniqueKnown(downstreamNodeKeys(dispatchStartNodeKey, flowEdges, true));
  }

  return nodeIds;
}

export function downstreamNodeKeys(
  sourceNodeId: string,
  flowEdges: Pick<Edge, "source" | "target">[],
  includeSource = false,
): string[] {
  const children = new Map<string, string[]>();
  flowEdges.forEach((edge) => {
    children.set(edge.source, [...(children.get(edge.source) ?? []), edge.target]);
  });
  const selected = new Set<string>();
  const visit = (nodeId: string) => {
    for (const child of children.get(nodeId) ?? []) {
      if (selected.has(child)) continue;
      selected.add(child);
      visit(child);
    }
  };
  if (includeSource) selected.add(sourceNodeId);
  visit(sourceNodeId);
  return [...selected];
}

export function datasetInputEdgeSignature(edge: Edge): string {
  const data = (edge.data ?? {}) as Record<string, unknown>;
  return [
    edge.source,
    edge.sourceHandle ?? "",
    edge.targetHandle ?? "",
    String(data.condition ?? ""),
  ].join("|");
}

export function datasetInputSignatureForTarget(edges: Edge[], targetId: string): string {
  return edges
    .filter((edge) => edge.target === targetId)
    .map(datasetInputEdgeSignature)
    .sort()
    .join("||");
}

export function datasetInputResetRootsForEdgeChange(
  previousEdges: Edge[],
  nextEdges: Edge[],
  nodes: Node[],
): string[] {
  const datasetTargets = new Set(
    nodes
      .filter((node) => acceptsEtlDatasetInput((node.data as FlowNodeDataForGraph | undefined)?.type))
      .map((node) => node.id),
  );
  if (datasetTargets.size === 0) return [];
  const candidates = new Set<string>();
  previousEdges.forEach((edge) => {
    if (datasetTargets.has(edge.target)) candidates.add(edge.target);
  });
  nextEdges.forEach((edge) => {
    if (datasetTargets.has(edge.target)) candidates.add(edge.target);
  });
  return [...candidates].filter(
    (targetId) =>
      datasetInputSignatureForTarget(previousEdges, targetId) !==
      datasetInputSignatureForTarget(nextEdges, targetId),
  );
}

export function downstreamAffectedNodeKeys(resetRoots: Iterable<string>, edges: Edge[]): Set<string> {
  const affected = new Set<string>();
  for (const nodeId of resetRoots) {
    downstreamNodeKeys(nodeId, edges, true).forEach((affectedNodeId) => affected.add(affectedNodeId));
  }
  return affected;
}

export function graphErrorsForScope(issues: GraphIssue[], scopeKeys: string[]): GraphIssue[] {
  const scope = new Set(scopeKeys);
  return issues.filter((issue) => {
    if (issue.node_key) return scope.has(issue.node_key);
    if (issue.edge_key) {
      const [source, target] = issue.edge_key.split("->");
      return scope.has(source) && scope.has(target);
    }
    return false;
  });
}

export function graphIssueActionMessage(
  issues: GraphIssue[],
  flowNodes: Pick<Node, "id" | "data">[],
  fallback: string,
): string {
  if (issues.length === 0) return fallback;
  const labelByNode = new Map(
    flowNodes.map((node) => {
      const data = node.data as FlowNodeDataForGraph | undefined;
      return [node.id, data?.label || node.id] as const;
    }),
  );
  const details = issues.slice(0, 4).map((issue) => {
    const owner =
      issue.node_key
        ? labelByNode.get(issue.node_key) ?? issue.node_key
        : issue.edge_key
          ? `Conexion ${issue.edge_key}`
          : "Grafo";
    return `${owner}: ${issue.message}`;
  });
  const remaining = issues.length - details.length;
  return `${fallback} ${details.join(" ")}${remaining > 0 ? ` ${remaining} pendiente(s) mas.` : ""}`;
}

export function layoutFlowNodes(sourceNodes: Node[], sourceEdges: Edge[]): Map<string, { x: number; y: number }> {
  const nodeById = new Map(sourceNodes.map((node) => [node.id, node]));
  const sizes = new Map(sourceNodes.map((node) => [node.id, compactNodeVisualSize(node)]));
  const children = new Map(sourceNodes.map((node) => [node.id, new Set<string>()]));
  const neighbors = new Map(sourceNodes.map((node) => [node.id, new Set<string>()]));
  for (const edge of sourceEdges) {
    const source = nodeById.get(edge.source);
    const target = nodeById.get(edge.target);
    if (!source || !target) continue;
    const sourceType = (source.data as FlowNodeDataForGraph | undefined)?.type;
    const targetType = (target.data as FlowNodeDataForGraph | undefined)?.type;
    if (sourceType === "loop_end" && targetType === "loop_start") continue;
    children.get(source.id)!.add(target.id);
    neighbors.get(source.id)!.add(target.id);
    neighbors.get(target.id)!.add(source.id);
  }

  // Keep disconnected pipelines in separate lanes. Otherwise nodes at the same
  // graph depth can overlap even though they belong to different workflows.
  const components: Node[][] = [];
  const visited = new Set<string>();
  for (const node of sourceNodes) {
    if (visited.has(node.id)) continue;
    const component: Node[] = [];
    const pending = [node.id];
    visited.add(node.id);
    while (pending.length) {
      const id = pending.pop()!;
      component.push(nodeById.get(id)!);
      for (const neighbor of neighbors.get(id)!) {
        if (visited.has(neighbor)) continue;
        visited.add(neighbor);
        pending.push(neighbor);
      }
    }
    components.push(component);
  }
  components.sort((a, b) =>
    Math.min(...a.map((node) => node.position.y)) - Math.min(...b.map((node) => node.position.y))
    || Math.min(...a.map((node) => node.position.x)) - Math.min(...b.map((node) => node.position.x)),
  );

  const horizontalGap = 64;
  const verticalGap = 56;
  const componentGap = 96;
  const nextPositions = new Map<string, { x: number; y: number }>();
  let componentTop = 180;
  for (const component of components.filter((items) => items.length > 1)) {
    const componentIds = new Set(component.map((node) => node.id));
    const incoming = new Map(component.map((node) => [node.id, 0]));
    for (const node of component) {
      for (const child of children.get(node.id)!) {
        if (componentIds.has(child)) incoming.set(child, incoming.get(child)! + 1);
      }
    }
    const compareOriginal = (a: Node, b: Node) =>
      a.position.y - b.position.y || a.position.x - b.position.x || a.id.localeCompare(b.id);
    const queue = component.filter((node) => incoming.get(node.id) === 0).sort(compareOriginal);
    const levels = new Map(queue.map((node) => [node.id, 0]));
    const processed = new Set<string>();
    for (let i = 0; i < queue.length; i += 1) {
      const node = queue[i];
      processed.add(node.id);
      for (const childId of children.get(node.id)!) {
        if (!componentIds.has(childId)) continue;
        levels.set(childId, Math.max(levels.get(childId) ?? 0, levels.get(node.id)! + 1));
        incoming.set(childId, incoming.get(childId)! - 1);
        if (incoming.get(childId) === 0) queue.push(nodeById.get(childId)!);
      }
    }
    // Invalid cycles can still be present in an editable canvas. Place their
    // remaining nodes deterministically without hanging the layout.
    let lastLevel = Math.max(-1, ...levels.values());
    for (const node of component.filter((item) => !processed.has(item.id)).sort(compareOriginal)) {
      levels.set(node.id, ++lastLevel);
    }

    const columns = new Map<number, Node[]>();
    for (const node of component) {
      const level = levels.get(node.id)!;
      columns.set(level, [...(columns.get(level) ?? []), node]);
    }
    const sortedColumns = [...columns.entries()].sort(([a], [b]) => a - b);
    const columnHeight = (nodes: Node[]) =>
      nodes.reduce((sum, node) => sum + sizes.get(node.id)!.height, 0) + verticalGap * (nodes.length - 1);
    const componentHeight = Math.max(...sortedColumns.map(([, nodes]) => columnHeight(nodes)));
    let columnLeft = 90;
    for (const [, nodes] of sortedColumns) {
      nodes.sort(compareOriginal);
      let nodeTop = componentTop + (componentHeight - columnHeight(nodes)) / 2;
      for (const node of nodes) {
        nextPositions.set(node.id, { x: columnLeft, y: nodeTop });
        nodeTop += sizes.get(node.id)!.height + verticalGap;
      }
      columnLeft += Math.max(...nodes.map((node) => sizes.get(node.id)!.width)) + horizontalGap;
    }
    componentTop += componentHeight + componentGap;
  }

  // Unconnected nodes have no path to align. Keep them in a compact grid
  // instead of making every isolated node consume a full pipeline lane.
  const isolatedNodes = components.filter((items) => items.length === 1).map(([node]) => node);
  for (let index = 0; index < isolatedNodes.length; index += 4) {
    const row = isolatedNodes.slice(index, index + 4);
    let columnLeft = 90;
    for (const node of row) {
      nextPositions.set(node.id, { x: columnLeft, y: componentTop });
      columnLeft += sizes.get(node.id)!.width + horizontalGap;
    }
    componentTop += Math.max(...row.map((node) => sizes.get(node.id)!.height)) + verticalGap;
  }
  return nextPositions;
}
