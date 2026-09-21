import type { Edge, Node } from "@xyflow/react";

import type { CanvasNoteIn, EdgeIn, NodeIn, NodeType, WorkflowDetail } from "../../../lib/types";
import type { NodeFormState } from "./NodeConfigModal";
import {
  DEFAULT_NOTE_BACKGROUND,
  canvasNoteFromPayload,
  canvasNoteToPayload,
  isCanvasNoteNodeId,
  type CanvasNote,
} from "./canvasNotes";
import { targetHandleForEtlEdge } from "./etlConnectionGraph";
import {
  conditionForFlowEdge,
  edgeIdFromPayload,
  edgeLabelPropsForSource,
  edgePathOptions,
  sourceHandleForEdge,
  styleForCondition,
} from "./flowEdgeVisuals";
import type { SfNodeData } from "./flowEditorTypes";
import { normalizeForStableStringify } from "./flowNodeConfig";

const CANONICAL_DEFAULT_NODE_LABELS: Partial<Record<NodeType, string>> = {
  flow_control: "Flow Control",
  human_approval: "Human Approval",
  table_ingestion_stats: "Ingestion Status",
  data_quality_lz: "Data Quality LZ",
};

const LEGACY_DEFAULT_NODE_LABELS: Partial<Record<NodeType, readonly string[]>> = {
  flow_control: ["Control de flujo"],
  human_approval: ["Aprobación humana"],
  table_ingestion_stats: ["Estado de ingestas"],
};

/**
 * Migrates only Dagflow's former default labels. User-defined node names remain untouched.
 */
export function canonicalDefaultNodeLabel(type: NodeType, label: string): string {
  const canonical = CANONICAL_DEFAULT_NODE_LABELS[type];
  const legacyLabels = LEGACY_DEFAULT_NODE_LABELS[type];
  if (!canonical || !legacyLabels?.includes(label.trim())) return label;
  return canonical;
}

export function workflowToFlow(wf: WorkflowDetail): { nodes: Node[]; edges: Edge[]; canvasNotes: CanvasNote[] } {
  const nodes: Node[] = wf.nodes.map((n) => ({
    id: n.node_key,
    type: "dagflow",
    position: { x: n.position_x, y: n.position_y },
    data: {
      node_id: n.id,
      label: canonicalDefaultNodeLabel(n.type, n.name),
      type: n.type,
      config: n.config ?? {},
      description: n.description ?? "",
      max_retries: n.max_retries,
      retry_delay_seconds: n.retry_delay_seconds ?? 0,
      retry_backoff_multiplier: n.retry_backoff_multiplier ?? 1,
      retry_max_delay_seconds: n.retry_max_delay_seconds ?? 0,
      retry_jitter_seconds: n.retry_jitter_seconds ?? 0,
      pool_id: n.pool_id ?? null,
      pool_slots: n.pool_slots ?? 1,
      queue_id: n.queue_id ?? null,
      timeout_seconds: n.timeout_seconds,
      sla_seconds: n.sla_seconds ?? 0,
      deadline_seconds: n.deadline_seconds ?? 0,
    } as SfNodeData,
  }));
  const nodeTypeByKey = new Map(wf.nodes.map((node) => [node.node_key, node.type]));
  const nodeConfigByKey = new Map(wf.nodes.map((node) => [node.node_key, node.config ?? {}]));
  const seenEdges = new Map<string, number>();
  const incomingOrdinalByTarget = new Map<string, number>();
  const outgoingOrdinalBySource = new Map<string, number>();
  const edges: Edge[] = wf.edges.map((e) => {
    const sourceType = nodeTypeByKey.get(e.source_node_key);
    const targetType = nodeTypeByKey.get(e.target_node_key);
    const incomingOrdinal = incomingOrdinalByTarget.get(e.target_node_key) ?? 0;
    incomingOrdinalByTarget.set(e.target_node_key, incomingOrdinal + 1);
    const outgoingOrdinal = outgoingOrdinalBySource.get(e.source_node_key) ?? 0;
    outgoingOrdinalBySource.set(e.source_node_key, outgoingOrdinal + 1);
    return {
      id: edgeIdFromPayload(e, seenEdges),
      source: e.source_node_key,
      target: e.target_node_key,
      sourceHandle: sourceHandleForEdge(
        e.condition as EdgeIn["condition"],
        sourceType,
        nodeConfigByKey.get(e.source_node_key),
        outgoingOrdinal,
      ),
      targetHandle: targetHandleForEtlEdge(
        e,
        targetType,
        nodeConfigByKey.get(e.target_node_key),
        incomingOrdinal,
      ),
      type: "smoothstep",
      pathOptions: edgePathOptions(),
      ...edgeLabelPropsForSource(
        e.condition as EdgeIn["condition"],
        sourceType,
        targetType,
      ),
      style: styleForCondition(e.condition as EdgeIn["condition"], sourceType, targetType),
      data: { condition: e.condition, sourceLabel: e.source_node_key },
      animated: false,
    };
  });
  const canvasNotes = (wf.canvas_notes ?? [])
    .map((note) => canvasNoteFromPayload(note))
    .map((note) => ({ ...note, selected: false }));
  return { nodes, edges, canvasNotes };
}

