import type { Node } from "@xyflow/react";
import type { LucideIcon } from "lucide-react";
import { APP_TIME_ZONE } from "../../../lib/workflowParameters";

import type {
  Execution,
  ExecutionDetail,
  ExecutionStatus,
  NodeExecution,
  NodeVisualStatus,
  NodeXCom,
  WorkflowDetail,
  WorkflowSensor,
} from "../../../lib/types";
import { previewCellValue } from "./previewTable";


function normalizeForStableStringify(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeForStableStringify);
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, normalizeForStableStringify(item)]),
  );
}

function stableStringify(value: unknown): string {
  return JSON.stringify(normalizeForStableStringify(value));
}

export type SensorPreviewRow = {
  executionId: number;
  runId: string;
  trigger: string;
  status: ExecutionStatus;
  sensorState: string;
  executedAt: string | null;
  finishedAt: string | null;
  result: string;
  matched: boolean | null;
  nextPokeAt: string | null;
  durationMs: number | null;
  returnCode: number | null;
};
export type CanvasExecutionStateKind =
  | "idle"
  | "running"
  | "sensor_waiting"
  | "scheduled_waiting"
  | "paused"
  | "finished"
  | "error";
export type CanvasExecutionState = {
  kind: CanvasExecutionStateKind;
  label: string;
  detail: string;
  className: string;
  frameClassName: string;
  Icon: LucideIcon;
  pulse?: boolean;
  noticeKey?: string;
  compactLabel?: string;
};
export const LIVE_EXECUTION_STATUSES = new Set<ExecutionStatus>(["pending", "queued", "running", "paused"]);
export const SENSOR_EXECUTION_NOTICE_MS = 8_000;
export const DAGFLOW_GRAPH_SIGNATURE_KEY = "_dagflow_graph_signature";
export const DAGFLOW_GRAPH_SIGNATURE_VERSION_KEY = "_dagflow_graph_signature_version";
export const DAGFLOW_GRAPH_SIGNATURE_VERSION = 1;
export const SENSOR_PREVIEW_HISTORY_LIMIT = 25;
export const SENSOR_WAITING_RETURN_CODE = 75;
export const SENSOR_DISABLED_RETURN_CODE = 76;
export const TERMINAL_EXECUTION_STATUSES = new Set<ExecutionStatus>([
  "success",
  "failed",
  "cancelled",
  "skipped",
]);

export function isTerminalExecutionStatus(status?: ExecutionStatus | null) {
  return Boolean(status && TERMINAL_EXECUTION_STATUSES.has(status));
}

type ProgressNode = Pick<NodeExecution, "status"> &
  Partial<Pick<NodeExecution, "node_key" | "loop_iteration" | "loop_total" | "loop_active">>;

export function executionNodeProgressSummary(
  nodeExecutions: readonly ProgressNode[],
  plannedNodeKeys?: readonly string[],
  executionStatus?: ExecutionStatus,
) {
  const plannedKeys = new Set(
    (plannedNodeKeys ?? []).map((nodeKey) => String(nodeKey).trim()).filter(Boolean),
  );
  const plannedRows = new Map(
    nodeExecutions
      .filter((nodeExecution) => plannedKeys.has(String(nodeExecution.node_key ?? "")))
      .map((nodeExecution) => [String(nodeExecution.node_key), nodeExecution]),
  );
  const rows = plannedKeys.size > 0 ? [...plannedRows.values()] : nodeExecutions;
  const total = plannedKeys.size > 0 ? plannedKeys.size : rows.length;
  const executionFinished = isTerminalExecutionStatus(executionStatus);
  let completed = 0;
  let progressUnits = 0;

  for (const row of rows) {
    const terminal = isTerminalExecutionStatus(row.status);
    const iteration = Number(row.loop_iteration);
    const loopTotal = Number(row.loop_total);
    const hasLoopProgress = Number.isInteger(iteration) && Number.isInteger(loopTotal) &&
      iteration >= 1 && loopTotal >= iteration;

    if (terminal && (executionFinished || !hasLoopProgress || !row.loop_active || iteration === loopTotal)) {
      completed += 1;
    }
    if (!executionFinished && hasLoopProgress) {
      // A loop body row is reset between passes. Preserve credit for completed
      // passes instead of treating that reset as lost workflow progress.
      progressUnits += row.loop_active
        ? (iteration - 1 + (terminal ? 1 : 0)) / loopTotal
        : terminal ? 1 : iteration / loopTotal;
    } else if (terminal) {
      progressUnits += 1;
    }
  }

  const rawProgressPercent = total > 0
    ? Math.max(0, Math.min(100, Math.round((progressUnits / total) * 100)))
    : executionFinished ? 100 : 0;
  return {
    completed,
    total,
    progressUnits,
    progressPercent: !executionFinished && completed < total
      ? Math.min(99, rawProgressPercent)
      : rawProgressPercent,
  };
}

