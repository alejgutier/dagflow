import type { Edge, Node, SelectionRect } from "@xyflow/react";
import { nanoid } from "nanoid";

import type { CanvasNote } from "./canvasNotes";

export type FlowSnapshot = { nodes: Node[]; edges: Edge[]; canvasNotes: CanvasNote[] };
export type CanvasNoteGroupDrag = {
  anchorId: string;
  anchorStart: { x: number; y: number };
  nodes: Array<{ id: string; position: { x: number; y: number } }>;
  notes: Array<{ id: string; position: { x: number; y: number } }>;
};

export const MAX_CANVAS_HISTORY = 60;
export const SUPER_NODE_PADDING_X = 56;
export const SUPER_NODE_PADDING_TOP = 70;
export const SUPER_NODE_PADDING_BOTTOM = 56;
export const DEFAULT_NODE_WIDTH = 228;
export const DEFAULT_NODE_HEIGHT = 118;
export const COMPACT_NODE_WIDTH = 120;
export const COMPACT_NODE_HEIGHT = 112;
export const CANVAS_FIT_VIEW_MAX_ZOOM = 1.15;
export const CANVAS_DEFAULT_VIEWPORT = { x: 0, y: 0, zoom: 1 };

export function cloneCanvasSnapshot(nodes: Node[], edges: Edge[], canvasNotes: CanvasNote[] = []): FlowSnapshot {
  return cloneCanvasSnapshotWithNotes(nodes, edges, canvasNotes);
}

export function cloneCanvasSnapshotWithNotes(nodes: Node[], edges: Edge[], canvasNotes: CanvasNote[]): FlowSnapshot {
  const snapshot = { nodes, edges, canvasNotes };
  if (typeof structuredClone === "function") {
    return structuredClone(snapshot);
  }
  return JSON.parse(JSON.stringify(snapshot)) as FlowSnapshot;
}

export function makeCanvasNoteId() {
  return `note_${nanoid(10)}`;
}

export function nodeVisualSize(node: Node): { width: number; height: number } {
  const nodeWithMeasurements = node as Node & { measured?: { width?: number; height?: number }; width?: number; height?: number };
  const measured = nodeWithMeasurements.measured;
  return {
    width: Number(measured?.width ?? nodeWithMeasurements.width ?? DEFAULT_NODE_WIDTH) || DEFAULT_NODE_WIDTH,
    height: Number(measured?.height ?? nodeWithMeasurements.height ?? DEFAULT_NODE_HEIGHT) || DEFAULT_NODE_HEIGHT,
  };
}

/** Canvas nodes render in compact mode; a newly dropped node has no measurement yet. */
export function compactNodeVisualSize(node: Node): { width: number; height: number } {
  const measured = (node as Node & { measured?: { width?: number; height?: number } }).measured;
  return {
    width: Number(measured?.width ?? COMPACT_NODE_WIDTH) || COMPACT_NODE_WIDTH,
    height: Number(measured?.height ?? COMPACT_NODE_HEIGHT) || COMPACT_NODE_HEIGHT,
  };
}

export type TrackedSelectionRect = SelectionRect & { transform: [number, number, number] };

export function flowBoundsFromSelectionRect(selection: TrackedSelectionRect) {
  const [translateX, translateY, zoom] = selection.transform;
  const safeZoom = zoom || 1;
  const left = (selection.x - translateX) / safeZoom;
  const top = (selection.y - translateY) / safeZoom;
  const right = (selection.x + selection.width - translateX) / safeZoom;
  const bottom = (selection.y + selection.height - translateY) / safeZoom;
  return {
    left: Math.min(left, right),
    right: Math.max(left, right),
    top: Math.min(top, bottom),
    bottom: Math.max(top, bottom),
  };
}

export function canvasNoteCenterInsideSelection(note: CanvasNote, selection: TrackedSelectionRect) {
  const bounds = flowBoundsFromSelectionRect(selection);
  const centerX = note.position.x + note.width / 2;
  const centerY = note.position.y + note.height / 2;
  return centerX >= bounds.left && centerX <= bounds.right && centerY >= bounds.top && centerY <= bounds.bottom;
}

export function selectionBounds(selectedNodes: Node[]) {
  const minX = Math.min(...selectedNodes.map((node) => node.position.x));
  const minY = Math.min(...selectedNodes.map((node) => node.position.y));
  const maxX = Math.max(...selectedNodes.map((node) => node.position.x + nodeVisualSize(node).width));
  const maxY = Math.max(...selectedNodes.map((node) => node.position.y + nodeVisualSize(node).height));
  return {
    x: minX - SUPER_NODE_PADDING_X,
    y: minY - SUPER_NODE_PADDING_TOP,
    width: Math.max(340, maxX - minX + SUPER_NODE_PADDING_X * 2),
    height: Math.max(240, maxY - minY + SUPER_NODE_PADDING_TOP + SUPER_NODE_PADDING_BOTTOM),
  };
}
