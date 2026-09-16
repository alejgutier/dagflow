export const CANVAS_DEFAULT_ZOOM = 1;
export const CANVAS_MIN_ZOOM = 0.08;
export const CANVAS_MAX_ZOOM = 4;

const CANVAS_ZOOM_STORAGE_PREFIX = "dagflow.canvasZoom.v1";
const CANVAS_VIEWPORT_STORAGE_PREFIX = "dagflow.canvasViewport.v1";
const CANVAS_MAX_ABS_TRANSLATION = 10_000_000;

type CanvasViewportStorage = Pick<Storage, "getItem" | "setItem">;

export interface PersistedCanvasViewport {
  x: number;
  y: number;
  zoom: number;
}

function browserStorage(): CanvasViewportStorage | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

export function normalizeCanvasZoom(value: unknown): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return CANVAS_DEFAULT_ZOOM;
  return Math.min(CANVAS_MAX_ZOOM, Math.max(CANVAS_MIN_ZOOM, numeric));
}

export function canvasZoomStorageKey(workflowId: number, canvasId = "root"): string {
  return `${CANVAS_ZOOM_STORAGE_PREFIX}.${workflowId}.${encodeURIComponent(canvasId)}`;
}

export function canvasViewportStorageKey(workflowId: number, canvasId = "root"): string {
  return `${CANVAS_VIEWPORT_STORAGE_PREFIX}.${workflowId}.${encodeURIComponent(canvasId)}`;
}

export function normalizeCanvasViewport(value: unknown): PersistedCanvasViewport | null {
  let candidate = value;
  if (typeof candidate === "string") {
    try {
      candidate = JSON.parse(candidate) as unknown;
    } catch {
      return null;
    }
  }
  if (!candidate || typeof candidate !== "object") return null;

  const raw = candidate as Partial<PersistedCanvasViewport>;
  const x = Number(raw.x);
  const y = Number(raw.y);
  const zoom = Number(raw.zoom);
  if (
    !Number.isFinite(x)
    || !Number.isFinite(y)
    || !Number.isFinite(zoom)
    || Math.abs(x) > CANVAS_MAX_ABS_TRANSLATION
    || Math.abs(y) > CANVAS_MAX_ABS_TRANSLATION
  ) {
    return null;
  }
  return { x, y, zoom: normalizeCanvasZoom(zoom) };
}

export function readCanvasViewport(
  workflowId: number,
  canvasId = "root",
  storage: CanvasViewportStorage | undefined = browserStorage(),
): PersistedCanvasViewport | null {
  if (!storage) return null;
  try {
    const stored = storage.getItem(canvasViewportStorageKey(workflowId, canvasId));
    return stored === null ? null : normalizeCanvasViewport(stored);
  } catch {
    return null;
  }
}

export function readCanvasZoom(
  workflowId: number,
  canvasId = "root",
  storage: CanvasViewportStorage | undefined = browserStorage(),
): number {
  if (!storage) return CANVAS_DEFAULT_ZOOM;
  try {
    const viewport = readCanvasViewport(workflowId, canvasId, storage);
    if (viewport) return viewport.zoom;
    const stored = storage.getItem(canvasZoomStorageKey(workflowId, canvasId));
    return stored === null ? CANVAS_DEFAULT_ZOOM : normalizeCanvasZoom(stored);
  } catch {
    return CANVAS_DEFAULT_ZOOM;
  }
}

export function writeCanvasZoom(
  workflowId: number,
  canvasId: string,
  zoom: number,
  storage: CanvasViewportStorage | undefined = browserStorage(),
): void {
  if (!storage || !Number.isFinite(zoom)) return;
  try {
    const normalized = normalizeCanvasZoom(zoom);
    storage.setItem(canvasZoomStorageKey(workflowId, canvasId), normalized.toFixed(4));
  } catch {
    // El zoom persistido es una mejora local; el canvas sigue funcionando sin storage.
  }
}

export function writeCanvasViewport(
  workflowId: number,
  canvasId: string,
  viewport: PersistedCanvasViewport,
  storage: CanvasViewportStorage | undefined = browserStorage(),
): void {
  if (!storage) return;
  const normalized = normalizeCanvasViewport(viewport);
  if (!normalized) return;
  try {
    const serializable = {
      x: Number(normalized.x.toFixed(2)),
      y: Number(normalized.y.toFixed(2)),
      zoom: Number(normalized.zoom.toFixed(4)),
    };
    storage.setItem(canvasViewportStorageKey(workflowId, canvasId), JSON.stringify(serializable));
    // Se conserva la clave anterior para instalaciones que todavía lean solo el zoom.
    storage.setItem(canvasZoomStorageKey(workflowId, canvasId), serializable.zoom.toFixed(4));
  } catch {
    // La vista persistida es una mejora local; el canvas sigue funcionando sin storage.
  }
}
