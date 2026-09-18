import type { ExecutionStatus, NodeType, NodeVisualStatus } from "../../../lib/types";

export interface SfNodeData extends Record<string, unknown> {
  node_id?: number | null;
  label: string;
  type: NodeType;
  config: Record<string, unknown>;
  description?: string;
  max_retries: number;
  retry_delay_seconds: number;
  retry_backoff_multiplier: number;
  retry_max_delay_seconds: number;
  retry_jitter_seconds: number;
  pool_id: number | null;
  pool_slots: number;
  queue_id: number | null;
  timeout_seconds: number;
  sla_seconds: number;
  deadline_seconds: number;
  validation_status?: "valid" | "warning" | "error";
  validation_message?: string;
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
  flow_execution_status?: ExecutionStatus;
  flow_execution_visual_status?: NodeVisualStatus | string | null;
  flow_execution_sensor_state?: string | null;
  flow_loop_iteration?: number | null;
  flow_loop_total?: number | null;
  flow_loop_label?: string | null;
  flow_loop_active?: boolean;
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
  flow_execution_preparing?: boolean;
  flow_execution_progress?: number | null;
  flow_execution_return_code?: number | null;
  flow_execution_attempt?: number | null;
  sensor_last_check_at?: string | null;
  sensor_next_check_at?: string | null;
  human_approval_pending?: boolean;
  human_approval_requires_comment?: boolean;
  human_approval_decision_loading?: "approve" | "reject" | null;
  runtime_reset_active?: boolean;
  runtime_hydrating?: boolean;
  compact?: boolean;
  read_only?: boolean;
  on_node_rename?: (nodeId: string, label: string) => void;
  on_node_action?: (
    nodeId: string,
    action: "execute" | "reset" | "preview" | "report" | "terminal" | "configure" | "more",
    point?: { clientX: number; clientY: number },
  ) => void;
  on_human_approval_decision?: (
    nodeId: string,
    decision: "approve" | "reject",
  ) => void;
}
