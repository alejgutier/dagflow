import type { Edge, Node } from "@xyflow/react";

import type { Execution, ExecutionDetail, EtlNodeRuntimeState, NodeExecution } from "../../../lib/types";
import { scopedActiveRunNodeKeys } from "./flowGraphAlgorithms";
import { shouldPreserveResolvedNodeDuringManualLaunch } from "./flowRuntimeState";
import {
  LIVE_EXECUTION_STATUSES,
  isTerminalExecutionStatus,
  preferNewestNodeExecution,
} from "./executionState";

/**
 * A launch is already pending only when one of its explicit targets is pending.
 * Upstream scope nodes may legitimately be shared by concurrent sibling branches;
 * treating any pending request as a global lock would serialize the whole canvas.
 */
export function launchTargetsArePending(
  targetNodeKeys: Iterable<string>,
  pendingNodeKeys: ReadonlySet<string>,
) {
  for (const nodeKey of targetNodeKeys) {
    if (pendingNodeKeys.has(nodeKey)) return true;
  }
  return false;
}

/**
 * Resolve the truthful optimistic frontier for a manual launch.
 *
 * The full execution scope must be cleared to PENDING immediately, but only
 * unresolved roots can actually be handed to a worker first. Painting every
 * downstream node as PREPARING invents work that has not been scheduled yet.
 */
export function manualLaunchPreparingNodeKeys({
  edges,
  etlRuntimeStateByNode,
  flowExecutionNodeByKey,
  forceNodeKeys = [],
  nodeKeys,
  nodes,
  preserveResolvedNodes = true,
}: {
  edges: Edge[];
  etlRuntimeStateByNode: Map<string, EtlNodeRuntimeState>;
  flowExecutionNodeByKey?: Map<string, NodeExecution>;
  forceNodeKeys?: Iterable<string>;
  nodeKeys: Iterable<string>;
  nodes: Node[];
  preserveResolvedNodes?: boolean;
}) {
  const nodeById = new Map(nodes.map((node) => [node.id, node] as const));
  const scopedNodeKeys = new Set(nodeKeys);
  const forcedNodeKeys = new Set(forceNodeKeys);
  const candidates = new Set(
    [...scopedNodeKeys].filter((nodeKey) => {
      const node = nodeById.get(nodeKey);
      if (!node) return false;
      if (flowExecutionNodeByKey) {
        const execution = flowExecutionNodeByKey.get(nodeKey);
        // A node already active in another execution is not preparing again;
        // the planner will either reuse it or reject a real lock conflict.
        if (execution && LIVE_EXECUTION_STATUSES.has(execution.status)) return false;
        if (!execution) return true;
        if (forcedNodeKeys.has(nodeKey)) return true;
        if (!preserveResolvedNodes) return true;
        return execution.status === "failed" || execution.status === "cancelled";
      }
      return (
        forcedNodeKeys.has(nodeKey) ||
        !preserveResolvedNodes ||
        !shouldPreserveResolvedNodeDuringManualLaunch(
          node,
          etlRuntimeStateByNode.get(nodeKey),
        )
      );
    }),
  );
  if (candidates.size === 0) return new Set<string>();

  const blockedByUnresolvedParent = new Set<string>();
  edges.forEach((edge) => {
    if (candidates.has(edge.source) && candidates.has(edge.target)) {
      blockedByUnresolvedParent.add(edge.target);
      return;
    }
    const activeParent = flowExecutionNodeByKey?.get(edge.source);
    if (
      candidates.has(edge.target) &&
      scopedNodeKeys.has(edge.source) &&
      activeParent &&
      LIVE_EXECUTION_STATUSES.has(activeParent.status)
    ) {
      blockedByUnresolvedParent.add(edge.target);
    }
  });
  return new Set([...candidates].filter((nodeKey) => !blockedByUnresolvedParent.has(nodeKey)));
}

const CAUSALLY_ACTIVE_NODE_STATUSES = new Set(["pending", "queued", "running", "paused"]);
const CAUSALLY_STARTED_NODE_STATUSES = new Set(["running", "success", "failed", "cancelled"]);

