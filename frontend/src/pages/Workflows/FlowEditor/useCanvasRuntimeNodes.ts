import { useMemo, useRef } from "react";
import type { Node } from "@xyflow/react";

import type {
  ExecutionStatus,
  EtlNodeRuntimeState,
  NodeExecution,
  NodeVisualStatus,
  WorkflowSensor,
} from "../../../lib/types";
import type { EtlNodeSchema } from "./etlSchema";
import type { GraphIssue } from "./graphValidation";
import { CONFIGURATION_ISSUE_CODES, NODE_VISUAL_ISSUE_IGNORE_CODES } from "./graphIssueCategories";
import { isEtlNodeType } from "./nodeContracts";
import {
  clearCanvasNodeRuntimeData,
  etlRuntimeHasReadyOutput,
  isDatasetProducerNodeType,
} from "./flowRuntimeState";
import {
  isOptimisticNodeExecution,
  nodeExecutionProgress,
  sensorVisualStatusFromSummary,
} from "./executionState";
import type { SfNodeData } from "./flowEditorTypes";
import { canvasNodeReuseData } from "../../../lib/nodeReuse";

interface FlowNodeTimingInput {
  nodeId: string;
  nodeIsRunning: boolean;
  startedAt?: string | null;
  finishedAt?: string | null;
  elapsedMs?: number | null;
  liveElapsedMs?: number | null;
  runtimeDurationMs?: number | null;
  executionId?: number | null;
  nowMs: number;
}

type ResolveFlowNodeTiming = (input: FlowNodeTimingInput) => {
  durationMs: number | null;
  startedAt: string | null;
  finishedAt: string | null;
};

interface UseCanvasRuntimeNodesParams {
  nodes: Node[];
  superNodeNodes: Node[];
  graphIssues: GraphIssue[];
  flowExecutionNodeByKey: Map<string, NodeExecution>;
  activeReuseExecutionIds: ReadonlySet<number>;
  etlRuntimeStateByNode: Map<string, EtlNodeRuntimeState>;
  runtimeResetFloorByNodeKey: Record<string, number>;
  localRuntimeResetNodeKeys: Set<string>;
  localRunPreparingNodeKeys: Set<string>;
  currentExecutionPendingNodeKeys: Set<string>;
  etlSchemaByNodeId: Map<string, EtlNodeSchema | undefined>;
  workflowSensorByNode: Map<string, WorkflowSensor>;
  sensorToggleErrors: Record<string, string>;
  sensorToggleLoadingKeys: Set<string>;
  suppressHistoricalRuntimeErrors: boolean;
  runtimeStateHydrating: boolean;
  executionClockTick: number;
  resolveFlowNodeTiming: ResolveFlowNodeTiming;
  toggleSensorEnabled: (nodeKey: string, enabled: boolean) => void;
}

function runtimeHasConfirmedError(runtime?: EtlNodeRuntimeState) {
  if (!runtime || etlRuntimeHasReadyOutput(runtime)) return false;
  return (
    Boolean(runtime.error_message) &&
    (runtime.status === "failed" || runtime.runtime_state === "error")
  );
}

function runtimeErrorMessage(runtime?: EtlNodeRuntimeState) {
  return runtimeHasConfirmedError(runtime) ? runtime?.error_message ?? null : null;
}

function mapRuntimeExecutionStatus(runtime?: EtlNodeRuntimeState): SfNodeData["execution_status"] {
  if (!runtime || runtime.status === "idle" || runtime.status === "pending") return "idle";
  if (runtime.status === "running" || runtime.runtime_state === "running") return "running";
  if (etlRuntimeHasReadyOutput(runtime)) return "success";
  if (runtime.status === "success") return "idle";
  return runtimeHasConfirmedError(runtime) ? "error" : "idle";
}

function shallowEqualRecord(
  previous: Record<string, unknown>,
  next: Record<string, unknown>,
  ignoredKey?: string,
) {
  const previousKeys = Object.keys(previous).filter((key) => key !== ignoredKey);
  const nextKeys = Object.keys(next).filter((key) => key !== ignoredKey);
  if (previousKeys.length !== nextKeys.length) return false;
  return previousKeys.every(
    (key) => Object.prototype.hasOwnProperty.call(next, key) && Object.is(previous[key], next[key]),
  );
}

