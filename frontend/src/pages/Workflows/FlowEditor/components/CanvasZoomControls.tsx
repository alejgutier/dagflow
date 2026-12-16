import { useTr } from "../../../../lib/i18n";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Focus, Hand, Minus, Plus } from "lucide-react";
import { Panel, useReactFlow, useStore, useStoreApi, type Edge, type Node } from "@xyflow/react";

import {
  CANVAS_ZOOM_PRESETS,
  CANVAS_ZOOM_STEP,
  canvasNavigationAction,
  canvasViewLevelForZoom,
  centeredViewportForItems,
  isCanvasTypingTarget,
  isDiscreteCanvasWheel,
  viewportAfterWheelZoom,
  viewportAtZoom,
  type CanvasPoint,
  type CanvasViewLevel,
  type CanvasViewport,
} from "../canvasNavigation";
import { CANVAS_MAX_ZOOM, CANVAS_MIN_ZOOM } from "../canvasViewport";

const BUTTON_ZOOM_DURATION = 150;
const FIT_DURATION = 220;
const TRACKPAD_SCROLL_GAP_MS = 160;

type WebKitGestureEvent = Event & { scale: number; clientX: number; clientY: number };

interface CanvasZoomControlsProps {
  canvasActiveRef: RefObject<boolean>;
  surfaceRef: RefObject<HTMLDivElement>;
  panModeActive: boolean;
  onTogglePanMode: () => void;
}

function navigationDuration(duration: number): number {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : duration;
}

function isPointOnSurface(point: CanvasPoint, surface: Pick<DOMRect, "width" | "height">) {
  return point.x >= 0 && point.y >= 0 && point.x < surface.width && point.y < surface.height;
}

