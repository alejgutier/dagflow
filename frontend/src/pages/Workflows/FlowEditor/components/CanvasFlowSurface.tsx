import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from "react";
import { flushSync } from "react-dom";
import {
  Background,
  BackgroundVariant,
  MiniMap,
  Panel,
  ReactFlow,
  SelectionMode,
  useKeyPress,
  useStore,
  useStoreApi,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type OnMove,
  type ReactFlowProps,
  type ReactFlowInstance,
  type Viewport,
} from "@xyflow/react";
import { Focus, Layers3 } from "lucide-react";

import { useTr } from "../../../../lib/i18n";
import { CANVAS_DEFAULT_VIEWPORT } from "../canvasGeometry";
import { canvasEdgeLabelZoomStep, shouldShowCanvasEdgeLabel } from "../canvasEdgeDensity";
import { canvasViewLevelForZoom, type CanvasViewLevel } from "../canvasNavigation";
import {
  CANVAS_MAX_ZOOM,
  CANVAS_MIN_ZOOM,
  readCanvasViewport,
  readCanvasZoom,
  writeCanvasViewport,
} from "../canvasViewport";
import { isCanvasNoteNodeId, normalizeNoteFrameColor, type CanvasNote } from "../canvasNotes";
import { supportsCanvasDetailRendering, useCanvasDisplayRevision } from "../useCanvasDisplayRevision";
import type { SfNodeData } from "../flowEditorTypes";
import { NODE_META, NODE_TYPES } from "../nodeTypes";
import { CanvasNoteNode } from "./CanvasNoteNode";
import { CanvasQuickConnect, type QuickConnectOptions } from "./CanvasQuickConnect";
import { CanvasZoomControls } from "./CanvasZoomControls";
import { FLOW_EDGE_TYPES } from "./SmartStepEdge";

type FlowProps = ReactFlowProps<Node, Edge>;
const CANVAS_DRAG_THRESHOLD = 5;
const HOLD_TO_SELECT_MS = 1_000;
const HOLD_TO_SELECT_DRIFT_PX = 12;
type HoldSelection = {
  pointerId: number;
  pane: HTMLElement;
  timer: number;
  active: boolean;
};
type CanvasNoteNodeData = {
  note?: CanvasNote;
};

interface CanvasFlowSurfaceProps {
  workflowId: number;
  canvasId: string;
  nodes: Node[];
  edges: Edge[];
  showGrid: boolean;
  showMiniMap: boolean;
  showEdgeLabels: boolean;
  theme: string;
  readOnly: boolean;
  defaultEdgeType: string;
  nodeTypes?: FlowProps["nodeTypes"];
  showStatusSummary?: boolean;
  executionReview?: boolean;
  onNodesChange?: FlowProps["onNodesChange"];
  onEdgesChange?: FlowProps["onEdgesChange"];
  onConnect?: FlowProps["onConnect"];
  quickConnect?: QuickConnectOptions;
  onNodeClick?: FlowProps["onNodeClick"];
  onNodeDoubleClick?: FlowProps["onNodeDoubleClick"];
  onNodeMouseEnter?: FlowProps["onNodeMouseEnter"];
  onNodeMouseLeave?: FlowProps["onNodeMouseLeave"];
  onNodeDragStart?: FlowProps["onNodeDragStart"];
  onNodeDrag?: FlowProps["onNodeDrag"];
  onNodeDragStop?: FlowProps["onNodeDragStop"];
  onEdgeClick?: FlowProps["onEdgeClick"];
  onEdgeContextMenu?: FlowProps["onEdgeContextMenu"];
  onNodeContextMenu?: FlowProps["onNodeContextMenu"];
  onPaneContextMenu?: FlowProps["onPaneContextMenu"];
  onPaneClick?: FlowProps["onPaneClick"];
  onSelectionStart?: FlowProps["onSelectionStart"];
  onSelectionEnd?: FlowProps["onSelectionEnd"];
  onDrop?: FlowProps["onDrop"];
  onDragOver?: FlowProps["onDragOver"];
  onDragLeave?: FlowProps["onDragLeave"];
  insertionTargetEdgeId?: string | null;
  onViewLevelChange?: (level: CanvasViewLevel) => void;
}

export const FLOW_NODE_TYPES = {
  ...NODE_TYPES,
  canvasNote: CanvasNoteNode,
};

type CanvasNodeStatusKind = "active" | "success" | "failed" | "pending";

export interface CanvasStatusSummary {
  active: number;
  success: number;
  failed: number;
  pending: number;
}

function canvasNodeStatusKind(node: Node): CanvasNodeStatusKind {
  const data = node.data as SfNodeData | undefined;
  const status = String(
    data?.flow_execution_visual_status ??
    data?.flow_execution_status ??
    data?.execution_status ??
    "",
  ).toLowerCase();
  if (["queued", "running", "checking", "preparing"].includes(status)) return "active";
  if (["failed", "error"].includes(status)) return "failed";
  if (["success", "condition_met"].includes(status)) return "success";
  return "pending";
}

