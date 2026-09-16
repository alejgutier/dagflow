import type { NodeChange } from "@xyflow/react";

import type { CanvasNoteIn } from "../../../lib/types";

export type CanvasNote = {
  id: string;
  text: string;
  position: { x: number; y: number };
  width: number;
  height: number;
  background: string;
  textColor: string;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  zIndex: number;
  targetType?: "node" | "edge" | null;
  targetId?: string | null;
  status?: "open" | "resolved";
  selected?: boolean;
};

export const DEFAULT_NOTE_WIDTH = 420;
export const DEFAULT_NOTE_HEIGHT = 260;
const NOTE_MIN_WIDTH = 120;
const NOTE_MIN_HEIGHT = 72;
const NOTE_MAX_WIDTH = 1600;
const NOTE_MAX_HEIGHT = 1200;
export const NOTE_MIN_FONT_SIZE = 9;
export const NOTE_MAX_FONT_SIZE = 40;
export const NOTE_FONT_SIZE_STEP = 1;
const DEFAULT_NOTE_FRAME_COLOR = "#0ea5e9";
export const DEFAULT_NOTE_TEXT_COLOR = "#111827";
export const DEFAULT_NOTE_BACKGROUND = DEFAULT_NOTE_FRAME_COLOR;

export const NOTE_FRAME_COLORS = [
  { value: "#0ea5e9", label: "Azul" },
  { value: "#10b981", label: "Verde" },
  { value: "#f59e0b", label: "Amarillo" },
  { value: "#f43f5e", label: "Rojo" },
  { value: "#8b5cf6", label: "Morado" },
  { value: "#111827", label: "Grafito" },
] as const;

export const NOTE_TEXT_COLORS = [
  { value: "#111827", label: "Negro" },
  { value: "#1d4ed8", label: "Azul" },
  { value: "#047857", label: "Verde" },
  { value: "#b45309", label: "Naranja" },
  { value: "#be123c", label: "Rojo" },
  { value: "#f8fafc", label: "Blanco" },
] as const;

const NOTE_DARK_TEXT_VALUES = new Set(["#000", "#000000", "#020617", "#0f172a", "#111827", "black"]);
const NOTE_LIGHT_TEXT_VALUES = new Set(["#fff", "#ffffff", "#f8fafc", "#f9fafb", "white"]);

const LEGACY_NOTE_BACKGROUND_TO_FRAME_COLOR: Record<string, string> = {
  "#ffffff": DEFAULT_NOTE_FRAME_COLOR,
  "#fff": DEFAULT_NOTE_FRAME_COLOR,
  white: DEFAULT_NOTE_FRAME_COLOR,
  "#fff7cc": "#f59e0b",
  "#fff1c2": "#f59e0b",
  "#fef3c7": "#f59e0b",
  "#dff8ea": "#10b981",
  "#dcfce7": "#10b981",
  "#dbeafe": "#0ea5e9",
  "#ffe4ef": "#f43f5e",
  "#ffe4e6": "#f43f5e",
  "#ede9fe": "#8b5cf6",
  "#1f2937": "#111827",
};

export type CanvasNoteResizeHandle =
  | "top"
  | "right"
  | "bottom"
  | "left"
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right";

