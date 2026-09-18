import { useTr } from "../../../../lib/i18n";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Focus, Minus, Plus } from "lucide-react";
import { Panel, useReactFlow, useViewport, type Edge, type Node } from "@xyflow/react";

import {
  CANVAS_ZOOM_PRESETS,
  canvasViewLevelForZoom,
  centeredViewportForItems,
  type CanvasViewLevel,
  canvasNavigationAction,
  isCanvasTypingTarget,
} from "../canvasNavigation";

const MIN_ZOOM = 0.08;
const MAX_ZOOM = 4;
const BUTTON_ZOOM_DURATION = 160;
const FIT_DURATION = 220;

interface CanvasZoomControlsProps {
  canvasActiveRef: RefObject<boolean>;
  surfaceRef: RefObject<HTMLDivElement>;
}

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
}

export function CanvasZoomControls({
  canvasActiveRef,
  surfaceRef,
}: CanvasZoomControlsProps) {
  const tr = useTr();
  const [presetsOpen, setPresetsOpen] = useState(false);
  const controlsRef = useRef<HTMLDivElement>(null);
  const { fitView, getNodes, getViewport, setViewport, zoomIn, zoomOut, zoomTo } =
    useReactFlow<Node, Edge>();
  const { zoom } = useViewport();
  const zoomPercent = Math.round(zoom * 100);
  const activeViewLevel = canvasViewLevelForZoom(zoom);

  const fitAll = useCallback(() => {
    setPresetsOpen(false);
    void fitView({
      padding: 0.2,
      duration: FIT_DURATION,
      maxZoom: 1.5,
    });
  }, [fitView]);

  const fitSelection = useCallback(() => {
    const selectedNodes = getNodes().filter((node) => node.selected);
    if (selectedNodes.length === 0) return false;
    setPresetsOpen(false);
    void fitView({
      nodes: selectedNodes,
      padding: 0.24,
      duration: FIT_DURATION,
      maxZoom: 1.5,
    });
    return true;
  }, [fitView, getNodes]);

  const navigateToViewLevel = useCallback((level: CanvasViewLevel) => {
    setPresetsOpen(false);
    const selectedNodes = getNodes().filter((node) => node.selected);
    if (level === "overview") {
      void fitView({ padding: 0.18, duration: FIT_DURATION, maxZoom: 0.75 });
      return;
    }
    if (level === "work") {
      if (selectedNodes.length > 0) {
        void fitView({ nodes: selectedNodes, padding: 0.3, duration: FIT_DURATION, maxZoom: 1 });
      } else {
        const surface = surfaceRef.current;
        const centeredViewport = surface
          ? centeredViewportForItems(getNodes(), surface.clientWidth, surface.clientHeight, 1)
          : null;
        if (centeredViewport) {
          void setViewport(centeredViewport, { duration: FIT_DURATION });
        } else {
          void zoomTo(1, { duration: FIT_DURATION });
        }
      }
      return;
    }
    if (selectedNodes.length > 0) {
      void fitView({ nodes: selectedNodes, padding: 0.34, duration: FIT_DURATION, maxZoom: 1.4 });
    } else {
      void zoomTo(1.35, { duration: FIT_DURATION });
    }
  }, [fitView, getNodes, setViewport, surfaceRef, zoomTo]);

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
      if (action === "zoom-in") void zoomIn({ duration: BUTTON_ZOOM_DURATION });
      if (action === "zoom-out") void zoomOut({ duration: BUTTON_ZOOM_DURATION });
      if (action === "zoom-reset") void zoomTo(1, { duration: BUTTON_ZOOM_DURATION });
      if (action === "fit-all") fitAll();
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    canvasActiveRef,
    fitAll,
    fitSelection,
    surfaceRef,
    zoomIn,
    zoomOut,
    zoomTo,
  ]);

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;

    // React Flow handles Ctrl + wheel and trackpad pinch. This fills the macOS
    // Cmd + wheel gap while preserving the point under the cursor.
    const onWheel = (event: WheelEvent) => {
      if (!event.metaKey || event.ctrlKey) return;
      const bounds = surface.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) return;

      event.preventDefault();
      event.stopPropagation();

      const viewport = getViewport();
      const delta =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? event.deltaY * 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? event.deltaY * bounds.height
            : event.deltaY;
      const nextZoom = clampZoom(viewport.zoom * Math.exp(-delta * 0.002));
      if (Math.abs(nextZoom - viewport.zoom) < 0.0001) return;

      const pointerX = event.clientX - bounds.left;
      const pointerY = event.clientY - bounds.top;
      const scale = nextZoom / viewport.zoom;
      void setViewport({
        x: pointerX - (pointerX - viewport.x) * scale,
        y: pointerY - (pointerY - viewport.y) * scale,
        zoom: nextZoom,
      });
    };

    surface.addEventListener("wheel", onWheel, { passive: false, capture: true });
    return () => surface.removeEventListener("wheel", onWheel, { capture: true });
  }, [getViewport, setViewport, surfaceRef]);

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
                    void zoomTo(preset, { duration: BUTTON_ZOOM_DURATION });
                  }}
                >
                  {percent}%
                </button>
              );
            })}
          </div>
        )}

        {activeViewLevel !== "overview" && (
          <button
            type="button"
            className="canvas-zoom-button canvas-zoom-fine-control"
            aria-label={tr("Alejar canvas", "Zoom out canvas")}
            title={tr("Alejar · Ctrl/Cmd + -", "Zoom out Ctrl/Cmd + -")}
            onClick={() => void zoomOut({ duration: BUTTON_ZOOM_DURATION })}
          >
            <Minus aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          className="canvas-zoom-percentage"
          data-testid="canvas-zoom-percentage"
          data-zoom={zoom.toFixed(4)}
          aria-label={`Zoom actual: ${zoomPercent}%. Elegir nivel`}
          aria-haspopup="menu"
          aria-expanded={presetsOpen}
          title={tr("Elegir nivel · Ctrl/Cmd + 0 vuelve a 100%", "Choose level · Ctrl/Cmd + 0 returns to 100%")}
          onClick={() => setPresetsOpen((open) => !open)}
        >
          {zoomPercent}%
        </button>
        {activeViewLevel !== "overview" && (
          <button
            type="button"
            className="canvas-zoom-button canvas-zoom-fine-control"
            aria-label={tr("Acercar canvas", "Zoom in canvas")}
            title={tr("Acercar · Ctrl/Cmd + +", "Zoom in · Ctrl/Cmd + +")}
            onClick={() => void zoomIn({ duration: BUTTON_ZOOM_DURATION })}
          >
            <Plus aria-hidden="true" />
          </button>
        )}
        <span className="canvas-zoom-divider" aria-hidden="true" />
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