/**
 * SSE messages from consecutive nodes can be painted in different browser
 * frames. A started child behind an on-success edge is proof that its parent
 * already committed SUCCESS in the same execution. Derive that state locally
 * until the parent's authoritative event arrives, avoiding an impossible
 * running-parent/success-child frame without inventing cross-execution state.
 */
export function reconcileCausalNodeExecutionStates(
  nodeExecutionsByKey: Map<string, NodeExecution>,
  edges: Edge[],
  nodes: readonly Node[] = [],
) {
  const loopControlNodeKeys = new Set(
    nodes
      .filter((node) => ["loop_start", "loop_end"].includes(
        String((node.data as { type?: unknown } | undefined)?.type ?? node.type ?? ""),
      ))
      .map((node) => node.id),
  );
  let reconciled = nodeExecutionsByKey;
  for (const edge of edges) {
    // A loop edge describes membership in the region, not a one-time
    // handoff. Loop Start remains active across passes and Loop End closes
    // after the entire body, so neither can prove a neighbor succeeded.
    if (loopControlNodeKeys.has(edge.source) || loopControlNodeKeys.has(edge.target)) continue;
    const condition = String((edge.data as { condition?: unknown } | undefined)?.condition ?? "on_success");
    if (condition !== "on_success") continue;
    const source = reconciled.get(edge.source);
    const target = reconciled.get(edge.target);
    if (!source || !target) continue;
    if (!source.execution_id || source.execution_id !== target.execution_id) continue;
    if (!CAUSALLY_ACTIVE_NODE_STATUSES.has(source.status)) continue;
    if (!CAUSALLY_STARTED_NODE_STATUSES.has(target.status) || !target.started_at) continue;

    const startedAtMs = source.started_at ? Date.parse(source.started_at) : Number.NaN;
    const finishedAtMs = Date.parse(target.started_at);
    if (Number.isFinite(startedAtMs) && Number.isFinite(finishedAtMs) && finishedAtMs < startedAtMs) continue;
    if (reconciled === nodeExecutionsByKey) reconciled = new Map(nodeExecutionsByKey);
    const elapsedMs =
      Number.isFinite(startedAtMs) && Number.isFinite(finishedAtMs)
        ? Math.max(0, finishedAtMs - startedAtMs)
        : source.elapsed_ms ?? null;
    reconciled.set(edge.source, {
      ...source,
      status: "success",
      visual_status: "success",
      finished_at: target.started_at,
      elapsed_ms: elapsedMs,
      live_elapsed_ms: elapsedMs,
      progress_percent: 100,
      return_code: source.return_code ?? 0,
      error_message: null,
    });
  }
  return reconciled;
}

export function newestExecutionId(...executionIds: Array<number | null | undefined>) {
  const validIds = executionIds.filter(
    (executionId): executionId is number =>
      typeof executionId === "number" && Number.isFinite(executionId) && executionId > 0,
  );
  return validIds.length > 0 ? Math.max(...validIds) : null;
}

export function collectConcurrentFlowExecutionIds({
  activeExecutionId,
  executions,
  localFlowExecutionId,
  localFlowExecutionIds,
}: {
  activeExecutionId?: number | null;
  executions?: Array<Pick<Execution, "id" | "status">> | null;
  localFlowExecutionId?: number | null;
  localFlowExecutionIds?: Iterable<number> | null;
}) {
  const ids = new Set<number>();
  const addExecution = (execution?: Pick<Execution, "id" | "status"> | null) => {
    if (!execution) return;
    if (!LIVE_EXECUTION_STATUSES.has(execution.status)) return;
    ids.add(execution.id);
  };
  for (const executionId of localFlowExecutionIds ?? []) {
    if (Number.isFinite(executionId) && executionId > 0) ids.add(executionId);
  }
  if (localFlowExecutionId) ids.add(localFlowExecutionId);
  if (activeExecutionId) ids.add(activeExecutionId);
  (executions ?? []).forEach(addExecution);
  return [...ids].sort((left, right) => left - right);
}