export function executionNodeCompletionSummary(
  nodeExecutions: readonly ProgressNode[],
  plannedNodeKeys?: readonly string[],
) {
  const { completed, total } = executionNodeProgressSummary(nodeExecutions, plannedNodeKeys);
  return { completed, total };
}

function reservedExecutionNodeKeys(execution: Pick<ExecutionDetail, "run_config">) {
  const reserved = execution.run_config?._dagflow_reserved_node_keys;
  return Array.isArray(reserved)
    ? reserved.map((nodeKey) => String(nodeKey).trim()).filter(Boolean)
    : [];
}

/**
 * A runtime reset invalidates an execution as the current canvas summary as
 * soon as any node from its persisted plan crosses that reset boundary.
 * The execution remains available in History; it simply must not be mixed
 * with the post-reset operational state (for example "Finished · 0 / 2").
 */
export function executionInvalidatedByRuntimeReset(
  execution: Pick<ExecutionDetail, "id" | "run_config" | "node_executions">,
  resetFloorByNodeKey: Readonly<Record<string, number>>,
) {
  const plannedKeys = reservedExecutionNodeKeys(execution);
  const candidateKeys = plannedKeys.length > 0
    ? plannedKeys
    : (execution.node_executions ?? [])
        .map((nodeExecution) => String(nodeExecution.node_key ?? "").trim())
        .filter(Boolean);
  return candidateKeys.some((nodeKey) => {
    const resetFloor = Number(resetFloorByNodeKey[nodeKey]);
    return Number.isFinite(resetFloor) && resetFloor >= execution.id;
  });
}

export function concurrentExecutionMissionSummary(
  executions: readonly ExecutionDetail[],
  nowMs: number,
) {
  const uniqueExecutions = [
    ...new Map(executions.map((execution) => [execution.id, execution])).values(),
  ];
  if (uniqueExecutions.length === 0) return null;

  const activeExecutions = uniqueExecutions.filter(
    (execution) => !isTerminalExecutionStatus(execution.status),
  );
  const status: ExecutionStatus = activeExecutions.length > 0
    ? activeExecutions.some((execution) => execution.status === "running")
      ? "running"
      : activeExecutions.every((execution) => execution.status === "paused")
        ? "paused"
        : activeExecutions.some((execution) => execution.status === "queued")
          ? "queued"
          : "pending"
    : uniqueExecutions.reduce((latest, execution) =>
        execution.id > latest.id ? execution : latest,
      ).status;
  const nodeSummary = uniqueExecutions.reduce(
    (summary, execution) => {
      const current = executionNodeProgressSummary(
        execution.node_executions ?? [],
        reservedExecutionNodeKeys(execution),
        execution.status,
      );
      return {
        completed: summary.completed + current.completed,
        total: summary.total + current.total,
        progressUnits: summary.progressUnits + current.progressUnits,
      };
    },
    { completed: 0, total: 0, progressUnits: 0 },
  );
  const startedAtMs = uniqueExecutions
    .map((execution) => timestampMs(execution.started_at) ?? timestampMs(execution.created_at))
    .filter((value): value is number => value !== null);
  const finishedAtMs = uniqueExecutions
    .map((execution) => timestampMs(execution.finished_at))
    .filter((value): value is number => value !== null);
  const start = startedAtMs.length > 0 ? Math.min(...startedAtMs) : null;
  const finish = activeExecutions.length > 0
    ? nowMs
    : finishedAtMs.length > 0
      ? Math.max(...finishedAtMs)
      : null;

  const rawProgressPercent = nodeSummary.total > 0
    ? Math.max(0, Math.min(100, Math.round((nodeSummary.progressUnits / nodeSummary.total) * 100)))
    : isTerminalExecutionStatus(status) ? 100 : 0;
  return {
    status,
    durationMs: start !== null && finish !== null && finish >= start ? finish - start : null,
    completed: nodeSummary.completed,
    total: nodeSummary.total,
    progressPercent: !isTerminalExecutionStatus(status) && nodeSummary.completed < nodeSummary.total
      ? Math.min(99, rawProgressPercent)
      : rawProgressPercent,
    executionId: Math.max(...uniqueExecutions.map((execution) => execution.id)),
  };
}