export function canvasStatusSummary(nodes: Node[]): CanvasStatusSummary {
  const summary: CanvasStatusSummary = { active: 0, success: 0, failed: 0, pending: 0 };
  for (const node of nodes) {
    if (isCanvasNoteNodeId(node.id)) continue;
    summary[canvasNodeStatusKind(node)] += 1;
  }
  return summary;
}

export function restoreCanvasViewport(
  viewport: Viewport,
  nodes: Node[],
  surfaceWidth: number,
  surfaceHeight: number,
): Viewport {
  if (surfaceWidth <= 0 || surfaceHeight <= 0) return viewport;
  const left = -viewport.x / viewport.zoom;
  const top = -viewport.y / viewport.zoom;
  const right = left + surfaceWidth / viewport.zoom;
  const bottom = top + surfaceHeight / viewport.zoom;
  const centerX = (left + right) / 2;
  const centerY = (top + bottom) / 2;
  let nearest: { x: number; y: number; distance: number } | undefined;
  for (const node of nodes) {
    if (node.hidden) continue;
    const width = node.measured?.width ?? node.width ?? 152;
    const height = node.measured?.height ?? node.height ?? 140;
    const nodeLeft = node.position.x;
    const nodeTop = node.position.y;
    if (nodeLeft + width >= left && nodeLeft <= right && nodeTop + height >= top && nodeTop <= bottom) {
      return viewport;
    }
    const x = nodeLeft + width / 2;
    const y = nodeTop + height / 2;
    const distance = (x - centerX) ** 2 + (y - centerY) ** 2;
    if (!nearest || distance < nearest.distance) nearest = { x, y, distance };
  }
  if (!nearest) return viewport;
  return {
    x: surfaceWidth / 2 - nearest.x * viewport.zoom,
    y: surfaceHeight / 2 - nearest.y * viewport.zoom,
    zoom: viewport.zoom,
  };
}

export function countNodesOutsideViewport(
  viewport: Viewport,
  nodes: Node[],
  surfaceWidth: number,
  surfaceHeight: number,
) {
  if (surfaceWidth <= 0 || surfaceHeight <= 0 || viewport.zoom <= 0) return 0;
  const left = -viewport.x / viewport.zoom;
  const top = -viewport.y / viewport.zoom;
  const right = left + surfaceWidth / viewport.zoom;
  const bottom = top + surfaceHeight / viewport.zoom;
  return nodes.filter((node) => {
    if (node.hidden || isCanvasNoteNodeId(node.id)) return false;
    const width = node.measured?.width ?? node.width ?? 152;
    const height = node.measured?.height ?? node.height ?? 140;
    const nodeLeft = node.position.x;
    const nodeTop = node.position.y;
    return nodeLeft + width < left || nodeLeft > right || nodeTop + height < top || nodeTop > bottom;
  }).length;
}

export interface CanvasGroupBreadcrumb {
  id: string;
  label: string;
}

/** Returns the smallest framed group under the viewport center when its title has left the screen. */
export function canvasGroupBreadcrumb(
  viewport: Viewport,
  nodes: Node[],
  surfaceWidth: number,
  surfaceHeight: number,
): CanvasGroupBreadcrumb | null {
  if (surfaceWidth <= 0 || surfaceHeight <= 0 || viewport.zoom <= 0) return null;
  const centerX = (surfaceWidth / 2 - viewport.x) / viewport.zoom;
  const centerY = (surfaceHeight / 2 - viewport.y) / viewport.zoom;
  const candidates = nodes.flatMap((node) => {
    if (!isCanvasNoteNodeId(node.id)) return [];
    const note = (node.data as CanvasNoteNodeData | undefined)?.note;
    const label = String(note?.text ?? "").replace(/\s+/g, " ").trim();
    if (!label) return [];
    const width = note?.width ?? node.measured?.width ?? node.width ?? 420;
    const height = note?.height ?? node.measured?.height ?? node.height ?? 260;
    const containsCenter = centerX >= node.position.x
      && centerX <= node.position.x + width
      && centerY >= node.position.y
      && centerY <= node.position.y + height;
    if (!containsCenter) return [];
    const titleScreenX = viewport.x + (node.position.x + 16) * viewport.zoom;
    const titleScreenY = viewport.y + (node.position.y + 18) * viewport.zoom;
    const titleVisible = titleScreenX >= 8
      && titleScreenX <= surfaceWidth - 8
      && titleScreenY >= 8
      && titleScreenY <= surfaceHeight - 8;
    return titleVisible ? [] : [{ id: node.id, label, area: width * height }];
  });
  const candidate = candidates.sort((a, b) => a.area - b.area)[0];
  if (!candidate) return null;
  return {
    id: candidate.id,
    label: candidate.label.length > 64 ? `${candidate.label.slice(0, 61)}…` : candidate.label,
  };
}