export function graphPayloadToFlow(nodesIn: NodeIn[], edgesIn: EdgeIn[]): { nodes: Node[]; edges: Edge[] } {
  const nodes: Node[] = nodesIn.map((n) => ({
    id: n.node_key,
    type: "dagflow",
    position: { x: n.position_x, y: n.position_y },
    data: {
      node_id: (n as any).id ?? null,
      label: canonicalDefaultNodeLabel(n.type, n.name),
      type: n.type,
      config: n.config ?? {},
      description: n.description ?? "",
      max_retries: n.max_retries,
      retry_delay_seconds: n.retry_delay_seconds ?? 0,
      retry_backoff_multiplier: n.retry_backoff_multiplier ?? 1,
      retry_max_delay_seconds: n.retry_max_delay_seconds ?? 0,
      retry_jitter_seconds: n.retry_jitter_seconds ?? 0,
      pool_id: n.pool_id ?? null,
      pool_slots: n.pool_slots ?? 1,
      queue_id: n.queue_id ?? null,
      timeout_seconds: n.timeout_seconds,
      sla_seconds: n.sla_seconds ?? 0,
      deadline_seconds: n.deadline_seconds ?? 0,
    } as SfNodeData,
  }));
  const nodeTypeByKey = new Map(nodesIn.map((node) => [node.node_key, node.type]));
  const nodeConfigByKey = new Map(nodesIn.map((node) => [node.node_key, node.config ?? {}]));
  const seenEdges = new Map<string, number>();
  const incomingOrdinalByTarget = new Map<string, number>();
  const outgoingOrdinalBySource = new Map<string, number>();
  const edges: Edge[] = edgesIn.map((e) => {
    const sourceType = nodeTypeByKey.get(e.source_node_key);
    const targetType = nodeTypeByKey.get(e.target_node_key);
    const incomingOrdinal = incomingOrdinalByTarget.get(e.target_node_key) ?? 0;
    incomingOrdinalByTarget.set(e.target_node_key, incomingOrdinal + 1);
    const outgoingOrdinal = outgoingOrdinalBySource.get(e.source_node_key) ?? 0;
    outgoingOrdinalBySource.set(e.source_node_key, outgoingOrdinal + 1);
    return {
      id: edgeIdFromPayload(e, seenEdges),
      source: e.source_node_key,
      target: e.target_node_key,
      sourceHandle: sourceHandleForEdge(
        e.condition as EdgeIn["condition"],
        sourceType,
        nodeConfigByKey.get(e.source_node_key),
        outgoingOrdinal,
      ),
      targetHandle: targetHandleForEtlEdge(
        e,
        targetType,
        nodeConfigByKey.get(e.target_node_key),
        incomingOrdinal,
      ),
      type: "smoothstep",
      pathOptions: edgePathOptions(),
      ...edgeLabelPropsForSource(
        e.condition as EdgeIn["condition"],
        sourceType,
        targetType,
      ),
      style: styleForCondition(e.condition as EdgeIn["condition"], sourceType, targetType),
      data: { condition: e.condition, sourceLabel: e.source_node_key },
      animated: false,
    };
  });
  return { nodes, edges };
}

export function flowToPayload(
  nodes: Node[],
  edges: Edge[],
  canvasNotes: CanvasNote[] = [],
): { nodes: NodeIn[]; edges: EdgeIn[]; canvas_notes: CanvasNoteIn[] } {
  const flowNodes = nodes.filter((node) => !isCanvasNoteNodeId(node.id));
  const flowNodeIds = new Set(flowNodes.map((node) => node.id));
  const flowEdges = edges.filter((edge) => flowNodeIds.has(edge.source) && flowNodeIds.has(edge.target));
  const nodeTypeById = new Map(
    flowNodes.map((node) => [node.id, (node.data as SfNodeData).type]),
  );
  return {
    nodes: flowNodes.map((n) => {
      const d = n.data as SfNodeData;
      return {
        node_key: n.id,
        name: canonicalDefaultNodeLabel(d.type, d.label),
        type: d.type,
        config: d.config,
        position_x: n.position.x,
        position_y: n.position.y,
        max_retries: d.max_retries ?? 0,
        retry_delay_seconds: d.retry_delay_seconds ?? 0,
        retry_backoff_multiplier: d.retry_backoff_multiplier ?? 1,
        retry_max_delay_seconds: d.retry_max_delay_seconds ?? 0,
        retry_jitter_seconds: d.retry_jitter_seconds ?? 0,
        pool_id: null,
        pool_slots: 1,
        queue_id: null,
        timeout_seconds: 0,
        sla_seconds: 0,
        deadline_seconds: 0,
        description: d.description || null,
      };
    }),
    edges: flowEdges.map((e) => {
      const condition = conditionForFlowEdge(e, nodeTypeById.get(e.source));
      return {
        source_node_key: e.source,
        target_node_key: e.target,
        condition,
        label: null,
      };
    }),
    canvas_notes: canvasNotes.map(canvasNoteToPayload),
  };
}