/** Preserve ReactFlow node identity when its projected state did not change. */
export function reuseUnchangedCanvasNodes(
  previousById: Map<string, Node>,
  nextNodes: Node[],
) {
  return nextNodes.map((next) => {
    const previous = previousById.get(next.id);
    if (!previous) return next;
    if (
      !shallowEqualRecord(
        previous as unknown as Record<string, unknown>,
        next as unknown as Record<string, unknown>,
        "data",
      )
    ) {
      return next;
    }
    return shallowEqualRecord(
      previous.data as Record<string, unknown>,
      next.data as Record<string, unknown>,
    )
      ? previous
      : next;
  });
}

export function useCanvasRuntimeNodes({
  nodes,
  superNodeNodes,
  graphIssues,
  flowExecutionNodeByKey,
  activeReuseExecutionIds,
  etlRuntimeStateByNode,
  runtimeResetFloorByNodeKey,
  localRuntimeResetNodeKeys,
  localRunPreparingNodeKeys,
  currentExecutionPendingNodeKeys,
  etlSchemaByNodeId,
  workflowSensorByNode,
  sensorToggleErrors,
  sensorToggleLoadingKeys,
  suppressHistoricalRuntimeErrors,
  runtimeStateHydrating,
  executionClockTick,
  resolveFlowNodeTiming,
  toggleSensorEnabled,
}: UseCanvasRuntimeNodesParams) {
  const previousNodesByIdRef = useRef<Map<string, Node>>(new Map());
  const previousSuperNodesByIdRef = useRef<Map<string, Node>>(new Map());
  const nodesWithValidation = useMemo(() => {
    const statusByNode = new Map<
      string,
      { status: "valid" | "warning" | "error"; message?: string }
    >();
    for (const issue of graphIssues) {
      if (!issue.node_key) continue;
      if (NODE_VISUAL_ISSUE_IGNORE_CODES.has(issue.code)) continue;
      const previous = statusByNode.get(issue.node_key);
      const isConfigurationIssue = CONFIGURATION_ISSUE_CODES.has(issue.code);
      const status =
        issue.severity === "error" && !isConfigurationIssue ? "error" : "warning";
      if (previous?.status === "error") continue;
      statusByNode.set(issue.node_key, {
        status: previous?.status === "warning" && status === "warning" ? "warning" : status,
        message: previous?.message ?? issue.message,
      });
    }
    const projectedNodes = nodes.map((node) => {
      const nodeData = node.data as SfNodeData;
      const isEtl = isEtlNodeType(nodeData.type);
      const isDatasetNode = isDatasetProducerNodeType(nodeData.type);
      const validation = statusByNode.get(node.id) ?? { status: "valid" as const };
      const optimisticRuntimeReset = localRuntimeResetNodeKeys.has(node.id);
      const optimisticLaunchPreparing = localRunPreparingNodeKeys.has(node.id);
      // During the bounded HTTP→SSE handoff, the explicit preparation
      // frontier owns the visual state. Never leak a previous run's success,
      // error, duration or progress through that short interval.
      const rawNodeExecution = optimisticRuntimeReset || optimisticLaunchPreparing
        ? undefined
        : flowExecutionNodeByKey.get(node.id);
      const rawRuntime = optimisticRuntimeReset || optimisticLaunchPreparing
        ? undefined
        : etlRuntimeStateByNode.get(node.id);
      const runtimeHydrating =
        runtimeStateHydrating &&
        !optimisticRuntimeReset &&
        !optimisticLaunchPreparing &&
        !rawNodeExecution &&
        !rawRuntime;
      const resetFloor = runtimeResetFloorByNodeKey[node.id];
      const runtimeIsResetSuppressed =
        resetFloor !== undefined &&
        (!rawRuntime?.execution_id || Number(rawRuntime.execution_id) <= resetFloor);
      const runtime = runtimeIsResetSuppressed ? undefined : rawRuntime;
      const activeRunPendingForNode = currentExecutionPendingNodeKeys.has(node.id);
      const flowExecutionPreparing =
        optimisticLaunchPreparing ||
        Boolean(rawNodeExecution && isOptimisticNodeExecution(rawNodeExecution));
      const localRuntimeResetActive =
        !activeRunPendingForNode &&
        !rawNodeExecution &&
        (optimisticRuntimeReset ||
          (resetFloor !== undefined && runtimeIsResetSuppressed) ||
          (nodeData.runtime_reset_active === true && !runtime));
      const visualBaseData = localRuntimeResetActive
        ? clearCanvasNodeRuntimeData(nodeData)
        : nodeData;
      const sensorRuntime = nodeData.type === "sensor" ? workflowSensorByNode.get(node.id) : undefined;
      const runtimeHasUsableOutput = etlRuntimeHasReadyOutput(runtime);
      const historicalRuntimeStatus =
        activeRunPendingForNode
          ? "idle"
          : suppressHistoricalRuntimeErrors && runtimeHasUsableOutput
          ? "success"
          : suppressHistoricalRuntimeErrors
            ? "idle"
            : mapRuntimeExecutionStatus(runtime);
      const confirmedRuntimeErrorMessage =
        activeRunPendingForNode || suppressHistoricalRuntimeErrors ? null : runtimeErrorMessage(runtime);
      const nodeExecution = activeRunPendingForNode ? undefined : rawNodeExecution;
      const inferredFlowStatus: ExecutionStatus | undefined = activeRunPendingForNode ? "pending" : nodeExecution?.status;
      const sensorRuntimeVisualStatus = sensorVisualStatusFromSummary(sensorRuntime, nodeData.config);
      const visualFlowStatus = (
        activeRunPendingForNode
          ? "pending"
          : nodeExecution?.visual_status ?? inferredFlowStatus ?? sensorRuntimeVisualStatus
      ) as NodeVisualStatus | undefined;
      const nodeExecutionErrorMessage =
        !activeRunPendingForNode && (nodeExecution?.status === "failed" || nodeExecution?.status === "cancelled")
          ? nodeExecution?.error_message ?? null
          : null;
      const historicalRuntimeErrorMessage = inferredFlowStatus ? null : confirmedRuntimeErrorMessage;
      const timingNodeExecution = activeRunPendingForNode ? undefined : rawNodeExecution ?? nodeExecution;
      const inferredSchema = etlSchemaByNodeId.get(node.id);
      const runtimeSchema = runtime?.schema && Object.keys(runtime.schema).length > 0 ? runtime.schema : null;
      const schemaColumns = runtimeSchema ? Object.keys(runtimeSchema) : inferredSchema?.columns ?? [];
      const schema = runtimeSchema ?? inferredSchema?.schema ?? {};
      const runtimeIsRunning =
        !activeRunPendingForNode && (runtime?.status === "running" || runtime?.runtime_state === "running");
      const nodeIsRunning =
        inferredFlowStatus === "running" || visualFlowStatus === "checking" || (!inferredFlowStatus && runtimeIsRunning);
      const backendStartedAt =
        activeRunPendingForNode
          ? null
          : timingNodeExecution?.started_at ??
            runtime?.started_at ??
            (runtimeIsRunning ? runtime?.last_run_at : null) ??
            (sensorRuntimeVisualStatus === "checking" ? sensorRuntime?.last_check_at ?? null : null);
      const finishedAt = activeRunPendingForNode ? null : timingNodeExecution?.finished_at ?? runtime?.finished_at ?? null;
      const flowTiming = resolveFlowNodeTiming({
        nodeId: node.id,
        nodeIsRunning,
        startedAt: backendStartedAt,
        finishedAt,
        elapsedMs: timingNodeExecution?.elapsed_ms ?? null,
        liveElapsedMs: timingNodeExecution?.live_elapsed_ms ?? null,
        runtimeDurationMs: timingNodeExecution ? null : runtime?.duration_ms,
        executionId: timingNodeExecution?.execution_id ?? null,
        nowMs: executionClockTick,
      });
      const flowProgress = nodeExecutionProgress(visualFlowStatus, nodeExecution);
      const flowMappedExecutionStatus =
        inferredFlowStatus === "running" || visualFlowStatus === "checking"
          ? "running"
          : inferredFlowStatus === "success" || visualFlowStatus === "condition_met"
            ? "success"
            : inferredFlowStatus === "failed" || inferredFlowStatus === "cancelled"
              ? "error"
              : undefined;
      return {
        ...node,
        data: {
          ...visualBaseData,
          compact: true,
          ...canvasNodeReuseData(activeRunPendingForNode ? undefined : nodeExecution, activeReuseExecutionIds.has(nodeExecution?.execution_id ?? 0)),
          runtime_hydrating: runtimeHydrating || undefined,
          runtime_reset_active: localRuntimeResetActive ? true : undefined,
          ...(nodeData.type === "sensor"
            ? {
                sensor_toggle_loading:
                  sensorToggleLoadingKeys.has("__all__") || sensorToggleLoadingKeys.has(node.id),
                sensor_toggle_error: sensorToggleErrors[node.id] ?? null,
                on_sensor_toggle: toggleSensorEnabled,
              }
            : {}),
          validation_status: validation.status,
          validation_message: nodeExecutionErrorMessage ?? historicalRuntimeErrorMessage ?? validation.message,
          ...(inferredFlowStatus
            ? {
                execution_status:
                  flowMappedExecutionStatus ??
                  (nodeIsRunning ? "running" : "idle"),
                flow_execution_status: inferredFlowStatus,
                flow_execution_visual_status: visualFlowStatus,
                flow_execution_sensor_state: nodeExecution?.sensor_state ?? null,
                flow_loop_iteration: nodeExecution?.loop_iteration ?? null,
                flow_loop_total: nodeExecution?.loop_total ?? null,
                flow_loop_label: nodeExecution?.loop_label ?? null,
                flow_loop_active: nodeExecution?.loop_active === true,
                flow_quality_progress: nodeExecution?.quality_progress ?? null,
                flow_execution_duration_ms: flowTiming.durationMs,
                flow_execution_started_at: flowTiming.startedAt,
                flow_execution_finished_at: flowTiming.finishedAt,
                flow_execution_clock: nodeIsRunning ? executionClockTick : undefined,
                flow_execution_error: nodeExecutionErrorMessage,
                flow_execution_active: nodeIsRunning,
                flow_execution_preparing: flowExecutionPreparing,
                flow_execution_progress: flowProgress,
                flow_execution_return_code: nodeExecution?.return_code ?? null,
                flow_execution_attempt: nodeExecution?.attempt ?? 0,
                sensor_last_check_at: sensorRuntime?.last_check_at ?? null,
                sensor_next_check_at: sensorRuntime?.next_check_at ?? null,
              }
              : {
                execution_status: isDatasetNode ? historicalRuntimeStatus : "idle",
                flow_execution_status: undefined,
                flow_execution_visual_status: sensorRuntimeVisualStatus,
                flow_execution_sensor_state: sensorRuntime?.status ?? undefined,
                flow_loop_iteration: null,
                flow_loop_total: null,
                flow_loop_label: null,
                flow_loop_active: false,
                flow_quality_progress: null,
                flow_execution_duration_ms: undefined,
                flow_execution_started_at:
                  sensorRuntimeVisualStatus === "checking" ? sensorRuntime?.last_check_at ?? undefined : undefined,
                flow_execution_finished_at: undefined,
                flow_execution_clock:
                  sensorRuntimeVisualStatus === "checking" ? executionClockTick : undefined,
                flow_execution_error: undefined,
                flow_execution_active: sensorRuntimeVisualStatus === "checking",
                flow_execution_preparing: false,
                flow_execution_progress: sensorRuntimeVisualStatus
                  ? nodeExecutionProgress(sensorRuntimeVisualStatus, null)
                  : null,
                flow_execution_return_code: null,
                flow_execution_attempt: null,
                sensor_last_check_at: sensorRuntime?.last_check_at ?? null,
                sensor_next_check_at: sensorRuntime?.next_check_at ?? null,
              }),
          // External dataset producers (Query LZ, ingestion and SQL quality)
          // publish the same cache/preview contract as ETL nodes.
          ...(isEtl || isDatasetNode
            ? {
                execution_status: inferredFlowStatus
                  ? flowMappedExecutionStatus ?? (nodeIsRunning ? "running" : "idle")
                  : historicalRuntimeStatus,
                duration_ms: activeRunPendingForNode ? undefined : runtime?.duration_ms ?? undefined,
                last_run_at: activeRunPendingForNode ? undefined : runtime?.last_run_at ?? undefined,
                flow_execution_started_at: flowTiming.startedAt ?? undefined,
                flow_execution_finished_at: flowTiming.finishedAt ?? undefined,
                flow_execution_duration_ms: flowTiming.durationMs,
                flow_execution_active: nodeIsRunning,
                flow_execution_progress: flowProgress,
                etl_schema_columns: schemaColumns,
                etl_schema: schema,
                etl_schema_source: runtime?.cache_available ? "cache" : inferredSchema?.source ?? "unknown",
                etl_schema_message: historicalRuntimeErrorMessage ?? inferredSchema?.message,
                etl_cache_available: activeRunPendingForNode ? false : Boolean(runtime?.cache_available),
                etl_cache_bytes: activeRunPendingForNode ? null : runtime?.cache_bytes ?? null,
                etl_runtime_state: activeRunPendingForNode ? undefined : runtime?.runtime_state,
                etl_schema_health: activeRunPendingForNode ? null : runtime?.schema_health ?? null,
                etl_cache_health: activeRunPendingForNode ? null : runtime?.cache_health ?? null,
                etl_performance_trend: activeRunPendingForNode ? null : runtime?.performance_trend ?? null,
                etl_preview_available: activeRunPendingForNode ? false : Boolean(runtime?.preview_available),
                etl_row_count: activeRunPendingForNode ? null : typeof runtime?.row_count === "number" ? runtime.row_count : null,
                etl_warnings: activeRunPendingForNode ? [] : runtime?.warnings ?? [],
                etl_success_rate_last_5: activeRunPendingForNode ? null : runtime?.success_rate_last_5 ?? null,
                etl_avg_duration_ms: activeRunPendingForNode ? null : runtime?.avg_duration_ms ?? null,
                etl_history_count: activeRunPendingForNode ? 0 : runtime?.history?.length ?? 0,
              }
            : {}),
        } as SfNodeData,
      };
    });
    const sharedNodes = reuseUnchangedCanvasNodes(previousNodesByIdRef.current, projectedNodes);
    previousNodesByIdRef.current = new Map(sharedNodes.map((node) => [node.id, node]));
    return sharedNodes;
  }, [
    activeReuseExecutionIds,
    currentExecutionPendingNodeKeys,
    etlRuntimeStateByNode,
    etlSchemaByNodeId,
    executionClockTick,
    flowExecutionNodeByKey,
    graphIssues,
    localRuntimeResetNodeKeys,
    localRunPreparingNodeKeys,
    nodes,
    resolveFlowNodeTiming,
    runtimeResetFloorByNodeKey,
    runtimeStateHydrating,
    sensorToggleErrors,
    sensorToggleLoadingKeys,
    suppressHistoricalRuntimeErrors,
    toggleSensorEnabled,
    workflowSensorByNode,
  ]);

  const superNodeNodesWithValidation = useMemo(
    () => {
      const projectedNodes = superNodeNodes.map((node) => {
        const rawNodeExecution = flowExecutionNodeByKey.get(node.id);
        const nodeExecution = rawNodeExecution;
        const resetFloor = runtimeResetFloorByNodeKey[node.id];
        const nodeData = node.data as SfNodeData;
        const localRuntimeResetActive =
          !nodeExecution && (resetFloor !== undefined || nodeData.runtime_reset_active === true);
        const visualBaseData = localRuntimeResetActive
          ? clearCanvasNodeRuntimeData(nodeData)
          : nodeData;
        const inferredFlowStatus: ExecutionStatus | undefined = nodeExecution?.status;
        const flowExecutionPreparing = Boolean(
          nodeExecution && isOptimisticNodeExecution(nodeExecution),
        );
        const visualFlowStatus = (nodeExecution?.visual_status ?? inferredFlowStatus) as NodeVisualStatus | undefined;
        const nodeExecutionErrorMessage =
          nodeExecution?.status === "failed" || nodeExecution?.status === "cancelled"
            ? nodeExecution?.error_message ?? null
            : null;
        const nodeIsRunning =
          inferredFlowStatus === "running" || visualFlowStatus === "checking";
        const flowTiming = resolveFlowNodeTiming({
          nodeId: node.id,
          nodeIsRunning,
          startedAt: nodeExecution?.started_at ?? null,
          finishedAt: nodeExecution?.finished_at ?? null,
          elapsedMs: nodeExecution?.elapsed_ms ?? null,
          liveElapsedMs: nodeExecution?.live_elapsed_ms ?? null,
          runtimeDurationMs: null,
          executionId: nodeExecution?.execution_id ?? null,
          nowMs: executionClockTick,
        });
        const flowProgress = nodeExecutionProgress(visualFlowStatus, nodeExecution);
        const flowMappedExecutionStatus =
          inferredFlowStatus === "running" || visualFlowStatus === "checking"
            ? "running"
            : inferredFlowStatus === "success" || visualFlowStatus === "condition_met"
              ? "success"
              : inferredFlowStatus === "failed" || inferredFlowStatus === "cancelled"
                ? "error"
                : undefined;
        return {
          ...node,
          data: {
            ...visualBaseData,
            compact: true,
            terminal_preview_available: true,
            ...canvasNodeReuseData(nodeExecution, activeReuseExecutionIds.has(nodeExecution?.execution_id ?? 0)),
            runtime_reset_active: localRuntimeResetActive ? true : undefined,
            validation_status: "valid",
            validation_message: nodeExecutionErrorMessage ?? undefined,
            ...(inferredFlowStatus
              ? {
                  execution_status:
                    flowMappedExecutionStatus ??
                    (nodeIsRunning ? "running" : "idle"),
                  flow_execution_status: inferredFlowStatus,
                  flow_execution_visual_status: visualFlowStatus,
                  flow_execution_sensor_state: nodeExecution?.sensor_state ?? null,
                  flow_loop_iteration: nodeExecution?.loop_iteration ?? null,
                  flow_loop_total: nodeExecution?.loop_total ?? null,
                  flow_loop_label: nodeExecution?.loop_label ?? null,
                  flow_loop_active: nodeExecution?.loop_active === true,
                  flow_quality_progress: nodeExecution?.quality_progress ?? null,
                  flow_execution_duration_ms: flowTiming.durationMs,
                  flow_execution_started_at: flowTiming.startedAt,
                  flow_execution_finished_at: flowTiming.finishedAt,
                  flow_execution_clock: nodeIsRunning ? executionClockTick : undefined,
                  flow_execution_error: nodeExecutionErrorMessage,
                  flow_execution_active: nodeIsRunning,
                  flow_execution_preparing: flowExecutionPreparing,
                  flow_execution_progress: flowProgress,
                  flow_execution_return_code: nodeExecution?.return_code ?? null,
                  flow_execution_attempt: nodeExecution?.attempt ?? 0,
                }
              : {
                  execution_status: "idle",
                  flow_execution_status: undefined,
                  flow_execution_visual_status: undefined,
                  flow_execution_sensor_state: undefined,
                  flow_loop_iteration: null,
                  flow_loop_total: null,
                  flow_loop_label: null,
                  flow_loop_active: false,
                  flow_quality_progress: null,
                  flow_execution_duration_ms: undefined,
                  flow_execution_started_at: undefined,
                  flow_execution_finished_at: undefined,
                  flow_execution_clock: undefined,
                  flow_execution_error: undefined,
                  flow_execution_active: false,
                  flow_execution_preparing: false,
                  flow_execution_progress: null,
                  flow_execution_return_code: null,
                  flow_execution_attempt: null,
                }),
          } as SfNodeData,
        };
      });
      const sharedNodes = reuseUnchangedCanvasNodes(
        previousSuperNodesByIdRef.current,
        projectedNodes,
      );
      previousSuperNodesByIdRef.current = new Map(
        sharedNodes.map((node) => [node.id, node]),
      );
      return sharedNodes;
    },
    [activeReuseExecutionIds, executionClockTick, flowExecutionNodeByKey, resolveFlowNodeTiming, runtimeResetFloorByNodeKey, superNodeNodes],
  );

  return { nodesWithValidation, superNodeNodesWithValidation };
}
