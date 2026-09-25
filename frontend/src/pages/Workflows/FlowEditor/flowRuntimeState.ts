import type { Node } from "@xyflow/react";

import type {
  ExecutionStatus,
  EtlNodeRuntimeState,
  NodeType,
  NodeVisualStatus,
} from "../../../lib/types";
import { nodeAcceptsDatasetInput, nodeProducesDataset } from "./nodeContracts";
import { stableStringify } from "./flowNodeConfig";

export interface RuntimeConfigurationLike {
  config?: Record<string, unknown>;
  max_retries?: number | null;
  retry_delay_seconds?: number | null;
  retry_backoff_multiplier?: number | null;
  retry_max_delay_seconds?: number | null;
  retry_jitter_seconds?: number | null;
  pool_id?: number | null;
  pool_slots?: number | null;
  queue_id?: number | null;
  timeout_seconds?: number | null;
  sla_seconds?: number | null;
  deadline_seconds?: number | null;
}

/** Metadata such as the display name and description does not invalidate a run. */
export function runtimeConfigurationSignature(value: RuntimeConfigurationLike): string {
  return stableStringify({
    config: value.config ?? {},
    max_retries: Number(value.max_retries ?? 0) || 0,
    retry_delay_seconds: Number(value.retry_delay_seconds ?? 0) || 0,
    retry_backoff_multiplier: Number(value.retry_backoff_multiplier ?? 1) || 1,
    retry_max_delay_seconds: Number(value.retry_max_delay_seconds ?? 0) || 0,
    retry_jitter_seconds: Number(value.retry_jitter_seconds ?? 0) || 0,
    pool_id: value.pool_id ?? null,
    pool_slots: Number(value.pool_slots ?? 1) || 1,
    queue_id: value.queue_id ?? null,
    timeout_seconds: Number(value.timeout_seconds ?? 0) || 0,
    sla_seconds: Number(value.sla_seconds ?? 0) || 0,
    deadline_seconds: Number(value.deadline_seconds ?? 0) || 0,
  });
}

export interface FlowRuntimeNodeData extends Record<string, unknown> {
  node_id?: number | null;
  label: string;
  type: NodeType;
  config: Record<string, unknown>;
  execution_status?: ExecutionStatus;
  duration_ms?: number | null;
  last_run_at?: string | null;
  flow_execution_status?: ExecutionStatus;
  flow_execution_visual_status?: NodeVisualStatus | string | null;
  flow_execution_sensor_state?: string | null;
  flow_execution_duration_ms?: number | null;
  flow_execution_cache_reused?: boolean;
  flow_execution_show_reused?: boolean;
  flow_execution_reused_duration_ms?: number | null;
  flow_execution_reused_from_execution_id?: number | null;
  flow_execution_started_at?: string | null;
  flow_execution_finished_at?: string | null;
  flow_execution_clock?: number | null;
  flow_execution_error?: string | null;
  flow_execution_active?: boolean;
  flow_execution_progress?: number | null;
  flow_quality_progress?: {
    completed: number;
    total: number;
    table_index?: number;
    table_total?: number;
    table_name?: string;
    checks_completed?: number;
    checks_total?: number;
    period_index?: number;
    period_total?: number;
    period_label?: string;
  } | null;
  flow_execution_return_code?: number | null;
  flow_execution_attempt?: number | null;
  sensor_last_check_at?: string | null;
  sensor_next_check_at?: string | null;
  etl_schema_columns?: string[];
  etl_schema?: Record<string, string>;
  etl_schema_source?: string;
  etl_schema_message?: string;
  etl_cache_available?: boolean;
  etl_cache_bytes?: number | null;
  etl_preview_available?: boolean;
  etl_row_count?: number | null;
  etl_warnings?: string[];
  etl_success_rate_last_5?: number | null;
  etl_avg_duration_ms?: number | null;
  etl_history_count?: number;
  etl_runtime_state?: string | null;
  etl_schema_health?: unknown;
  etl_cache_health?: unknown;
  etl_performance_trend?: unknown;
  runtime_reset_active?: boolean;
}

export function cloneConfig(config: Record<string, unknown> = {}): Record<string, unknown> {
  if (typeof structuredClone === "function") return structuredClone(config);
  return JSON.parse(JSON.stringify(config)) as Record<string, unknown>;
}