export function CanvasZoomControls({
  canvasActiveRef,
  surfaceRef,
  panModeActive,
  onTogglePanMode,
}: CanvasZoomControlsProps) {
  const tr = useTr();
  const [presetsOpen, setPresetsOpen] = useState(false);
  const controlsRef = useRef<HTMLDivElement>(null);
  const requestedZoomRef = useRef<{ zoom: number; expiresAt: number } | null>(null);
  const pointerRef = useRef<CanvasPoint | null>(null);
  const workAreaRef = useRef<{ center: CanvasPoint; zoom: number } | null>(null);
  const fitAnimationUntilRef = useRef(0);
  const { fitView, getNodesBounds, getViewport, setViewport, setCenter } =
    useReactFlow<Node, Edge>();
  const store = useStoreApi();
  const zoom = useStore((state) => state.transform[2]);
  const zoomPercent = Math.round(zoom * 100);
  const activeViewLevel = canvasViewLevelForZoom(zoom);

  const selectedNodes = useCallback(
    () => store.getState().nodes.filter((node) => node.selected && !node.hidden),
    [store],
  );

  const zoomAtFocus = useCallback((value: number, usePointer = false) => {
    const bounds = surfaceRef.current?.getBoundingClientRect();
    if (!bounds?.width || !bounds.height) return;
    const viewport = getViewport();
    const pointer = usePointer ? pointerRef.current : null;
    let anchor = { x: bounds.width / 2, y: bounds.height / 2 };
    const localPointer = pointer && { x: pointer.x - bounds.left, y: pointer.y - bounds.top };
    if (localPointer && isPointOnSurface(localPointer, bounds)) {
      anchor = localPointer;
    } else {
      const selected = selectedNodes();
      if (selected.length > 0) {
        const selection = getNodesBounds(selected.map((node) => node.id));
        const selectionCenter = {
          x: viewport.x + (selection.x + selection.width / 2) * viewport.zoom,
          y: viewport.y + (selection.y + selection.height / 2) * viewport.zoom,
        };
        if (isPointOnSurface(selectionCenter, bounds)) anchor = selectionCenter;
      }
    }
    const duration = navigationDuration(BUTTON_ZOOM_DURATION);
    const next = viewportAtZoom(viewport, value, anchor);
    fitAnimationUntilRef.current = 0;
    requestedZoomRef.current = { zoom: next.zoom, expiresAt: performance.now() + duration };
    void setViewport(next, { duration, interpolate: "linear" });
  }, [getNodesBounds, getViewport, selectedNodes, setViewport, surfaceRef]);

  const stepZoom = useCallback((direction: 1 | -1, usePointer = false) => {
    const requested = requestedZoomRef.current;
    const base = requested && performance.now() < requested.expiresAt ? requested.zoom : getViewport().zoom;
    zoomAtFocus(base * CANVAS_ZOOM_STEP ** direction, usePointer);
  }, [getViewport, zoomAtFocus]);

  const fitAll = useCallback((overview = false) => {
    setPresetsOpen(false);
    requestedZoomRef.current = null;
    const surface = surfaceRef.current;
    const current = getViewport();
    const currentLevel = canvasViewLevelForZoom(current.zoom);
    const now = performance.now();
    if (surface?.clientWidth && surface.clientHeight
      && now >= fitAnimationUntilRef.current && currentLevel !== "overview") {
      workAreaRef.current = {
        center: {
          x: (surface.clientWidth / 2 - current.x) / current.zoom,
          y: (surface.clientHeight / 2 - current.y) / current.zoom,
        },
        zoom: currentLevel === "work" ? current.zoom : 1,
      };
    }
    const duration = navigationDuration(FIT_DURATION);
    fitAnimationUntilRef.current = now + duration;
    void fitView({
      padding: overview ? 0.18 : 0.2,
      duration,
      maxZoom: overview ? 0.75 : 1.5,
    });
  }, [fitView, getViewport, surfaceRef]);

  const fitSelection = useCallback(() => {
    const selected = selectedNodes();
    if (selected.length === 0) return false;
    setPresetsOpen(false);
    requestedZoomRef.current = null;
    fitAnimationUntilRef.current = 0;
    void fitView({
      nodes: selected,
      padding: 0.24,
      duration: navigationDuration(FIT_DURATION),
      maxZoom: 1.5,
    });
    return true;
  }, [fitView, selectedNodes]);

  const navigateToViewLevel = useCallback((level: CanvasViewLevel) => {
    setPresetsOpen(false);
    requestedZoomRef.current = null;
    if (level === "overview") {
      fitAll(true);
      return;
    }
    const wasFitting = performance.now() < fitAnimationUntilRef.current;
    fitAnimationUntilRef.current = 0;
    const duration = navigationDuration(FIT_DURATION);
    const selected = selectedNodes();
    if (level === "work") {
      if (selected.length > 0) {
        void fitView({ nodes: selected, padding: 0.3, duration, maxZoom: 1 });
      } else {
        const currentLevel = canvasViewLevelForZoom(getViewport().zoom);
        const workArea = workAreaRef.current;
        if (workArea && (currentLevel === "overview" || wasFitting)) {
          void setCenter(workArea.center.x, workArea.center.y, { zoom: workArea.zoom, duration });
          return;
        }
        const surface = surfaceRef.current;
        const centeredViewport = currentLevel === "overview" && surface
          ? centeredViewportForItems(store.getState().nodes, surface.clientWidth, surface.clientHeight, 1)
          : null;
        if (centeredViewport) {
          void setViewport(centeredViewport, { duration });
        } else {
          zoomAtFocus(1);
        }
      }
      return;
    }
    if (selected.length > 0) {
      void fitView({ nodes: selected, padding: 0.34, duration, maxZoom: 1.4 });
    } else {
      zoomAtFocus(1.35);
    }
  }, [fitAll, fitView, getViewport, selectedNodes, setCenter, setViewport, store, surfaceRef, zoomAtFocus]);

  const contextualFit = useCallback(() => {
    if (activeViewLevel !== "overview" && fitSelection()) return;
    fitAll();
  }, [activeViewLevel, fitAll, fitSelection]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!canvasActiveRef.current || event.defaultPrevented || event.isComposing) return;
      if (isCanvasTypingTarget(event.target)) return;

      const activeElement = document.activeElement;
      if (
        activeElement instanceof HTMLElement &&
        activeElement !== document.body &&
        !surfaceRef.current?.contains(activeElement)
      ) {
        return;
      }

      const action = canvasNavigationAction(event);
      if (!action) return;
      if (action === "fit-selection" && !fitSelection()) return;

      event.preventDefault();
      event.stopPropagation();
      if (action === "zoom-in") stepZoom(1, true);
      if (action === "zoom-out") stepZoom(-1, true);
      if (action === "zoom-reset") zoomAtFocus(1, true);
      if (action === "fit-all") fitAll();
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    canvasActiveRef,
    fitAll,
    fitSelection,
    surfaceRef,
    stepZoom,
    zoomAtFocus,
  ]);

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;

    const samples: WheelEvent[] = [];
    let frameId: number | null = null;
    let trackpadScrollUntil = -Infinity;
    let nativeTouchActive = false;
    let pinch: { viewport: CanvasViewport; anchor: CanvasPoint } | null = null;
    const isCanvasTarget = (target: EventTarget | null) => (
      target instanceof Element && target.closest(".react-flow__renderer") && !target.closest(".nowheel")
    );
    const trackPointer = (event: PointerEvent) => {
      pointerRef.current = event.pointerType !== "touch" && isCanvasTarget(event.target)
        ? { x: event.clientX, y: event.clientY }
        : null;
    };
    const clearPointer = () => {
      pointerRef.current = null;
    };
    const applyWheelZoom = () => {
      frameId = null;
      const current = getViewport();
      const next = viewportAfterWheelZoom(current, samples, surface.getBoundingClientRect());
      samples.length = 0;
      if (next !== current) void setViewport(next);
    };

    const onWheel = (event: WheelEvent) => {
      if (!isCanvasTarget(event.target)) return;
      requestedZoomRef.current = null;
      fitAnimationUntilRef.current = 0;
      const explicitZoom = event.ctrlKey || event.metaKey;
      const pixelScroll = event.deltaMode === 0;
      const trackpadScrollActive = pixelScroll && event.timeStamp < trackpadScrollUntil;
      if (!explicitZoom && (trackpadScrollActive || !isDiscreteCanvasWheel(event))) {
        // A continuous gesture can briefly report whole wheel ticks as it accelerates.
        if (pixelScroll && !event.shiftKey && (event.deltaX || event.deltaY)) {
          trackpadScrollUntil = event.timeStamp + TRACKPAD_SCROLL_GAP_MS;
        }
        return;
      }
      if (!event.deltaY) return;
      const { userSelectionActive, connection } = store.getState();
      if (userSelectionActive || connection.inProgress) return;
      event.preventDefault();
      event.stopPropagation();
      if (pinch) return;
      samples.push(event);
      if (frameId === null) frameId = window.requestAnimationFrame(applyWheelZoom);
    };

    const trackTouches = (event: TouchEvent) => {
      nativeTouchActive = event.touches.length > 0;
      if (nativeTouchActive) pinch = null;
    };
    // Desktop Safari reports magnification through GestureEvent. React Flow handles touchscreens.
    const startPinch = (event: Event) => {
      if (nativeTouchActive || !isCanvasTarget(event.target)) return;
      const { userSelectionActive, connection } = store.getState();
      if (userSelectionActive || connection.inProgress) return;
      const { clientX, clientY } = event as WebKitGestureEvent;
      const bounds = surface.getBoundingClientRect();
      const point = { x: clientX - bounds.left, y: clientY - bounds.top };
      event.preventDefault();
      requestedZoomRef.current = null;
      fitAnimationUntilRef.current = 0;
      pinch = {
        viewport: getViewport(),
        anchor: isPointOnSurface(point, bounds) ? point : { x: bounds.width / 2, y: bounds.height / 2 },
      };
    };
    const changePinch = (event: Event) => {
      if (!pinch) return;
      event.preventDefault();
      const { scale } = event as WebKitGestureEvent;
      if (Number.isFinite(scale) && scale > 0) {
        void setViewport(viewportAtZoom(pinch.viewport, pinch.viewport.zoom * scale, pinch.anchor));
      }
    };
    const endPinch = (event: Event) => {
      if (!pinch) return;
      event.preventDefault();
      pinch = null;
    };

    surface.addEventListener("wheel", onWheel, { passive: false, capture: true });
    surface.addEventListener("gesturestart", startPinch, { passive: false, capture: true });
    surface.addEventListener("gesturechange", changePinch, { passive: false, capture: true });
    surface.addEventListener("gestureend", endPinch, { passive: false, capture: true });
    surface.addEventListener("touchstart", trackTouches, { passive: true, capture: true });
    surface.addEventListener("touchend", trackTouches, { passive: true, capture: true });
    surface.addEventListener("touchcancel", trackTouches, { passive: true, capture: true });
    surface.addEventListener("pointermove", trackPointer, { passive: true });
    surface.addEventListener("pointerleave", clearPointer);
    return () => {
      surface.removeEventListener("wheel", onWheel, { capture: true });
      surface.removeEventListener("gesturestart", startPinch, { capture: true });
      surface.removeEventListener("gesturechange", changePinch, { capture: true });
      surface.removeEventListener("gestureend", endPinch, { capture: true });
      surface.removeEventListener("touchstart", trackTouches, { capture: true });
      surface.removeEventListener("touchend", trackTouches, { capture: true });
      surface.removeEventListener("touchcancel", trackTouches, { capture: true });
      surface.removeEventListener("pointermove", trackPointer);
      surface.removeEventListener("pointerleave", clearPointer);
      if (frameId !== null) window.cancelAnimationFrame(frameId);
    };
  }, [getViewport, setViewport, store, surfaceRef]);

  useEffect(() => {
    if (!presetsOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!controlsRef.current?.contains(event.target as globalThis.Node)) {
        setPresetsOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPresetsOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [presetsOpen]);

  return (
    <Panel position="bottom-left" className="canvas-navigation-panel !m-4">
      <div
        ref={controlsRef}
        className="canvas-zoom-controls nodrag nopan nowheel"
        data-testid="canvas-zoom-controls"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div
          className="canvas-view-levels"
          role="group"
          aria-label={tr("Nivel de navegación", "Navigation level")}
        >
          {([
            ["overview", tr("Resumen", "Overview")],
            ["work", tr("Trabajo", "Work")],
            ["detail", tr("Detalle", "Detail")],
          ] as const).map(([level, label]) => (
            <button
              key={level}
              type="button"
              className={activeViewLevel === level ? "is-active" : ""}
              aria-pressed={activeViewLevel === level}
              title={level === "work"
                ? tr("Volver a la zona de trabajo o encuadrar la selección", "Return to your work area or fit the selection")
                : undefined}
              onClick={() => navigateToViewLevel(level)}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="canvas-zoom-divider" aria-hidden="true" />
        {presetsOpen && (
          <div
            className="canvas-zoom-presets"
            role="menu"
            aria-label={tr("Niveles de zoom", "Zoom levels")}
          >
            {CANVAS_ZOOM_PRESETS.map((preset) => {
              const percent = Math.round(preset * 100);
              const selected = Math.abs(zoom - preset) < 0.005;
              return (
                <button
                  key={preset}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  className={selected ? "is-active" : ""}
                  onClick={() => {
                    setPresetsOpen(false);
                    zoomAtFocus(preset);
                  }}
                >
                  {percent}%
                </button>
              );
            })}
          </div>
        )}

        <button
          type="button"
          className="canvas-zoom-button canvas-zoom-fine-control"
          aria-label={tr("Alejar canvas", "Zoom out canvas")}
          title={tr("Alejar · Ctrl/Cmd + -", "Zoom out · Ctrl/Cmd + -")}
          disabled={zoom <= CANVAS_MIN_ZOOM}
          onClick={() => stepZoom(-1)}
        >
          <Minus aria-hidden="true" />
        </button>
        <button
          type="button"
          className="canvas-zoom-percentage"
          data-testid="canvas-zoom-percentage"
          data-zoom={zoom.toFixed(4)}
          aria-label={tr(`Zoom al ${zoomPercent}%. Elegir nivel`, `Zoom at ${zoomPercent}%. Choose level`)}
          aria-haspopup="menu"
          aria-expanded={presetsOpen}
          title={tr("Rueda del mouse o pellizco para hacer zoom. Dos dedos para mover.", "Mouse wheel or pinch to zoom. Two fingers to pan.")}
          onClick={() => setPresetsOpen((open) => !open)}
        >
          {zoomPercent}%
        </button>
        <button
          type="button"
          className="canvas-zoom-button canvas-zoom-fine-control"
          aria-label={tr("Acercar canvas", "Zoom in canvas")}
          title={tr("Acercar · Ctrl/Cmd + +", "Zoom in · Ctrl/Cmd + +")}
          disabled={zoom >= CANVAS_MAX_ZOOM}
          onClick={() => stepZoom(1)}
        >
          <Plus aria-hidden="true" />
        </button>
        <span className="canvas-zoom-divider" aria-hidden="true" />
        <button
          type="button"
          className="canvas-zoom-button"
          aria-label={tr("Mover canvas", "Pan canvas")}
          aria-pressed={panModeActive}
          title={tr("Mover canvas con clic izquierdo y arrastre", "Pan the canvas with left click and drag")}
          onClick={() => {
            setPresetsOpen(false);
            onTogglePanMode();
          }}
        >
          <Hand aria-hidden="true" />
        </button>
        <button
          type="button"
          className="canvas-zoom-button"
          aria-label={activeViewLevel === "overview"
            ? tr("Encajar todo el flujo", "Fit all flow")
            : tr("Encajar selección o flujo", "Fit selection or flow")}
          title={activeViewLevel === "overview"
            ? tr("Encajar todo · F", "Fit all · F")
            : tr("Encajar selección; si no hay selección, encajar todo", "Fit selection; if none, fit all")}
          onClick={contextualFit}
        >
          <Focus aria-hidden="true" />
        </button>
      </div>
    </Panel>
  );
}