export function reconcileAuthoritativeTerminalExecution(
  current: ExecutionDetail | null,
  authoritative: ExecutionDetail,
): ExecutionDetail {
  if (!isTerminalExecutionStatus(authoritative.status)) {
    return current?.id === authoritative.id ? current : authoritative;
  }
  if (!current || current.id !== authoritative.id) return authoritative;

  // Once the aggregate is terminal, the persisted detail is the single source
  // of truth. Replacing (rather than merging) the node plan prevents a missed
  // or stale SSE `running` snapshot from keeping a canvas clock alive until the
  // editor is remounted.
  return {
    ...current,
    ...authoritative,
    node_executions: authoritative.node_executions,
  };
}

export function durationMs(
  startedAt?: string | null,
  finishedAt?: string | null,
  options: { live?: boolean; nowMs?: number } = {},
) {
  if (!startedAt) return null;
  const start = timestampMs(startedAt);
  const finish = finishedAt
    ? timestampMs(finishedAt)
    : options.live
      ? options.nowMs ?? Date.now()
      : null;
  if (start === null || finish === null || finish < start) return null;
  return finish - start;
}

export function resolvedLiveNodeDurationMs({
  backendLiveDurationMs,
  nowMs,
  previousDurationMs,
  runtimeDurationMs: _runtimeDurationMs,
  startedAtMs,
}: {
  backendLiveDurationMs?: number | null;
  nowMs: number;
  previousDurationMs?: number | null;
  runtimeDurationMs?: number | null;
  startedAtMs: number;
}) {
  // runtimeDurationMs is the last terminal ETL duration. It may remain
  // populated while a new run is starting and must never seed a live clock.
  return Math.max(
    previousDurationMs ?? 0,
    finiteDurationMs(backendLiveDurationMs) ?? 0,
    Math.max(0, nowMs - startedAtMs),
  );
}

