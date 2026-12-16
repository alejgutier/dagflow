import { useRememberOpened } from "../../hooks/useWorkspacePreferences";
import { T, useTr } from "../../lib/i18n";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useParams, Link, useNavigate, useLocation } from "react-router-dom";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { readWorkflowReturnState } from "../../lib/executionNavigation";
import { bogotaDayKey, BOGOTA_TIME_ZONE_LABEL } from "../../lib/bogotaTime";
import { readScheduleExecutionReturn, scheduleActivityHref } from "../../lib/scheduleActivity";
import { ExecutionFailureComparison } from "./ExecutionFailureComparison";
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  type Edge,
  type Node,
  type NodeProps,
  type NodeTypes,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  Clock3,
  Copy,
  Database,
  Download,
  FileText,
  Fingerprint,
  GitBranch,
  ListTree,
  Maximize2,
  Minimize2,
  Radio,
  RotateCcw,
  Search,
  Settings2,
  ShieldCheck,
  TimerReset,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  UserCheck,
  Waypoints,
  XCircle,
  Zap,
  Wifi,
  WifiOff,
} from "lucide-react";

import { ExecutionsApi, PlatformApi, WorkflowsApi } from "../../lib/api";
import { openExecutionStream } from "../../lib/stream";
import { VirtualLogList } from "../../components/VirtualLogList";
import { PageHeader } from "../../components/PageHeader";
import { PageLoading } from "../../components/PageLoading";
import { Modal } from "../../components/Modal";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import {
  DEFAULT_RECOVERY_POLICY,
  RecoveryPolicyModal,
} from "../../components/RecoveryPolicyModal";
import { StatusBadge } from "../../components/StatusBadge";
import { PythonOperationMap } from "./PythonOperationMap";
import { isRoutineExecutionLog } from "./executionLogVisibility";
import { executionLogColor, executionLogSeverity } from "../../lib/executionLogSeverity";
import { executionNodeProgressSummary } from "../Workflows/FlowEditor/executionState";
import { useToast } from "../../components/Toast";
import { formatDate, formatDuration, formatExecutionLogicalDate, hasScheduledLogicalDate, parseApiDate } from "../../lib/format";
import { formatNodeDurationMs } from "../../lib/nodeReuse";
import { useLanguage } from "../../lib/i18n";
import { isTunneledAccess, pollInterval } from "../../lib/networkProfile";
import { friendlyErrorMessage } from "../../lib/errors";
import { getVisualStatusToken, visualStatusHex } from "../../lib/status";
import {
  stripAnsiSequences,
  stripTerminalMutationSequences,
  terminalLineRequestsRedraw,
} from "../../lib/terminal";
import type {
  ExecutionDetail as ExecutionDetailType,
  ExecutionLog,
  ExecutionStatus,
  NodeExecution,
  NodeXCom,
  WorkflowRecoveryPolicy,
  WorkflowDetail as WorkflowDetailType,
} from "../../lib/types";

const TERMINAL: ExecutionStatus[] = ["success", "failed", "cancelled", "skipped"];
const ACTIVE_NODE_STATUSES: ExecutionStatus[] = ["queued", "running", "paused"];
const LIVE_EXECUTION_STATUSES: ExecutionStatus[] = ["pending", "queued", "running", "paused"];
function msBetween(start?: string | null, end?: string | null) {
  if (!start) return 0;
  const startMs = parseApiDate(start)?.getTime() ?? NaN;
  const endMs = end ? (parseApiDate(end)?.getTime() ?? NaN) : Date.now();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return 0;
  return Math.max(0, endMs - startMs);
}

function shortDuration(start?: string | null, end?: string | null) {
  const ms = msBetween(start, end);
  if (ms < 1000) return ms > 0 ? `${ms} ms` : "—";
  const seconds = Math.round(ms / 100) / 10;
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return `${minutes}m ${rest}s`;
}

function nodeDuration(node: NodeExecution) {
  return node.cache_reused && node.status === "success"
    ? formatNodeDurationMs(node.reused_duration_ms) || "—"
    : shortDuration(node.started_at, node.finished_at);
}

function formatXComValue(value: NodeXCom["value"]) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

function PublishedOutputs({ items, language, expanded = false }: {
  items: NodeXCom[];
  language: string;
  expanded?: boolean;
}) {
  return (
    <div className={`mt-2 space-y-1 overflow-y-auto ${expanded ? "max-h-72" : "max-h-44"}`}>
      {items.map((item) => (
        <div key={item.id} className="rounded-md border border-line bg-bg-input px-2 py-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="break-all font-mono text-[11px] font-semibold text-brand-300">{item.key}</span>
            <span className="shrink-0 text-[10px] text-ink-muted">
              {parseApiDate(item.created_at)?.toLocaleTimeString(language === "en" ? "en-US" : "es-CO", {
                timeZone: "America/Bogota",
              }) ?? "—"}
            </span>
          </div>
          <div className={`mt-1 break-all font-mono text-[11px] text-ink-secondary ${expanded ? "whitespace-pre-wrap" : "line-clamp-3"}`}>
            {formatXComValue(item.value)}
          </div>
        </div>
      ))}
    </div>
  );
}

function stringKeys(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => String(item ?? "").trim())
    .filter(Boolean);
}

function recoveryScopeKeys(runConfig: Record<string, unknown> | null | undefined): Set<string> | null {
  if (!["recovery_exact", "recovery_current"].includes(String(runConfig?.dagflow_scope ?? "").trim())) return null;
  const dispatch =
    runConfig?._dagflow_dispatch &&
    typeof runConfig._dagflow_dispatch === "object" &&
    !Array.isArray(runConfig._dagflow_dispatch)
      ? (runConfig._dagflow_dispatch as Record<string, unknown>)
      : {};
  const keys = [
    ...stringKeys(runConfig?.dagflow_recovery_reuse_node_keys),
    ...stringKeys(runConfig?.dagflow_recovery_rerun_node_keys),
    ...stringKeys(dispatch.node_keys),
  ];
  return new Set(keys);
}