export function CanvasFlowSurface({
  workflowId,
  canvasId,
  nodes,
  edges,
  showGrid,
  showMiniMap,
  showEdgeLabels,
  theme,
  readOnly,
  defaultEdgeType,
  nodeTypes = FLOW_NODE_TYPES,
  showStatusSummary = true,
  executionReview = false,
  onNodesChange,
  onEdgesChange,
  onConnect,
  quickConnect,
  onNodeClick,
  onNodeDoubleClick,
  onNodeMouseEnter,
  onNodeMouseLeave,
  onNodeDragStart,
  onNodeDrag,
  onNodeDragStop,
  onEdgeClick,
  onEdgeContextMenu,
  onNodeContextMenu,
  onPaneContextMenu,
  onPaneClick,
  onSelectionStart,
  onSelectionEnd,
  onDrop,
  onDragOver,
  onDragLeave,
  insertionTargetEdgeId,
  onViewLevelChange,
}: CanvasFlowSurfaceProps) {
  const tr = useTr();
  const surfaceRef = useRef<HTMLDivElement>(null);
  const flowInstanceRef = useRef<ReactFlowInstance<Node, Edge> | null>(null);
  const initialViewportKeyRef = useRef<string | null>(null);
  const initializationFrameRef = useRef<number | null>(null);
  const [viewportReady, setViewportReady] = useState(false);
  const [summaryViewport, setSummaryViewport] = useState<Viewport>(CANVAS_DEFAULT_VIEWPORT);
  const [surfaceSize, setSurfaceSize] = useState({ width: 0, height: 0 });
  const [holdSelectionFeedback, setHoldSelectionFeedback] = useState<{
    phase: "waiting" | "active";
    x: number;
    y: number;
  } | null>(null);
  const altPressed = useKeyPress("Alt", { actInsideInputWithModifier: false });
  const [nodeDragIntent, setNodeDragIntent] = useState<{ pointerId: number; nodeId: string; moveSelection: boolean } | null>(null);
  const altMovesNodes = !readOnly && altPressed;
  const canMoveNodes = !readOnly && (altMovesNodes || nodeDragIntent !== null);
  const pointerGesture = useRef<{ id: number; x: number; y: number; dragged: boolean } | null>(null);
  const holdSelectionRef = useRef<HoldSelection | null>(null);
  const additiveSelectionRef = useRef<{ nodes: Set<string>; edges: Set<string> } | null>(null);
  const canvasActiveRef = useRef(false);
  const flowStore = useStoreApi();
  const zoom = useStore((state) => state.transform[2]);
  const dragNodes = useMemo(() => {
    if (!nodeDragIntent || readOnly) return nodes;
    return nodes.map((node) => node.id === nodeDragIntent.nodeId || (nodeDragIntent.moveSelection && node.selected)
      ? { ...node, draggable: true }
      : node);
  }, [nodeDragIntent, nodes, readOnly]);
  useEffect(() => {
    if (!nodeDragIntent) return;
    let releaseFrame = 0;
    const clearIntent = () => setNodeDragIntent((current) => current === nodeDragIntent ? null : current);
    const releaseIntent = (event: globalThis.PointerEvent) => {
      if (event.pointerId !== nodeDragIntent.pointerId) return;
      // Let React Flow commit its drag before disabling node movement again.
      releaseFrame = window.requestAnimationFrame(clearIntent);
    };
    window.addEventListener("pointerup", releaseIntent, true);
    window.addEventListener("pointercancel", releaseIntent, true);
    window.addEventListener("blur", clearIntent);
    return () => {
      window.cancelAnimationFrame(releaseFrame);
      window.removeEventListener("pointerup", releaseIntent, true);
      window.removeEventListener("pointercancel", releaseIntent, true);
      window.removeEventListener("blur", clearIntent);
    };
  }, [nodeDragIntent]);
  const clearHoldSelection = useCallback((hold = holdSelectionRef.current) => {
    if (!hold || holdSelectionRef.current !== hold) return;
    window.clearTimeout(hold.timer);
    holdSelectionRef.current = null;
    if (hold.pane.hasPointerCapture(hold.pointerId)) hold.pane.releasePointerCapture(hold.pointerId);
    if (flowStore.getState().userSelectionRect) {
      flowStore.setState({ userSelectionRect: null, userSelectionActive: false });
    }
    setHoldSelectionFeedback(null);
  }, [flowStore]);
  useEffect(() => {
    if (readOnly) return;
    let releaseFrame = 0;
    const armHold = (event: globalThis.PointerEvent) => {
      const { pointerId, target } = event;
      const surface = surfaceRef.current;
      if (!event.isPrimary || !(target instanceof HTMLElement) || !surface?.contains(target)) return;
      clearHoldSelection();
      if (!viewportReady || event.button !== 0 || event.pointerType !== "mouse" || event.shiftKey || event.altKey
        || !target.classList.contains("react-flow__pane")) return;
      const bounds = surface.getBoundingClientRect();
      const origin = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
      const hold = { pointerId, pane: target, active: false, timer: 0 };
      holdSelectionRef.current = hold;
      hold.timer = window.setTimeout(() => {
        const gesture = pointerGesture.current;
        if (holdSelectionRef.current !== hold || gesture?.id !== pointerId || gesture.dragged
          || !flowStore.getState().userSelectionRect) {
          clearHoldSelection(hold);
          return;
        }
        hold.active = true;
        gesture.dragged = true;
        flowStore.setState({ userSelectionActive: true });
        setHoldSelectionFeedback({ ...origin, phase: "active" });
      }, HOLD_TO_SELECT_MS);
      // Arm the rectangle before React handles the actual pointerdown on the pane.
      flushSync(() => setHoldSelectionFeedback({ ...origin, phase: "waiting" }));
    };
    const preventPanWhileHolding = (event: globalThis.MouseEvent) => {
      // A deliberate move clears the pending hold in pointermove, before mousemove reaches the pan handler.
      if (holdSelectionRef.current && (event.buttons & 1)) event.stopImmediatePropagation();
    };
    const releaseHold = (event: globalThis.PointerEvent) => {
      const hold = holdSelectionRef.current;
      if (!hold || hold.pointerId !== event.pointerId) return;
      window.clearTimeout(hold.timer);
      if (event.type === "pointercancel") {
        clearHoldSelection(hold);
        return;
      }
      // The pane commits its rectangle from the real pointerup event.
      releaseFrame = window.requestAnimationFrame(() => clearHoldSelection(hold));
    };
    const cancelHold = () => clearHoldSelection();
    window.addEventListener("pointerdown", armHold, true);
    window.addEventListener("mousemove", preventPanWhileHolding, true);
    window.addEventListener("pointerup", releaseHold, true);
    window.addEventListener("pointercancel", releaseHold, true);
    window.addEventListener("blur", cancelHold);
    return () => {
      window.cancelAnimationFrame(releaseFrame);
      window.removeEventListener("pointerdown", armHold, true);
      window.removeEventListener("mousemove", preventPanWhileHolding, true);
      window.removeEventListener("pointerup", releaseHold, true);
      window.removeEventListener("pointercancel", releaseHold, true);
      window.removeEventListener("blur", cancelHold);
      clearHoldSelection();
    };
  }, [clearHoldSelection, flowStore, readOnly, viewportReady]);
  const [detailRenderingSupported] = useState(supportsCanvasDetailRendering);
  const displayRevision = useCanvasDisplayRevision(detailRenderingSupported);
  const detailScale = detailRenderingSupported && zoom >= 1.5
    ? Math.ceil(zoom) + (displayRevision % 2) / 8
    : 1;
  // Magnify the contents in layout before the viewport scales them. The
  // inverse transform keeps the node and handle sizes in flow coordinates.
  const detailStyle = detailScale > 1 ? {
    "--canvas-detail-scale": detailScale,
    "--canvas-detail-inverse": 1 / detailScale,
  } as CSSProperties : undefined;
  const viewLevel = canvasViewLevelForZoom(zoom);
  const edgeLabelZoom = canvasEdgeLabelZoomStep(zoom);
  const smallReviewMap = executionReview && (surfaceSize.width < 620 || surfaceSize.height < 220);
  const nodeCount = nodes.length;
  const statusSummary = useMemo(() => canvasStatusSummary(nodes), [nodes]);
  const offscreenNodeCount = useMemo(
    () => viewportReady && showStatusSummary && nodeCount >= 6
      ? countNodesOutsideViewport(summaryViewport, nodes, surfaceSize.width, surfaceSize.height)
      : 0,
    [nodeCount, nodes, showStatusSummary, summaryViewport, surfaceSize.height, surfaceSize.width, viewportReady],
  );
  const allNodesOutside = offscreenNodeCount > 0
    && offscreenNodeCount === nodes.filter((node) => !node.hidden && !isCanvasNoteNodeId(node.id)).length;
  const groupBreadcrumb = useMemo(
    () => viewportReady
      ? canvasGroupBreadcrumb(summaryViewport, nodes, surfaceSize.width, surfaceSize.height)
      : null,
    [nodes, summaryViewport, surfaceSize.height, surfaceSize.width, viewportReady],
  );
  const storedViewport = useMemo(
    () => readCanvasViewport(workflowId, canvasId),
    [canvasId, workflowId],
  );
  const storedZoom = useMemo(
    () => storedViewport?.zoom ?? readCanvasZoom(workflowId, canvasId),
    [canvasId, storedViewport, workflowId],
  );
  const defaultViewport = useMemo(
    () => storedViewport ?? { ...CANVAS_DEFAULT_VIEWPORT, zoom: storedZoom ?? CANVAS_DEFAULT_VIEWPORT.zoom },
    [storedViewport, storedZoom],
  );
  const latestViewportRef = useRef<Viewport | null>(null);
  const lastPersistedViewportRef = useRef(defaultViewport);
  // A move can finish after switching canvases. Save this canvas's tracked view.
  const persistViewport = useCallback(() => {
    const viewport = latestViewportRef.current;
    if (!viewport) return;
    const previous = lastPersistedViewportRef.current;
    if (
      Math.abs(viewport.x - previous.x) < 0.1
      && Math.abs(viewport.y - previous.y) < 0.1
      && Math.abs(viewport.zoom - previous.zoom) < 0.0005
    ) {
      return;
    }
    writeCanvasViewport(workflowId, canvasId, viewport);
    lastPersistedViewportRef.current = viewport;
  }, [canvasId, workflowId]);
  const trackViewport = useCallback<OnMove>((_event, viewport) => {
    if (!viewportReady) return;
    const [x, y, zoom] = flowStore.getState().transform;
    if (viewport.x === x && viewport.y === y && viewport.zoom === zoom) {
      latestViewportRef.current = viewport;
    }
  }, [flowStore, viewportReady]);
  const finishViewportMove = useCallback<OnMove>((event, viewport) => {
    trackViewport(event, viewport);
    if (viewportReady && latestViewportRef.current === viewport) {
      // The minimap handles live movement. Update the summary after the view settles.
      setSummaryViewport((previous) => previous.x === viewport.x && previous.y === viewport.y
        && previous.zoom === viewport.zoom ? previous : viewport);
    }
    persistViewport();
  }, [persistViewport, trackViewport, viewportReady]);
  useLayoutEffect(() => {
    window.addEventListener("pagehide", persistViewport);
    return () => {
      window.removeEventListener("pagehide", persistViewport);
      persistViewport();
      latestViewportRef.current = null;
    };
  }, [persistViewport]);
  const viewportKey = `${workflowId}:${canvasId}`;
  const initializeViewport = useCallback(() => {
    const instance = flowInstanceRef.current;
    const surface = surfaceRef.current;
    if (!instance || !surface || nodeCount === 0) return;
    if (initialViewportKeyRef.current === viewportKey) return;
    if (initializationFrameRef.current !== null) {
      window.cancelAnimationFrame(initializationFrameRef.current);
    }
    initializationFrameRef.current = window.requestAnimationFrame(() => {
      initializationFrameRef.current = window.requestAnimationFrame(async () => {
        initializationFrameRef.current = null;
        const renderedNodes = instance.getNodes();
        if (!renderedNodes.length) return;
        const savedViewport = latestViewportRef.current ?? (storedZoom === null ? null : defaultViewport);
        if (savedViewport) {
          await instance.setViewport(restoreCanvasViewport(
            savedViewport,
            renderedNodes,
            surface.clientWidth,
            surface.clientHeight,
          ), { duration: 0 });
        } else {
          const shouldSmartFrame = renderedNodes.length <= 4;
          const compactWindowsViewport =
            document.documentElement.classList.contains("dagflow-platform-windows") &&
            window.matchMedia("(max-height: 820px)").matches;
          await instance.fitView({
            padding: shouldSmartFrame ? 0.32 : 0.16,
            minZoom: CANVAS_MIN_ZOOM,
            maxZoom: compactWindowsViewport ? 1 : shouldSmartFrame ? 1.3 : 1.15,
            duration: 0,
          });
        }
        initialViewportKeyRef.current = viewportKey;
        const initialViewport = instance.getViewport();
        lastPersistedViewportRef.current = initialViewport;
        setSummaryViewport(initialViewport);
        setViewportReady(true);
      });
    });
  }, [defaultViewport, nodeCount, storedZoom, viewportKey]);

  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const updateSize = () => setSurfaceSize({
      width: surface.clientWidth,
      height: surface.clientHeight,
    });
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(surface);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    initialViewportKeyRef.current = null;
    setViewportReady(false);
  }, [viewportKey]);

  useEffect(() => {
    if (nodeCount === 0) {
      setViewportReady(true);
      return undefined;
    }
    initializeViewport();
    return () => {
      if (initializationFrameRef.current !== null) {
        window.cancelAnimationFrame(initializationFrameRef.current);
        initializationFrameRef.current = null;
      }
    };
  }, [initializeViewport, nodeCount]);
  useEffect(() => {
    if (!viewportReady) return;
    onViewLevelChange?.(viewLevel);
  }, [onViewLevelChange, viewLevel, viewportReady]);
  const visibleEdges = useMemo(
    () => edges.map((edge) => {
      const edgeData = edge.data as {
        routeHighlighted?: boolean;
        executionActive?: boolean;
        deemphasized?: boolean;
      } | undefined;
      const insertionTarget = edge.id === insertionTargetEdgeId;
      return {
        ...edge,
        data: { ...edge.data, insertionTarget },
        className: [
          edge.className,
          insertionTarget ? "is-insertion-target" : "",
          edgeData?.routeHighlighted ? "is-route-highlighted" : "",
          edgeData?.executionActive && !edgeData?.deemphasized ? "is-execution-active" : "",
          edgeData?.deemphasized ? "is-route-secondary" : "",
        ].filter(Boolean).join(" "),
        label: insertionTarget ? undefined : shouldShowCanvasEdgeLabel({
          enabled: showEdgeLabels,
          zoom: edgeLabelZoom,
          label: edge.label,
          selected: edge.selected,
          highlighted: edgeData?.routeHighlighted,
          executionActive: edgeData?.executionActive && !edgeData?.deemphasized,
        }) ? edge.label : undefined,
      };
    }),
    [edgeLabelZoom, edges, insertionTargetEdgeId, showEdgeLabels],
  );
  const fitAllFromHud = useCallback(() => {
    void flowInstanceRef.current?.fitView({ padding: 0.18, duration: 220, maxZoom: 0.75 });
  }, []);
  const focusBreadcrumbGroup = useCallback(() => {
    if (!groupBreadcrumb) return;
    const groupNode = flowInstanceRef.current?.getNode(groupBreadcrumb.id);
    if (!groupNode) return;
    void flowInstanceRef.current?.fitView({
      nodes: [groupNode],
      padding: 0.16,
      duration: 220,
      maxZoom: 0.95,
    });
  }, [groupBreadcrumb]);

  const applyCanvasChanges = useCallback(<Change extends NodeChange | EdgeChange,>(
    changes: Change[],
    onChange: ((changes: Change[]) => void) | undefined,
    retainedSelection?: ReadonlySet<string>,
  ) => {
    if (!onChange) return;
    const marquee = flowStore.getState().userSelectionRect;
    const nextChanges = marquee && retainedSelection
      ? changes.map((change) => change.type === "select" && !change.selected && retainedSelection.has(change.id)
        ? { ...change, selected: true }
        : change)
      : changes;
    if (marquee?.width === 0 && marquee.height === 0
      && changes.every((change) => change.type === "select" && !change.selected)) {
      // React Flow clears the old selection before testing the first marquee sample.
      flushSync(() => onChange(nextChanges));
      return;
    }
    onChange(nextChanges);
  }, [flowStore]);
  const handleNodesChange = useCallback((changes: NodeChange[]) => {
    applyCanvasChanges(changes, onNodesChange, additiveSelectionRef.current?.nodes);
  }, [applyCanvasChanges, onNodesChange]);
  const handleEdgesChange = useCallback((changes: EdgeChange[]) => {
    applyCanvasChanges(changes, onEdgesChange, additiveSelectionRef.current?.edges);
  }, [applyCanvasChanges, onEdgesChange]);

  const trackPointerDrag = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = pointerGesture.current;
    if (gesture?.id !== event.pointerId || gesture.dragged) return;
    gesture.dragged = Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > CANVAS_DRAG_THRESHOLD;
  };
  const suppressDragClick = (event: MouseEvent<HTMLDivElement>) => {
    // Controls and edges can emit a click after a drag even when viewport panning never starts.
    if (event.detail === 0 || !pointerGesture.current?.dragged) return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div
      ref={surfaceRef}
      className="relative h-full w-full"
      data-canvas-detail-rendering={detailScale > 1 || undefined}
      data-canvas-move-nodes={altMovesNodes && !nodeDragIntent}
      data-canvas-selection-hold={holdSelectionFeedback?.phase}
      data-canvas-drag-selected={!readOnly || undefined}
      style={detailStyle}
      data-testid="canvas-navigation-surface"
      onPointerEnter={() => {
        canvasActiveRef.current = true;
      }}
      onPointerLeave={() => {
        canvasActiveRef.current = false;
      }}
      onPointerDownCapture={(event) => {
        canvasActiveRef.current = true;
        if (!event.isPrimary) return;
        additiveSelectionRef.current = null;
        pointerGesture.current = event.button === 0 && event.pointerType !== "touch"
          ? { id: event.pointerId, x: event.clientX, y: event.clientY, dragged: false }
          : null;
        if (readOnly || event.button !== 0 || !(event.target instanceof Element)) return;
        const { pointerId, target } = event;
        if (target.classList.contains("react-flow__pane") && (event.metaKey || event.ctrlKey)) {
          const current = flowStore.getState();
          additiveSelectionRef.current = {
            nodes: new Set(current.nodes.filter((node) => node.selected).map((node) => node.id)),
            edges: new Set(current.edges.filter((edge) => edge.selected).map((edge) => edge.id)),
          };
        }
        if (event.shiftKey) return;
        const nodeId = target.closest(".react-flow__node[data-id]")?.getAttribute("data-id");
        if (!nodeId) return;
        const moveSelection = flowStore.getState().nodeLookup.get(nodeId)?.selected === true;
        if ((!moveSelection && !event.altKey)
          || target.closest(".nodrag, button, a, input, select, textarea, [role='button'], [contenteditable], .react-flow__handle")) return;
        // React Flow's native drag listener must be ready before mousedown.
        flushSync(() => setNodeDragIntent({ pointerId, nodeId, moveSelection }));
      }}
      onPointerMoveCapture={(event) => {
        if (!(event.buttons & 1)) return;
        const hold = holdSelectionRef.current;
        const gesture = pointerGesture.current;
        if (hold?.pointerId === event.pointerId && !hold.active && gesture) {
          if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) <= HOLD_TO_SELECT_DRIFT_PX) {
            event.stopPropagation();
            return;
          }
          clearHoldSelection(hold);
        }
        trackPointerDrag(event);
      }}
      onPointerUpCapture={trackPointerDrag}
      onPointerCancelCapture={() => {
        pointerGesture.current = null;
        additiveSelectionRef.current = null;
      }}
      onClickCapture={suppressDragClick}
      onDoubleClickCapture={suppressDragClick}
      onFocusCapture={() => {
        canvasActiveRef.current = true;
      }}
      onBlurCapture={(event) => {
        const nextFocus = event.relatedTarget;
        // Clicking the empty pane can clear focus without leaving the canvas.
        if (nextFocus instanceof globalThis.Node
          && nextFocus !== document.body
          && !surfaceRef.current?.contains(nextFocus)) {
          canvasActiveRef.current = false;
        }
      }}
    >
      <ReactFlow<Node, Edge>
      nodes={dragNodes}
      edges={visibleEdges}
      className={`dagflow-canvas dagflow-canvas-${viewLevel} ${nodeCount <= 4 ? "dagflow-canvas-sparse" : ""} transition-opacity duration-100 ${viewportReady ? "opacity-100" : "opacity-0"}`}
      nodeTypes={nodeTypes}
      edgeTypes={FLOW_EDGE_TYPES}
      onNodesChange={onNodesChange ? handleNodesChange : undefined}
      onEdgesChange={onEdgesChange ? handleEdgesChange : undefined}
      onConnect={onConnect}
      onNodeClick={onNodeClick}
      onNodeDoubleClick={(event, node) => {
        if (event.target instanceof Element && event.target.closest("button, a, input, select, textarea, [role='button'], [contenteditable], .react-flow__handle")) return;
        onNodeDoubleClick?.(event, node);
      }}
      onNodeMouseEnter={onNodeMouseEnter}
      onNodeMouseLeave={onNodeMouseLeave}
      onNodeDragStart={onNodeDragStart}
      onNodeDrag={onNodeDrag}
      onNodeDragStop={onNodeDragStop}
      onEdgeClick={onEdgeClick}
      onEdgeContextMenu={onEdgeContextMenu}
      onNodeContextMenu={onNodeContextMenu}
      onPaneContextMenu={onPaneContextMenu}
      onPaneClick={onPaneClick}
      onSelectionStart={onSelectionStart}
      onSelectionEnd={onSelectionEnd}
      onMoveStart={trackViewport}
      onMove={trackViewport}
      onMoveEnd={finishViewportMove}
      onInit={(instance) => {
        flowInstanceRef.current = instance;
        initializeViewport();
      }}
      onDrop={onDrop}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      nodesDraggable={altMovesNodes && !nodeDragIntent}
      nodesConnectable={!readOnly}
      nodeDragThreshold={CANVAS_DRAG_THRESHOLD}
      nodeClickDistance={CANVAS_DRAG_THRESHOLD}
      paneClickDistance={CANVAS_DRAG_THRESHOLD}
      snapToGrid
      snapGrid={[24, 24]}
      edgesFocusable={!readOnly}
      elementsSelectable={!readOnly}
      selectNodesOnDrag={false}
      selectionMode={SelectionMode.Partial}
      selectionOnDrag={holdSelectionFeedback !== null}
      selectionKeyCode={readOnly ? null : "Shift"}
      multiSelectionKeyCode={["Meta", "Control"]}
      panOnDrag={canMoveNodes ? [1, 2] : [0, 1, 2]}
      zoomOnScroll={false}
      zoomOnDoubleClick={false}
      zoomOnPinch
      defaultViewport={defaultViewport}
      minZoom={CANVAS_MIN_ZOOM}
      maxZoom={CANVAS_MAX_ZOOM}
      onlyRenderVisibleElements={nodeCount >= 28}
      deleteKeyCode={null}
      defaultEdgeOptions={{
        type: defaultEdgeType,
        style: { stroke: "rgb(var(--line-strong))", strokeWidth: 2.25 },
      }}
      proOptions={{ hideAttribution: true }}
    >
      {showGrid && (
        <Background
          variant={BackgroundVariant.Dots}
          gap={22}
          size={1.4}
          color="rgb(var(--flow-dot))"
        />
      )}
      <CanvasZoomControls
        canvasActiveRef={canvasActiveRef}
        surfaceRef={surfaceRef}
      />
      {showStatusSummary && nodeCount >= 6 && (
        <Panel position="top-left" className="!m-3">
          <div className="canvas-status-hud nodrag nopan" aria-label={tr("Resumen del canvas", "Canvas summary") }>
            <span className={`canvas-status-hud-level is-${viewLevel}`}>
              {viewLevel === "overview"
                ? tr("Resumen", "Overview")
                : viewLevel === "work"
                  ? tr("Trabajo", "Work")
                  : tr("Detalle", "Detail")}
            </span>
            <span className="canvas-status-hud-divider" aria-hidden="true" />
            {statusSummary.active > 0 && <span className="is-active">{statusSummary.active} {tr("en curso", "active")}</span>}
            {statusSummary.failed > 0 && <span className="is-failed">{statusSummary.failed} {tr("fallidos", "failed")}</span>}
            {statusSummary.success > 0 && <span className="is-success">{statusSummary.success} OK</span>}
            {statusSummary.pending > 0 && (
              <span
                className="is-pending"
                title={tr("Nodos sin una ejecución vigente; no son bloqueos de configuración", "Nodes without a current run; these are not configuration blockers")}
              >
                {statusSummary.pending} {tr("pendientes", "pending")}
              </span>
            )}
            {offscreenNodeCount > 0 && (
              <button
                type="button"
                className="canvas-status-hud-action"
                onClick={fitAllFromHud}
                title={tr("Encajar todos los nodos en pantalla", "Fit every node on screen")}
              >
                <Focus aria-hidden="true" />
                {allNodesOutside ? tr("Volver al flujo", "Back to flow") : `${offscreenNodeCount} ${tr("fuera de vista", "offscreen")}`}
              </button>
            )}
          </div>
        </Panel>
      )}
      {groupBreadcrumb && (
        <Panel position="top-center" className="canvas-group-breadcrumb-panel !m-3">
          <button
            type="button"
            className="canvas-group-breadcrumb nodrag nopan"
            onClick={focusBreadcrumbGroup}
            title={tr("Volver a encuadrar este grupo", "Reframe this group")}
          >
            <Layers3 aria-hidden="true" />
            <span>{groupBreadcrumb.label}</span>
          </button>
        </Panel>
      )}
      {showMiniMap && (
        <MiniMap
          className={`canvas-minimap ${executionReview ? "canvas-minimap-execution" : `canvas-minimap-${viewLevel}`} ${statusSummary.active > 0 ? "is-runtime-active" : ""}`}
          ariaLabel={executionReview ? tr("Minimapa del recorrido", "Execution minimap") : undefined}
          style={executionReview ? { width: smallReviewMap ? 110 : 148, height: smallReviewMap ? 68 : 98 } : undefined}
          position="bottom-right"
          pannable
          zoomable
          onClick={executionReview ? (_, point) => {
            const instance = flowInstanceRef.current;
            if (instance) void instance.setCenter(point.x, point.y, { zoom: instance.getZoom() });
          } : undefined}
          maskColor={theme === "dark" ? "rgba(6, 11, 20, 0.52)" : "rgba(203, 213, 225, 0.38)"}
          nodeColor={(node) => {
            if (isCanvasNoteNodeId(node.id)) {
              return normalizeNoteFrameColor((node.data as CanvasNoteNodeData | undefined)?.note?.background);
            }
            const statusKind = canvasNodeStatusKind(node);
            if (statusKind === "active") return theme === "dark" ? "#d58945" : "#a96528";
            if (statusKind === "failed") return theme === "dark" ? "#ef6574" : "#dc3348";
            if (statusKind === "success") return theme === "dark" ? "#2fc985" : "#0e9f6e";
            if (executionReview) return theme === "dark" ? "#94a3b8" : "#64748b";
            const type = (node.data as SfNodeData)?.type;
            if (!type) return "#f97316";
            return theme === "dark"
              ? NODE_META[type]?.darkColor ?? NODE_META[type]?.color ?? "#f97316"
              : NODE_META[type]?.color ?? "#f97316";
          }}
          nodeStrokeWidth={2}
          nodeStrokeColor={theme === "dark" ? "rgba(226, 232, 240, 0.42)" : "rgba(226, 232, 240, 0.78)"}
        />
      )}
      </ReactFlow>
      {!readOnly && quickConnect && <CanvasQuickConnect {...quickConnect} surfaceRef={surfaceRef} nodes={nodes} edges={edges} />}
      {holdSelectionFeedback?.phase === "waiting" && (
        <span
          className="canvas-selection-hold-progress"
          style={{ left: holdSelectionFeedback.x, top: holdSelectionFeedback.y }}
          aria-hidden="true"
        >
          <span style={{ animationDuration: `${HOLD_TO_SELECT_MS}ms` }} />
        </span>
      )}
    </div>
  );
}