export const CANVAS_NOTE_RESIZE_HANDLES: Array<{
  id: CanvasNoteResizeHandle;
  label: string;
  className: string;
}> = [
  { id: "top-left", label: "Redimensionar arriba izquierda", className: "-left-1.5 -top-1.5 h-3 w-3 cursor-nwse-resize rounded-[2px]" },
  { id: "top", label: "Redimensionar arriba", className: "left-1/2 -top-1.5 h-3 w-10 -translate-x-1/2 cursor-ns-resize rounded-full" },
  { id: "top-right", label: "Redimensionar arriba derecha", className: "-right-1.5 -top-1.5 h-3 w-3 cursor-nesw-resize rounded-[2px]" },
  { id: "right", label: "Redimensionar derecha", className: "-right-1.5 top-1/2 h-10 w-3 -translate-y-1/2 cursor-ew-resize rounded-full" },
  { id: "bottom-right", label: "Redimensionar abajo derecha", className: "-bottom-1.5 -right-1.5 h-4 w-4 cursor-nwse-resize rounded-[2px]" },
  { id: "bottom", label: "Redimensionar abajo", className: "-bottom-1.5 left-1/2 h-3 w-10 -translate-x-1/2 cursor-ns-resize rounded-full" },
  { id: "bottom-left", label: "Redimensionar abajo izquierda", className: "-bottom-1.5 -left-1.5 h-3 w-3 cursor-nesw-resize rounded-[2px]" },
  { id: "left", label: "Redimensionar izquierda", className: "-left-1.5 top-1/2 h-10 w-3 -translate-y-1/2 cursor-ew-resize rounded-full" },
];

function clampNoteWidth(value: unknown, fallback = DEFAULT_NOTE_WIDTH) {
  return Math.max(NOTE_MIN_WIDTH, Math.min(NOTE_MAX_WIDTH, Number(value ?? fallback) || fallback));
}

function clampNoteHeight(value: unknown, fallback = DEFAULT_NOTE_HEIGHT) {
  return Math.max(NOTE_MIN_HEIGHT, Math.min(NOTE_MAX_HEIGHT, Number(value ?? fallback) || fallback));
}

export function clampNoteFontSize(value: unknown, fallback = 13) {
  return Math.max(NOTE_MIN_FONT_SIZE, Math.min(NOTE_MAX_FONT_SIZE, Number(value ?? fallback) || fallback));
}

function normalizeNoteColorValue(value: unknown, fallback: string) {
  const raw = String(value ?? "").trim();
  return raw || fallback;
}

export function normalizeNoteFrameColor(value: unknown) {
  const raw = normalizeNoteColorValue(value, DEFAULT_NOTE_FRAME_COLOR);
  return LEGACY_NOTE_BACKGROUND_TO_FRAME_COLOR[raw.toLowerCase()] ?? raw;
}

export function normalizeNoteTextColor(value: unknown) {
  return normalizeNoteColorValue(value, DEFAULT_NOTE_TEXT_COLOR);
}

export function readableNoteTextColor(value: unknown, theme: "light" | "dark") {
  const color = normalizeNoteTextColor(value);
  const normalized = color.trim().toLowerCase();
  if (theme === "light" && NOTE_LIGHT_TEXT_VALUES.has(normalized)) return DEFAULT_NOTE_TEXT_COLOR;
  if (theme === "dark" && NOTE_DARK_TEXT_VALUES.has(normalized)) return "#f8fafc";
  return color;
}