export function applyNodeFormStateToFlowNode(node: Node, state: NodeFormState): Node {
  return {
    ...node,
    data: {
      ...(node.data as SfNodeData),
      label: state.name,
      description: state.description,
      config: state.config,
      max_retries: state.max_retries,
      retry_delay_seconds: state.retry_delay_seconds,
      retry_backoff_multiplier: state.retry_backoff_multiplier,
      retry_max_delay_seconds: state.retry_max_delay_seconds,
      retry_jitter_seconds: state.retry_jitter_seconds,
      pool_id: state.pool_id,
      pool_slots: state.pool_slots,
      queue_id: state.queue_id,
      timeout_seconds: state.timeout_seconds,
      sla_seconds: state.sla_seconds,
      deadline_seconds: state.deadline_seconds,
    } as SfNodeData,
  };
}

export function graphSignature(payload: { nodes: NodeIn[]; edges: EdgeIn[]; canvas_notes?: CanvasNoteIn[] }) {
  const nodes = payload.nodes
    .map((node) => ({
      node_key: node.node_key,
      name: node.name,
      type: node.type,
      config: normalizeForStableStringify(node.config ?? {}),
      position_x: Math.round(node.position_x * 10) / 10,
      position_y: Math.round(node.position_y * 10) / 10,
      max_retries: Number(node.max_retries ?? 0) || 0,
      retry_delay_seconds: Number(node.retry_delay_seconds ?? 0) || 0,
      retry_backoff_multiplier: Number(node.retry_backoff_multiplier ?? 1) || 1,
      retry_max_delay_seconds: Number(node.retry_max_delay_seconds ?? 0) || 0,
      retry_jitter_seconds: Number(node.retry_jitter_seconds ?? 0) || 0,
      pool_id: node.pool_id ?? null,
      pool_slots: Number(node.pool_slots ?? 1) || 1,
      queue_id: node.queue_id ?? null,
      timeout_seconds: Number(node.timeout_seconds ?? 0) || 0,
      sla_seconds: Number(node.sla_seconds ?? 0) || 0,
      deadline_seconds: Number(node.deadline_seconds ?? 0) || 0,
      description: node.description || null,
    }))
    .sort((a, b) => a.node_key.localeCompare(b.node_key));
  const edges = payload.edges
    .map((edge) => ({
      source_node_key: edge.source_node_key,
      target_node_key: edge.target_node_key,
      condition: edge.condition,
      label: edge.label ?? null,
    }))
    .sort((a, b) =>
      `${a.source_node_key}:${a.target_node_key}:${a.condition}`.localeCompare(
        `${b.source_node_key}:${b.target_node_key}:${b.condition}`,
      ),
    );
  const canvasNotes = (payload.canvas_notes ?? [])
    .map((note) => ({
      id: note.id,
      text: note.text ?? "",
      position_x: Math.round(note.position_x * 10) / 10,
      position_y: Math.round(note.position_y * 10) / 10,
      width: Math.round(note.width * 10) / 10,
      height: Math.round(note.height * 10) / 10,
      background: note.background || DEFAULT_NOTE_BACKGROUND,
      text_color: note.text_color || "#111827",
      font_size: Number(note.font_size ?? 13) || 13,
      bold: Boolean(note.bold),
      italic: Boolean(note.italic),
      z_index: Number(note.z_index ?? 0) || 0,
      target_type: note.target_type ?? null,
      target_id: note.target_id ?? null,
      status: note.status ?? "open",
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return JSON.stringify({ nodes, edges, canvas_notes: canvasNotes });
}

export function graphPayloadRequiresPersistence(
  payload: { nodes: NodeIn[]; edges: EdgeIn[]; canvas_notes?: CanvasNoteIn[] },
  persistedSignature: string,
) {
  return graphSignature(payload) !== persistedSignature;
}

export function graphStructureSignature(payload: { nodes: NodeIn[]; edges: EdgeIn[] }) {
  const parsed = JSON.parse(graphSignature({ nodes: payload.nodes, edges: payload.edges, canvas_notes: [] }));
  return JSON.stringify({ nodes: parsed.nodes, edges: parsed.edges });
}

export function canvasNotesSignature(canvasNotes: CanvasNoteIn[] = []) {
  const parsed = JSON.parse(graphSignature({ nodes: [], edges: [], canvas_notes: canvasNotes }));
  return JSON.stringify({ canvas_notes: parsed.canvas_notes });
}