export function timestampMs(value?: string | null): number | null {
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

export function isSensorTriggeredExecution(execution?: Pick<Execution, "trigger"> | null) {
  return String(execution?.trigger ?? "").trim().toLowerCase().startsWith("sensor");
}

export function executionActivityTimestamp(execution?: Pick<Execution, "created_at" | "started_at" | "finished_at"> | null) {
  return timestampMs(execution?.finished_at) ?? timestampMs(execution?.started_at) ?? timestampMs(execution?.created_at);
}

export function isRecentExecutionActivity(
  execution: Pick<Execution, "created_at" | "started_at" | "finished_at"> | undefined | null,
  nowMs: number,
  windowMs: number,
) {
  const marker = executionActivityTimestamp(execution);
  return marker !== null && nowMs >= marker && nowMs - marker <= windowMs;
}

export function sensorPreviewDate(value?: string | null) {
  if (!value) return "sin dato";
  const parsed = timestampMs(value);
  if (parsed === null) return value;
  return new Date(parsed).toLocaleString("es-CO", {
    timeZone: APP_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function sensorPreviewDuration(ms: number | null) {
  if (ms === null) return "sin dato";
  if (ms < 1000) return `${ms} ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return `${minutes}m ${rest}s`;
}

export function sensorPreviewRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function sensorPreviewXcomMap(xcoms: NodeXCom[]) {
  return new Map(xcoms.map((item) => [item.key, item.value] as const));
}

export function sensorPreviewBoolean(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["true", "1", "yes", "si", "sí"].includes(normalized)) return true;
    if (["false", "0", "no"].includes(normalized)) return false;
  }
  return null;
}

export function sensorPreviewString(value: unknown): string {
  return previewCellValue(value).trim();
}

export function sensorStateFromExecution(nodeExecution: NodeExecution, xcoms: Map<string, unknown>, result: Record<string, unknown> | null) {
  const explicitState = sensorPreviewString(result?.sensor_state ?? xcoms.get("sensor_state"));
  if (nodeExecution.return_code === SENSOR_WAITING_RETURN_CODE && (!explicitState || explicitState === "waiting")) {
    const nextPokeAt = sensorPreviewString(result?.next_poke_at ?? xcoms.get("next_poke_at"));
    return nextPokeAt ? "waiting" : "condition_not_met";
  }
  if (explicitState) return explicitState;
  if (nodeExecution.return_code === SENSOR_DISABLED_RETURN_CODE) return "disabled";
  return nodeExecution.status;
}

export function sensorPreviewResultText(
  nodeExecution: NodeExecution,
  xcoms: Map<string, unknown>,
  result: Record<string, unknown> | null,
) {
  const observed = sensorPreviewString(result?.observed ?? xcoms.get("observed"));
  if (observed) return observed;
  const error = sensorPreviewString(result?.error ?? nodeExecution.error_message);
  if (error) return error;
  const state = sensorStateFromExecution(nodeExecution, xcoms, result);
  return state ? `estado: ${state}` : "sin resultado";
}

export function buildSensorPreviewRow(
  execution: ExecutionDetail,
  nodeExecution: NodeExecution,
  xcoms: NodeXCom[],
): SensorPreviewRow {
  const xcomMap = sensorPreviewXcomMap(xcoms);
  const result = sensorPreviewRecord(xcomMap.get("sensor_result"));
  const matched = sensorPreviewBoolean(result?.matched ?? xcomMap.get("matched"));
  const startedAt = nodeExecution.started_at ?? execution.started_at ?? execution.created_at ?? null;
  const finishedAt = nodeExecution.finished_at ?? execution.finished_at ?? null;
  return {
    executionId: execution.id,
    runId: execution.run_id ?? "",
    trigger: execution.trigger,
    status: nodeExecution.status,
    sensorState: sensorStateFromExecution(nodeExecution, xcomMap, result),
    executedAt: startedAt,
    finishedAt,
    result: sensorPreviewResultText(nodeExecution, xcomMap, result),
    matched,
    nextPokeAt: sensorPreviewString(result?.next_poke_at ?? xcomMap.get("next_poke_at")) || null,
    durationMs: nodeExecution.elapsed_ms ?? durationMs(startedAt, finishedAt),
    returnCode: nodeExecution.return_code,
  };
}

export function sensorPreviewStatusClass(row: SensorPreviewRow) {
  if (row.status === "failed" || row.status === "cancelled" || row.sensorState === "error") {
    return "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/10 dark:text-rose-200";
  }
  if (row.sensorState === "condition_met" || row.matched === true) {
    return "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/10 dark:text-emerald-200";
  }
  if (["waiting", "pending", "disabled", "timeout"].includes(row.sensorState) || row.status === "skipped") {
    return "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-500/35 dark:bg-amber-500/10 dark:text-amber-200";
  }
  return "border-line bg-bg-hover text-ink-secondary";
}

export function sensorPreviewConditionLabel(value: boolean | null) {
  if (value === true) return "Cumplida";
  if (value === false) return "No cumplida";
  return "Sin dato";
}

export type FlowNodeStopwatch = {
  startedAtMs: number;
  startedAtIso: string;
  lastDurationMs: number;
};

export function finiteDurationMs(value?: number | null) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
}

export function flowNodeStopwatchKey(executionId: number | string | null | undefined, nodeId: string) {
  return `${executionId ?? "runtime"}:${nodeId}`;
}

export function upsertNodeExecution(
  nodes: NodeExecution[],
  nextNode: NodeExecution,
): NodeExecution[] {
  const index = nodes.findIndex((node) => {
    if (node.id === nextNode.id) return true;
    const sameExecution =
      node.execution_id !== undefined &&
      nextNode.execution_id !== undefined &&
      node.execution_id === nextNode.execution_id;
    return sameExecution && node.node_key === nextNode.node_key;
  });
  if (index < 0) return [...nodes, nextNode];
  const next = [...nodes];
  next[index] = mergeNodeExecution(next[index], nextNode);
  return next;
}

export function nodeExecutionPhase(status: ExecutionStatus | undefined) {
  if (status === "success" || status === "failed" || status === "cancelled" || status === "skipped") {
    return 3;
  }
  if (status === "running") return 2;
  if (status === "queued" || status === "paused") return 1.5;
  if (status === "pending") return 1;
  return 0;
}

export function nodeExecutionEventTime(node: NodeExecution): number | null {
  return (
    timestampMs(node.state_changed_at) ??
    timestampMs(node.updated_at) ??
    timestampMs(node.event_timestamp) ??
    timestampMs(node.finished_at) ??
    timestampMs(node.started_at) ??
    timestampMs(node.queued_at)
  );
}

export function nodeRunIdentity(node: NodeExecution): string {
  return String(node.node_run_id ?? node.id);
}

export function sameLogicalNodeExecution(current: NodeExecution, incoming: NodeExecution): boolean {
  if (current.node_key !== incoming.node_key) return false;
  if (current.execution_id !== undefined && incoming.execution_id !== undefined) {
    return current.execution_id === incoming.execution_id;
  }
  return nodeRunIdentity(current) === nodeRunIdentity(incoming);
}

export function nodeExecutionSequence(node: NodeExecution): number | null {
  return typeof node.event_sequence === "number" && Number.isFinite(node.event_sequence)
    ? node.event_sequence
    : null;
}

export function nodeExecutionStateVersion(node: NodeExecution): number | null {
  return typeof node.state_version === "number" && Number.isFinite(node.state_version)
    ? node.state_version
    : null;
}

export function isOptimisticNodeExecution(node: NodeExecution): boolean {
  const rowId = Number(node.id);
  const runId = Number(node.node_run_id);
  return (Number.isFinite(rowId) && rowId < 0) || (Number.isFinite(runId) && runId < 0);
}

function authoritativeNodeExecution(
  optimistic: NodeExecution,
  authoritative: NodeExecution,
): NodeExecution {
  return {
    ...optimistic,
    ...authoritative,
    started_at: authoritative.started_at ?? null,
    finished_at: authoritative.finished_at ?? null,
    progress_percent: normalizedNodeProgress(
      authoritative.status,
      authoritative.progress_percent,
    ),
  };
}

export function preferNewestNodeExecution(current: NodeExecution | undefined, incoming: NodeExecution): NodeExecution {
  if (!current) return incoming;
  if (
    current.execution_id === incoming.execution_id &&
    nodeRunIdentity(current) === nodeRunIdentity(incoming) &&
    current.status === incoming.status &&
    current.progress_percent === incoming.progress_percent &&
    current.state_version === incoming.state_version &&
    current.event_sequence === incoming.event_sequence &&
    current.loop_iteration === incoming.loop_iteration &&
    current.loop_total === incoming.loop_total &&
    current.loop_label === incoming.loop_label &&
    current.loop_active === incoming.loop_active &&
    current.quality_progress?.completed === incoming.quality_progress?.completed &&
    current.quality_progress?.total === incoming.quality_progress?.total &&
    current.quality_progress?.table_index === incoming.quality_progress?.table_index &&
    current.quality_progress?.checks_completed === incoming.quality_progress?.checks_completed &&
    current.quality_progress?.period_index === incoming.quality_progress?.period_index &&
    (current.state_changed_at ?? current.updated_at ?? current.event_timestamp ?? current.finished_at) ===
      (incoming.state_changed_at ?? incoming.updated_at ?? incoming.event_timestamp ?? incoming.finished_at)
  ) {
    return current;
  }
  const currentExecutionId = Number(current.execution_id ?? 0);
  const incomingExecutionId = Number(incoming.execution_id ?? 0);
  if (Number.isFinite(currentExecutionId) && Number.isFinite(incomingExecutionId)) {
    if (incomingExecutionId > currentExecutionId) return incoming;
    if (incomingExecutionId < currentExecutionId) return current;
  }
  if (sameLogicalNodeExecution(current, incoming)) {
    const currentIsOptimistic = isOptimisticNodeExecution(current);
    const incomingIsOptimistic = isOptimisticNodeExecution(incoming);
    // Client placeholders are deliberately timestamped at receipt time. A
    // fast backend can persist `running` just before the HTTP response reaches
    // the browser, so timestamp ordering alone would incorrectly keep the
    // synthetic pending row until the terminal event. Persisted state is the
    // source of truth and must always replace its optimistic placeholder.
    if (currentIsOptimistic && !incomingIsOptimistic) {
      return authoritativeNodeExecution(current, incoming);
    }
    if (!currentIsOptimistic && incomingIsOptimistic) return current;
  }
  if (sameLogicalNodeExecution(current, incoming)) {
    const currentVersion = nodeExecutionStateVersion(current);
    const incomingVersion = nodeExecutionStateVersion(incoming);
    if (currentVersion !== null && incomingVersion !== null) {
      if (incomingVersion > currentVersion) return mergeNodeExecution(current, incoming);
      if (incomingVersion < currentVersion) return current;
    }
  }
  const currentTime = nodeExecutionEventTime(current) ?? 0;
  const incomingTime = nodeExecutionEventTime(incoming) ?? 0;
  if (incomingTime > currentTime) return incoming;
  if (incomingTime < currentTime) return current;
  return mergeNodeExecution(current, incoming);
}

export function preferNewestTerminalNodeExecution(current: NodeExecution | undefined, incoming: NodeExecution): NodeExecution {
  return preferNewestNodeExecution(current, incoming);
}

export function normalizedNodeProgress(status: ExecutionStatus | undefined, progress?: number | null): number {
  if (status === "success" || status === "skipped") return 100;
  if (typeof progress !== "number" || !Number.isFinite(progress)) return 0;
  return Math.max(0, Math.min(100, Math.round(progress)));
}

export function sensorVisualStatusFromSummary(
  sensor: WorkflowSensor | undefined,
  config: Record<string, unknown> | undefined,
): NodeVisualStatus | undefined {
  if (config?.enabled === false || sensor?.enabled === false || sensor?.status === "paused") {
    return "paused";
  }
  if (sensor?.status === "checking") return "checking";
  if (sensor?.status === "waiting") return "waiting";
  if (sensor?.status === "error") return "failed";
  return undefined;
}

export function mergeNodeExecution(current: NodeExecution, incoming: NodeExecution): NodeExecution {
  const sameLogicalNode = sameLogicalNodeExecution(current, incoming);
  if (sameLogicalNode) {
    const currentIsOptimistic = isOptimisticNodeExecution(current);
    const incomingIsOptimistic = isOptimisticNodeExecution(incoming);
    if (currentIsOptimistic && !incomingIsOptimistic) {
      return authoritativeNodeExecution(current, incoming);
    }
    if (!currentIsOptimistic && incomingIsOptimistic) return current;
  }
  const currentVersion = nodeExecutionStateVersion(current);
  const incomingVersion = nodeExecutionStateVersion(incoming);
  if (sameLogicalNode && currentVersion !== null && incomingVersion !== null) {
    if (incomingVersion < currentVersion) return current;
    if (incomingVersion > currentVersion) {
      return {
        ...current,
        ...incoming,
        started_at: incoming.started_at ?? current.started_at,
        finished_at: incoming.finished_at ?? current.finished_at,
        progress_percent: normalizedNodeProgress(incoming.status, incoming.progress_percent),
      };
    }
  }
  const currentPhase = nodeExecutionPhase(current.status);
  const incomingPhase = nodeExecutionPhase(incoming.status);
  const currentEventTime = nodeExecutionEventTime(current);
  const incomingEventTime = nodeExecutionEventTime(incoming);
  const currentSequence = nodeExecutionSequence(current);
  const incomingSequence = nodeExecutionSequence(incoming);
  const incomingSequenceOlder =
    sameLogicalNode &&
    currentSequence !== null &&
    incomingSequence !== null &&
    incomingSequence < currentSequence;
  const incomingSequenceNewer =
    sameLogicalNode &&
    currentSequence !== null &&
    incomingSequence !== null &&
    incomingSequence > currentSequence;
  const incomingIsOlder =
    sameLogicalNode &&
    currentEventTime !== null &&
    incomingEventTime !== null &&
    incomingEventTime < currentEventTime;
  const currentTerminal = isTerminalExecutionStatus(current.status);
  const incomingTerminal = isTerminalExecutionStatus(incoming.status);
  if (sameLogicalNode && currentTerminal && !incomingTerminal) {
    return {
      ...current,
      progress_percent: normalizedNodeProgress(current.status, current.progress_percent),
    };
  }
  if ((incomingSequenceOlder || incomingIsOlder) && incomingPhase <= currentPhase) {
    const progress = Math.max(
      normalizedNodeProgress(current.status, current.progress_percent),
      normalizedNodeProgress(incoming.status, incoming.progress_percent),
    );
    return {
      ...current,
      progress_percent: normalizedNodeProgress(current.status, progress),
    };
  }
  const incomingIsNewerPhase = incomingPhase > currentPhase;
  const samePhase = incomingPhase === currentPhase;
  const preferred =
    incomingSequenceNewer ||
    incomingIsNewerPhase ||
    (samePhase && (!currentTerminal || incomingTerminal) && !incomingSequenceOlder && !incomingIsOlder)
      ? incoming
      : current;
  const fallback = preferred === incoming ? current : incoming;
  const progress =
    preferred.status === "failed" || preferred.status === "cancelled"
      ? normalizedNodeProgress(preferred.status, preferred.progress_percent)
      : normalizedNodeProgress(
          preferred.status,
          Math.max(
            normalizedNodeProgress(current.status, current.progress_percent),
            normalizedNodeProgress(incoming.status, incoming.progress_percent),
          ),
        );

  return {
    ...fallback,
    ...preferred,
    started_at: preferred.started_at ?? fallback.started_at,
    finished_at: preferred.finished_at ?? fallback.finished_at,
    error_message: preferred.error_message ?? fallback.error_message,
    return_code: preferred.return_code ?? fallback.return_code,
    progress_percent: progress,
    cache_reused: preferred.cache_reused ?? fallback.cache_reused,
    event_sequence: Math.max(current.event_sequence ?? 0, incoming.event_sequence ?? 0) || undefined,
    event_timestamp: preferred.event_timestamp ?? fallback.event_timestamp,
    updated_at: preferred.updated_at ?? fallback.updated_at,
    sensor_state: preferred.sensor_state ?? fallback.sensor_state,
    loop_iteration: preferred.loop_iteration ?? fallback.loop_iteration,
    loop_total: preferred.loop_total ?? fallback.loop_total,
    loop_label: preferred.loop_label ?? fallback.loop_label,
    loop_active: preferred.loop_active ?? fallback.loop_active,
    quality_progress: preferred.quality_progress ?? fallback.quality_progress,
    visual_status: preferred.visual_status ?? fallback.visual_status,
    state_version: Math.max(current.state_version ?? 0, incoming.state_version ?? 0),
    state_changed_at: preferred.state_changed_at ?? fallback.state_changed_at,
  };
}

export function mergeNodeExecutions(
  previous: NodeExecution[] = [],
  next: NodeExecution[] = [],
): NodeExecution[] {
  return next.reduce((merged, node) => upsertNodeExecution(merged, node), previous);
}

export function createStreamedExecutionDetail(
  executionId: number,
  workflowId: number,
  patch: Partial<
    Pick<
      ExecutionDetail,
      | "status"
      | "state_version"
      | "state_changed_at"
      | "started_at"
      | "finished_at"
      | "error_message"
    >
  > = {},
): ExecutionDetail {
  const now = new Date().toISOString();
  return {
    id: executionId,
    workflow_id: workflowId,
    schedule_id: null,
    status: patch.status ?? "running",
    state_version: patch.state_version ?? 0,
    state_changed_at: patch.state_changed_at ?? now,
    trigger: "manual",
    run_id: null,
    logical_date: null,
    run_config: {},
    started_at: patch.started_at ?? now,
    finished_at: patch.finished_at ?? null,
    error_message: patch.error_message ?? null,
    created_at: now,
    node_executions: [],
  };
}

export function liveNodeDebugEnabled() {
  if (typeof window === "undefined") return false;
  try {
    const params = new URLSearchParams(window.location.search);
    return params.has("dagflow_live_debug") || window.localStorage.getItem("dagflow_live_debug") === "1";
  } catch {
    return false;
  }
}

export function debugLiveNodeEvent(source: "sse" | "poll", node: NodeExecution) {
  if (!liveNodeDebugEnabled()) return;
  const payload = {
    source,
    flow_run_id: node.execution_id,
    node_id: node.node_key,
    node_run_id: node.node_run_id ?? node.id,
    status: node.status,
    visual_status: node.visual_status,
    progress_percent: node.progress_percent,
    event_sequence: node.event_sequence,
    timestamp: node.updated_at ?? node.event_timestamp ?? node.finished_at ?? node.started_at ?? node.queued_at,
    error_message: node.error_message,
  };
  try {
    const windowWithDebug = window as typeof window & { __dagflowLiveNodeEvents?: unknown[] };
    const events = Array.isArray(windowWithDebug.__dagflowLiveNodeEvents)
      ? windowWithDebug.__dagflowLiveNodeEvents
      : [];
    events.push(payload);
    windowWithDebug.__dagflowLiveNodeEvents = events.slice(-200);

    const stored = JSON.parse(window.localStorage.getItem("dagflow_live_node_events") ?? "[]");
    const storedEvents = Array.isArray(stored) ? stored : [];
    storedEvents.push(payload);
    window.localStorage.setItem("dagflow_live_node_events", JSON.stringify(storedEvents.slice(-200)));
  } catch {
    // Debug-only persistence should never affect canvas rendering.
  }
  console.debug("[dagflow:live-node] " + JSON.stringify(payload));
}

export function executionActivityMs(execution: Pick<Execution, "finished_at" | "started_at" | "created_at">): number | null {
  return (
    timestampMs(execution.finished_at) ??
    timestampMs(execution.started_at) ??
    timestampMs(execution.created_at)
  );
}

export function stableGraphSignatureValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => stableGraphSignatureValue(item));
  if (value && typeof value === "object") {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((acc, key) => {
        const item = (value as Record<string, unknown>)[key];
        if (item !== undefined) acc[key] = stableGraphSignatureValue(item);
        return acc;
      }, {});
  }
  return value;
}

export function stableGraphHash(raw: string): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const bytes = new globalThis.TextEncoder().encode(raw);
  bytes.forEach((byte) => {
    hash ^= BigInt(byte);
    hash = (hash * prime) & 0xffffffffffffffffn;
  });
  return `fnv1a64:${hash.toString(16).padStart(16, "0")}`;
}

export function normalizedNumber(value: unknown, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

export function currentWorkflowGraphSignature(workflow: Pick<WorkflowDetail, "nodes" | "edges">): string {
  const payload = {
    version: DAGFLOW_GRAPH_SIGNATURE_VERSION,
    nodes: workflow.nodes
      .map((node) => ({
        node_key: String(node.node_key || ""),
        type: String(node.type || ""),
        config: stableGraphSignatureValue(node.config ?? {}),
        max_retries: normalizedNumber(node.max_retries, 0),
        retry_delay_seconds: normalizedNumber(node.retry_delay_seconds, 0),
        retry_backoff_multiplier: normalizedNumber(node.retry_backoff_multiplier, 1),
        retry_max_delay_seconds: normalizedNumber(node.retry_max_delay_seconds, 0),
        retry_jitter_seconds: normalizedNumber(node.retry_jitter_seconds, 0),
        pool_id: node.pool_id ?? null,
        pool_slots: normalizedNumber(node.pool_slots, 1),
        queue_id: node.queue_id ?? null,
        timeout_seconds: normalizedNumber(node.timeout_seconds, 0),
        sla_seconds: normalizedNumber(node.sla_seconds, 0),
        deadline_seconds: normalizedNumber(node.deadline_seconds, 0),
      }))
      .sort((left, right) => left.node_key.localeCompare(right.node_key)),
    edges: workflow.edges
      .map((edge) => ({
        source_node_key: String(edge.source_node_key || ""),
        target_node_key: String(edge.target_node_key || ""),
        condition: String(edge.condition || "on_success"),
        label: edge.label ?? null,
      }))
      .sort((left, right) => {
        const source = left.source_node_key.localeCompare(right.source_node_key);
        if (source !== 0) return source;
        const target = left.target_node_key.localeCompare(right.target_node_key);
        if (target !== 0) return target;
        const condition = left.condition.localeCompare(right.condition);
        if (condition !== 0) return condition;
        return String(left.label || "").localeCompare(String(right.label || ""));
      }),
  };
  return stableGraphHash(stableStringify(payload));
}

export function executionGraphSignature(execution: Execution): string | null {
  const version = execution.run_config?.[DAGFLOW_GRAPH_SIGNATURE_VERSION_KEY];
  const signature = execution.run_config?.[DAGFLOW_GRAPH_SIGNATURE_KEY];
  if (version !== DAGFLOW_GRAPH_SIGNATURE_VERSION) return null;
  return typeof signature === "string" && signature.trim() ? signature : null;
}

export function executionMatchesCurrentWorkflowGraph(
  workflow: Pick<WorkflowDetail, "updated_at" | "nodes" | "edges">,
  execution: Execution,
) {
  if (LIVE_EXECUTION_STATUSES.has(execution.status)) return true;
  const executionSignature = executionGraphSignature(execution);
  if (executionSignature) return executionSignature === currentWorkflowGraphSignature(workflow);
  const workflowUpdatedAt = timestampMs(workflow.updated_at);
  const executionAt = executionActivityMs(execution);
  if (workflowUpdatedAt === null || executionAt === null) return true;
  return workflowUpdatedAt <= executionAt + 1000;
}

export function createOptimisticQueuedNodeExecution(
  executionId: number,
  node: Node,
  index: number,
): NodeExecution {
  const data = node.data as { label?: string };
  const queuedAt = new Date().toISOString();
  const optimisticId = -Math.abs(executionId * 100_000 + index + 1);
  return {
    id: optimisticId,
    execution_id: executionId,
    node_run_id: optimisticId,
    event_sequence: 0,
    event_timestamp: queuedAt,
    node_key: node.id,
    node_name: data.label || node.id,
    status: "pending",
    visual_status: "pending",
    sensor_state: null,
    queued_at: queuedAt,
    started_at: null,
    finished_at: null,
    elapsed_ms: null,
    live_elapsed_ms: null,
    return_code: null,
    error_message: null,
    attempt: 0,
    progress_percent: 0,
    sla_seconds: 0,
    deadline_seconds: 0,
    sla_missed: false,
    deadline_missed: false,
    cache_reused: false,
  };
}

export function nodeExecutionProgress(
  status?: NodeVisualStatus | string,
  nodeExecution?: Pick<NodeExecution, "started_at" | "finished_at" | "progress_percent" | "return_code"> | null,
) {
  if (!status) return null;
  const explicit =
    typeof nodeExecution?.progress_percent === "number" && Number.isFinite(nodeExecution.progress_percent)
      ? Math.max(0, Math.min(100, Math.round(nodeExecution.progress_percent)))
      : null;
  if (status === "success") return 100;
  if (status === "skipped") {
    return nodeExecution?.started_at && nodeExecution.return_code !== SENSOR_DISABLED_RETURN_CODE ? 100 : 0;
  }
  if (status === "failed" || status === "cancelled") return explicit !== null ? Math.min(explicit, 99) : 0;
  if (status === "queued" || status === "paused") return 0;
  if (status === "waiting" || status === "checking") return explicit;
  if (status === "condition_met") return 100;
  if (status === "running") return explicit;
  if (explicit !== null && explicit > 0) return explicit;
  return 0;
}