export function isDatasetProducerNodeType(type?: NodeType): boolean {
  return nodeProducesDataset(type);
}

export function acceptsEtlDatasetInput(type?: NodeType): boolean {
  return nodeAcceptsDatasetInput(type);
}

export function etlRuntimeHasReadyOutput(runtime?: EtlNodeRuntimeState): boolean {
  return Boolean(
    runtime?.cache_available ||
      runtime?.preview_available ||
      runtime?.runtime_state === "cache_available" ||
      runtime?.runtime_state === "preview_available",
  );
}

export function stableFlowVisualStatus(
  flowStatus?: ExecutionStatus | null,
  visualStatus?: NodeVisualStatus | string | null,
): NodeVisualStatus | string | undefined {
  // Execution and configuration validation are independent dimensions.
  // A transient validation warning while saving must never erase an
  // authoritative running/terminal state already reported by the backend.
  return visualStatus ?? flowStatus ?? undefined;
}

export function shouldPreserveResolvedNodeDuringManualLaunch(
  node: Node,
  runtime?: EtlNodeRuntimeState,
): boolean {
  const data = node.data as FlowRuntimeNodeData;
  if (data.type === "sensor" && data.config?.enabled === false) return true;
  if (isDatasetProducerNodeType(data.type)) {
    return (
      etlRuntimeHasReadyOutput(runtime) ||
      data.execution_status === "success" ||
      data.etl_cache_available === true ||
      data.etl_preview_available === true
    );
  }
  return data.flow_execution_status === "success" || data.execution_status === "success";
}

export function resetEtlRuntimeNodeState(runtime: EtlNodeRuntimeState): EtlNodeRuntimeState {
  return {
    ...runtime,
    execution_id: null,
    status: "idle",
    runtime_state: runtime.configured === false ? "not_configured" : "configured",
    cache_available: false,
    cache_bytes: null,
    cache_health: { ...(runtime.cache_health ?? {}), status: "missing", bytes: null },
    preview_available: false,
    output_path: null,
    report_path: null,
    html_path: null,
    html_bytes: null,
    report_bytes: null,
    schema: null,
    schema_health: undefined,
    row_count: null,
    started_at: null,
    finished_at: null,
    last_run_at: null,
    duration_ms: null,
    avg_duration_ms: null,
    performance_trend: undefined,
    config_hash: null,
    warnings: [],
    history: [],
    error_message: null,
  };
}

export function clearCanvasNodeRuntimeData<T extends FlowRuntimeNodeData>(data: T): T {
  return {
    ...data,
    runtime_reset_active: true,
    execution_status: "idle",
    duration_ms: undefined,
    last_run_at: undefined,
    flow_execution_status: undefined,
    flow_execution_visual_status: undefined,
    flow_execution_sensor_state: null,
    flow_execution_duration_ms: undefined,
    flow_execution_cache_reused: false,
    flow_execution_show_reused: false,
    flow_execution_reused_duration_ms: null,
    flow_execution_reused_from_execution_id: null,
    flow_execution_started_at: undefined,
    flow_execution_finished_at: undefined,
    flow_execution_clock: undefined,
    flow_execution_error: undefined,
    flow_execution_active: false,
    flow_execution_progress: null,
    flow_quality_progress: null,
    flow_execution_return_code: null,
    flow_execution_attempt: null,
    sensor_last_check_at: undefined,
    sensor_next_check_at: undefined,
    etl_schema_columns: [],
    etl_schema: {},
    etl_schema_source: "unknown",
    etl_schema_message: undefined,
    etl_cache_available: false,
    etl_cache_bytes: null,
    etl_preview_available: false,
    etl_row_count: null,
    etl_warnings: [],
    etl_success_rate_last_5: null,
    etl_avg_duration_ms: null,
    etl_history_count: 0,
    etl_runtime_state: undefined,
    etl_schema_health: null,
    etl_cache_health: null,
    etl_performance_trend: null,
  };
}

export function duplicateCanvasNodeData<T extends FlowRuntimeNodeData>(data: T): T {
  return {
    ...clearCanvasNodeRuntimeData(data),
    node_id: null,
    label: `${data.label} copy`,
    config: cloneConfig(data.config ?? {}),
    runtime_reset_active: undefined,
  };
}
