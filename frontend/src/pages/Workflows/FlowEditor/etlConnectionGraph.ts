import type { Connection, Edge, Node } from "@xyflow/react";

import type { EdgeIn, NodeType } from "../../../lib/types";
import { acceptsEtlDatasetInput, isDatasetProducerNodeType } from "./flowRuntimeState";
import { ETL_DATA_SOURCE_NODE_TYPES, isEtlNodeType } from "./nodeContracts";
import { cloneDefaultConfig } from "./flowNodeConfig";
import type { SfNodeData } from "./flowEditorTypes";

export function etlOutputToken(nodeId: string) {
  return `{{ xcom.${nodeId}.output_path }}`;
}

export function valueReferencesEtlNode(value: unknown, nodeId: string): boolean {
  if (Array.isArray(value)) return value.some((item) => valueReferencesEtlNode(item, nodeId));
  if (typeof value !== "string") return false;
  return value.includes(`xcom.${nodeId}.output_path`) || value === etlOutputToken(nodeId);
}

export type ResolvedEtlDatasetSource = {
  nodeId: string;
  label: string;
  type: NodeType;
  config: Record<string, unknown>;
};

export function resolveEtlDatasetSource(
  nodes: Node[],
  edges: Pick<Edge, "source" | "target">[],
  nodeId: string | null | undefined,
  seen = new Set<string>(),
): ResolvedEtlDatasetSource | null {
  if (!nodeId || seen.has(nodeId)) return null;
  seen.add(nodeId);
  const node = nodes.find((item) => item.id === nodeId);
  const data = node?.data as SfNodeData | undefined;
  if (!node || !data) return null;
  if (isDatasetProducerNodeType(data.type)) {
    return {
      nodeId,
      label: data.label || nodeId,
      type: data.type,
      config: data.config ?? {},
    };
  }
  if (data.type !== "loop_start") return null;
  const configuredSource = String(data.config?.input_node_key ?? data.config?.dataset_node_key ?? "").trim();
  if (configuredSource && configuredSource !== nodeId) {
    const resolved = resolveEtlDatasetSource(nodes, edges, configuredSource, seen);
    if (resolved) return resolved;
  }
  for (const edge of edges.filter((item) => item.target === nodeId)) {
    const resolved = resolveEtlDatasetSource(nodes, edges, edge.source, seen);
    if (resolved) return resolved;
  }
  return null;
}

export function patchLoopStartDatasetConfig(nodes: Node[], connection: Connection): Node[] {
  if (!connection.source || !connection.target) return nodes;
  const target = nodes.find((node) => node.id === connection.target);
  const targetData = target?.data as SfNodeData | undefined;
  const source = nodes.find((node) => node.id === connection.source);
  const sourceData = source?.data as SfNodeData | undefined;
  if (!targetData || targetData.type !== "loop_start" || !sourceData || !isDatasetProducerNodeType(sourceData.type)) {
    return nodes;
  }
  return nodes.map((node) => {
    if (node.id !== connection.target) return node;
    const data = node.data as SfNodeData;
    return {
      ...node,
      data: {
        ...data,
        config: {
          ...(data.config ?? {}),
          input_node_key: connection.source,
          dataset_node_key: connection.source,
        },
      } as SfNodeData,
    };
  });
}

export function targetHandleForEtlEdge(
  edge: EdgeIn,
  targetType?: NodeType,
  targetConfig: Record<string, unknown> = {},
  incomingOrdinal = 0,
) {
  if (targetType === "flow_control") {
    if (String(targetConfig.mode ?? "join") === "split") return "flow-trigger";
    const count = Math.max(2, Math.min(3, Math.trunc(Number(targetConfig.branch_count ?? 2) || 2)));
    return `flow-input-${Math.min(count, incomingOrdinal + 1)}`;
  }
  if (!targetType || !isEtlNodeType(targetType)) return undefined;
  if (ETL_DATA_SOURCE_NODE_TYPES.has(targetType)) return "trigger";
  const source = edge.source_node_key;
  if (targetType === "etl_join" || targetType === "etl_dataset_comparison") {
    if (targetConfig.right_node_key === source || valueReferencesEtlNode(targetConfig.right_path, source)) {
      return "etl-right";
    }
    if (targetConfig.left_node_key === source || valueReferencesEtlNode(targetConfig.left_path, source)) {
      return "etl-left";
    }
    return incomingOrdinal === 1 ? "etl-right" : "etl-left";
  }
  if (targetType === "etl_psi") {
    return undefined;
  }
  if (targetType === "etl_union") {
    const paths = Array.isArray(targetConfig.input_paths) ? targetConfig.input_paths : [];
    const configuredIndex = paths.findIndex((path) => valueReferencesEtlNode(path, source));
    const index = Math.max(0, Math.min(2, configuredIndex >= 0 ? configuredIndex : incomingOrdinal));
    return `etl-input-${index + 1}`;
  }
  return undefined;
}

