import { useCallback, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { Handle, MarkerType, Position, ReactFlowProvider, type Edge, type Node, type NodeProps } from "@xyflow/react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { ChevronRight, Loader2, Terminal, Timer, Workflow, X } from "lucide-react";

import { StatusBadge } from "../../../../components/StatusBadge";
import { ExecutionsApi } from "../../../../lib/api";
import { friendlyErrorMessage } from "../../../../lib/errors";
import { executionLogColor, executionLogSeverity } from "../../../../lib/executionLogSeverity";
import { formatDuration } from "../../../../lib/format";
import { useLanguage, useTr } from "../../../../lib/i18n";
import { pollInterval } from "../../../../lib/networkProfile";
import type { ExecutionCanvas, ExecutionCanvasNode } from "../../../../lib/types";
import { isRoutineExecutionLog } from "../../../Executions/executionLogVisibility";
import { canvasFromExecutionDetail } from "../canvasExecutionCompatibility";
import { durationMs, isTerminalExecutionStatus } from "../executionState";
import { edgeLabelPropsForSource } from "../flowEdgeVisuals";
import { NODE_META } from "../nodeTypes";
import { formatResourceSeconds } from "../resourceFormatters";
import { CanvasExecutionPicker, type CanvasRunSummary } from "./CanvasExecutionPicker";
import { CanvasFlowSurface } from "./CanvasFlowSurface";
import { SMART_EDGE_TYPE } from "./SmartStepEdge";

type ReviewNode = Node<{
  record: ExecutionCanvasNode;
  status: ExecutionCanvas["status"];
  flow_execution_visual_status: string;
  selected: boolean;
  inputs: string[];
  outputs: string[];
  select: (nodeKey: string) => void;
}, "executionReview">;

const REVIEW_NODE_SIZE = { width: 154, height: 124 };

function isReusedRun(run: ExecutionCanvasNode["run"]) {
  return run?.cache_reused === true || run?.reused_from_node_execution_id != null;
}

function reviewNodeStatus(node: ExecutionCanvasNode, status: ExecutionCanvas["status"]): string {
  if (node.decision) return node.decision === "false" || node.decision === "rejected" ? "skipped" : "success";
  if (isReusedRun(node.run)) return "condition_met";
  if (!node.run || (isTerminalExecutionStatus(status) && ["pending", "queued"].includes(node.run.status))) return "skipped";
  return node.type === "sensor" ? node.run.visual_status ?? node.run.status : node.run.status;
}

function NodeRunBadge({ node, status }: { node: ExecutionCanvasNode; status: ExecutionCanvas["status"] }) {
  const tr = useTr();
  const decisionLabels = {
    true: "TRUE",
    false: "FALSE",
    approved: tr("Aprobado", "Approved"),
    rejected: tr("Rechazado", "Rejected"),
  };
  const visualStatus = reviewNodeStatus(node, status);
  let label: string | undefined;
  if (node.decision) label = decisionLabels[node.decision];
  else if (isReusedRun(node.run)) label = tr("Reutilizado", "Reused");
  else if (!node.run) label = tr("Sin registro", "No record");
  else if (visualStatus === "skipped") {
    label = ["pending", "queued"].includes(node.run.status) ? tr("Sin ejecutar", "Not run") : tr("Omitido", "Skipped");
  }
  return <StatusBadge compact status={visualStatus} label={label} />;
}

function nodeRunDuration(node: ExecutionCanvasNode) {
  const run = node.run;
  if (!run || isReusedRun(run) || run.status === "skipped") return "";
  const elapsed = run.elapsed_ms ?? run.live_elapsed_ms ?? durationMs(run.started_at, run.finished_at);
  return elapsed == null ? "" : formatResourceSeconds(elapsed / 1000);
}

function ExecutionReviewNode({ data }: NodeProps<ReviewNode>) {
  const { t, language } = useLanguage();
  const tr = useTr();
  const { record, selected, inputs, outputs, status } = data;
  const meta = record.type ? NODE_META[record.type] : undefined;
  const Icon = meta?.icon ?? Workflow;
  const typeLabel = meta ? t(meta.labelKey) : "";
  const showType = typeLabel && typeLabel.toLocaleLowerCase(language) !== record.name.trim().toLocaleLowerCase(language);
  const family = {
    "--review-node-light": meta?.color ?? "rgb(var(--color-accent))",
    "--review-node-dark": meta?.darkColor ?? "rgb(var(--color-accent))",
  } as CSSProperties;
  const duration = nodeRunDuration(record);
  const renderPorts = (ids: string[], type: "target" | "source", position: Position) =>
    ids.map((id, index) => (
      <Handle key={id} id={id} type={type} position={position} isConnectable={false}
        className="execution-review-port pointer-events-none !h-2 !w-2"
        style={{ top: `${((index + 1) / (ids.length + 1)) * 100}%` }} />
    ));
  return (
    <div className="execution-review-card relative h-full w-full" style={family}>
      {renderPorts(inputs, "target", Position.Left)}
      <button type="button" aria-pressed={selected} onClick={(event) => {
        event.stopPropagation();
        data.select(record.node_key);
      }}
        data-testid={`execution-review-node-${record.node_key}`} data-state={data.flow_execution_visual_status}
        className="execution-review-node nodrag nopan flex h-full w-full flex-col gap-1 rounded-xl border px-2.5 pb-2 pt-2.5 text-left">
        <span className="flex min-w-0 items-center justify-between gap-1.5">
          <span className="execution-review-icon flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border">
            <Icon className="h-4 w-4" aria-hidden="true" />
          </span>
          <NodeRunBadge node={record} status={status} />
        </span>
        <span className="min-w-0">
          <span className="line-clamp-2 break-words text-xs font-semibold leading-tight text-ink-primary" title={record.name}>{record.name}</span>
          {showType && <span className="mt-0.5 block truncate text-[10px] leading-tight text-ink-secondary">{typeLabel}</span>}
        </span>
        <span className="mt-auto flex min-h-4 items-center gap-1 border-t border-line/70 pt-1 text-ink-secondary">
          {duration && <span className="flex items-center gap-1 whitespace-nowrap text-[11px] font-medium tabular-nums"
            title={tr("Duración del nodo", "Node duration")}>
            <Timer className="h-3 w-3" aria-hidden="true" />{duration}
          </span>}
          <ChevronRight className="execution-review-chevron ml-auto h-3 w-3" aria-hidden="true" />
        </span>
      </button>
      {renderPorts(outputs, "source", Position.Right)}
    </div>
  );
}

const REVIEW_NODE_TYPES = { executionReview: ExecutionReviewNode };
const REVIEW_EDGE_COLORS = {
  used: "rgb(var(--color-success))",
  unused: "rgb(var(--ink-muted))",
  unknown: "rgb(var(--ink-muted))",
};

function reviewGraph(canvas: ExecutionCanvas, selected: string | null, select: (key: string) => void) {
  const records = new Map(canvas.nodes.map((node) => [node.node_key, node]));
  const targets = new Map<string, string[]>();
  const sources = new Map<string, string[]>();
  const addHandle = (ports: Map<string, string[]>, nodeKey: string, handle: string) => {
    const current = ports.get(nodeKey);
    if (current) current.push(handle);
    else ports.set(nodeKey, [handle]);
  };

  const edges: Edge[] = canvas.edges.map((edge, index) => {
    const id = `route-${index}`;
    const sourceHandle = `${id}-output`;
    const targetHandle = `${id}-input`;
    addHandle(sources, edge.source_node_key, sourceHandle);
    addHandle(targets, edge.target_node_key, targetHandle);
    const type = records.get(edge.source_node_key)?.type ?? undefined;
    const showCondition = edge.condition !== "on_success" || type === "branch" || type === "sensor" || type === "human_approval";
    const label = showCondition ? edgeLabelPropsForSource(edge.condition, type) : {};
    const color = REVIEW_EDGE_COLORS[edge.route];
    return {
      id,
      type: SMART_EDGE_TYPE,
      source: edge.source_node_key,
      target: edge.target_node_key,
      sourceHandle,
      targetHandle,
      ...label,
      markerEnd: { type: MarkerType.ArrowClosed, color, width: 12, height: 12 },
      data: { routeHighlighted: edge.route === "used" },
      className: `canvas-execution-edge-${edge.route}`,
      style: {
        stroke: color,
        strokeWidth: edge.route === "used" ? 3 : 1.8,
        opacity: edge.route === "used" ? 1 : 0.58,
        strokeDasharray: edge.route === "used" ? undefined : edge.route === "unused" ? "6 5" : "1 5",
      },
    };
  });
  const nodes: ReviewNode[] = canvas.nodes.map((node) => ({
    id: node.node_key,
    type: "executionReview",
    ...REVIEW_NODE_SIZE,
    position: { x: node.position_x, y: node.position_y },
    data: {
      record: node, status: canvas.status, selected: selected === node.node_key, select,
      flow_execution_visual_status: reviewNodeStatus(node, canvas.status),
      inputs: targets.get(node.node_key) ?? [], outputs: sources.get(node.node_key) ?? [],
    },
  }));
  return { nodes, edges };
}

const DEFAULT_LOG_PANEL_HEIGHT = 32;
const MIN_LOG_PANEL_HEIGHT = 20;
const MAX_LOG_PANEL_HEIGHT = 82;

function ExecutionNodeDetails({ canvas, node, onClose, onOpenInternal, height, onHeightChange }: {
  canvas: ExecutionCanvas;
  node: ExecutionCanvasNode;
  onClose: () => void;
  onOpenInternal?: () => void;
  height: number;
  onHeightChange: (height: number) => void;
}) {
  const tr = useTr();
  const [showLogs, setShowLogs] = useState(true);
  const panelRef = useRef<HTMLElement>(null);
  const logsId = useId();
  const drag = useRef<{ pointerId: number; startY: number; startHeight: number; availableHeight: number } | null>(null);
  const resize = (value: number) => onHeightChange(Math.min(MAX_LOG_PANEL_HEIGHT, Math.max(MIN_LOG_PANEL_HEIGHT, Math.round(value))));
  const run = node.run;
  const needsErrorLog = Boolean(node.failure && (!run?.error_message || /^Node failed with return code\b/i.test(run.error_message)));
  const errors = useQuery({
    queryKey: ["canvas-execution-log-errors", canvas.id, node.node_key],
    queryFn: ({ signal }) => ExecutionsApi.logPage(canvas.id, {
      node_key: node.node_key, limit: 8, errors_only: true, exclude_runtime_events: true,
    }, signal),
    enabled: needsErrorLog,
    retry: 1,
  });
  const logs = useInfiniteQuery({
    queryKey: ["canvas-execution-logs", canvas.id, node.node_key],
    queryFn: ({ pageParam, signal }) => ExecutionsApi.logPage(canvas.id, {
      node_key: node.node_key, limit: 80, before_id: pageParam, exclude_runtime_events: true,
    }, signal),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (page) => page.has_more ? page.before_id ?? undefined : undefined,
    enabled: showLogs,
    retry: 1,
  });
  const diagnosticLogs = needsErrorLog ? errors.data?.logs.slice().reverse() ?? [] : [];
  const lastError = diagnosticLogs.find(
    (line) => executionLogSeverity(line.line) === "error" && !line.line.startsWith("[dagflow] <<<"),
  )?.line ?? diagnosticLogs.find(
    (line) => line.stream === "stderr" && executionLogSeverity(line.line) === "neutral",
  )?.line;
  const incoming = node.run?.status === "skipped" && node.type !== "send_email" && node.type !== "flow_control"
    ? canvas.edges.filter((edge) => edge.target_node_key === node.node_key) : [];
  const upstream = incoming.length === 1 && incoming[0].condition === "on_success"
    ? canvas.nodes.find((candidate) => candidate.node_key === incoming[0].source_node_key && candidate.failure)
    : undefined;
  const duration = nodeRunDuration(node);
  const lines = useMemo(() => logs.data?.pages.slice().reverse().flatMap(
    (page) => page.logs.filter((log) => !isRoutineExecutionLog(log)),
  ) ?? [], [logs.data]);
  return (
    <section ref={panelRef} aria-label={tr("Detalle del nodo en la ejecución", "Node execution details")}
      style={showLogs ? { height: `${height}%` } : undefined}
      className={`relative flex min-h-0 shrink-0 flex-col border-t border-line bg-bg-panel px-3 pb-2 sm:px-4 ${
        showLogs ? "pt-2.5" : "max-h-[34%] overflow-y-auto pt-2"
      }`}>
      {showLogs && <div role="separator" tabIndex={0} aria-orientation="horizontal" aria-controls={logsId}
        aria-label={tr("Cambiar altura del panel de logs", "Resize log panel")}
        title={tr("Arrastra para cambiar la altura", "Drag to resize")}
        aria-valuemin={MIN_LOG_PANEL_HEIGHT} aria-valuemax={MAX_LOG_PANEL_HEIGHT} aria-valuenow={height}
        className="group absolute inset-x-0 -top-2 z-10 flex h-4 touch-none cursor-row-resize items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500"
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return;
          const availableHeight = panelRef.current?.parentElement?.clientHeight;
          if (!availableHeight) return;
          event.preventDefault();
          drag.current = { pointerId: event.pointerId, startY: event.clientY, startHeight: height, availableHeight };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const current = drag.current;
          if (current?.pointerId === event.pointerId) {
            resize(current.startHeight + (current.startY - event.clientY) * 100 / current.availableHeight);
          }
        }}
        onLostPointerCapture={() => { drag.current = null; }}
        onKeyDown={(event) => {
          const steps: Record<string, number | undefined> = {
            ArrowUp: height + 5, ArrowDown: height - 5, Home: MIN_LOG_PANEL_HEIGHT, End: MAX_LOG_PANEL_HEIGHT,
          };
          const target = steps[event.key];
          if (target === undefined) return;
          event.preventDefault();
          resize(target);
        }}>
        <span className="h-1 w-12 rounded-full bg-line-strong group-hover:bg-brand-500 group-focus-visible:bg-brand-500" aria-hidden="true" />
      </div>}
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="min-w-0 break-words text-sm font-semibold text-ink-primary">{node.name}</h3>
        <NodeRunBadge node={node} status={canvas.status} />
        {duration && <span className="text-xs tabular-nums text-ink-secondary">{duration}</span>}
        <div className="ml-auto flex gap-1">
          {onOpenInternal && <button className="btn-secondary" type="button" onClick={onOpenInternal}>
            {tr("Ver recorrido interno", "View internal path")} <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>}
          <button className="btn-ghost" type="button" onClick={() => setShowLogs(!showLogs)} aria-expanded={showLogs} aria-controls={showLogs ? logsId : undefined}>
            <Terminal className="h-3.5 w-3.5" />
            {showLogs ? tr("Ocultar logs", "Hide logs") : tr("Ver logs", "View logs")}
          </button>
          <button className="btn-ghost" type="button" aria-label={tr("Cerrar detalle", "Close details")} onClick={onClose}>
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div className={`space-y-1 text-xs text-ink-secondary ${showLogs ? "max-h-[30%] overflow-y-auto" : ""}`} aria-live="polite">
        {node.failure && <p className="font-semibold text-[rgb(var(--color-error))]">{node.failure.category}</p>}
        {(lastError || run?.error_message) && <p className="whitespace-pre-wrap break-words">{lastError || run?.error_message}</p>}
        {node.failure && !run?.error_message && !lastError && !errors.isLoading && (
          <p>{run?.return_code == null ? tr("La ejecución no registró un mensaje de error.", "The run did not record an error message.")
            : tr(`Código de salida ${run.return_code}.`, `Exit code ${run.return_code}.`)}</p>
        )}
        {node.failure && <p>{node.failure.action}</p>}
        {upstream && <p>{tr(
          `La conexión desde «${upstream.name}» requería que ese nodo terminara con éxito.`,
          `The connection from “${upstream.name}” required that node to succeed.`,
        )}</p>}
        {run?.reused_from_execution_id && <p>{tr(
          `Resultado de la ejecución #${run.reused_from_execution_id}.`, `Result from run #${run.reused_from_execution_id}.`,
        )}</p>}
      </div>
      {showLogs && (
        <div id={logsId} data-testid="canvas-execution-log-output"
          className="mt-2 min-h-0 flex-1 overflow-auto rounded-md border border-line bg-bg-base px-2 py-1.5 font-mono text-[11px] text-ink-secondary">
          {(logs.hasNextPage || logs.isError) && (
            <button type="button" className="btn-ghost mb-1" disabled={logs.isFetching}
              onClick={() => void (logs.isError && !logs.isFetchNextPageError ? logs.refetch() : logs.fetchNextPage())}>
              {logs.isError ? tr("Reintentar carga", "Retry loading logs") : tr("Cargar logs anteriores", "Load older logs")}
            </button>
          )}
          {logs.isLoading ? tr("Cargando logs…", "Loading logs…") : lines.length ? lines.map((line) => (
            <div key={line.id} className={`whitespace-pre-wrap break-words ${executionLogColor(executionLogSeverity(line.line))}`}>{line.line}</div>
          )) : !logs.hasNextPage && !logs.isError && tr("Este nodo no registró mensajes adicionales.", "This node recorded no additional messages.")}
        </div>
      )}
    </section>
  );
}

