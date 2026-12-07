import {
  type Connection,
  type Edge,
  type Node,
} from "@xyflow/react";
import { nanoid } from "nanoid";

import { acceptsEtlDatasetInput, cloneConfig, duplicateCanvasNodeData } from "./flowRuntimeState";
import { makeCanvasNodeId, makeUniqueCanvasNodeId } from "./flowNodeIdentity";
import { isPlainRecord, remapNodeReferences } from "./flowNodeConfig";
import {
  patchEtlConnectionConfig,
  patchLoopStartDatasetConfig,
} from "./etlConnectionGraph";
import {
  conditionForFlowEdge,
  edgeLabelPropsForSource,
  edgePathOptions,
  styleForCondition,
} from "./flowEdgeVisuals";
import type { SfNodeData } from "./flowEditorTypes";

export interface FlowGraphClipboard {
  nodes: Node[];
  edges: Edge[];
}

export interface DuplicatedGraphElements {
  nodes: Node[];
  edges: Edge[];
  duplicatedNodeIds: string[];
}

function duplicateSuperNodeConfig(
  config: Record<string, unknown>,
  outerKeys: Map<string, string>,
  usedIds: Set<string>,
): Record<string, unknown> {
  const { internal_nodes: internalNodes, ...graphConfig } = config;
  if (!Array.isArray(internalNodes)) return remapNodeReferences(config, outerKeys) as Record<string, unknown>;
  const childKeys = new Map(outerKeys);
  const children = internalNodes.filter(isPlainRecord).map((child) => {
    const sourceKey = String(child.node_key || child.id || "");
    const key = makeUniqueCanvasNodeId(usedIds);
    usedIds.add(key);
    if (sourceKey) childKeys.set(sourceKey, key);
    return { child, key };
  });
  return {
    ...(remapNodeReferences(graphConfig, childKeys) as Record<string, unknown>),
    internal_nodes: children.map(({ child, key }) => ({
      ...child,
      node_key: key,
      config: child.type === "super_node" && isPlainRecord(child.config)
        ? duplicateSuperNodeConfig(child.config, childKeys, usedIds)
        : remapNodeReferences(child.config ?? {}, childKeys),
    })),
  };
}

export function copySelectedGraphElements(
  currentNodes: Node[],
  currentEdges: Edge[],
  selectedNodeIds: string[],
): FlowGraphClipboard | null {
  const selected = new Set(selectedNodeIds);
  const sourceNodes = currentNodes.filter((node) => selected.has(node.id));
  if (sourceNodes.length === 0) return null;

  return {
    nodes: sourceNodes.map((node) => {
      const data = node.data as SfNodeData;
      return {
        ...node,
        selected: false,
        dragging: false,
        position: { ...node.position },
        data: {
          ...data,
          config: cloneConfig(data.config ?? {}),
        },
      };
    }),
    edges: currentEdges
      .filter((edge) => selected.has(edge.source) && selected.has(edge.target))
      .map((edge) => ({
        ...edge,
        selected: false,
        data: edge.data ? { ...(edge.data as Record<string, unknown>) } : undefined,
      })),
  };
}

export function pasteGraphClipboardElements(
  currentNodes: Node[],
  currentEdges: Edge[],
  clipboard: FlowGraphClipboard,
  reservedNodeIds: Iterable<string> = [],
  offset = 48,
): DuplicatedGraphElements | null {
  const sourceNodes = clipboard.nodes;
  if (sourceNodes.length === 0) return null;

  const usedIds = new Set<string>([
    ...currentNodes.map((node) => node.id),
    ...reservedNodeIds,
  ]);
  const idBySource = new Map<string, string>();
  sourceNodes.forEach((node) => {
    const nextId = makeUniqueCanvasNodeId(usedIds);
    usedIds.add(nextId);
    idBySource.set(node.id, nextId);
  });

  const copiedNodes = sourceNodes.map((node): Node => {
    const data = node.data as SfNodeData;
    const copiedData = duplicateCanvasNodeData(data);
    if (data.type === "super_node") {
      copiedData.config = duplicateSuperNodeConfig(copiedData.config ?? {}, idBySource, usedIds);
    } else {
      copiedData.config = remapNodeReferences(copiedData.config ?? {}, idBySource) as Record<string, unknown>;
    }
    return {
      ...node,
      id: idBySource.get(node.id) ?? makeCanvasNodeId(),
      selected: true,
      dragging: false,
      position: {
        x: node.position.x + offset,
        y: node.position.y + offset,
      },
      data: copiedData,
    };
  });
  const copiedNodeBySource = new Map(sourceNodes.map((node, index) => [node.id, copiedNodes[index]] as const));

  const copiedEdges = clipboard.edges
    .map((edge): Edge => {
      const source = idBySource.get(edge.source) ?? edge.source;
      const target = idBySource.get(edge.target) ?? edge.target;
      const copiedSource = copiedNodeBySource.get(edge.source);
      const copiedTarget = copiedNodeBySource.get(edge.target);
      const sourceType = (copiedSource?.data as SfNodeData | undefined)?.type;
      const targetType = (copiedTarget?.data as SfNodeData | undefined)?.type;
      const condition = conditionForFlowEdge(edge, sourceType);
      return {
        ...edge,
        id: `e_${nanoid(6)}`,
        source,
        target,
        selected: false,
        data: {
          ...((edge.data as Record<string, unknown> | undefined) ?? {}),
          condition,
          sourceLabel: source,
        },
        ...edgeLabelPropsForSource(condition, sourceType, targetType),
        ...({ pathOptions: edgePathOptions() } as any),
        animated: false,
        style: styleForCondition(condition, sourceType, targetType),
      };
    });

  let nextNodes = [
    ...currentNodes.map((node) => (node.selected ? { ...node, selected: false } : node)),
    ...copiedNodes,
  ];
  const nextEdges = [
    ...currentEdges.map((edge) => (edge.selected ? { ...edge, selected: false } : edge)),
    ...copiedEdges,
  ];

  for (const edge of copiedEdges) {
    const connection = {
      source: edge.source,
      target: edge.target,
      sourceHandle: edge.sourceHandle ?? null,
      targetHandle: edge.targetHandle ?? null,
    } as Connection;
    const targetType = (nextNodes.find((node) => node.id === edge.target)?.data as SfNodeData | undefined)?.type;
    nextNodes = targetType && acceptsEtlDatasetInput(targetType)
      ? patchEtlConnectionConfig(nextNodes, connection, nextEdges)
      : patchLoopStartDatasetConfig(nextNodes, connection);
  }

  return {
    nodes: nextNodes,
    edges: nextEdges,
    duplicatedNodeIds: copiedNodes.map((node) => node.id),
  };
}

export function duplicateSelectedGraphElements(
  currentNodes: Node[],
  currentEdges: Edge[],
  selectedNodeIds: string[],
  reservedNodeIds: Iterable<string> = [],
): DuplicatedGraphElements | null {
  const clipboard = copySelectedGraphElements(currentNodes, currentEdges, selectedNodeIds);
  if (!clipboard) return null;
  return pasteGraphClipboardElements(currentNodes, currentEdges, clipboard, reservedNodeIds);
}