export function patchEtlConnectionConfig(
  nodes: Node[],
  connection: Connection,
  graphEdges: Pick<Edge, "source" | "target">[] = [],
): Node[] {
  if (!connection.source || !connection.target) return nodes;
  const target = nodes.find((node) => node.id === connection.target);
  const targetData = target?.data as SfNodeData | undefined;
  if (!targetData || !acceptsEtlDatasetInput(targetData.type)) return nodes;
  const sourceDataset = resolveEtlDatasetSource(nodes, graphEdges, connection.source);
  if (!sourceDataset) return nodes;
  const token = etlOutputToken(sourceDataset.nodeId);
  return nodes.map((node) => {
    if (node.id !== connection.target) return node;
    const data = node.data as SfNodeData;
    const config = { ...(data.config ?? {}) };
    if (["etl_read_csv", "etl_read_excel", "etl_read_parquet"].includes(data.type)) {
      return node;
    }
    if (data.type === "etl_join" || data.type === "etl_dataset_comparison") {
      const side = connection.targetHandle === "etl-right" ? "right" : "left";
      config[`${side}_node_key`] = sourceDataset.nodeId;
      config[`${side}_path`] = token;
    } else if (data.type === "etl_psi") {
      config.input_node_key = sourceDataset.nodeId;
      config.input_path = token;
    } else if (data.type === "etl_union") {
      const inputPaths = Array.isArray(config.input_paths) ? [...config.input_paths] : [];
      const existingIndex = inputPaths.findIndex((path) => valueReferencesEtlNode(path, sourceDataset.nodeId));
      const portMatch = String(connection.targetHandle ?? "").match(/^etl-input-(\d+)$/);
      const portIndex = portMatch ? Math.max(0, Math.min(2, Number(portMatch[1]) - 1)) : -1;
      if (existingIndex >= 0) {
        inputPaths[existingIndex] = token;
      } else if (portIndex >= 0) {
        inputPaths[portIndex] = token;
      } else {
        inputPaths.push(token);
      }
      const normalizedInputs = inputPaths.slice(0, 3);
      while (normalizedInputs.length < 2) normalizedInputs.push("");
      config.input_paths = normalizedInputs;
    } else {
      config.input_node_key = sourceDataset.nodeId;
      config.input_path = token;
    }
    return {
      ...node,
      data: {
        ...data,
        config,
      } as SfNodeData,
    };
  });
}

export function resetEtlConfigsForSchemaChange(
  nodes: Node[],
  edges: Edge[],
  affectedNodeIds: Iterable<string>,
): Node[] {
  const affected = new Set(affectedNodeIds);
  if (affected.size === 0) return nodes;
  let nextNodes = nodes.map((node) => {
    if (!affected.has(node.id)) return node;
    const data = node.data as SfNodeData;
    if (!isEtlNodeType(data.type) || ETL_DATA_SOURCE_NODE_TYPES.has(data.type)) return node;
    return {
      ...node,
      data: {
        ...data,
        config: cloneDefaultConfig(data.type),
      } as SfNodeData,
    };
  });
  for (const edge of edges) {
    if (!affected.has(edge.target)) continue;
      nextNodes = patchEtlConnectionConfig(nextNodes, {
        source: edge.source,
        target: edge.target,
        sourceHandle: edge.sourceHandle ?? null,
        targetHandle: edge.targetHandle ?? null,
      } as Connection, edges);
  }
  return nextNodes;
}