export function CanvasExecutionView({ workflowId, latestExecutionId, recentExecutions, selectedExecution, onSelectExecution,
  active, loadingExecutions, executionsError, onRefreshExecutions, theme, showGrid, showMiniMap, initialSuperNodeKey }: {
  workflowId: number;
  latestExecutionId: number | null;
  recentExecutions: CanvasRunSummary[];
  selectedExecution: CanvasRunSummary | null;
  onSelectExecution: (run: CanvasRunSummary | null) => void;
  active: boolean;
  loadingExecutions: boolean;
  executionsError: unknown;
  onRefreshExecutions: () => void;
  theme: string;
  showGrid: boolean;
  showMiniMap: boolean;
  initialSuperNodeKey?: string | null;
}) {
  const tr = useTr();
  const executionId = selectedExecution?.id ?? latestExecutionId;
  const [selection, setSelection] = useState<{ scope: string; nodeKey: string | null }>();
  const [navigation, setNavigation] = useState<{ runId: number | null; path: string[] }>();
  const [logPanelHeight, setLogPanelHeight] = useState(DEFAULT_LOG_PANEL_HEIGHT);
  const query = useQuery({
    queryKey: ["canvas-execution", executionId],
    queryFn: async ({ signal }) => {
      const id = executionId!;
      try {
        return { canvas: await ExecutionsApi.canvas(id, signal), compatibility: false };
      } catch (error) {
        if (!isAxiosError(error) || error.response?.status !== 404) throw error;
        const detail = await ExecutionsApi.get(id, signal);
        return {
          canvas: canvasFromExecutionDetail(detail, {
            category: tr("Fallo registrado", "Recorded failure"),
            action: tr("Revisa los logs del nodo para ver el error de la ejecución.", "Check the node logs for the run error."),
          }),
          compatibility: true,
        };
      }
    },
    enabled: active && executionId !== null,
    refetchInterval: ({ state }) => active && state.data && !isTerminalExecutionStatus(state.data.canvas.status)
      ? pollInterval(2_000, 8_000) : false,
    refetchIntervalInBackground: false,
    retry: 1,
  });
  const rootCanvas = query.data?.canvas.workflow_id === workflowId ? query.data.canvas : undefined;
  const path = navigation && navigation.runId === executionId ? navigation.path : initialSuperNodeKey ? [initialSuperNodeKey] : [];
  const trail: ExecutionCanvasNode[] = [];
  let canvas = rootCanvas;
  for (const key of path) {
    const container = canvas?.nodes.find((node) => node.node_key === key);
    if (!canvas || !container?.internal_graph) break;
    trail.push(container);
    canvas = { ...canvas, ...container.internal_graph };
  }
  const scope = JSON.stringify([executionId, trail.map((node) => node.node_key)]);
  const selectNode = useCallback((nodeKey: string | null) => setSelection({ scope, nodeKey }), [scope]);
  const selected = selection?.scope === scope ? selection.nodeKey
    : canvas?.nodes.find((node) => node.failure !== null)?.node_key ?? null;
  const graph = useMemo(() => canvas ? reviewGraph(canvas, selected, selectNode) : null, [canvas, selected, selectNode]);
  const selectedNode = canvas?.nodes.find((node) => node.node_key === selected);
  const navigate = (nextPath: string[]) => {
    setNavigation({ runId: executionId, path: nextPath });
    setSelection(undefined);
  };
  const openInternal = (key: string) => {
    if (canvas?.nodes.some((node) => node.node_key === key && node.internal_graph)) {
      navigate([...trail.map((node) => node.node_key), key]);
    }
  };
  const runPicker = <CanvasExecutionPicker workflowId={workflowId} latestId={latestExecutionId} recent={recentExecutions}
    selected={selectedExecution} onSelect={onSelectExecution} active={active} />;
  const headerClass = "flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-bg-panel px-3 py-1.5 text-xs text-ink-secondary";

  if (!canvas || !graph) {
    const error = executionId === null ? executionsError : query.error;
    const loading = executionId === null ? loadingExecutions : query.isPending;
    const missingExecution = executionId !== null && isAxiosError(error) && error.response?.status === 404;
    return (
      <div className="flex min-h-0 flex-1 flex-col" data-testid="canvas-execution-view">
        <div className={headerClass}>{runPicker}</div>
        <div className="flex min-h-0 flex-1 items-center justify-center p-5 text-center text-sm text-ink-secondary"
          role={error ? "alert" : "status"}>
        <div className="space-y-2">
          <p>{missingExecution ? tr("Esta ejecución ya no está disponible. Puedes elegir otra del historial.", "This run is unavailable. Choose another run from history.")
            : error ? friendlyErrorMessage(error, tr("No se pudo cargar la ejecución.", "Could not load the run."))
            : loading ? tr("Cargando ejecución…", "Loading run…")
            : tr("Todavía no hay una ejecución para mostrar.", "There is no run to display yet.")}</p>
          {Boolean(error) && <button type="button" className="btn-secondary" onClick={() => {
            if (missingExecution) onSelectExecution(null);
            if (executionId === null || missingExecution) onRefreshExecutions();
            else void query.refetch();
          }}>
            {tr("Reintentar", "Retry")}
          </button>}
        </div>
        </div>
      </div>
    );
  }

  const finished = canvas.nodes.filter((node) => node.run?.status === "success" && !isReusedRun(node.run)).length;
  const hasUnknownRoutes = canvas.edges.some((edge) => edge.route === "unknown");
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="canvas-execution-view">
      <div className={headerClass}>
        {runPicker}
        <StatusBadge compact status={canvas.status} />
        {canvas.started_at && <span className="tabular-nums">{formatDuration(canvas.started_at, canvas.finished_at)}</span>}
        {query.isFetching && !isTerminalExecutionStatus(canvas.status) && <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />}
        <span className="ml-auto tabular-nums">{tr(`${finished} con éxito`, `${finished} succeeded`)}</span>
      </div>
      {trail.length > 0 && <nav className={headerClass} aria-label={tr("Nivel del recorrido", "Execution path level")}>
        <button className="btn-ghost" type="button" onClick={() => navigate([])}>{tr("Flujo principal", "Main workflow")}</button>
        {trail.map((node, index) => (
          <span className="flex items-center gap-2" key={node.node_key}>
            <ChevronRight className="h-3 w-3" aria-hidden="true" />
            {index === trail.length - 1 ? <span className="font-semibold" aria-current="location">{node.name}</span>
              : <button className="btn-ghost" type="button" onClick={() => navigate(path.slice(0, index + 1))}>{node.name}</button>}
          </span>
        ))}
      </nav>}
      {query.data?.compatibility && (
        <p className="border-b border-line px-3 py-1.5 text-xs text-ink-secondary">
          {tr("Se muestran los estados y logs del historial. El recorrido se confirma cuando el servidor carga la actualización.",
            "Node states and logs are shown from history. The server update is needed to confirm the route.")}
        </p>
      )}
      {canvas.graph_source === "unavailable" ? (
        <p className="border-b border-line px-3 py-1.5 text-xs text-ink-secondary">
          {tr("Esta ejecución conserva los resultados de los nodos. El grafo histórico no está disponible.", "This run retains node results. Its historical graph is unavailable.")}
        </p>
      ) : canvas.edges.length > 0 && (
        <div className="flex shrink-0 flex-wrap gap-x-4 gap-y-1 border-b border-line bg-bg-base px-3 py-1.5 text-xs text-ink-secondary"
          aria-label={tr("Ruta reconstruida según los estados registrados", "Route reconstructed from recorded states")}>
          <span className="flex items-center gap-1.5"><span className="w-4 border-t-2 border-[rgb(var(--color-success))]" />{tr("Recorrida", "Taken")}</span>
          <span className="flex items-center gap-1.5"><span className="w-4 border-t-2 border-dashed border-ink-muted" />{tr("Sin recorrer", "Not taken")}</span>
          {hasUnknownRoutes && <span className="flex items-center gap-1.5"><span className="w-4 border-t-2 border-dotted border-ink-muted" />{tr("Indeterminada", "Undetermined")}</span>}
        </div>
      )}
      {trail.length === 0 && canvas.error_message && !canvas.nodes.some((node) => node.failure) && (
        <p className="max-h-20 shrink-0 overflow-auto break-words border-b border-line px-3 py-1.5 text-xs text-[rgb(var(--color-error))]">{canvas.error_message}</p>
      )}
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="relative min-h-0 flex-1">
          <ReactFlowProvider key={scope}>
            <CanvasFlowSurface workflowId={workflowId} canvasId={`execution-${scope}`}
              nodes={graph.nodes} edges={graph.edges} nodeTypes={REVIEW_NODE_TYPES} readOnly executionReview
              showGrid={showGrid} showMiniMap={showMiniMap} showEdgeLabels showStatusSummary={false}
              theme={theme} defaultEdgeType={SMART_EDGE_TYPE}
              onNodeClick={(_, node) => selectNode(node.id)} onNodeDoubleClick={(_, node) => openInternal(node.id)}
              onPaneClick={() => selectNode(null)} />
          </ReactFlowProvider>
        </div>
        {selectedNode && <ExecutionNodeDetails key={`${canvas.id}:${selectedNode.node_key}`} canvas={canvas} node={selectedNode}
          onClose={() => selectNode(null)} height={logPanelHeight} onHeightChange={setLogPanelHeight}
          onOpenInternal={selectedNode.internal_graph ? () => openInternal(selectedNode.node_key) : undefined} />}
      </div>
    </div>
  );
}
