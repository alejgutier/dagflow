export const CANVAS_ZOOM_PRESETS = [0.5, 0.75, 1, 1.25, 1.5] as const;

export type CanvasViewLevel = "overview" | "work" | "detail";

export interface CanvasPositionedItem {
  position: { x: number; y: number };
  width?: number | null;
  height?: number | null;
  measured?: { width?: number | null; height?: number | null } | null;
}

export interface CanvasViewport {
  x: number;
  y: number;
  zoom: number;
}

/** Centers a graph at a fixed semantic zoom without moving any canvas element. */
export function centeredViewportForItems(
  items: readonly CanvasPositionedItem[],
  surfaceWidth: number,
  surfaceHeight: number,
  zoom: number,
): CanvasViewport | null {
  if (!items.length || surfaceWidth <= 0 || surfaceHeight <= 0 || zoom <= 0) return null;
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const item of items) {
    const width = item.measured?.width ?? item.width ?? 152;
    const height = item.measured?.height ?? item.height ?? 140;
    left = Math.min(left, item.position.x);
    top = Math.min(top, item.position.y);
    right = Math.max(right, item.position.x + width);
    bottom = Math.max(bottom, item.position.y + height);
  }
  const centerX = left + (right - left) / 2;
  const centerY = top + (bottom - top) / 2;
  return {
    x: surfaceWidth / 2 - centerX * zoom,
    y: surfaceHeight / 2 - centerY * zoom,
    zoom,
  };
}

export function canvasViewLevelForZoom(zoom: number): CanvasViewLevel {
  if (zoom <= 0.75) return "overview";
  if (zoom <= 1.15) return "work";
  return "detail";
}

export type CanvasNavigationAction =
  | "zoom-in"
  | "zoom-out"
  | "zoom-reset"
  | "fit-all"
  | "fit-selection";

type CanvasNavigationKeyEvent = Pick<
  KeyboardEvent,
  "altKey" | "ctrlKey" | "key" | "metaKey" | "shiftKey"
>;

export function canvasNavigationAction(
  event: CanvasNavigationKeyEvent,
): CanvasNavigationAction | null {
  if (event.altKey) return null;

  const key = event.key.toLowerCase();
  const modifier = event.ctrlKey || event.metaKey;
  if (modifier) {
    if (key === "+" || key === "=" || key === "add") return "zoom-in";
    if (key === "-" || key === "_" || key === "subtract") return "zoom-out";
    if (key === "0") return "zoom-reset";
    return null;
  }

  if (key === "f") return event.shiftKey ? "fit-selection" : "fit-all";
  return null;
}

export function isCanvasTypingTarget(target: EventTarget | null): boolean {
  const element = target instanceof HTMLElement ? target : null;
  return (
    element?.closest(
      "input, textarea, select, [contenteditable='true'], [role='textbox'], .cm-editor, .monaco-editor",
    ) !== null
  );
}