export function colorWithAlpha(color: string, alpha: number) {
  const normalized = color.trim();
  const shortHex = normalized.match(/^#([a-f\d])([a-f\d])([a-f\d])$/i);
  const hex = shortHex
    ? `#${shortHex[1]}${shortHex[1]}${shortHex[2]}${shortHex[2]}${shortHex[3]}${shortHex[3]}`
    : normalized;
  const longHex = hex.match(/^#([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i);
  if (!longHex) return normalized;
  const red = parseInt(longHex[1], 16);
  const green = parseInt(longHex[2], 16);
  const blue = parseInt(longHex[3], 16);
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

export function resizeCanvasNoteFromDrag(
  handle: CanvasNoteResizeHandle,
  start: { position: { x: number; y: number }; width: number; height: number },
  dx: number,
  dy: number,
): Pick<CanvasNote, "position" | "width" | "height"> {
  let nextX = start.position.x;
  let nextY = start.position.y;
  let nextWidth = start.width;
  let nextHeight = start.height;

  if (handle.includes("left")) {
    nextWidth = clampNoteWidth(start.width - dx, start.width);
    nextX = start.position.x + (start.width - nextWidth);
  } else if (handle.includes("right")) {
    nextWidth = clampNoteWidth(start.width + dx, start.width);
  }

  if (handle.includes("top")) {
    nextHeight = clampNoteHeight(start.height - dy, start.height);
    nextY = start.position.y + (start.height - nextHeight);
  } else if (handle.includes("bottom")) {
    nextHeight = clampNoteHeight(start.height + dy, start.height);
  }

  return {
    position: {
      x: Math.round(nextX * 10) / 10,
      y: Math.round(nextY * 10) / 10,
    },
    width: Math.round(nextWidth * 10) / 10,
    height: Math.round(nextHeight * 10) / 10,
  };
}

export function normalizeCanvasNote(note: Partial<CanvasNote> & { id: string }): CanvasNote {
  const targetType = note.targetType === "node" || note.targetType === "edge" ? note.targetType : null;
  const targetId = targetType && note.targetId ? String(note.targetId) : null;
  const status = note.status === "resolved" ? "resolved" : "open";
  return {
    id: note.id,
    text: String(note.text ?? ""),
    position: {
      x: Number(note.position?.x ?? 0),
      y: Number(note.position?.y ?? 0),
    },
    width: clampNoteWidth(note.width),
    height: clampNoteHeight(note.height),
    background: normalizeNoteFrameColor(note.background),
    textColor: normalizeNoteTextColor(note.textColor),
    fontSize: clampNoteFontSize(note.fontSize),
    bold: Boolean(note.bold),
    italic: Boolean(note.italic),
    zIndex: Number(note.zIndex ?? 0) || 0,
    targetType,
    targetId,
    status,
    selected: Boolean(note.selected),
  };
}

export function canvasNoteFromPayload(note: CanvasNoteIn): CanvasNote {
  return normalizeCanvasNote({
    id: note.id,
    text: note.text,
    position: { x: note.position_x, y: note.position_y },
    width: note.width,
    height: note.height,
    background: note.background,
    textColor: note.text_color,
    fontSize: note.font_size,
    bold: note.bold,
    italic: note.italic,
    zIndex: note.z_index,
    targetType: note.target_type ?? null,
    targetId: note.target_id ?? null,
    status: note.status === "resolved" ? "resolved" : "open",
  });
}

export function canvasNoteToPayload(note: CanvasNote): CanvasNoteIn {
  return {
    id: note.id,
    text: note.text,
    position_x: note.position.x,
    position_y: note.position.y,
    width: note.width,
    height: note.height,
    background: note.background,
    text_color: note.textColor,
    font_size: note.fontSize,
    bold: note.bold,
    italic: note.italic,
    z_index: note.zIndex,
    target_type: note.targetType ?? null,
    target_id: note.targetId ?? null,
    status: note.status ?? "open",
  };
}

export function nodeChangeId(change: NodeChange): string | null {
  const directId = (change as any).id;
  if (typeof directId === "string") return directId;
  const itemId = (change as any).item?.id;
  return typeof itemId === "string" ? itemId : null;
}

export function applyCanvasNoteChanges(currentNotes: CanvasNote[], changes: NodeChange[]): CanvasNote[] {
  let nextNotes = currentNotes;
  for (const change of changes) {
    const changeId = nodeChangeId(change);
    if (!changeId) continue;
    if (change.type === "remove") {
      nextNotes = nextNotes.filter((note) => note.id !== changeId);
      continue;
    }
    nextNotes = nextNotes.map((note) => {
      if (note.id !== changeId) return note;
      if (change.type === "select") {
        return { ...note, selected: Boolean(change.selected) };
      }
      if (change.type === "position" && change.position) {
        return { ...note, position: change.position };
      }
      if (change.type === "dimensions") {
        return note;
      }
      return note;
    });
  }
  return nextNotes;
}

export function isCanvasNoteNodeId(id: string) {
  return id.startsWith("note_");
}
