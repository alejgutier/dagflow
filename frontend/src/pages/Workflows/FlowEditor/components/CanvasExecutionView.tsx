import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { Handle, MarkerType, Position, ReactFlowProvider, type Edge, type Node, type NodeProps } from "@xyflow/react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { ChevronRight, CircleAlert, Database, Loader2, Settings2, Terminal, Timer, Workflow, X } from "lucide-react";

import { StatusBadge } from "../../../../components/StatusBadge";
import { ExecutionsApi } from "../../../../lib/api";
import { friendlyErrorMessage } from "../../../../lib/errors";
import { executionLogColor, executionLogSeverity } from "../../../../lib/executionLogSeverity";
import { formatDate, formatDuration } from "../../../../lib/format";
import { useLanguage, useTr } from "../../../../lib/i18n";
import { useListPreference } from "../../../../hooks/useListContext";
import { pollInterval } from "../../../../lib/networkProfile";
import type { ExecutionCanvas, ExecutionCanvasNode } from "../../../../lib/types";
import { isRoutineExecutionLog } from "../../../Executions/executionLogVisibility";
import { canvasAtPath, canvasSkipReason, firstCanvasFailure, type CanvasReviewLocation, type CanvasReviewRequest } from "../canvasReviewContext";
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
  if (!run || isReusedRun(run) || (run.status === "skipped" && !run.started_at)) return "";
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