export function mergeRenderableFlowExecutionDetails({
  activeFlowExecutionDetail,
  concurrentFlowExecutionDetails,
  concurrentFlowExecutionIds,
  streamedFlowExecutionDetail,
  trackedExecutionId,
}: {
  activeFlowExecutionDetail?: ExecutionDetail | null;
  concurrentFlowExecutionDetails?: ExecutionDetail[] | null;
  concurrentFlowExecutionIds: number[];
  streamedFlowExecutionDetail?: ExecutionDetail | null;
  trackedExecutionId?: number | null;
}) {
  const byId = new Map<number, ExecutionDetail>();
  const includeDetail = (detail?: ExecutionDetail | null) => {
    if (!detail?.id) return;
    const previous = byId.get(detail.id);
    // A delayed SSE or handoff snapshot must never reopen a persisted run.
    if (previous && isTerminalExecutionStatus(previous.status) && !isTerminalExecutionStatus(detail.status)) return;
    byId.set(detail.id, detail);
  };
  (concurrentFlowExecutionDetails ?? []).forEach(includeDetail);
  includeDetail(activeFlowExecutionDetail ?? null);
  if (
    streamedFlowExecutionDetail &&
    (concurrentFlowExecutionIds.includes(streamedFlowExecutionDetail.id) ||
      streamedFlowExecutionDetail.id === trackedExecutionId)
  ) {
    includeDetail(streamedFlowExecutionDetail);
  }
  return [...byId.values()].sort((left, right) => left.id - right.id);
}

export function mergeActiveFlowExecutionNodeByKey({
  details,
  runtimeResetFloorByNodeKey,
}: {
  details: ExecutionDetail[];
  runtimeResetFloorByNodeKey: Record<string, number>;
}) {
  const merged = new Map<string, NodeExecution>();
  details.forEach((detail) => {
    (detail.node_executions ?? [])
      .filter((item) => {
        const resetFloor = runtimeResetFloorByNodeKey[item.node_key];
        return resetFloor === undefined || Number(item.execution_id ?? 0) > resetFloor;
      })
      .forEach((item) => {
        const settled = isTerminalExecutionStatus(detail.status) && LIVE_EXECUTION_STATUSES.has(item.status)
          ? { ...item, status: detail.status === "cancelled" ? "cancelled" as const : detail.status === "failed" ? "failed" as const : "success" as const,
              visual_status: detail.status === "cancelled" ? "cancelled" as const : detail.status === "failed" ? "failed" as const : "success" as const,
              finished_at: detail.finished_at ?? item.finished_at }
          : item;
        const previous = merged.get(item.node_key);
        merged.set(item.node_key, preferNewestNodeExecution(previous, settled));
      });
  });
  return merged;
}

