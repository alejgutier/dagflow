import type { Connection, Edge, Node } from "@xyflow/react";
import { nanoid } from "nanoid";

import { patchEtlConnectionConfig, patchLoopStartDatasetConfig } from "./etlConnectionGraph";
import { conditionForSourceHandle, edgeLabelPropsForSource, edgePathOptions, styleForCondition } from "./flowEdgeVisuals";
import type { SfNodeData } from "./flowEditorTypes";
import { acceptsEtlDatasetInput } from "./flowRuntimeState";
import { normalizeUnionTargetEdges, replaceEdgeForFlowControlSourcePort } from "./flowUnionEdges";

export function connectFlowNodes(nodes: Node[], edges: Edge[], connection: Connection) {
  const source = nodes.find((node) => node.id === connection.source)?.data as SfNodeData | undefined;
  const target = nodes.find((node) => node.id === connection.target)?.data as SfNodeData | undefined;
  if (!source || !target) return null;
  const sourceCondition = conditionForSourceHandle(source.type, connection.sourceHandle);
  if ((source.type === "sensor" || source.type === "human_approval") && sourceCondition === null) return null;
  const condition = sourceCondition ?? "on_success";
  const edge = {
    ...connection,
    id: `e_${nanoid(6)}`,
    type: "smoothstep",
    data: { condition },
    ...edgeLabelPropsForSource(condition, source.type, target.type),
    pathOptions: edgePathOptions(),
    animated: false,
    style: styleForCondition(condition, source.type, target.type),
  } as Edge;
  const nextEdges = normalizeUnionTargetEdges(
    replaceEdgeForFlowControlSourcePort(edges, connection, edge, nodes),
    nodes,
  );
  const connectedEdge = nextEdges.find((candidate) => candidate.id === edge.id);
  const normalizedConnection = { ...connection, targetHandle: connectedEdge?.targetHandle ?? connection.targetHandle };
  const nextNodes = acceptsEtlDatasetInput(target.type)
    ? patchEtlConnectionConfig(nodes, normalizedConnection, nextEdges)
    : patchLoopStartDatasetConfig(nodes, normalizedConnection, nextEdges);
  return { nodes: nextNodes, edges: nextEdges, connectedEdge };
}