function ExecutionNodeDetails({ canvas, node, active, onClose, onOpenInternal, onConfigure, height, onHeightChange }: {
  canvas: ExecutionCanvas;
  node: ExecutionCanvasNode;
  active: boolean;
  onClose: () => void;
  onOpenInternal?: () => void;
  onConfigure?: () => void;
  height: number;
  onHeightChange: (height: number) => void;
}) {
  const { language } = useLanguage();
  const tr = useTr();
  const [tab, setTab] = useState<"logs" | "outputs" | null>("logs");
  const showLogs = tab === "logs";
  const showOutputs = tab === "outputs";
  const showContent = showLogs || showOutputs;
  const live = active && !isTerminalExecutionStatus(canvas.status);
  const resultKey = ["canvas-execution-node", canvas.id, node.node_key];
  const panelRef = useRef<HTMLElement>(null);
  const logsId = useId();
  const drag = useRef<{ pointerId: number; startY: number; startHeight: number; availableHeight: number } | null>(null);
  const resize = (value: number) => onHeightChange(Math.min(MAX_LOG_PANEL_HEIGHT, Math.max(MIN_LOG_PANEL_HEIGHT, Math.round(value))));
  const run = node.run;
  const needsErrorLog = Boolean(node.failure && (!run?.error_message || /^Node failed with return code\b/i.test(run.error_message)));
  const errors = useQuery({
    queryKey: [...resultKey, "errors"],
    queryFn: ({ signal }) => ExecutionsApi.logPage(canvas.id, {
      node_key: node.node_key, limit: 8, errors_only: true, exclude_runtime_events: true,
    }, signal),
    enabled: active && needsErrorLog,
    retry: 1,
  });
  const logs = useInfiniteQuery({
    queryKey: [...resultKey, "logs"],
    queryFn: ({ pageParam, signal }) => ExecutionsApi.logPage(canvas.id, {
      node_key: node.node_key, limit: 80, before_id: pageParam, exclude_runtime_events: true,
    }, signal),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (page) => page.has_more ? page.before_id ?? undefined : undefined,
    enabled: active && showLogs,
    refetchInterval: live && showLogs ? pollInterval(3_000, 10_000) : false,
    retry: 1,
  });
  const outputs = useQuery({
    queryKey: [...resultKey, "outputs"],
    queryFn: ({ signal }) => ExecutionsApi.xcoms(canvas.id, node.node_key, { signal, limit: 101 }),
    enabled: active && showOutputs,
    placeholderData: undefined,
    refetchInterval: live && showOutputs ? pollInterval(3_000, 10_000) : false,
    retry: false,
  });
  const diagnosticLogs = needsErrorLog ? errors.data?.logs.slice().reverse() ?? [] : [];
  const lastError = diagnosticLogs.find(
    (line) => executionLogSeverity(line.line) === "error" && !line.line.startsWith("[dagflow] <<<"),
  )?.line ?? diagnosticLogs.find(
    (line) => line.stream === "stderr" && executionLogSeverity(line.line) === "neutral",
  )?.line;
  const skipped = canvasSkipReason(canvas, node);
  const expectedRoute = skipped?.expected === "true" ? "TRUE" : "FALSE";
  const sensor = node.sensor;
  const conditions: Record<string, string> = {
    query_lz_ingestion: tr("Disponibilidad de datos en Impala", "Impala data availability"),
    table_condition: tr("Condición de tabla", "Table condition"),
    recurrence: tr("Recurrencia", "Recurrence"),
    file_exists: tr("Existencia de archivo", "File exists"),
    file_missing: tr("Ausencia de archivo", "File missing"),
    http_status: tr("Estado HTTP", "HTTP status"),
  };
  const condition = sensor?.condition_type && (conditions[sensor.condition_type] ?? sensor.condition_type);
  const published = outputs.data?.filter((item) => !item.key.startsWith("_dagflow_") && item.key !== "project_source_snapshot").slice(0, 100) ?? [];
  const duration = nodeRunDuration(node);
  const lines = useMemo(() => logs.data?.pages.slice().reverse().flatMap(
    (page) => page.logs.filter((log) => !isRoutineExecutionLog(log)),
  ) ?? [], [logs.data]);
  return (
    <section ref={panelRef} aria-label={tr("Detalle del nodo en la ejecución", "Node execution details")}
      style={{ "--canvas-inspector-height": `${height}%` } as CSSProperties}
      className={`relative flex min-h-0 shrink-0 flex-col border-t border-line bg-bg-panel px-3 pb-2 sm:px-4 min-[1366px]:w-[24rem] min-[1366px]:max-w-[42%] min-[1366px]:max-h-none min-[1366px]:border-l min-[1366px]:border-t-0 ${
        showContent ? "h-[var(--canvas-inspector-height)] pt-2.5 min-[1366px]:h-auto" : "max-h-[34%] overflow-y-auto pt-2"
      }`}>
      {showLogs && <div role="separator" tabIndex={0} aria-orientation="horizontal" aria-controls={logsId}
        aria-label={tr("Cambiar altura del panel de logs", "Resize log panel")}
        title={tr("Arrastra para cambiar la altura", "Drag to resize")}
        aria-valuemin={MIN_LOG_PANEL_HEIGHT} aria-valuemax={MAX_LOG_PANEL_HEIGHT} aria-valuenow={height}
        className="group absolute inset-x-0 -top-2 z-10 flex h-4 min-[1366px]:hidden touch-none cursor-row-resize items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500"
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
        <div className="ml-auto flex flex-wrap gap-1">
          {onConfigure && <button className="btn-secondary" type="button" onClick={onConfigure}>
            <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />{tr("Configurar nodo", "Configure node")}
          </button>}
          {onOpenInternal && <button className="btn-secondary" type="button" onClick={onOpenInternal}>
            {tr("Ver recorrido interno", "View internal path")} <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>}
          <button className="btn-ghost" type="button" onClick={() => setTab(showLogs ? null : "logs")} aria-expanded={showLogs} aria-controls={showLogs ? logsId : undefined}>
            <Terminal className="h-3.5 w-3.5" />
            {showLogs ? tr("Ocultar logs", "Hide logs") : tr("Ver logs", "View logs")}
          </button>
          <button className="btn-ghost" type="button" onClick={() => setTab(showOutputs ? "logs" : "outputs")}
            aria-pressed={showOutputs}>
            <Database className="h-3.5 w-3.5" />{tr("Salidas", "Outputs")}
          </button>
          <button className="btn-ghost" type="button" aria-label={tr("Cerrar detalle", "Close details")} onClick={onClose}>
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div className={`space-y-1 text-xs text-ink-secondary ${showContent ? "max-h-[40%] overflow-y-auto" : ""}`} aria-live="polite">
        {node.failure && <p className="font-semibold text-[rgb(var(--color-error))]">{node.failure.category}</p>}
        {(lastError || run?.error_message) && <p className="whitespace-pre-wrap break-words">{lastError || run?.error_message}</p>}
        {node.failure && !run?.error_message && !lastError && !errors.isLoading && (
          <p>{run?.return_code == null ? tr("La ejecución no registró un mensaje de error.", "The run did not record an error message.")
            : tr(`Código de salida ${run.return_code}.`, `Exit code ${run.return_code}.`)}</p>
        )}
        {node.failure && <p>{node.failure.action}</p>}
        {skipped && <p>{skipped.expected === "success" ? tr(
          `La conexión desde «${skipped.upstream}» requería que ese nodo terminara con éxito.`,
          `The connection from “${skipped.upstream}” required that node to succeed.`,
        ) : skipped.expected === "failure" ? tr(
          `Esta ruta se activa cuando falla «${skipped.upstream}».`,
          `This route runs when “${skipped.upstream}” fails.`,
        ) : tr(`La ruta desde «${skipped.upstream}» requería ${expectedRoute}.`,
          `The route from “${skipped.upstream}” required ${expectedRoute}.`)}</p>}
        {run?.status === "skipped" && !skipped && !sensor?.observed && !node.decision && <p>
          {tr("La corrida conserva el estado omitido. No hay una causa individual registrada para este nodo.",
            "The run recorded this node as skipped. No individual reason was recorded.")}
        </p>}
        {sensor && (
          <div className="mt-1 space-y-1 rounded-md border border-line bg-bg-base p-2">
            {condition && <p><strong>{tr("Condición", "Condition")}</strong>{" · "}{condition}</p>}
            {sensor.phase === "waiting" && !isTerminalExecutionStatus(canvas.status) && <p>{tr("Esperando para volver a comprobar", "Waiting to check again")}</p>}
            {sensor.attempt != null && <p>{tr(`Intento ${sensor.attempt}`, `Attempt ${sensor.attempt}`)}</p>}
            {sensor.observed && <p className="whitespace-pre-wrap break-words">{sensor.observed}</p>}
            {sensor.next_check_at && <p><strong>{tr("Próxima comprobación registrada", "Next recorded check")}</strong>
              {" · "}{formatDate(sensor.next_check_at, language)}</p>}
          </div>
        )}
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
      {showOutputs && (
        <div className="mt-2 min-h-0 flex-1 space-y-2 overflow-auto rounded-md border border-line bg-bg-base p-2 text-xs text-ink-secondary"
          aria-label={tr("Salidas publicadas", "Published outputs")}>
          {outputs.isLoading && <p role="status">{tr("Cargando salidas…", "Loading outputs…")}</p>}
          {outputs.isError && (
            <p role="alert">
              {tr("No se pudieron cargar las salidas.", "Outputs could not be loaded.")}{" "}
              <button className="underline" type="button" onClick={() => void outputs.refetch()}>{tr("Reintentar", "Retry")}</button>
            </p>
          )}
          {outputs.isSuccess && published.length === 0 && <p>{tr("El nodo todavía no tiene salidas publicadas.", "This node has no published outputs yet.")}</p>}
          {published.map((item) => {
            const serialized = typeof item.value === "string" ? item.value : JSON.stringify(item.value, null, 2) ?? "null";
            return <div key={item.id} className="rounded-md border border-line p-2">
              <div className="break-all font-semibold text-ink-primary">{item.key}</div>
              <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-all font-mono">{serialized.slice(0, 3000)}{serialized.length > 3000 ? "…" : ""}</pre>
            </div>;
          })}
          {(outputs.data?.length ?? 0) > 100 && <p>{tr("Se muestran hasta 100 salidas.", "Showing up to 100 outputs.")}</p>}
        </div>
      )}
    </section>
  );
}

export function CanvasExecutionView({ workflowId, latestExecutionId, recentExecutions, selectedExecution, onSelectExecution,
  active, loadingExecutions, executionsError, onRefreshExecutions, theme, showGrid, showMiniMap, initialSuperNodeKey,
  reviewRequest, canConfigureNode, onConfigureNode }: {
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
  reviewRequest?: CanvasReviewRequest | null;
  canConfigureNode?: (key: string, path: string[], type: string | null) => boolean;
  onConfigureNode?: (key: string, path: string[]) => void;
}) {
  const tr = useTr();
  const queryClient = useQueryClient();
  const executionId = selectedExecution?.id ?? latestExecutionId;
  const [navigation, setNavigation] = useListPreference<(CanvasReviewLocation & { runId: number }) | null>(
    `canvas-review-cursor.${workflowId}`, null,
  );
  useEffect(() => {
    if (!reviewRequest || reviewRequest.run.id !== executionId) return;
    const { path, nodeKey } = reviewRequest;
    setNavigation((previous) => previous?.runId === executionId ? previous : { runId: executionId, path, nodeKey });
  }, [executionId, reviewRequest, setNavigation]);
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
  const rootCanvas = query.data?.canvas.workflow_id === workflowId && query.data.canvas.id === executionId ? query.data.canvas : undefined;
  const settledRunId = rootCanvas && isTerminalExecutionStatus(rootCanvas.status) ? rootCanvas.id : null;
  useEffect(() => {
    // A run can finish between the canvas and its log or output polls.
    if (settledRunId !== null) void queryClient.invalidateQueries({ queryKey: ["canvas-execution-node", settledRunId] });
  }, [queryClient, settledRunId]);
  const internalScope = rootCanvas?.internal_scope;
  const cursor = navigation?.runId === executionId ? navigation : reviewRequest?.run.id === executionId ? reviewRequest : undefined;
  const path = useMemo(() => cursor?.path ?? (initialSuperNodeKey && !internalScope ? [initialSuperNodeKey] : []),
    [cursor?.path, initialSuperNodeKey, internalScope]);
  const { canvas, trail, trailKeys } = useMemo(() => canvasAtPath(rootCanvas, path), [rootCanvas, path]);
  const configurationPath = internalScope ? [internalScope.super_node_key, ...trailKeys] : trailKeys;
  const scope = JSON.stringify([executionId, trailKeys]);
  const selectNode = useCallback((nodeKey: string | null) => {
    if (executionId !== null) setNavigation({ runId: executionId, path: trailKeys, nodeKey });
  }, [executionId, setNavigation, trailKeys]);
  const defaultNode = canvas?.nodes.find((node) => node.failure !== null)?.node_key
    ?? canvas?.nodes.find((node) => node.node_key === internalScope?.target_node_key)?.node_key ?? null;
  const selected = cursor && trail.length === path.length && (cursor.nodeKey === null || canvas?.nodes.some((node) => node.node_key === cursor.nodeKey))
    ? cursor.nodeKey : defaultNode;
  const graph = useMemo(() => canvas ? reviewGraph(canvas, selected, selectNode) : null, [canvas, selected, selectNode]);
  const selectedNode = canvas?.nodes.find((node) => node.node_key === selected);
  const navigate = (nextPath: string[], nodeKey: string | null = null) => {
    if (executionId !== null) setNavigation({ runId: executionId, path: nextPath, nodeKey });
  };
  const openInternal = (key: string) => {
    if (canvas?.nodes.some((node) => node.node_key === key && node.internal_graph)) {
      const internal = canvas?.nodes.find((node) => node.node_key === key)?.internal_graph;
      const first = internal?.nodes.find((node) => node.failure)?.node_key ?? null;
      navigate([...trailKeys, key], first);
    }
  };
  const runPicker = <CanvasExecutionPicker workflowId={workflowId} latestId={latestExecutionId} recent={recentExecutions}
    selected={selectedExecution} onSelect={onSelectExecution} active={active} />;
  const headerClass = "flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-bg-panel px-3 py-1.5 text-xs text-ink-secondary";

  if (!canvas || !graph) {
    const error = executionId === null ? executionsError : query.error;
    const loading = executionId === null ? loadingExecutions : query.isPending || query.isFetching;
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
  const firstFailure = rootCanvas ? firstCanvasFailure(rootCanvas) : null;
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="canvas-execution-view">
      <div className={headerClass}>
        {runPicker}
        <StatusBadge compact status={canvas.status} />
        {canvas.started_at && <span className="tabular-nums">{formatDuration(canvas.started_at, canvas.finished_at)}</span>}
        {internalScope && <span>{tr("Ejecución parcial del supernodo", "Partial supernode run")}</span>}
        {query.isFetching && !isTerminalExecutionStatus(canvas.status) && <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />}
        {firstFailure && <button type="button" className="btn-ghost" onClick={() => navigate(firstFailure.path, firstFailure.nodeKey)}>
          <CircleAlert className="h-3.5 w-3.5" />{tr("Ir al primer fallo", "Go to first failure")}
        </button>}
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
      <div className="flex min-h-0 flex-1 flex-col min-[1366px]:flex-row">
        <div className="relative min-h-0 min-w-0 flex-1">
          <ReactFlowProvider key={scope}>
            <CanvasFlowSurface workflowId={workflowId} canvasId={`execution-${scope}`}
              nodes={graph.nodes} edges={graph.edges} nodeTypes={REVIEW_NODE_TYPES} readOnly executionReview
              showGrid={showGrid} showMiniMap={showMiniMap} showEdgeLabels showStatusSummary={false}
              theme={theme} defaultEdgeType={SMART_EDGE_TYPE}
              onNodeClick={(_, node) => selectNode(node.id)} onNodeDoubleClick={(_, node) => openInternal(node.id)}
              onPaneClick={() => selectNode(null)} />
          </ReactFlowProvider>
        </div>
        {selectedNode && <ExecutionNodeDetails key={`${scope}:${selectedNode.node_key}`} canvas={canvas} node={selectedNode}
          active={active} onClose={() => selectNode(null)} height={logPanelHeight} onHeightChange={setLogPanelHeight}
          onOpenInternal={selectedNode.internal_graph ? () => openInternal(selectedNode.node_key) : undefined}
          onConfigure={canConfigureNode?.(selectedNode.node_key, configurationPath, selectedNode.type)
            ? () => onConfigureNode?.(selectedNode.node_key, configurationPath) : undefined} />}
      </div>
    </div>
  );
}