export function resolveCurrentExecutionScopeNodeKeys({
  activeFlowExecutionDetail,
  concurrentRenderableFlowExecutionDetails,
  edges,
  etlRuntimeStateByNode,
  localFlowExecutionId,
  localRunLaunchNodeKeys,
  nodes,
  runWorkflowPending,
  trackedExecutionId,
}: {
  activeFlowExecutionDetail?: ExecutionDetail;
  concurrentRenderableFlowExecutionDetails: ExecutionDetail[];
  edges: Edge[];
  etlRuntimeStateByNode: Map<string, EtlNodeRuntimeState>;
  localFlowExecutionId?: number | null;
  localRunLaunchNodeKeys: Set<string>;
  nodes: Node[];
  runWorkflowPending: boolean;
  trackedExecutionId?: number | null;
}) {
  const nodeIds = nodes.map((node) => node.id);
  const nodeById = new Map(nodes.map((node) => [node.id, node] as const));
  const unresolvedLaunchKeys = (keys: string[]) =>
    keys.filter((nodeKey) => {
      const node = nodeById.get(nodeKey);
      return node && !shouldPreserveResolvedNodeDuringManualLaunch(node, etlRuntimeStateByNode.get(nodeKey));
    });
  const scopeKeys = new Set<string>();
  const addScopeKeys = (keys: string[], preserveResolvedNodes = true) => {
    const visibleKeys = preserveResolvedNodes ? unresolvedLaunchKeys(keys) : keys;
    visibleKeys.forEach((nodeKey) => scopeKeys.add(nodeKey));
  };
  const localKeys = [...localRunLaunchNodeKeys].filter((nodeKey) => nodeIds.includes(nodeKey));
  addScopeKeys(localKeys);
  concurrentRenderableFlowExecutionDetails.forEach((detail) => {
    if (isTerminalExecutionStatus(detail.status)) return;
    addScopeKeys(
      scopedActiveRunNodeKeys(detail.run_config, nodeIds, edges),
      detail.run_config?.dagflow_fresh_full_run !== true,
    );
  });
  if (runWorkflowPending && !trackedExecutionId && scopeKeys.size === 0) {
    addScopeKeys(nodeIds, false);
  }
  if (scopeKeys.size > 0) return scopeKeys;

  const activeDetailHasAuthoritativeState =
    activeFlowExecutionDetail
      ? (activeFlowExecutionDetail.node_executions?.length ?? 0) > 0 ||
        isTerminalExecutionStatus(activeFlowExecutionDetail.status)
      : false;
  if (
    localKeys.length > 0 &&
    (!activeFlowExecutionDetail ||
      (activeFlowExecutionDetail.id === localFlowExecutionId && !activeDetailHasAuthoritativeState))
  ) {
    return new Set(unresolvedLaunchKeys(localKeys));
  }
  if (runWorkflowPending && !trackedExecutionId) {
    return new Set(nodeIds);
  }
  if (!trackedExecutionId) {
    return new Set<string>();
  }
  if (!activeFlowExecutionDetail) {
    return new Set(unresolvedLaunchKeys(localKeys.length > 0 ? localKeys : nodeIds));
  }
  if (isTerminalExecutionStatus(activeFlowExecutionDetail.status)) {
    return new Set<string>();
  }
  const activeScope = scopedActiveRunNodeKeys(activeFlowExecutionDetail.run_config, nodeIds, edges);
  return new Set(
    activeFlowExecutionDetail.run_config?.dagflow_fresh_full_run === true
      ? activeScope
      : unresolvedLaunchKeys(activeScope),
  );
}

export function resolveCurrentExecutionPendingNodeKeys({
  activeFlowExecutionNodeByKey,
  currentExecutionScopeNodeKeys,
}: {
  activeFlowExecutionNodeByKey: Map<string, NodeExecution>;
  currentExecutionScopeNodeKeys: Set<string>;
}) {
  const pending = new Set(currentExecutionScopeNodeKeys);
  activeFlowExecutionNodeByKey.forEach((_execution, nodeKey) => {
    pending.delete(nodeKey);
  });
  return pending;
}

export function mergeFlowExecutionNodeByKey({
  activeFlowExecutionNodeByKey,
  currentExecutionScopeNodeKeys,
  runtimeResetFloorByNodeKey,
  terminalNodeExecutionsByKey,
  historicalNodeExecutions = [],
}: {
  activeFlowExecutionNodeByKey: Map<string, NodeExecution>;
  currentExecutionScopeNodeKeys: Set<string>;
  runtimeResetFloorByNodeKey: Record<string, number>;
  terminalNodeExecutionsByKey: Record<string, NodeExecution>;
  historicalNodeExecutions?: NodeExecution[];
}) {
  const merged = new Map<string, NodeExecution>();
  [...historicalNodeExecutions, ...Object.values(terminalNodeExecutionsByKey)].forEach((nodeExecution) => {
    const nodeKey = nodeExecution.node_key;
    const resetFloor = runtimeResetFloorByNodeKey[nodeKey];
    if (resetFloor !== undefined && Number(nodeExecution.execution_id ?? 0) <= resetFloor) return;
    merged.set(nodeKey, preferNewestNodeExecution(merged.get(nodeKey), nodeExecution));
  });
  activeFlowExecutionNodeByKey.forEach((nodeExecution, nodeKey) => {
    merged.set(nodeKey, preferNewestNodeExecution(merged.get(nodeKey), nodeExecution));
  });
  currentExecutionScopeNodeKeys.forEach((nodeKey) => {
    if (!activeFlowExecutionNodeByKey.has(nodeKey)) merged.delete(nodeKey);
  });
  return merged;
}