function downloadText(filename: string, text: string) {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function compactBytes(value?: number | null) {
  const bytes = Number(value ?? 0);
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = bytes;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${size >= 10 || index === 0 ? size.toFixed(0) : size.toFixed(1)} ${units[index]}`;
}

function timestampMs(value?: string | null): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  const hasExplicitTimezone = /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(trimmed);
  const normalized =
    hasExplicitTimezone || !/[\sT]\d{2}:\d{2}/.test(trimmed)
      ? trimmed
      : `${trimmed.replace(" ", "T")}Z`;
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

const ANSI_SEQUENCE_RE = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const ANSI_SGR_RE = /\x1b\[([0-9;]*)m/g;
const ANSI_FG_CLASSES: Record<number, string> = {
  30: "text-slate-900 dark:text-slate-300",
  31: "text-rose-700 dark:text-rose-300",
  32: "text-emerald-700 dark:text-emerald-300",
  33: "text-amber-800 dark:text-amber-300",
  34: "text-sky-800 dark:text-sky-300",
  35: "text-fuchsia-700 dark:text-fuchsia-300",
  36: "text-cyan-800 dark:text-cyan-300",
  37: "text-slate-800 dark:text-slate-100",
  90: "text-slate-600 dark:text-slate-500",
  91: "text-rose-700 dark:text-rose-300",
  92: "text-emerald-700 dark:text-emerald-300",
  93: "text-amber-800 dark:text-yellow-300",
  94: "text-blue-700 dark:text-blue-300",
  95: "text-purple-700 dark:text-purple-300",
  96: "text-teal-700 dark:text-teal-300",
  97: "text-slate-900 dark:text-white",
};

type TerminalLogLine = ExecutionLog & {
  displayId: string;
  displayLine: string;
};

function stripTerminalControlCodes(value: string) {
  return stripAnsiSequences(value);
}

function renderAnsiLine(value: string, useAnsiColor = true): ReactNode {
  value = stripTerminalMutationSequences(value);
  const pieces: ReactNode[] = [];
  let cursor = 0;
  let fgClass = "";
  let bold = false;
  let index = 0;

  value.replace(ANSI_SEQUENCE_RE, (...args) => {
    const match = args[0] as string;
    const offset = args[args.length - 2] as number;
    if (offset > cursor) {
      const text = value.slice(cursor, offset);
      pieces.push(
        <span key={`t-${index++}`} className={[fgClass, bold ? "font-semibold" : ""].filter(Boolean).join(" ")}>
          {text}
        </span>,
      );
    }
    ANSI_SGR_RE.lastIndex = 0;
    const sgr = ANSI_SGR_RE.exec(match);
    ANSI_SGR_RE.lastIndex = 0;
    if (sgr) {
      const codes = sgr[1] ? sgr[1].split(";").map((code) => Number(code || 0)) : [0];
      for (const code of codes) {
        if (code === 0 || code === 39) {
          fgClass = "";
          if (code === 0) bold = false;
        } else if (code === 1) {
          bold = true;
        } else if (code === 22) {
          bold = false;
        } else if (useAnsiColor && ANSI_FG_CLASSES[code]) {
          fgClass = ANSI_FG_CLASSES[code];
        }
      }
    }
    cursor = offset + match.length;
    return match;
  });

  if (cursor < value.length) {
    pieces.push(
      <span key={`t-${index++}`} className={[fgClass, bold ? "font-semibold" : ""].filter(Boolean).join(" ")}>
        {value.slice(cursor)}
      </span>,
    );
  }
  return pieces.length ? pieces : " ";
}

function foldTerminalLogs(logs: ExecutionLog[]): TerminalLogLine[] {
  const rows: TerminalLogLine[] = [];
  const lastRowByTerminal = new Map<string, number>();

  const append = (log: ExecutionLog, line: string) => {
    rows.push({
      ...log,
      displayId: `${log.id}:${rows.length}`,
      displayLine: line,
    });
    lastRowByTerminal.set(`${log.node_key ?? "workflow"}:${log.stream}`, rows.length - 1);
  };

  const replace = (log: ExecutionLog, line: string) => {
    const terminalKey = `${log.node_key ?? "workflow"}:${log.stream}`;
    const rowIndex = lastRowByTerminal.get(terminalKey);
    if (rowIndex === undefined) {
      append(log, line);
      return;
    }
    rows[rowIndex] = {
      ...log,
      displayId: `${log.id}:${rowIndex}`,
      displayLine: line,
    };
  };

  for (const log of logs) {
    const rawLine = String(log.line ?? "");
    if (!rawLine.includes("\r")) {
      if (terminalLineRequestsRedraw(rawLine)) replace(log, rawLine);
      else append(log, rawLine);
      continue;
    }
    const parts = rawLine.split("\r");
    parts.forEach((part, index) => {
      if (index === 0) {
        if (part) {
          if (terminalLineRequestsRedraw(part)) replace(log, part);
          else append(log, part);
        }
        return;
      }
      replace(log, part);
    });
  }

  return rows;
}

function statusTone(status: ExecutionStatus | string) {
  const token = getVisualStatusToken(status);
  switch (status) {
    case "success":
      return {
        dot: token.dot,
        ring: "ring-emerald-400/30",
        bg: "bg-emerald-500/10",
        text: "text-emerald-300",
        border: "border-emerald-500/30",
        bar: token.bar,
      };
    case "failed":
      return {
        dot: token.dot,
        ring: "ring-rose-400/30",
        bg: "bg-rose-500/10",
        text: "text-rose-300",
        border: "border-rose-500/30",
        bar: token.bar,
      };
    case "running":
    case "checking":
      return {
        dot: token.dot,
        ring: "status-ring-running",
        bg: "status-badge-running",
        text: "status-badge-running",
        border: "status-ring-running",
        bar: token.bar,
      };
    case "cancelled":
      return {
        dot: token.dot,
        ring: "status-ring-cancelled",
        bg: "status-badge-cancelled",
        text: "status-badge-cancelled",
        border: "status-ring-cancelled",
        bar: token.bar,
      };
    case "skipped":
      return {
        dot: token.dot,
        ring: "ring-slate-400/20",
        bg: "bg-slate-500/10",
        text: "text-ink-muted",
        border: "border-line",
        bar: token.bar,
      };
    default:
      return {
        dot: token.dot,
        ring: "ring-slate-400/20",
        bg: "bg-bg-hover",
        text: "text-ink-secondary",
        border: "border-line",
        bar: token.bar,
      };
  }
}

function nodeVisualStatus(node?: NodeExecution | null): string {
  return String(node?.visual_status ?? node?.status ?? "pending");
}

function nodeEventTime(node: NodeExecution): number | null {
  return (
    timestampMs(node.state_changed_at) ??
    timestampMs(node.event_timestamp) ??
    timestampMs(node.finished_at) ??
    timestampMs(node.started_at) ??
    timestampMs(node.queued_at)
  );
}

function mergeLiveNodeExecution(current: NodeExecution, incoming: NodeExecution): NodeExecution {
  const currentVersion = current.state_version;
  const incomingVersion = incoming.state_version;
  if (typeof currentVersion === "number" && typeof incomingVersion === "number") {
    if (incomingVersion < currentVersion) return current;
    if (incomingVersion > currentVersion) {
      return {
        ...current,
        ...incoming,
        progress_percent:
          incoming.status === "success" || incoming.status === "skipped"
            ? 100
            : incoming.progress_percent,
      };
    }
  }
  const currentTime = nodeEventTime(current);
  const incomingTime = nodeEventTime(incoming);
  const incomingOlder =
    currentTime !== null && incomingTime !== null && incomingTime < currentTime;
  if (TERMINAL.includes(current.status) && !TERMINAL.includes(incoming.status)) {
    return {
      ...current,
      progress_percent: Math.max(current.progress_percent ?? 0, incoming.progress_percent ?? 0),
    };
  }
  if (incomingOlder && !TERMINAL.includes(incoming.status)) {
    return {
      ...current,
      progress_percent: Math.max(current.progress_percent ?? 0, incoming.progress_percent ?? 0),
    };
  }
  return {
    ...current,
    ...incoming,
    progress_percent:
      incoming.status === "failed" || incoming.status === "cancelled"
        ? incoming.progress_percent
        : Math.max(current.progress_percent ?? 0, incoming.progress_percent ?? 0),
  };
}

const EDGE_CONDITION_COLORS: Record<string, string> = {
  on_success: "rgb(var(--color-node-success))",
  always: "rgb(var(--ink-muted))",
  on_failure: "rgb(var(--color-node-error))",
};
const EXECUTION_MAP_NODE_WIDTH = 174;

type ExecutionMapNodeData = {
  nodeName: string;
  nodeKey: string;
  nodeType: string;
  status: string;
  color: string;
  running: boolean;
  durationLabel: string;
};

function ExecutionMapNode({ data, selected }: NodeProps) {
  const node = data as ExecutionMapNodeData;
  return (
    <div
      className={
        "relative w-[174px] overflow-hidden rounded-xl border bg-bg-panel text-left shadow-sm transition-all " +
        (selected || node.running ? "shadow-lg" : "shadow-card")
      }
      style={{
        borderColor: selected || node.running ? node.color : "rgb(var(--line))",
        boxShadow: selected || node.running ? `0 0 0 3px ${node.color}1f, 0 16px 32px -28px ${node.color}` : undefined,
      }}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!h-3 !w-3 !border-2 !border-bg-panel"
        style={{ backgroundColor: node.color }}
      />
      <Handle
        type="source"
        position={Position.Right}
        className="!h-3 !w-3 !border-2 !border-bg-panel"
        style={{ backgroundColor: node.color }}
      />
      <div className="absolute inset-x-0 top-0 h-1" style={{ backgroundColor: node.color }} />
      <div className="px-3 pb-2.5 pt-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate text-[8px] font-bold uppercase tracking-wider text-ink-muted">
              {node.nodeType.replaceAll("_", " ")}
            </div>
            <div className="mt-0.5 truncate text-[12px] font-bold leading-tight text-ink-primary">
              {node.nodeName}
            </div>
          </div>
          <span
            className={
              "mt-0.5 h-2.5 w-2.5 shrink-0 rounded-full shadow-sm " +
              (node.running ? "animate-pulse" : "")
            }
            style={{ backgroundColor: node.color, boxShadow: node.running ? `0 0 0 5px ${node.color}33` : undefined }}
          />
        </div>
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="min-w-0 truncate font-mono text-[9px] text-ink-muted">
            {node.nodeKey}
          </span>
          <span className="shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-bold capitalize" style={{ color: node.color, backgroundColor: `${node.color}14` }}>
            {node.status}
          </span>
        </div>
      </div>
    </div>
  );
}

const EXECUTION_NODE_TYPES: NodeTypes = {
  executionMapNode: ExecutionMapNode,
};

function orderNodeExecutions(nodes: NodeExecution[]) {
  return [...nodes].sort((a, b) => {
    const aStarted = a.started_at ? parseApiDate(a.started_at)?.getTime() ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER;
    const bStarted = b.started_at ? parseApiDate(b.started_at)?.getTime() ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER;
    if (aStarted !== bStarted) return aStarted - bStarted;
    return a.id - b.id;
  });
}

function executionGraphToFlow({
  workflow,
  nodeExecutions,
  selectedNodeKey,
  recoveryScopeNodeKeys,
  recoveryExcludedLabel,
}: {
  workflow: WorkflowDetailType;
  nodeExecutions: NodeExecution[];
  selectedNodeKey: string | null;
  recoveryScopeNodeKeys: Set<string> | null;
  recoveryExcludedLabel: string;
}): { nodes: Node[]; edges: Edge[] } {
  const byKey = new Map(nodeExecutions.map((node) => [node.node_key, node]));
  const workflowNodeByKey = new Map(workflow.nodes.map((node) => [node.node_key, node]));
  const effectiveStatus = (nodeKey: string) => {
    const executionNode = byKey.get(nodeKey);
    if (!executionNode && recoveryScopeNodeKeys && !recoveryScopeNodeKeys.has(nodeKey)) {
      return "skipped";
    }
    return nodeVisualStatus(executionNode);
  };
  const nodes: Node[] = workflow.nodes.map((node) => {
    const executionNode = byKey.get(node.node_key);
    const excludedFromRecovery = Boolean(
      !executionNode && recoveryScopeNodeKeys && !recoveryScopeNodeKeys.has(node.node_key),
    );
    const visualStatus = effectiveStatus(node.node_key);
    const status = excludedFromRecovery ? recoveryExcludedLabel : visualStatus;
    const color = visualStatusHex(visualStatus);
    const selected = selectedNodeKey === node.node_key;
    const running = status === "running" || status === "checking";

    return {
      id: node.node_key,
      type: "executionMapNode",
      position: { x: node.position_x, y: node.position_y },
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      draggable: false,
      selectable: true,
      data: {
        nodeName: node.name,
        nodeKey: node.node_key,
        nodeType: node.type,
        status,
        color,
        running,
        durationLabel: executionNode ? nodeDuration(executionNode) : "—",
      },
      style: {
        width: EXECUTION_MAP_NODE_WIDTH,
        background: "transparent",
        border: 0,
        padding: 0,
      },
      selected,
    };
  });

  const edges: Edge[] = workflow.edges.map((edge, index) => {
    const sourceNode = byKey.get(edge.source_node_key);
    const targetNode = byKey.get(edge.target_node_key);
    const sourceStatus = effectiveStatus(edge.source_node_key);
    const targetStatus = effectiveStatus(edge.target_node_key);
    const targetRunning = targetStatus === "running" || targetStatus === "checking";
    const sourceRunning = sourceStatus === "running" || sourceStatus === "checking";
    const targetDone = targetNode ? TERMINAL.includes(targetNode.status) : false;
    const sourceDone = sourceNode ? TERMINAL.includes(sourceNode.status) : false;
    const active = targetRunning || (sourceRunning && !targetDone);
    const completed = sourceDone && targetDone;
    const conditionColor = EDGE_CONDITION_COLORS[edge.condition] ?? EDGE_CONDITION_COLORS.on_success;
    const stroke = conditionColor;
    const sourceType = workflowNodeByKey.get(edge.source_node_key)?.type;
    const isConditionalSource = sourceType === "branch" || sourceType === "sensor";
    const conditionLabel = isConditionalSource
      ? edge.condition === "on_success"
        ? "TRUE"
        : edge.condition === "on_failure"
          ? "FALSE"
          : "ALWAYS"
      : edge.condition.replace("on_", "on ");

    return {
      id: `execution_edge_${edge.source_node_key}_${edge.target_node_key}_${index}`,
      source: edge.source_node_key,
      target: edge.target_node_key,
      type: "smoothstep",
      animated: active,
      label: conditionLabel,
      labelShowBg: false,
      labelStyle: {
        fill: "rgb(var(--ink-secondary))",
        fontSize: 10,
        fontWeight: 700,
      },
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: stroke,
      },
      style: {
        stroke,
        strokeWidth: active ? 3.4 : 2.2,
        opacity: active || completed ? 0.95 : 0.42,
      },
    };
  });

  return { nodes, edges };
}

function ExecutionGraphPanel({
  workflow,
  nodeExecutions,
  selectedNodeKey,
  recoveryScopeNodeKeys,
  currentNodeText,
  onSelectNode,
  tr,
}: {
  workflow: WorkflowDetailType | undefined;
  nodeExecutions: NodeExecution[];
  selectedNodeKey: string | null;
  recoveryScopeNodeKeys: Set<string> | null;
  currentNodeText: string;
  onSelectNode: (nodeKey: string) => void;
  tr: (es: string, en: string) => string;
}) {
  const flow = useMemo(
    () =>
      workflow
        ? executionGraphToFlow({
            workflow,
            nodeExecutions,
            selectedNodeKey,
            recoveryScopeNodeKeys,
            recoveryExcludedLabel: tr("fuera del corte", "outside recovery"),
          })
        : { nodes: [], edges: [] },
    [workflow, nodeExecutions, selectedNodeKey, recoveryScopeNodeKeys, tr],
  );

  return (
    <div className="mb-4 overflow-hidden rounded-xl border border-line bg-bg-panel shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
            <GitBranch className="h-4 w-4 text-brand-400" />
            {tr("Mapa live del flujo", "Live workflow map")}
          </h2>
          <p className="mt-0.5 text-xs text-ink-secondary">
            {tr("El nodo iluminado indica exactamente por dónde va la ejecución.", "The highlighted node shows exactly where the run is now.")}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <div className="rounded-lg border border-brand-500/25 bg-brand-500/10 px-3 py-2 text-right">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-brand-300">
              {tr("Nodo actual", "Current node")}
            </div>
            <div className="mt-0.5 max-w-[360px] truncate text-sm font-semibold text-ink-primary">
              {currentNodeText}
            </div>
          </div>
        </div>
      </div>

      <div className="h-[390px] min-h-[320px] dagflow-canvas lg:h-[420px]">
        {workflow ? (
          <ReactFlowProvider>
            <ReactFlow
              nodes={flow.nodes}
              edges={flow.edges}
              nodeTypes={EXECUTION_NODE_TYPES}
              onNodeClick={(_, node) => onSelectNode(node.id)}
              nodesDraggable={false}
              nodesConnectable={false}
              edgesFocusable={false}
              elementsSelectable
              fitView
              fitViewOptions={{ padding: 0.18 }}
              maxZoom={1.05}
              minZoom={0.25}
              defaultEdgeOptions={{ type: "smoothstep" }}
              proOptions={{ hideAttribution: true }}
            >
              <Background
                variant={BackgroundVariant.Dots}
                gap={22}
                size={1.35}
                color="rgb(var(--flow-dot))"
              />
              <Controls position="bottom-left" showInteractive={false} />
              <MiniMap
                position="bottom-right"
                pannable
                zoomable
                maskColor="rgba(35, 40, 53, 0.48)"
                nodeColor={(node) => {
                  const data = node.data as Partial<ExecutionMapNodeData>;
                  return data.color ?? visualStatusHex("pending");
                }}
                nodeStrokeWidth={2}
                nodeStrokeColor="rgba(226, 232, 240, 0.78)"
              />
            </ReactFlow>
          </ReactFlowProvider>
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-ink-secondary">
            {tr("Cargando grafo del workflow...", "Loading workflow graph...")}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-2 text-[11px] text-ink-secondary">
        {(["running", "checking", "waiting", "queued", "success", "condition_met", "failed", "pending", "paused", "skipped", "cancelled"] as string[]).map((status) => (
          <span key={status} className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: visualStatusHex(status) }} />
            {status}
          </span>
        ))}
        {recoveryScopeNodeKeys && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: visualStatusHex("skipped") }} />
            {tr("fuera del corte", "outside recovery")}
          </span>
        )}
      </div>
    </div>
  );
}

function Kpi({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: typeof Activity;
  label: string;
  value: string | number;
  hint?: string;
}) {
  return (
    <div className="rounded-lg border border-line bg-bg-panel px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            {label}
          </div>
          <div className="mt-1 truncate text-xl font-semibold text-ink-primary">{value}</div>
          {hint && <div className="mt-1 truncate text-xs text-ink-secondary">{hint}</div>}
        </div>
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-brand-500/10 text-brand-400">
          <Icon className="h-4 w-4" />
        </div>
      </div>
    </div>
  );
}

function NodeTimelineRow({
  node,
  executionIsActive,
  index,
  selected,
  logCount,
  maxDurationMs,
  onSelect,
}: {
  node: NodeExecution;
  executionIsActive: boolean;
  index: number;
  selected: boolean;
  logCount: number;
  maxDurationMs: number;
  onSelect: () => void;
}) {
  const visualStatus = nodeVisualStatus(node);
  const tone = statusTone(visualStatus);
  const durationMs = msBetween(node.started_at, node.finished_at);
  const width = maxDurationMs > 0 ? Math.max(8, Math.round((durationMs / maxDurationMs) * 100)) : 0;
  const running = visualStatus === "running" || visualStatus === "checking";

  return (
    <button
      type="button"
      onClick={onSelect}
      className={
        "group relative grid w-full grid-cols-[32px_1fr] gap-3 px-4 py-3 text-left transition-colors " +
        (selected ? "bg-brand-500/10" : "hover:bg-bg-hover/70")
      }
    >
      <div className="relative flex justify-center">
        <div className="absolute bottom-[-18px] top-7 w-px bg-line group-last:hidden" />
        <div
          className={
            "relative z-10 flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-semibold text-white ring-4 " +
            `${tone.dot} ${tone.ring} ` +
            (running ? "animate-pulse" : "")
          }
        >
          {TERMINAL.includes(node.status) && node.status !== "skipped" ? (
            node.status === "success" ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />
          ) : (
            index + 1
          )}
        </div>
      </div>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-ink-primary">
              {node.node_name}
            </div>
            <div className="mt-0.5 truncate font-mono text-[11px] text-ink-muted">
              {node.node_key}
            </div>
          </div>
          <StatusBadge status={visualStatus} />
        </div>

        <div className="mt-3 h-2 overflow-hidden rounded-full bg-bg-hover">
          <div
            className={`h-full rounded-full ${tone.bar} ${running ? "animate-pulse" : ""}`}
            style={{ width: `${running || TERMINAL.includes(node.status) ? width : 0}%` }}
          />
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-secondary">
          <span className="inline-flex items-center gap-1">
            <Clock3 className="h-3 w-3" />
            {executionIsActive && node.cache_reused && <T es="Reutilizado ·" en="Reused ·" />} {nodeDuration(node)}
          </span>
          {executionIsActive && node.cache_reused && node.reused_from_execution_id && <span><T es="Origen" en="Source" /> #{node.reused_from_execution_id}</span>}
          <span>{logCount} <T es={"logs cargados"} en={"loaded logs"} /></span>
          {node.return_code !== null && <span>rc={node.return_code}</span>}
          {node.attempt > 1 && <span><T es={"intentar"} en={"attempt"} /> {node.attempt}</span>}
        </div>

        {node.error_message && (node.status === "failed" || node.status === "cancelled") && (
          <div className="mt-2 line-clamp-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-1 font-mono text-[11px] text-rose-300">
            {node.error_message}
          </div>
        )}
      </div>
    </button>
  );
}

export function ExecutionDetail() {
  const { id } = useParams();
  const execId = Number(id);
  const qc = useQueryClient();
  const toast = useToast();
  const { language } = useLanguage();
  const navigate = useNavigate();
  const location = useLocation();
  const tr = (es: string, en: string) => (language === "en" ? en : es);
  const tunneledAccess = isTunneledAccess();

  const [streaming, setStreaming] = useState(false);
  const [footprintOpen, setFootprintOpen] = useState(false);
  const [outputsOpen, setOutputsOpen] = useState(false);
  const [runOutputsOpen, setRunOutputsOpen] = useState(false);
  const [outputNodeKey, setOutputNodeKey] = useState<string | null>(null);
  const [downloadingLogs, setDownloadingLogs] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [streamStart, setStreamStart] = useState<{ id: number; cursor: number } | null>(null);
  const initial = useQuery({
    queryKey: ["execution", execId],
    queryFn: () => ExecutionsApi.get(execId),
    staleTime: 0,
    refetchInterval: (query) => LIVE_EXECUTION_STATUSES.includes(query.state.data?.status as ExecutionStatus)
      ? pollInterval(streaming ? 30_000 : 2_000, streaming ? 60_000 : 5_000) : false,
  });
  useRememberOpened("execution", initial.isError ? undefined : initial.data?.id);
  const [exec, setExec] = useState<ExecutionDetailType | null>(null);
  const [logs, setLogs] = useState<ExecutionLog[]>([]);
  const [selectedNodeKey, setSelectedNodeKey] = useState<string | null>(null);
  const [showOnlySelectedLogs, setShowOnlySelectedLogs] = useState(false);
  const [logSearch, setLogSearch] = useState("");
  const [showErrorLogsOnly, setShowErrorLogsOnly] = useState(false);
  const [showTechnicalLogs, setShowTechnicalLogs] = useState(false);
  const [, setLiveTick] = useState(0);
  const logsSectionRef = useRef<HTMLDivElement | null>(null);
  const [logsFullscreen, setLogsFullscreen] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [deleteExecutionOpen, setDeleteExecutionOpen] = useState(false);
  const [recoveryPolicyOpen, setRecoveryPolicyOpen] = useState(false);
  const [recoveryMode, setRecoveryMode] = useState<"exact_retry" | "current_retry">("exact_retry");
  const [confirmUnknownRecovery, setConfirmUnknownRecovery] = useState(false);
  const [confirmCurrentChanges, setConfirmCurrentChanges] = useState(false);
  const [expandedPythonRecoveryNode, setExpandedPythonRecoveryNode] = useState<string | null>(null);
  const [approvalComments, setApprovalComments] = useState<Record<number, string>>({});
  const seenLogIds = useRef<Set<number>>(new Set());
  useEffect(() => {
    const timer = window.setTimeout(() => setSearchTerm(logSearch.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [logSearch]);
  const initialLogs = useInfiniteQuery({
    queryKey: ["execution", execId, "logs", searchTerm, showOnlySelectedLogs ? selectedNodeKey : null, showErrorLogsOnly],
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam, signal }) => ExecutionsApi.logPage(execId, {
      before_id: pageParam, search: searchTerm,
      node_key: showOnlySelectedLogs ? selectedNodeKey ?? undefined : undefined,
      errors_only: showErrorLogsOnly,
    }, signal),
    getNextPageParam: (page) => page.has_more ? page.before_id ?? undefined : undefined,
    refetchInterval: () => !streaming && LIVE_EXECUTION_STATUSES.includes(exec?.status as ExecutionStatus)
      ? pollInterval(3_000, 8_000) : false,
  });
  const workflow = useQuery({
    queryKey: ["workflow", exec?.workflow_id],
    queryFn: () => WorkflowsApi.get(exec!.workflow_id),
    enabled: Boolean(exec?.workflow_id),
    staleTime: tunneledAccess ? 5 * 60_000 : 30_000,
  });
  const xcomsQuery = useQuery({
    queryKey: ["execution", execId, "xcoms"],
    queryFn: () => ExecutionsApi.xcoms(execId),
    enabled: Boolean(execId && (outputsOpen || runOutputsOpen)),
    staleTime: tunneledAccess ? 60_000 : 0,
    refetchInterval: () =>
      LIVE_EXECUTION_STATUSES.includes(exec?.status as ExecutionStatus)
        ? pollInterval(2_000, tunneledAccess ? 20_000 : 7_500)
        : false,
  });
  const telemetryQuery = useQuery({
    queryKey: ["execution", execId, "telemetry"],
    queryFn: () => PlatformApi.executionTelemetry(execId),
    enabled: Boolean(execId && footprintOpen),
    refetchInterval: () =>
      LIVE_EXECUTION_STATUSES.includes(exec?.status as ExecutionStatus)
        ? pollInterval(3_000, tunneledAccess ? 20_000 : 8_000)
        : false,
  });
  const datasetsQuery = useQuery({
    queryKey: ["execution", execId, "datasets"],
    queryFn: () => PlatformApi.executionDatasets(execId),
    enabled: Boolean(execId && (footprintOpen || runOutputsOpen)),
    refetchInterval: () =>
      LIVE_EXECUTION_STATUSES.includes(exec?.status as ExecutionStatus)
        ? pollInterval(4_000, tunneledAccess ? 25_000 : 10_000)
        : false,
  });
  const capsuleQuery = useQuery({
    queryKey: ["execution", execId, "capsule"],
    queryFn: () => PlatformApi.executionCapsule(execId),
    enabled: Boolean(execId && footprintOpen),
    staleTime: LIVE_EXECUTION_STATUSES.includes(exec?.status as ExecutionStatus) ? 0 : 60_000,
  });
  const recoveryPolicyQuery = useQuery({
    queryKey: ["workflow", exec?.workflow_id, "recovery-policy"],
    queryFn: () => WorkflowsApi.recoveryPolicy(exec!.workflow_id),
    enabled: Boolean(exec?.workflow_id),
    staleTime: 30_000,
  });
  const diagnosticsQuery = useQuery({
    queryKey: ["execution", execId, "diagnostics", exec?.state_version],
    queryFn: () => ExecutionsApi.diagnostics(execId),
    enabled: exec?.status === "failed", staleTime: 30_000,
  });
  const recoveryPlanQuery = useQuery({
    queryKey: ["execution", execId, "recovery-plan", recoveryMode],
    queryFn: () => ExecutionsApi.recoveryPlan(execId, recoveryMode),
    enabled: Boolean(execId && exec?.status === "failed" && recoveryOpen),
    retry: false,
  });
  const recoveryChainQuery = useQuery({
    queryKey: ["execution", execId, "recovery-chain"],
    queryFn: () => ExecutionsApi.recoveryChain(execId),
    enabled: Boolean(execId && exec),
    refetchInterval: (query) => {
      const rows = query.state.data ?? [];
      return rows.some((row) => ["scheduled", "dispatching", "running"].includes(row.status))
        ? pollInterval(2_000, tunneledAccess ? 15_000 : 5_000)
        : false;
    },
  });

  useEffect(() => {
    setExec(null); setLogs([]); setSelectedNodeKey(null); setLogSearch("");
    setShowOnlySelectedLogs(false); setFootprintOpen(false); setOutputsOpen(false);
    setRunOutputsOpen(false); setOutputNodeKey(null);
    seenLogIds.current.clear();
  }, [execId]);

  useEffect(() => {
    if (!initial.data) return;
    setExec((current) => {
      if (!current || current.id !== initial.data.id) return initial.data;
      if ((current.state_version ?? 0) > (initial.data.state_version ?? 0)) return current;
      return { ...initial.data, node_executions: initial.data.node_executions.map((node) => {
        const live = current.node_executions.find((item) => item.id === node.id);
        return live ? mergeLiveNodeExecution(live, node) : node;
      }) };
    });
    setSelectedNodeKey((key) => key ?? initial.data.node_executions.find((node) => node.status === "failed")?.node_key
      ?? initial.data.node_executions[0]?.node_key ?? null);
  }, [initial.data]);

  const executionReady = Boolean(initial.data);
  useEffect(() => {
    const first = initialLogs.data?.pages[0];
    if (first) setStreamStart((current) => current?.id === execId ? current : {
      id: execId, cursor: Math.max(0, ...first.logs.map((row) => row.id)),
    });
  }, [initialLogs.data, execId]);
  useEffect(() => {
    if (!executionReady || streamStart?.id !== execId) return;
    let frame: number | null = null;
    let pending: ExecutionLog[] = [];
    const flush = () => {
      frame = null;
      const batch = pending; pending = [];
      setLogs((previous) => {
        const next = [...previous, ...batch];
        return next;
      });
    };
    const es = openExecutionStream(execId, {
      onLog: (log) => {
        if (seenLogIds.current.has(log.id)) return;
        seenLogIds.current.add(log.id);
        pending.push(log);
        if (frame === null) frame = requestAnimationFrame(flush);
      },
      onNode: (node: NodeExecution) => {
        setExec((cur) => {
          if (!cur) return cur;
          const idx = cur.node_executions.findIndex((n) => n.id === node.id);
          const next = [...cur.node_executions];
          if (idx >= 0) next[idx] = mergeLiveNodeExecution(next[idx], node);
          else next.push(node);
          return { ...cur, node_executions: next };
        });
        if (ACTIVE_NODE_STATUSES.includes(node.status) || node.status === "failed") {
          setSelectedNodeKey(node.node_key);
        }
      },
      onStatus: (s) => {
        setExec((cur) => {
          if (!cur) return cur;
          if (
            typeof cur.state_version === "number" &&
            typeof s.state_version === "number" &&
            s.state_version < cur.state_version
          ) {
            return cur;
          }
          return { ...cur, ...s };
        });
      },
      onEnd: () => {
        setStreaming(false);
        qc.invalidateQueries({ queryKey: ["execution", execId] });
        qc.invalidateQueries({ queryKey: ["execution", execId, "logs"] });
        qc.invalidateQueries({ queryKey: ["execution", execId, "xcoms"] });
      },
      onError: () => setStreaming(false),
    }, streamStart.cursor);
    es.onopen = () => setStreaming(true);
    return () => {
      es.close();
      if (frame !== null) cancelAnimationFrame(frame);
      setStreaming(false);
    };
  // The connection belongs to an execution, not to each polling response.
  }, [execId, executionReady, streamStart, qc]);

  useEffect(() => {
    if (!LIVE_EXECUTION_STATUSES.includes(exec?.status as ExecutionStatus)) return;
    const timer = window.setInterval(
      () => setLiveTick((value) => value + 1),
      tunneledAccess ? 5000 : 1000,
    );
    return () => window.clearInterval(timer);
  }, [exec?.status, tunneledAccess]);

  const cancel = useMutation({
    mutationFn: () => ExecutionsApi.cancel(execId),
  });
  const decideApproval = useMutation({
    mutationFn: ({ approvalId, decision }: { approvalId: number; decision: "approve" | "reject" }) =>
      ExecutionsApi.decideApproval(
        execId,
        approvalId,
        decision,
        approvalComments[approvalId] ?? "",
      ),
    onSuccess: (approval) => {
      setExec((current) => current
        ? {
            ...current,
            approval_requests: (current.approval_requests ?? []).map((item) =>
              item.id === approval.id ? approval : item,
            ),
          }
        : current);
      qc.invalidateQueries({ queryKey: ["execution", execId] });
      toast.success(
        approval.status === "approved"
          ? tr("Solicitud aprobada", "Request approved")
          : tr("Solicitud rechazada", "Request rejected"),
      );
    },
    onError: (error) => {
      toast.error(
        tr("No se pudo registrar la decisión", "Could not save the decision"),
        friendlyErrorMessage(error, tr("Actualiza la ejecución e intenta de nuevo.", "Refresh the execution and try again.")),
      );
    },
  });
  const retry = useMutation({
    mutationFn: () => ExecutionsApi.retry(execId),
    onSuccess: (newExec) => {
      toast.success(tr("Reintento iniciado", "Retry started"), `#${newExec.id}`);
      navigate(`/executions/${newExec.id}`, { state: location.state });
    },
  });
  const replay = useMutation({
    mutationFn: () => ExecutionsApi.replay(execId),
    onSuccess: (newExec) => {
      toast.success(tr("Replay iniciado", "Replay started"), `#${newExec.id}`);
      navigate(`/executions/${newExec.id}`, { state: location.state });
    },
    onError: (error) => {
      toast.error(
        tr("No se pudo reejecutar", "Could not replay"),
        friendlyErrorMessage(error, tr("Intenta de nuevo.", "Try again.")),
      );
    },
  });
  const removeExecution = useMutation({
    mutationFn: () => ExecutionsApi.remove(execId),
    onSuccess: () => {
      const workflowId = exec?.workflow_id;
      setDeleteExecutionOpen(false);
      qc.removeQueries({ queryKey: ["execution", execId] });
      qc.invalidateQueries({ queryKey: ["executions"] });
      if (workflowId) {
        qc.invalidateQueries({ queryKey: ["workflow-executions", workflowId] });
        qc.invalidateQueries({ queryKey: ["workflow-sensor-outputs", workflowId] });
      }
      qc.invalidateQueries({ queryKey: ["dashboard-bootstrap"] });
      qc.invalidateQueries({ queryKey: ["recent-executions"] });
      toast.success(tr("Ejecución eliminada", "Execution deleted"), `#${execId}`);
      navigate(workflowId ? `/executions?workflow_id=${workflowId}` : "/executions", {
        replace: true,
      });
    },
    onError: (error) => {
      toast.error(
        tr("No se pudo eliminar la ejecución", "Could not delete execution"),
        friendlyErrorMessage(error, tr("Intenta nuevamente.", "Try again.")),
      );
    },
  });
  const recover = useMutation({
    mutationFn: () => {
      if (!recoveryPlanQuery.data) throw new Error("Recovery plan is not ready");
      return ExecutionsApi.recover(execId, {
        plan_token: recoveryPlanQuery.data.plan_token,
        mode: recoveryMode,
        confirm_unknown_nodes: confirmUnknownRecovery,
        confirm_current_changes: confirmCurrentChanges,
      });
    },
    onSuccess: (result) => {
      setRecoveryOpen(false);
      qc.invalidateQueries({ queryKey: ["execution", execId, "recovery-chain"] });
      if (result.execution_id) {
        toast.success(
          recoveryMode === "current_retry"
            ? tr("Recuperación con correcciones iniciada", "Recovery with current fixes started")
            : tr("Recuperación exacta iniciada", "Exact recovery started"),
          `#${result.execution_id}`,
        );
        navigate(`/executions/${result.execution_id}`, { state: location.state });
      } else {
        toast.success(
          tr("Recuperación programada", "Recovery scheduled"),
          tr("Se iniciará al liberar los nodos requeridos.", "It will start when required nodes are available."),
        );
      }
    },
    onError: (error) => {
      toast.error(
        tr("No se pudo recuperar", "Could not recover"),
        friendlyErrorMessage(error, tr("Revisa las protecciones del plan.", "Review the plan protections.")),
      );
    },
  });
  const saveRecoveryPolicy = useMutation({
    mutationFn: (policy: WorkflowRecoveryPolicy) => WorkflowsApi.updateRecoveryPolicy(exec!.workflow_id, policy),
    onSuccess: (policy) => {
      setRecoveryPolicyOpen(false);
      qc.setQueryData(["workflow", exec?.workflow_id, "recovery-policy"], policy);
      toast.success(
        policy.enabled
          ? tr("Recuperación automática activada", "Automatic recovery enabled")
          : tr("Recuperación automática desactivada", "Automatic recovery disabled"),
      );
    },
    onError: (error) => {
      toast.error(
        tr("No se guardó la política", "Policy was not saved"),
        friendlyErrorMessage(error, tr("Intenta de nuevo.", "Try again.")),
      );
    },
  });
  const cancelRecovery = useMutation({
    mutationFn: (recoveryId: number) => ExecutionsApi.cancelRecovery(execId, recoveryId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["execution", execId, "recovery-chain"] });
      toast.success(tr("Recuperación cancelada", "Recovery cancelled"));
    },
  });

  const orderedNodes = useMemo(
    () => orderNodeExecutions(exec?.node_executions ?? []),
    [exec?.node_executions],
  );
  const selectedNode = useMemo(
    () => orderedNodes.find((node) => node.node_key === selectedNodeKey) ?? orderedNodes[0] ?? null,
    [orderedNodes, selectedNodeKey],
  );
  const selectedWorkflowNode = useMemo(
    () => workflow.data?.nodes.find((node) => node.node_key === selectedNode?.node_key) ?? null,
    [selectedNode?.node_key, workflow.data?.nodes],
  );
  const selectedNodeXComs = useMemo(
    () =>
      selectedNode
        ? (xcomsQuery.data ?? []).filter((item) => item.node_key === selectedNode.node_key)
        : [],
    [selectedNode, xcomsQuery.data],
  );
  const runDatasets = datasetsQuery.data?.execution_id === execId ? datasetsQuery.data.datasets : [];
  const outputNodeKeys = [...new Set([
    ...(xcomsQuery.data ?? []).filter((item) => item.execution_id === execId).map((item) => item.node_key),
    ...runDatasets.map((item) => item.node_key),
  ])];
  const activeOutputKey = outputNodeKey && outputNodeKeys.includes(outputNodeKey) ? outputNodeKey : outputNodeKeys[0];
  const outputNodeName = (key: string) => orderedNodes.find((node) => node.node_key === key)?.node_name || key;
  const loadedLogs = useMemo(() => {
    const byId = new Map<number, ExecutionLog>();
    for (const page of initialLogs.data?.pages ?? []) for (const log of page.logs) byId.set(log.id, log);
    for (const log of logs) byId.set(log.id, log);
    return [...byId.values()].sort((a, b) => a.id - b.id);
  }, [initialLogs.data, logs]);
  const readableLogs = useMemo(
    () => showTechnicalLogs ? loadedLogs : loadedLogs.filter((log) => !isRoutineExecutionLog(log)),
    [loadedLogs, showTechnicalLogs],
  );
  const logCountsByNode = useMemo(() => {
    const counts = new Map<string, number>();
    for (const log of readableLogs) {
      if (!log.node_key) continue;
      counts.set(log.node_key, (counts.get(log.node_key) ?? 0) + 1);
    }
    return counts;
  }, [readableLogs]);
  const visibleLogs = useMemo(
    () => {
      const needle = logSearch.trim().toLowerCase();
      return readableLogs.filter((log) => {
        const plainLine = stripTerminalControlCodes(String(log.line ?? ""));
        if (showOnlySelectedLogs && selectedNode && log.node_key !== selectedNode.node_key) {
          return false;
        }
        if (showErrorLogsOnly) {
          const severity = executionLogSeverity(plainLine);
          if (severity !== "error" && !(severity === "neutral" && log.stream === "stderr")) return false;
        }
        if (needle && !`${log.node_key ?? ""} ${log.stream} ${plainLine}`.toLowerCase().includes(needle)) {
          return false;
        }
        return true;
      });
    },
    [logSearch, readableLogs, selectedNode, showErrorLogsOnly, showOnlySelectedLogs],
  );
  const terminalLogs = useMemo(() => foldTerminalLogs(visibleLogs), [visibleLogs]);
  const renderedTerminalLogs = useMemo(() => terminalLogs.flatMap((log) =>
    log.displayLine.split("\n").map((line, index) => ({ ...log, displayLine: line, displayId: `${log.displayId}:${index}` }))), [terminalLogs]);
  const maxDurationMs = useMemo(
    () => Math.max(...orderedNodes.map((node) => msBetween(node.started_at, node.finished_at)), 0),
    [orderedNodes],
  );
  const recoveryRows = recoveryChainQuery.data ?? [];
  const latestRecovery = recoveryRows.length > 0 ? recoveryRows[recoveryRows.length - 1] : null;
  const recoveryScopeNodeKeys = useMemo(() => recoveryScopeKeys(exec?.run_config), [exec?.run_config]);

  if (initial.isLoading) {
    return (
      <PageLoading
        title={tr("Cargando ejecución", "Loading execution")}
        description={tr("Preparando grafo, logs y estado operativo.", "Preparing graph, logs, and operational state.")}
      />
    );
  }
  if (!exec) return <div className="text-sm text-rose-300">{tr("Ejecución no encontrada", "Execution not found")}</div>;

  const status = exec.status as ExecutionStatus;
  const pendingApprovals = (exec.approval_requests ?? []).filter((request) => request.status === "pending");
  const canDecideApprovals = workflow.data?.can_edit === true;
  const isLive = LIVE_EXECUTION_STATUSES.includes(status);
  const plannedNodeKeys = Array.isArray(exec.run_config?._dagflow_reserved_node_keys)
    ? exec.run_config._dagflow_reserved_node_keys.filter((key): key is string => typeof key === "string")
    : undefined;
  const progressSummary = executionNodeProgressSummary(orderedNodes, plannedNodeKeys, status);
  const completed = progressSummary.completed;
  const running = orderedNodes.filter((node) => ACTIVE_NODE_STATUSES.includes(node.status)).length;
  const failed = orderedNodes.filter((node) => node.status === "failed").length;
  const success = orderedNodes.filter((node) => node.status === "success").length;
  const runningNodes = orderedNodes.filter((node) => ACTIVE_NODE_STATUSES.includes(node.status));
  const nextPendingNode = orderedNodes.find((node) => node.status === "pending" || node.status === "queued");
  const lastFailedNode = orderedNodes.find((node) => node.status === "failed");
  const currentNodeText =
    runningNodes.length > 0
      ? runningNodes.map((node) => node.node_name).join(", ")
      : status === "pending" && nextPendingNode
        ? `${tr("Esperando", "Waiting")}: ${nextPendingNode.node_name}`
        : status === "failed" && lastFailedNode
          ? `${tr("Falló en", "Failed at")}: ${lastFailedNode.node_name}`
          : status === "success"
            ? tr("Workflow completado", "Workflow completed")
            : status === "cancelled"
              ? tr("Workflow cancelado", "Workflow cancelled")
              : selectedNode?.node_name ?? tr("Sin nodo activo", "No active node");
  const progress = progressSummary.progressPercent;
  const runId = exec.run_id ?? `legacy__${exec.id}`;
  const logicalDate = formatExecutionLogicalDate(exec, language);
  const runConfigKeys = Object.keys(exec.run_config ?? {});
  const workflowReturn = readWorkflowReturnState(location.state, exec.workflow_id);
  const scheduleReturn = readScheduleExecutionReturn(location.state, exec.schedule_id);
  const backPath = workflowReturn
    ? `/workflows/${exec.workflow_id}${workflowReturn.returnToWorkflow.tab === "runs" ? "?tab=runs" : ""}`
    : scheduleReturn ?? "/executions";
  const occurrenceDay = exec.logical_date && hasScheduledLogicalDate(exec) ? bogotaDayKey(exec.logical_date) : "";
  const scheduleDayLink = exec.schedule_id && occurrenceDay
    ? scheduleActivityHref(exec.schedule_id, occurrenceDay, exec.id)
    : null;
  const currentErrorText =
    selectedNode?.error_message ||
    exec.error_message ||
    [...logs].reverse().find((log) => !isRoutineExecutionLog(log) &&
      executionLogSeverity(log.line) === "error")?.line ||
    "";
  const logsPanel = (
    <>
      {logsFullscreen && <div className="fixed inset-0 z-40 bg-slate-950/75 backdrop-blur-sm" />}
      <div
        ref={logsSectionRef}
        className={
          logsFullscreen
            ? "fixed inset-4 z-50 flex flex-col overflow-hidden rounded-2xl border border-line bg-bg-panel shadow-2xl"
            : "mb-4 card overflow-hidden"
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
              <ListTree className="h-4 w-4 text-brand-400" />
              <T es={"Registros"} en={"Records"} />
            </h2>
            <div className="mt-0.5 text-xs text-ink-secondary">
              {showOnlySelectedLogs && selectedNode
                ? `${tr("Filtrado por", "Filtered by")} ${selectedNode.node_name}`
                : showTechnicalLogs
                  ? tr("Todos los eventos de ejecución", "All execution events")
                  : tr("Eventos relevantes de la ejecución", "Relevant execution events")}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
              <input
                className="input h-9 w-44 pl-8 text-xs"
                value={logSearch}
                onChange={(event) => setLogSearch(event.target.value)}
                placeholder={tr("Buscar logs", "Search logs")}
              />
            </div>
            <button
              className={
                "btn-secondary " +
                (showErrorLogsOnly ? "border-rose-500/35 bg-rose-500/10 text-rose-300" : "")
              }
              onClick={() => setShowErrorLogsOnly((value) => !value)}
            >
              {tr("Solo errores", "Errors only")}
            </button>
            <button
              className="btn-secondary"
              onClick={() => setShowTechnicalLogs((value) => !value)}
              aria-pressed={showTechnicalLogs}
            >
              {showTechnicalLogs ? tr("Ocultar detalles técnicos", "Hide technical details") : tr("Ver detalles técnicos", "Show technical details")}
            </button>
            <button
              className="btn-secondary"
              onClick={() => setLogsFullscreen((value) => !value)}
              title={
                logsFullscreen
                  ? tr("Salir de pantalla completa", "Exit fullscreen")
                  : tr("Expandir logs", "Expand logs")
              }
            >
              {logsFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              {logsFullscreen ? tr("Salir", "Exit") : tr("Expandir", "Expand")}
            </button>
            <button
              className="btn-secondary"
              onClick={async () => {
                setDownloadingLogs(true);
                try {
                  const all = await ExecutionsApi.allLogs(execId);
                  downloadText(`dagflow_execution_${exec.id}_logs.txt`, all.map((row) => stripTerminalControlCodes(row.line)).join("\n"));
                  toast.success(tr("Historial completo descargado", "Complete history downloaded"));
                } catch (error) { toast.error(tr("No se pudo descargar", "Download failed"), friendlyErrorMessage(error, tr("Intenta nuevamente.", "Try again."))); }
                finally { setDownloadingLogs(false); }
              }}
              disabled={downloadingLogs}
            >
              <Download className="h-4 w-4" />
              {downloadingLogs ? tr("Descargando…", "Downloading…") : tr("Descargar todo", "Download all")}
            </button>
            {currentErrorText && (
              <button
                className="btn-secondary"
                onClick={async () => {
                  await navigator.clipboard.writeText(currentErrorText);
                  toast.success(tr("Error copiado", "Error copied"));
                }}
              >
                <Copy className="h-4 w-4" />
                {tr("Error", "Error")}
              </button>
            )}
            {showOnlySelectedLogs && (
              <button className="btn-secondary" onClick={() => setShowOnlySelectedLogs(false)}>
                {tr("Quitar filtro", "Clear filter")}
              </button>
            )}
            <span className="text-xs text-ink-muted">
              {terminalLogs.length} {tr("líneas cargadas", "loaded lines")}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-3 border-b border-line px-4 py-1 text-xs text-ink-muted">
          <button className="btn-secondary" disabled={!initialLogs.hasNextPage || initialLogs.isFetchingNextPage}
            onClick={() => void initialLogs.fetchNextPage()}>
            {initialLogs.isFetchingNextPage ? tr("Cargando…", "Loading…") : tr("Cargar anteriores", "Load earlier")}
          </button>
          {initialLogs.isError ? <span role="alert">{tr("No se pudo cargar el historial.", "Could not load history.")} <button onClick={() => void initialLogs.refetch()}>{tr("Reintentar", "Retry")}</button></span>
            : <span>{tr("Búsqueda en todo el historial · líneas largas con desplazamiento horizontal", "Search across full history · scroll horizontally for long lines")}</span>}
        </div>
        <VirtualLogList rows={renderedTerminalLogs}
          className={(logsFullscreen ? "min-h-0 flex-1" : "h-[42vh]") + " overflow-auto bg-bg-sidebar p-3 font-mono text-xs text-ink-secondary"}
          empty={<div>{initialLogs.isPending ? tr("Cargando logs…", "Loading logs…") : tr("Sin logs para este filtro", "No logs for this filter")}</div>}
          render={(log) => {
            const severity = executionLogSeverity(log.displayLine);
            const color = executionLogColor(severity) || (log.stream === "system" ? "text-ink-muted" : "text-ink-primary");
            return <button type="button" onClick={() => log.node_key && setSelectedNodeKey(log.node_key)}
              title={`${log.timestamp} · ${log.node_key ?? ""}`}
              className={`block h-6 min-w-full whitespace-pre px-1 text-left hover:bg-bg-hover ${color}`}>
              {renderAnsiLine(log.displayLine || " ", severity === "neutral" && log.stream !== "stderr")}
            </button>;
          }} />
      </div>
    </>
  );

  return (
    <>
      <Link
        to={backPath}
        className={workflowReturn
          ? "btn-primary mb-3 gap-2 rounded-lg px-4 py-2.5 text-[14px] font-semibold leading-5"
          : "mb-3 inline-flex items-center gap-1 text-xs text-ink-secondary hover:text-ink-primary"}
      >
        <ArrowLeft className={workflowReturn ? "h-4 w-4" : "h-3 w-3"} />
        {workflowReturn ? tr("Volver al flujo", "Back to workflow")
          : scheduleReturn ? tr("Volver a la rutina", "Back to schedule") : tr("Volver a Ejecuciones", "Back to Executions")}
      </Link>

      <PageHeader
        title={tr(`${tr("Ejecución", "Execution")} #${exec.id}`, `${tr("Ejecución", "Execution")} #${exec.id}`)}
        subtitle={tr(`${tr("Disparo", "Trigger")}: ${exec.trigger} · ${tr("Inicio", "Start")}: ${formatDate(exec.started_at, language)} · ${tr("Duración", "Duration")}: ${formatDuration(exec.started_at, exec.finished_at)}`, `${tr("Disparo", "Trigger")}: ${exec.trigger} · ${tr("Inicio", "Start")}: ${formatDate(exec.started_at, language)} · ${tr("Duración", "Duration")}: ${formatDuration(exec.started_at, exec.finished_at)}`)}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] ${
                streaming ? "bg-emerald-500/10 text-emerald-300" : "bg-bg-hover text-ink-secondary"
              }`}
              title={streaming ? tr("Stream conectado", "Stream connected") : tr("Stream cerrado", "Stream closed")}
            >
              {streaming ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
              {streaming ? "live" : "offline"}
            </span>
            <StatusBadge status={status} />
            <button type="button" className="btn-secondary" onClick={() => setRunOutputsOpen(true)}>
              <Database className="h-4 w-4" /> {tr("Ver salidas", "View outputs")}
            </button>
            <button
              className="btn-secondary"
              onClick={() => setRecoveryPolicyOpen(true)}
              title={tr(
                "Configurar reintentos automáticos desde el fallo",
                "Configure automatic retries from failure",
              )}
            >
              <Settings2 className="h-4 w-4" />
              {recoveryPolicyQuery.data?.enabled
                ? tr("Auto-recuperación activa", "Auto-recovery on")
                : tr("Auto-recuperación", "Auto-recovery")}
            </button>
            {isLive && (
              <button className="btn-danger" onClick={() => cancel.mutate()}>
                <XCircle className="h-4 w-4" /> {tr("Cancelar", "Cancel")}
              </button>
            )}
            {!isLive && (
              <>
                {status === "failed" && (
                  <button
                    className="btn-run"
                    onClick={() => {
                      setConfirmUnknownRecovery(false);
                      setConfirmCurrentChanges(false);
                      setRecoveryMode("exact_retry");
                      setRecoveryOpen(true);
                    }}
                  >
                    <ShieldCheck className="h-4 w-4" />
                    {tr("Recuperar desde el fallo", "Recover from failure")}
                  </button>
                )}
                <button className="btn-secondary" onClick={() => replay.mutate()} disabled={replay.isPending}>
                  <Copy className="h-4 w-4" /> {tr("Replay exacto", "Replay exact")}
                </button>
                <button className="btn-secondary" onClick={() => retry.mutate()} disabled={retry.isPending}>
                  <RotateCcw className="h-4 w-4" /> {tr("Re-ejecutar", "Run again")}
                </button>
                {workflow.data?.can_edit && (
                  <button
                    className="btn-danger"
                    onClick={() => setDeleteExecutionOpen(true)}
                    disabled={removeExecution.isPending}
                  >
                    <Trash2 className="h-4 w-4" />
                    {tr("Eliminar", "Delete")}
                  </button>
                )}
              </>
            )}
          </div>
        }
      />

      {runOutputsOpen && (
        <Modal open onClose={() => setRunOutputsOpen(false)} widthClassName="max-w-2xl"
          title={tr(`Salidas de la ejecución #${execId}`, `Outputs for execution #${execId}`)}>
          <div className="space-y-3 text-sm text-ink-secondary">
            {(xcomsQuery.isLoading || datasetsQuery.isLoading) && (
              <p role="status">{tr("Cargando salidas…", "Loading outputs…")}</p>
            )}
            {(xcomsQuery.isError || datasetsQuery.isError) && (
              <p role="alert">
                {tr("Algunas salidas no se pudieron cargar.", "Some outputs could not be loaded.")}{" "}
                <button type="button" className="underline" onClick={() => {
                  if (xcomsQuery.isError) void xcomsQuery.refetch();
                  if (datasetsQuery.isError) void datasetsQuery.refetch();
                }}>{tr("Reintentar", "Retry")}</button>
              </p>
            )}
            {outputNodeKeys.length > 0 ? (
              <>
                <label className="block">
                  {tr("Nodo productor", "Producer node")}
                  <select className="input mt-1 block w-full" value={activeOutputKey} onChange={(event) => setOutputNodeKey(event.target.value)}>
                    {outputNodeKeys.map((key) => <option key={key} value={key}>{`${outputNodeName(key)} · ${key}`}</option>)}
                  </select>
                </label>
                {runDatasets.filter((item) => item.node_key === activeOutputKey).map((item) => (
                  <div key={item.uri} className="rounded-lg border border-line bg-bg-base p-3">
                    <div className="break-all font-mono text-xs text-ink-primary">{item.uri}</div>
                    <div className="mt-1 text-xs">
                      {[item.format, item.row_count != null && tr(`${item.row_count} filas`, `${item.row_count} rows`),
                        item.column_count != null && tr(`${item.column_count} columnas`, `${item.column_count} columns`),
                        item.size_bytes != null && compactBytes(item.size_bytes)].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                ))}
                <PublishedOutputs expanded language={language} items={(xcomsQuery.data ?? []).filter(
                  (item) => item.execution_id === execId && item.node_key === activeOutputKey,
                )} />
              </>
            ) : xcomsQuery.isSuccess && datasetsQuery.isSuccess && (
              <p>{tr("Esta ejecución no tiene salidas publicadas.", "This execution has no published outputs.")}</p>
            )}
          </div>
        </Modal>
      )}

      {pendingApprovals.map((approval) => {
        const comment = approvalComments[approval.id] ?? "";
        const commentMissing = approval.required_comment && !comment.trim();
        const decidingThisRequest = decideApproval.isPending && decideApproval.variables?.approvalId === approval.id;
        return (
          <div
            key={approval.id}
            className="mb-4 rounded-xl border border-amber-400/40 bg-amber-500/10 p-4 shadow-sm"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <div className="rounded-lg border border-amber-300/40 bg-amber-500/15 p-2 text-amber-700 dark:text-amber-200">
                  <UserCheck className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-sm font-bold text-ink-primary">{approval.title}</div>
                  <div className="mt-0.5 text-xs text-ink-secondary">
                    {approval.node_name}
                    {approval.expires_at
                      ? <> · {tr("vence", "expires")} {formatDate(approval.expires_at, language)}</>
                      : <> · {tr("sin vencimiento", "no timeout")}</>}
                  </div>
                </div>
              </div>
              <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:text-amber-100">
                {tr("Esperando tu decisión", "Waiting for your decision")}
              </span>
            </div>
            {approval.message && (
              <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-ink-secondary">{approval.message}</p>
            )}
            <div className="mt-4">
              <label className="label">
                {approval.required_comment
                  ? tr("Comentario obligatorio", "Required comment")
                  : tr("Comentario (opcional)", "Comment (optional)")}
              </label>
              <textarea
                className="input mt-1 min-h-[82px]"
                value={comment}
                maxLength={4000}
                onChange={(event) => setApprovalComments((current) => ({
                  ...current,
                  [approval.id]: event.target.value,
                }))}
                placeholder={tr("Registra el motivo de la decisión.", "Record the reason for the decision.")}
              />
            </div>
            <div className="mt-3 flex flex-wrap justify-end gap-2">
              {!canDecideApprovals && (
                <span className="mr-auto self-center text-xs text-ink-secondary">
                  {tr("Necesitas permiso de edición para decidir.", "You need edit permission to decide.")}
                </span>
              )}
              <button
                type="button"
                className="btn-danger"
                disabled={!canDecideApprovals || decideApproval.isPending || commentMissing}
                onClick={() => decideApproval.mutate({ approvalId: approval.id, decision: "reject" })}
              >
                <ThumbsDown className="h-4 w-4" />
                {decidingThisRequest && decideApproval.variables?.decision === "reject"
                  ? tr("Registrando...", "Saving...")
                  : tr("Rechazar", "Reject")}
              </button>
              <button
                type="button"
                className="btn-run"
                disabled={!canDecideApprovals || decideApproval.isPending || commentMissing}
                onClick={() => decideApproval.mutate({ approvalId: approval.id, decision: "approve" })}
              >
                <ThumbsUp className="h-4 w-4" />
                {decidingThisRequest && decideApproval.variables?.decision === "approve"
                  ? tr("Registrando...", "Saving...")
                  : tr("Aprobar", "Approve")}
              </button>
            </div>
          </div>
        );
      })}

      {exec.error_message && (
        <div className="mb-4 rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
          <pre className="whitespace-pre-wrap font-mono text-xs">{exec.error_message}</pre>
        </div>
      )}

      {latestRecovery && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-brand-500/30 bg-brand-500/10 px-3 py-2.5 text-sm">
          <div className="flex min-w-0 items-start gap-2">
            <TimerReset className="mt-0.5 h-4 w-4 shrink-0 text-brand-300" />
            <div>
              <div className="font-semibold text-ink-primary">
                {tr("Cadena de recuperación", "Recovery chain")} · {tr("intento", "attempt")} {latestRecovery.attempt}
              </div>
              <div className="mt-0.5 text-xs text-ink-secondary">
                {latestRecovery.status === "scheduled"
                  ? `${tr("Programada para", "Scheduled for")} ${formatDate(latestRecovery.scheduled_at, language)}`
                  : `${tr("Estado", "Status")}: ${latestRecovery.status}`}
                {latestRecovery.child_execution_id ? ` · #${latestRecovery.child_execution_id}` : ""}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {latestRecovery.child_execution_id && (
              <Link
                className="btn-secondary"
                to={`/executions/${
                  latestRecovery.child_execution_id === exec.id
                    ? latestRecovery.source_execution_id
                    : latestRecovery.child_execution_id
                }`}
                state={location.state}
              >
                {latestRecovery.child_execution_id === exec.id
                  ? tr("Ver ejecución origen", "View source execution")
                  : tr("Abrir intento", "Open attempt")}
              </Link>
            )}
            {latestRecovery.status === "scheduled" && (
              <button
                type="button"
                className="btn-secondary"
                disabled={cancelRecovery.isPending}
                onClick={() => cancelRecovery.mutate(latestRecovery.id)}
              >
                {tr("Cancelar recuperación", "Cancel recovery")}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="mb-4 grid gap-3 lg:grid-cols-[minmax(0,1.3fr)_minmax(260px,0.7fr)_minmax(220px,0.5fr)]">
        <div className="rounded-xl border border-line bg-bg-panel px-4 py-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            <T es={"DAG Run"} en={"DAG Run"} />
          </div>
          <div className="mt-1 break-all font-mono text-xs text-ink-primary">{runId}</div>
        </div>
        <div className="rounded-xl border border-line bg-bg-panel px-4 py-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            {tr("Fecha lógica", "Logical date")}
          </div>
          <div className="mt-1 text-sm text-ink-primary" title={BOGOTA_TIME_ZONE_LABEL}>{logicalDate}</div>
        </div>
        <div className="rounded-xl border border-line bg-bg-panel px-4 py-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            <T es={"Ejecutar configuración"} en={"Run configuration"} />
          </div>
          <div className="mt-1 text-sm text-ink-primary">
            {runConfigKeys.length === 0
              ? tr("Sin parámetros", "No params")
              : `${runConfigKeys.length} ${tr("clave(s)", "key(s)")}`}
          </div>
        </div>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi
          icon={Activity}
          label={tr("Progreso", "Progress")}
          value={`${progress}%`}
          hint={`${completed}/${progressSummary.total} ${tr("nodos cerrados", "nodes closed")}`}
        />
        <Kpi
          icon={Radio}
          label={tr("Nodo actual", "Current node")}
          value={currentNodeText}
          hint={running > 0 ? `${running} ${tr("corriendo", "running")}` : streaming ? "stream" : "offline"}
        />
        <Kpi
          icon={CheckCircle2}
          label={tr("Resultado", "Result")}
          value={`${success} ok · ${failed} fail`}
          hint={status}
        />
        <Kpi
          icon={TimerReset}
          label={tr("Tiempo total", "Total time")}
          value={shortDuration(exec.started_at, exec.finished_at)}
          hint={formatDuration(exec.started_at, exec.finished_at)}
        />
      </div>

      <details className="mb-4 overflow-hidden rounded-lg border border-line bg-bg-panel shadow-card" onToggle={(event) => setFootprintOpen(event.currentTarget.open)}>
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold">{tr("Huella de ejecución · entorno, datasets y recursos", "Execution footprint · environment, datasets and resources")}</summary>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-brand-500/25 bg-brand-500/10 text-brand-400">
              <Waypoints className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-ink-primary">
                {tr("Huella de ejecución", "Execution footprint")}
              </h2>
              <p className="mt-0.5 text-xs text-ink-secondary">
                {tr(
                  "Runtime, datasets y camino crítico correlacionados para reproducir y diagnosticar este run.",
                  "Correlated runtime, datasets, and critical path for reproducing and diagnosing this run.",
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="btn-secondary"
            disabled={!capsuleQuery.data}
            onClick={() => {
              if (!capsuleQuery.data) return;
              downloadText(
                `dagflow-execution-${exec.id}-capsule.json`,
                JSON.stringify(capsuleQuery.data, null, 2),
              );
            }}
          >
            <Download className="h-4 w-4" />
            {tr("Descargar cápsula", "Download capsule")}
          </button>
        </div>
        <div className="grid divide-y divide-line sm:grid-cols-2 sm:divide-x sm:divide-y-0 xl:grid-cols-4">
          <div className="px-4 py-3">
            <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              <Fingerprint className="h-3.5 w-3.5" /> {tr("Entorno", "Environment")}
            </div>
            <div className="mt-1 font-mono text-sm font-semibold text-ink-primary">
              {capsuleQuery.data?.environment_fingerprint?.slice(0, 12) ?? "preparando"}
            </div>
            <div className="mt-0.5 text-xs text-ink-muted">
              {capsuleQuery.data?.status === "finalized" ? tr("Cápsula cerrada", "Capsule finalized") : tr("Cápsula abierta", "Capsule open")}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              <Database className="h-3.5 w-3.5" /> <T es={"Conjuntos de datos"} en={"Data sets"} />
            </div>
            <div className="mt-1 text-sm font-semibold text-ink-primary">
              {datasetsQuery.data?.datasets.length ?? 0} {tr("referencia(s)", "reference(s)")}
            </div>
            <div className="mt-0.5 text-xs text-ink-muted">
              {compactBytes(
                datasetsQuery.data?.datasets.reduce((total, item) => total + Number(item.size_bytes ?? 0), 0),
              )} {tr("materializados", "materialized")}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              {tr("Camino crítico", "Critical path")}
            </div>
            <div className="mt-1 truncate text-sm font-semibold text-ink-primary">
              {telemetryQuery.data?.summary.critical_path.join(" → ") || tr("Sin datos", "No data")}
            </div>
            <div className="mt-0.5 text-xs text-ink-muted">
              {telemetryQuery.data?.summary.critical_path_ms
                ? shortDuration("1970-01-01T00:00:00Z", new Date(telemetryQuery.data.summary.critical_path_ms).toISOString())
                : "—"}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              {tr("Agente y recursos", "Agent and resources")}
            </div>
            <div className="mt-1 truncate font-mono text-sm font-semibold text-ink-primary">
              {telemetryQuery.data?.agent_key || "embedded"}
            </div>
            <div className="mt-0.5 text-xs text-ink-muted">
              {tr("Pico", "Peak")} {compactBytes(telemetryQuery.data?.summary.peak_rss_bytes)} <T es={"· UPC"} en={"· UPC"} /> {telemetryQuery.data?.summary.cpu_seconds ?? 0}s
            </div>
          </div>
        </div>
      </details>

      {exec.status === "failed" && <section className="card mb-4 border-rose-500/30 p-4" aria-label={tr("Diagnóstico del fallo", "Failure diagnosis")}>
        <h2 className="mb-2 flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4 text-rose-400" />{tr("Qué falló y cómo continuar", "What failed and how to continue")}</h2>
        {scheduleDayLink && (
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Link to={scheduleDayLink} className="btn-secondary">
              <CalendarClock className="h-4 w-4" />
              {workflow.data?.can_edit ? tr("Revisar y reejecutar fecha", "Review and rerun date") : tr("Ver fecha en la rutina", "View schedule date")}
            </Link>
            <span className="text-xs text-ink-secondary" title={BOGOTA_TIME_ZONE_LABEL}>{logicalDate}</span>
          </div>
        )}
        {diagnosticsQuery.isPending ? <p>{tr("Analizando la ejecución…", "Analyzing execution…")}</p> : diagnosticsQuery.isError ? <button className="btn-secondary" onClick={() => void diagnosticsQuery.refetch()}>{tr("Reintentar diagnóstico", "Retry diagnosis")}</button> : <>
          {diagnosticsQuery.data?.failures.map((failure) => <div key={failure.node_key} className="mb-2 rounded border border-line p-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><strong>{failure.node_name}</strong><span className="text-xs text-rose-400">{failure.category}</span></div>
            <p className="my-2 whitespace-pre-wrap break-words font-mono text-xs">{failure.message}</p>
            <p className="text-sm text-ink-secondary">{failure.action}</p>
            <button className="btn-secondary mt-2" onClick={() => { setSelectedNodeKey(failure.node_key); setShowOnlySelectedLogs(true); logsSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }}>{tr("Ver nodo y logs", "View node and logs")}</button>
          </div>)}
          {!diagnosticsQuery.data?.failures.length && <p className="text-sm">{diagnosticsQuery.data?.execution_message || tr("Revisa los logs de la ejecución.", "Review the execution logs.")}</p>}
          {!!diagnosticsQuery.data?.unexecuted_downstream.length && <p className="text-xs text-ink-secondary">{tr("Nodos posteriores sin completar (revisar dependencias): ", "Incomplete downstream nodes (check dependencies): ")}{diagnosticsQuery.data.unexecuted_downstream.map((node) => node.node_name).join(", ")}</p>}
          {diagnosticsQuery.data && (
            <ExecutionFailureComparison execution={exec} baseline={diagnosticsQuery.data.previous_success ?? null}
              failedNodes={diagnosticsQuery.data.failures} />
          )}
        </>}
      </section>}
      {logsPanel}

      <ExecutionGraphPanel
        workflow={workflow.data}
        nodeExecutions={orderedNodes}
        selectedNodeKey={selectedNode?.node_key ?? selectedNodeKey}
        recoveryScopeNodeKeys={recoveryScopeNodeKeys}
        currentNodeText={currentNodeText}
        onSelectNode={(nodeKey) => {
          setSelectedNodeKey(nodeKey);
          setShowOnlySelectedLogs(true);
        }}
        tr={tr}
      />

      <div className="mb-4 overflow-hidden rounded-xl border border-line bg-bg-panel">
        <div className="h-1.5 bg-bg-hover">
          <div
            className={
              "h-full rounded-r-full transition-all duration-300 " +
              (status === "failed" ? "bg-rose-400" : status === "success" ? "bg-emerald-400" : "bg-brand-400")
            }
            style={{ width: `${progress}%` }}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-ink-primary">
              {tr("Timeline live por nodo", "Live node timeline")}
            </h2>
            <p className="mt-0.5 text-xs text-ink-secondary">
              {tr("Click en un nodo para enfocar sus logs y detalle operativo.", "Click a node to focus its logs and operational detail.")}
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs text-ink-secondary">
            <Zap className="h-3.5 w-3.5 text-brand-400" />
            {orderedNodes.length} {tr("nodo(s)", "node(s)")}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(320px,0.8fr)]">
        <div className="card overflow-hidden">
          <div className="divide-y divide-line">
            {orderedNodes.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-ink-secondary">
                {tr("Sin nodos", "No nodes")}
              </div>
            ) : (
              orderedNodes.map((node, index) => (
                <NodeTimelineRow
                  key={node.id}
                  node={node}
                  executionIsActive={isLive}
                  index={index}
                  selected={selectedNode?.node_key === node.node_key}
                  logCount={logCountsByNode.get(node.node_key) ?? 0}
                  maxDurationMs={maxDurationMs}
                  onSelect={() => {
                    setSelectedNodeKey(node.node_key);
                    setShowOnlySelectedLogs(true);
                  }}
                />
              ))
            )}
          </div>
        </div>

        <aside className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <h2 className="text-sm font-semibold text-ink-primary">
              {tr("Detalle del nodo", "Node detail")}
            </h2>
            {selectedNode && <StatusBadge status={selectedNode.status} />}
          </div>
          {selectedNode ? (
            <div className="space-y-4 p-4">
              <div>
                <div className="text-base font-semibold text-ink-primary">
                  {selectedNode.node_name}
                </div>
                <div className="mt-1 font-mono text-xs text-ink-muted">
                  {selectedNode.node_key}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    {tr("Inicio", "Started")}
                  </div>
                  <div className="mt-1 text-ink-primary">{formatDate(selectedNode.started_at, language)}</div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    {tr("Fin", "Finished")}
                  </div>
                  <div className="mt-1 text-ink-primary">{formatDate(selectedNode.finished_at, language)}</div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    {tr("Duración", "Duration")}
                  </div>
                  <div className="mt-1 text-ink-primary">{shortDuration(selectedNode.started_at, selectedNode.finished_at)}</div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    {tr("Intento", "Attempt")}
                  </div>
                  <div className="mt-1 text-ink-primary">{selectedNode.attempt}</div>
                </div>
              </div>

              <div className="rounded-lg border border-line bg-bg-base/50 px-3 py-2 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-ink-secondary"><T es={"código de retorno"} en={"return code"} /></span>
                  <span className="font-mono text-ink-primary">
                    {selectedNode.return_code ?? "—"}
                  </span>
                </div>
                <div className="mt-2 flex items-center justify-between">
                  <span className="text-ink-secondary"><T es="Logs cargados" en="Loaded logs" /></span>
                  <span className="font-mono text-ink-primary">
                    {logCountsByNode.get(selectedNode.node_key) ?? 0}
                  </span>
                </div>
              </div>

              {selectedWorkflowNode?.type === "python_project" && (
                <PythonOperationMap
                  executionId={execId}
                  nodeKey={selectedNode.node_key}
                  live={LIVE_EXECUTION_STATUSES.includes(exec.status as ExecutionStatus)}
                />
              )}

              <details className="rounded-lg border border-line bg-bg-base/50 px-3 py-2" onToggle={(event) => setOutputsOpen(event.currentTarget.open)}>
                <summary className="cursor-pointer text-sm font-semibold">{tr("Salidas publicadas (XCom)", "Published outputs (XCom)")}</summary>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-semibold text-ink-primary">XCom</span>
                  <span className="font-mono text-xs text-ink-muted">
                    {selectedNodeXComs.length}
                  </span>
                </div>
                {selectedNodeXComs.length === 0 ? (
                  <div className="mt-2 text-xs text-ink-secondary">
                    {tr("Sin outputs publicados", "No published outputs")}
                  </div>
                ) : (
                  <PublishedOutputs items={selectedNodeXComs} language={language} />
                )}
              </details>

              {selectedNode.error_message && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2">
                  <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-rose-300">
                    Error
                  </div>
                  <pre className="whitespace-pre-wrap font-mono text-xs text-rose-200">
                    {selectedNode.error_message}
                  </pre>
                </div>
              )}

              <button
                type="button"
                className="btn-secondary w-full"
                onClick={() => setShowOnlySelectedLogs((value) => !value)}
              >
                <FileText className="h-4 w-4" />
                {showOnlySelectedLogs
                  ? tr("Ver todos los logs", "Show all logs")
                  : tr("Filtrar logs de este nodo", "Filter this node's logs")}
              </button>
              {selectedNode.error_message && (
                <button
                  type="button"
                  className="btn-secondary w-full"
                  onClick={async () => {
                    await navigator.clipboard.writeText(selectedNode.error_message ?? "");
                    toast.success(tr("Error copiado", "Error copied"));
                  }}
                >
                  <Copy className="h-4 w-4" />
                  {tr("Copiar error", "Copy error")}
                </button>
              )}
            </div>
          ) : (
            <div className="px-4 py-8 text-center text-sm text-ink-secondary">
              {tr("Selecciona un nodo del timeline.", "Select a node from the timeline.")}
            </div>
          )}
        </aside>
      </div>

      <Modal
        open={recoveryOpen}
        onClose={() => !recover.isPending && setRecoveryOpen(false)}
        title={tr("Recuperar desde el fallo", "Recover from failure")}
        widthClassName="max-w-3xl"
        closeOnBackdrop={!recover.isPending}
        closeOnEscape={!recover.isPending}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setRecoveryOpen(false)} disabled={recover.isPending}>
              {tr("Cancelar", "Cancel")}
            </button>
            <button
              type="button"
              className="btn-run"
              onClick={() => recover.mutate()}
              disabled={
                recover.isPending ||
                !recoveryPlanQuery.data?.can_recover ||
                (Boolean(recoveryPlanQuery.data?.unknown_safety_nodes.length) && !confirmUnknownRecovery) ||
                (recoveryMode === "current_retry" && !confirmCurrentChanges)
              }
            >
              <ShieldCheck className="h-4 w-4" />
              {recover.isPending
                ? tr("Iniciando...", "Starting...")
                : recoveryMode === "current_retry"
                  ? tr("Recuperar con correcciones", "Recover with current fixes")
                  : tr("Iniciar recuperación exacta", "Start exact recovery")}
            </button>
          </>
        }
      >
        {recoveryPlanQuery.isLoading ? (
          <div className="py-10 text-center text-sm text-ink-secondary">
            {tr("Calculando el corte exacto del grafo...", "Calculating the exact graph cut...")}
          </div>
        ) : recoveryPlanQuery.isError ? (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-300">
            {friendlyErrorMessage(recoveryPlanQuery.error, tr("No se pudo construir el plan.", "The plan could not be built."))}
          </div>
        ) : recoveryPlanQuery.data ? (
          <div className="space-y-4">
            <div className="grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                className={`rounded-lg border p-3 text-left transition ${
                  recoveryMode === "exact_retry"
                    ? "border-brand-500 bg-brand-500/10"
                    : "border-line bg-bg-base/40 hover:border-line-strong"
                }`}
                onClick={() => {
                  setRecoveryMode("exact_retry");
                  setConfirmCurrentChanges(false);
                }}
              >
                <div className="text-sm font-semibold text-ink-primary">
                  {tr("Misma versión", "Same version")}
                </div>
                <div className="mt-1 text-xs text-ink-secondary">
                  {tr("Verifica que el código no haya cambiado.", "Verifies that the code has not changed.")}
                </div>
              </button>
              <button
                type="button"
                className={`rounded-lg border p-3 text-left transition ${
                  recoveryMode === "current_retry"
                    ? "border-brand-500 bg-brand-500/10"
                    : "border-line bg-bg-base/40 hover:border-line-strong"
                }`}
                onClick={() => setRecoveryMode("current_retry")}
              >
                <div className="text-sm font-semibold text-ink-primary">
                  {tr("Aplicar correcciones actuales", "Apply current fixes")}
                </div>
                <div className="mt-1 text-xs text-ink-secondary">
                  {tr("Usa los cambios guardados desde que ocurrió el fallo.", "Uses changes saved since the failure.")}
                </div>
              </button>
            </div>

            <div className="rounded-lg border border-line bg-bg-base/60 p-3 text-sm text-ink-secondary">
              {tr(
                "Dagflow creará una ejecución hija inmutable. Reutilizará únicamente resultados exitosos de esta ejecución y ejecutará desde los nodos fallidos hacia adelante.",
                "Dagflow will create an immutable child execution. It will reuse only successful results from this execution and run from failed nodes forward.",
              )}
            </div>

            <div className="grid gap-3 md:grid-cols-3">
              {[
                {
                  title: tr("Reutiliza", "Reuses"),
                  subtitle: tr("No se vuelven a ejecutar", "Never run again"),
                  values: recoveryPlanQuery.data.reuse_nodes,
                  tone: "border-emerald-500/30 bg-emerald-500/5",
                },
                {
                  title: tr("Ejecuta", "Runs"),
                  subtitle: tr("Fallidos y descendientes pendientes", "Failed and pending descendants"),
                  values: recoveryPlanQuery.data.rerun_nodes,
                  tone: "border-brand-500/30 bg-brand-500/5",
                },
                {
                  title: tr("No toca", "Leaves untouched"),
                  subtitle: tr("Fuera del corte de recuperación", "Outside the recovery cut"),
                  values: recoveryPlanQuery.data.excluded_nodes,
                  tone: "border-line bg-bg-base/50",
                },
              ].map((group) => (
                <div key={group.title} className={`rounded-lg border p-3 ${group.tone}`}>
                  <div className="font-semibold text-ink-primary">{group.title}</div>
                  <div className="mt-0.5 text-[11px] text-ink-muted">{group.subtitle}</div>
                  <div className="mt-2 flex max-h-32 flex-wrap gap-1 overflow-y-auto">
                    {group.values.length > 0 ? group.values.map((nodeKey) => (
                      <span key={nodeKey} className="rounded bg-bg-input px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
                        {nodeKey}
                      </span>
                    )) : <span className="text-xs text-ink-muted">—</span>}
                  </div>
                </div>
              ))}
            </div>

            {Object.entries(recoveryPlanQuery.data.python_project_recovery ?? {}).length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                  {tr("Proyectos Python", "Python projects")}
                </div>
                {Object.entries(recoveryPlanQuery.data.python_project_recovery).map(([nodeKey, state]) => {
                  const protectedState = state.status === "protected";
                  const reviewState = state.status === "review_required";
                  return (
                    <div
                      key={nodeKey}
                      className={`rounded-lg border p-3 ${
                        protectedState
                          ? "border-emerald-500/30 bg-emerald-500/5"
                          : reviewState
                            ? "border-amber-500/30 bg-amber-500/5"
                            : "border-rose-500/30 bg-rose-500/5"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
                            <ShieldCheck className={`h-4 w-4 shrink-0 ${protectedState ? "text-emerald-400" : "text-amber-400"}`} />
                            <span className="break-all font-mono">{nodeKey}</span>
                          </div>
                          <div className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
                            {state.message}
                          </div>
                          <div className="mt-2 flex flex-wrap gap-1.5 text-[10px] font-semibold">
                            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-emerald-300">
                              {state.preserved_operations ?? state.confirmed_operations} {tr("conserva", "preserved")}
                            </span>
                            <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-sky-300">
                              {state.rerun_operations ?? state.pending_operations} {tr("ejecuta", "runs again")}
                            </span>
                            {(state.blocked_operations ?? 0) > 0 && (
                              <span className="rounded-full border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-rose-300">
                                {state.blocked_operations} {tr("revisar", "review")}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-2">
                          <span className="text-[11px] font-semibold text-ink-secondary">
                            {protectedState
                              ? tr("Protegido", "Protected")
                              : reviewState
                                ? tr("Revisión necesaria", "Review required")
                                : tr("Sin checkpoints", "No checkpoints")}
                          </span>
                          <button
                            type="button"
                            className="btn-secondary h-8 px-2 text-[11px]"
                            onClick={() => setExpandedPythonRecoveryNode((current) => current === nodeKey ? null : nodeKey)}
                            aria-expanded={expandedPythonRecoveryNode === nodeKey}
                          >
                            {expandedPythonRecoveryNode === nodeKey
                              ? <ChevronUp className="h-3.5 w-3.5" />
                              : <ChevronDown className="h-3.5 w-3.5" />}
                            {expandedPythonRecoveryNode === nodeKey
                              ? tr("Ocultar", "Hide")
                              : tr("Ver operaciones", "View operations")}
                          </button>
                        </div>
                      </div>
                      {expandedPythonRecoveryNode === nodeKey && (
                        <PythonOperationMap
                          executionId={execId}
                          nodeKey={nodeKey}
                          embedded
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {recoveryPlanQuery.data.blocked_reasons.length > 0 && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-rose-300">
                  <XCircle className="h-4 w-4" /> {tr("Recuperación bloqueada", "Recovery blocked")}
                </div>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-rose-200">
                  {recoveryPlanQuery.data.blocked_reasons.map((reason) => <li key={reason}>{reason}</li>)}
                </ul>
              </div>
            )}

            {recoveryPlanQuery.data.warnings.length > 0 && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-amber-300">
                  <AlertTriangle className="h-4 w-4" /> {tr("Protecciones del plan", "Plan protections")}
                </div>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-amber-200">
                  {recoveryPlanQuery.data.warnings.map((warning) => <li key={warning}>{warning}</li>)}
                </ul>
              </div>
            )}

            {recoveryPlanQuery.data.unknown_safety_nodes.length > 0 && (
              <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-ink-secondary">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={confirmUnknownRecovery}
                  onChange={(event) => setConfirmUnknownRecovery(event.target.checked)}
                />
                <span>{tr(
                  "Confirmo que revisé los nodos de código personalizado y que repetirlos es seguro para este intento.",
                  "I confirm that I reviewed custom-code nodes and that repeating them is safe for this attempt.",
                )}</span>
              </label>
            )}

            {recoveryMode === "current_retry" && (
              <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-brand-500/30 bg-brand-500/5 p-3 text-sm text-ink-secondary">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={confirmCurrentChanges}
                  onChange={(event) => setConfirmCurrentChanges(event.target.checked)}
                />
                <span>{tr(
                  "Confirmo que deseo usar el código y la configuración guardados actualmente.",
                  "I confirm that I want to use the code and configuration currently saved.",
                )}</span>
              </label>
            )}
          </div>
        ) : null}
      </Modal>

      <RecoveryPolicyModal
        open={recoveryPolicyOpen}
        policy={recoveryPolicyQuery.data ?? DEFAULT_RECOVERY_POLICY}
        loading={recoveryPolicyQuery.isLoading}
        saving={saveRecoveryPolicy.isPending}
        onClose={() => setRecoveryPolicyOpen(false)}
        onSave={(policy) => saveRecoveryPolicy.mutate(policy)}
        tr={tr}
      />
      <ConfirmDialog
        open={deleteExecutionOpen}
        title={tr("Eliminar ejecución", "Delete execution")}
        description={tr(
          `Se eliminará permanentemente la ejecución #${exec.id}, incluidos sus logs y valores publicados. Si tiene recuperaciones posteriores, Dagflow te pedirá eliminarlas primero. Esta acción no se puede deshacer.`,
          `Execution #${exec.id}, including its logs and published values, will be permanently deleted. If it has newer recovery attempts, Dagflow will ask you to delete those first. This action cannot be undone.`,
        )}
        confirmLabel={
          removeExecution.isPending
            ? tr("Eliminando...", "Deleting...")
            : tr("Eliminar ejecución", "Delete execution")
        }
        loading={removeExecution.isPending}
        onCancel={() => setDeleteExecutionOpen(false)}
        onConfirm={() => removeExecution.mutate()}
      />
    </>
  );
}
