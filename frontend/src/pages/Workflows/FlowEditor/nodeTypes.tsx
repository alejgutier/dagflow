import { shellBatchFiles, shellMode } from "./nodeConfig/shellCommands";
import { T, useTr } from "../../../lib/i18n";
import { APP_TIME_ZONE } from "../../../lib/workflowParameters";
import { formatNodeDurationMs as formatDurationMs } from "../../../lib/nodeReuse";
import { Fragment, useEffect, useRef, useState } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import {
  Activity,
  AlertTriangle,
  ArrowUpDown,
  BrainCircuit,
  Boxes,
  ChartLine,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  CloudCog,
  Columns3,
  Combine,
  Component,
  CopyCheck,
  CopyX,
  DatabaseBackup,
  FileArchive,
  FileCode2,
  FileJson,
  FileOutput,
  FileSpreadsheet,
  FileText,
  FileUp,
  FileWarning,
  Gauge,
  HardDriveUpload,
  Loader2,
  Terminal,
  Clock,
  Globe,
  Mail,
  MailWarning,
  DatabaseZap,
  Dna,
  Orbit,
  Network,
  GitBranch,
  GitCompareArrows,
  GitFork,
  ListFilter,
  Merge,
  MoreHorizontal,
  Radar,
  PauseCircle,
  Pause,
  Pencil,
  PlayCircle,
  Power,
  Repeat1,
  Repeat2,
  Replace,
  RotateCcw,
  Ship,
  Sigma,
  SquarePlus,
  Table2,
  Type,
  UserCheck,
  Workflow as WorkflowIcon,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { ExecutionStatus, NodeType, NodeVisualStatus } from "../../../lib/types";
import { useLanguage, type MessageKey } from "../../../lib/i18n";
import { visualStatusHex } from "../../../lib/status";
import { useTheme } from "../../../hooks/useTheme";
import { isEtlNodeType, nodeHasTerminalPreview, nodePreviewKind } from "./nodeContracts";
import {
  nodePresentationFor,
  nodeShouldShowPreparing,
  progressTextColorFor,
} from "./nodeVisualState";
import { normalizeSensorOutputMode, TABLE_CONDITION } from "./nodeConfig/sensorLoopConfig";
import { stableFlowVisualStatus } from "./flowRuntimeState";
import { NodePreviewIcon } from "./nodeActionIcons";
import { bogotaYearMonth } from "./nodeConfig/loopPeriods";
import { COMPACT_NODE_HEIGHT, COMPACT_NODE_WIDTH } from "./canvasGeometry";

interface DagflowNodeData extends Record<string, unknown> {
  label: string;
  type: NodeType;
  config: Record<string, unknown>;
  description?: string;
  validation_status?: "valid" | "warning" | "error";
  validation_message?: string;
  execution_status?: "idle" | "running" | "success" | "error";
  duration_ms?: number;
  last_run_at?: string;
  etl_schema_columns?: string[];
  etl_schema_source?: "file" | "cache" | "derived" | "unknown";
  etl_schema_message?: string;
  etl_cache_available?: boolean;
  etl_cache_bytes?: number | null;
  etl_preview_available?: boolean;
  etl_row_count?: number | null;
  etl_warnings?: string[];
  etl_runtime_state?: string;
  etl_schema_health?: {
    quality?: string;
    unknown_column_count?: number;
    numeric_column_count?: number;
  } | null;
  etl_cache_health?: {
    status?: string;
    managed?: boolean;
    label?: string;
  } | null;
  etl_performance_trend?: {
    direction?: string;
    runs?: number;
  } | null;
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
  sensor_toggle_loading?: boolean;
  sensor_toggle_error?: string | null;
  on_sensor_toggle?: (nodeId: string, enabled: boolean) => void;
  human_approval_pending?: boolean;
  human_approval_requires_comment?: boolean;
  human_approval_decision_loading?: "approve" | "reject" | null;
  on_human_approval_decision?: (
    nodeId: string,
    decision: "approve" | "reject",
  ) => void;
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
}

interface NodeMeta {
  icon: LucideIcon;
  labelKey: MessageKey;
  /** Accessible light-theme accent. */
  color: string;
  /** Brighter dark-theme accent: neon-punk, but controlled. */
  darkColor: string;
}

export interface PaletteNodeDefinition {
  type: NodeType;
  labelKey: MessageKey;
  icon: LucideIcon;
  color: string;
}

export interface PaletteGroupDefinition {
  id: string;
  labelKey: MessageKey;
  items: PaletteNodeDefinition[];
}

const ETL_INPUT_COLOR = "#047857";
const ETL_INPUT_DARK = "#34d399";
const ETL_TRANSFORM_COLOR = "#2563eb";
const ETL_TRANSFORM_DARK = "#60a5fa";
const ETL_OUTPUT_COLOR = "#c2410c";
const ETL_OUTPUT_DARK = "#fb923c";
const PROCESSING_COLOR = "#7c3aed";
const PROCESSING_DARK = "#a78bfa";
const CONTROL_COLOR = "#be185d";
const CONTROL_DARK = "#fb7185";
const INTEGRATION_COLOR = "#0e7490";
const INTEGRATION_DARK = "#22d3ee";
const SYSTEM_COLOR = "#b45309";
const SYSTEM_DARK = "#fbbf24";

export const NODE_META: Record<NodeType, NodeMeta> = {
  python_project: { icon: Boxes, labelKey: "node.python_project", color: PROCESSING_COLOR, darkColor: PROCESSING_DARK },
  python_script: { icon: FileCode2, labelKey: "node.python_script", color: PROCESSING_COLOR, darkColor: PROCESSING_DARK },
  query_lz: { icon: DatabaseZap, labelKey: "node.query_lz", color: PROCESSING_COLOR, darkColor: PROCESSING_DARK },
  semantic: { icon: DatabaseZap, labelKey: "node.semantic", color: INTEGRATION_COLOR, darkColor: INTEGRATION_DARK },
  nexo: { icon: Network, labelKey: "node.nexo", color: "#0369a1", darkColor: "#38bdf8" },
  paradox: { icon: Orbit, labelKey: "node.paradox", color: "#0f766e", darkColor: "#2dd4bf" },
  mimic: { icon: Dna, labelKey: "node.mimic", color: PROCESSING_COLOR, darkColor: PROCESSING_DARK },
  harbor: { icon: Ship, labelKey: "node.harbor", color: PROCESSING_COLOR, darkColor: PROCESSING_DARK },
  sparky: { icon: HardDriveUpload, labelKey: "node.sparky", color: PROCESSING_COLOR, darkColor: PROCESSING_DARK },
  run_cdp_job: { icon: CloudCog, labelKey: "node.run_cdp_job", color: PROCESSING_COLOR, darkColor: PROCESSING_DARK },
  atlas_generator_yaml: { icon: FileJson, labelKey: "node.atlas_generator_yaml", color: PROCESSING_COLOR, darkColor: PROCESSING_DARK },
  sensor: { icon: Radar, labelKey: "node.sensor", color: CONTROL_COLOR, darkColor: CONTROL_DARK },
  sensor_control: { icon: PauseCircle, labelKey: "node.sensor_control", color: CONTROL_COLOR, darkColor: CONTROL_DARK },
  flow_control: { icon: GitFork, labelKey: "node.flow_control", color: CONTROL_COLOR, darkColor: CONTROL_DARK },
  human_approval: { icon: UserCheck, labelKey: "node.human_approval", color: CONTROL_COLOR, darkColor: CONTROL_DARK },
  table_ingestion_stats: { icon: DatabaseZap, labelKey: "node.table_ingestion_stats", color: PROCESSING_COLOR, darkColor: PROCESSING_DARK },
  data_quality_lz: { icon: DatabaseZap, labelKey: "node.data_quality_lz", color: PROCESSING_COLOR, darkColor: PROCESSING_DARK },
  super_node: { icon: Component, labelKey: "node.super_node", color: SYSTEM_COLOR, darkColor: SYSTEM_DARK },
  branch: { icon: GitBranch, labelKey: "node.branch", color: CONTROL_COLOR, darkColor: CONTROL_DARK },
  loop_start: { icon: Repeat2, labelKey: "node.loop_start", color: CONTROL_COLOR, darkColor: CONTROL_DARK },
  loop_end: { icon: Repeat1, labelKey: "node.loop_end", color: CONTROL_COLOR, darkColor: CONTROL_DARK },
  sub_workflow: { icon: WorkflowIcon, labelKey: "node.sub_workflow", color: CONTROL_COLOR, darkColor: CONTROL_DARK },
  wait: { icon: Clock, labelKey: "node.wait", color: CONTROL_COLOR, darkColor: CONTROL_DARK },
  email_trigger: { icon: MailWarning, labelKey: "node.email_trigger", color: CONTROL_COLOR, darkColor: CONTROL_DARK },
  send_email: { icon: Mail, labelKey: "node.send_email", color: INTEGRATION_COLOR, darkColor: INTEGRATION_DARK },
  http_request: { icon: Globe, labelKey: "node.http_request", color: INTEGRATION_COLOR, darkColor: INTEGRATION_DARK },
  shell_command: { icon: Terminal, labelKey: "node.shell_command", color: INTEGRATION_COLOR, darkColor: INTEGRATION_DARK },
  etl_read_csv: { icon: FileText, labelKey: "node.etl_read_csv", color: ETL_INPUT_COLOR, darkColor: ETL_INPUT_DARK },
  etl_read_excel: { icon: FileSpreadsheet, labelKey: "node.etl_read_excel", color: ETL_INPUT_COLOR, darkColor: ETL_INPUT_DARK },
  etl_read_parquet: { icon: FileArchive, labelKey: "node.etl_read_parquet", color: ETL_INPUT_COLOR, darkColor: ETL_INPUT_DARK },
  etl_select_columns: { icon: Columns3, labelKey: "node.etl_select_columns", color: ETL_TRANSFORM_COLOR, darkColor: ETL_TRANSFORM_DARK },
  etl_rename_columns: { icon: Replace, labelKey: "node.etl_rename_columns", color: ETL_TRANSFORM_COLOR, darkColor: ETL_TRANSFORM_DARK },
  etl_filter_rows: { icon: ListFilter, labelKey: "node.etl_filter_rows", color: ETL_TRANSFORM_COLOR, darkColor: ETL_TRANSFORM_DARK },
  etl_sort_rows: { icon: ArrowUpDown, labelKey: "node.etl_sort_rows", color: ETL_TRANSFORM_COLOR, darkColor: ETL_TRANSFORM_DARK },
  etl_cast_types: { icon: Type, labelKey: "node.etl_cast_types", color: ETL_TRANSFORM_COLOR, darkColor: ETL_TRANSFORM_DARK },
  etl_add_column: { icon: SquarePlus, labelKey: "node.etl_add_column", color: ETL_TRANSFORM_COLOR, darkColor: ETL_TRANSFORM_DARK },
  etl_drop_duplicates: { icon: CopyX, labelKey: "node.etl_drop_duplicates", color: ETL_TRANSFORM_COLOR, darkColor: ETL_TRANSFORM_DARK },
  etl_join: { icon: Merge, labelKey: "node.etl_join", color: ETL_TRANSFORM_COLOR, darkColor: ETL_TRANSFORM_DARK },
  etl_union: { icon: Combine, labelKey: "node.etl_union", color: ETL_TRANSFORM_COLOR, darkColor: ETL_TRANSFORM_DARK },
  etl_group_by: { icon: Sigma, labelKey: "node.etl_group_by", color: ETL_TRANSFORM_COLOR, darkColor: ETL_TRANSFORM_DARK },
  etl_data_quality_profile: { icon: ClipboardCheck, labelKey: "node.etl_data_quality_profile", color: ETL_TRANSFORM_COLOR, darkColor: ETL_TRANSFORM_DARK },
  etl_missing_values: { icon: FileWarning, labelKey: "node.etl_missing_values", color: ETL_TRANSFORM_COLOR, darkColor: ETL_TRANSFORM_DARK },
  etl_duplicate_analysis: { icon: CopyCheck, labelKey: "node.etl_duplicate_analysis", color: ETL_TRANSFORM_COLOR, darkColor: ETL_TRANSFORM_DARK },
  etl_psi: { icon: ChartLine, labelKey: "node.etl_psi", color: ETL_TRANSFORM_COLOR, darkColor: ETL_TRANSFORM_DARK },
  etl_dataset_comparison: { icon: GitCompareArrows, labelKey: "node.etl_dataset_comparison", color: ETL_TRANSFORM_COLOR, darkColor: ETL_TRANSFORM_DARK },
  etl_model_backtesting: { icon: Gauge, labelKey: "node.etl_model_backtesting", color: ETL_TRANSFORM_COLOR, darkColor: ETL_TRANSFORM_DARK },
  etl_model_scoring: { icon: BrainCircuit, labelKey: "node.etl_model_scoring", color: ETL_TRANSFORM_COLOR, darkColor: ETL_TRANSFORM_DARK },
  etl_write_csv: { icon: FileOutput, labelKey: "node.etl_write_csv", color: ETL_OUTPUT_COLOR, darkColor: ETL_OUTPUT_DARK },
  etl_write_excel: { icon: FileUp, labelKey: "node.etl_write_excel", color: ETL_OUTPUT_COLOR, darkColor: ETL_OUTPUT_DARK },
  etl_write_parquet: { icon: DatabaseBackup, labelKey: "node.etl_write_parquet", color: ETL_OUTPUT_COLOR, darkColor: ETL_OUTPUT_DARK },
  etl_table_preview: { icon: Table2, labelKey: "node.etl_table_preview", color: ETL_TRANSFORM_COLOR, darkColor: ETL_TRANSFORM_DARK },
};

function hexToRgba(hex: string, alpha: number): string {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function formatBytes(value?: number | null): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return "";
  if (value < 1024) return `${value} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let size = value / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${size >= 10 ? size.toFixed(0) : size.toFixed(1)} ${units[index]}`;
}

function compactNumber(value?: number | null): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "";
  if (value < 1000) return `${value}`;
  if (value < 1_000_000) return `${(value / 1000).toFixed(value < 10_000 ? 1 : 0)}k`;
  return `${(value / 1_000_000).toFixed(value < 10_000_000 ? 1 : 0)}M`;
}

function parseTimestampMs(value?: string | null): number | null {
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

function formatClockTime(value?: string | null): string {
  const ms = parseTimestampMs(value);
  if (ms === null) return "";
  try {
    return new Intl.DateTimeFormat(undefined, {
      timeZone: APP_TIME_ZONE,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleTimeString("es-CO", { timeZone: APP_TIME_ZONE });
  }
}

function progressIndicatesRunning(value?: number | null): boolean {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value < 100;
}

function boundedExecutionDurationMs(d: DagflowNodeData): number | null {
  const start = parseTimestampMs(d.flow_execution_started_at);
  const finish = parseTimestampMs(d.flow_execution_finished_at);
  if (start === null || finish === null || finish < start) return null;
  return finish - start;
}

function flowExecutionIsRunning(d: DagflowNodeData): boolean {
  if (
    d.flow_execution_status === "success" ||
    d.flow_execution_status === "failed" ||
    d.flow_execution_status === "cancelled" ||
    d.flow_execution_status === "skipped"
  ) {
    return false;
  }
  if (
    d.flow_execution_status === "running" ||
    d.flow_execution_visual_status === "checking" ||
    d.flow_execution_active === true
  ) {
    return true;
  }
  if (d.execution_status === "success" || d.execution_status === "error") {
    return false;
  }
  return d.execution_status === "running" && !d.flow_execution_status;
}

function flowStatusShowsActiveProgress(status?: NodeVisualStatus | string | null): boolean {
  return status === "running" || status === "checking";
}

function flowExecutionDurationMs(
  d: DagflowNodeData,
  fallbackStartedAtMs: number | null,
  nowMs: number,
): number | null {
  const isRunning = flowExecutionIsRunning(d);
  const bounded = boundedExecutionDurationMs(d);
  const explicit = d.flow_execution_duration_ms;
  const explicitMs =
    typeof explicit === "number" && Number.isFinite(explicit)
      ? Math.max(0, Math.round(explicit))
      : null;
  if (!isRunning) {
    // The backend measures before ISO timestamps lose microseconds in Date.parse.
    // Keep its persisted duration stable when restoring a completed node.
    if (explicitMs !== null) return explicitMs;
    if (bounded !== null) return bounded;
  }
  if (isRunning) {
    const start = parseTimestampMs(d.flow_execution_started_at) ?? fallbackStartedAtMs ?? nowMs;
    return Math.max(explicitMs ?? 0, nowMs - start, 0);
  }
  return null;
}

function etlPerformanceWarnings(d: DagflowNodeData, tr: TranslationSelector): string[] {
  const warnings: string[] = [...(d.etl_warnings ?? [])];
  const duration = d.flow_execution_duration_ms ?? d.duration_ms;
  if (typeof duration === "number" && duration > 30_000) {
    warnings.push(`${tr("lento", "slow")} ${formatDurationMs(duration)}`);
  }
  if (typeof d.etl_cache_bytes === "number" && d.etl_cache_bytes > 128 * 1024 * 1024) {
    warnings.push(`cache ${formatBytes(d.etl_cache_bytes)}`);
  }
  if (d.etl_cache_available && d.etl_preview_available === false) {
    warnings.push(tr("sin preview", "no preview"));
  }
  return [...new Set(warnings)].slice(0, 2);
}

function etlRuntimeBadge(d: DagflowNodeData, tr: TranslationSelector): { label: string; className: string; title: string } | null {
  switch (d.etl_runtime_state) {
    case "not_configured":
      return {
        label: "Config",
        className: "border-amber-300/80 bg-amber-50 text-amber-700 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200",
        title: tr("Falta configurar este nodo", "This node needs configuration"),
      };
    case "stale_config":
      return {
        label: "Stale",
        className: "border-orange-300/80 bg-orange-50 text-orange-700 dark:border-orange-500/40 dark:bg-orange-500/10 dark:text-orange-200",
        title: tr("La configuración cambió después del último caché", "Configuration changed after the last cache"),
      };
    case "preview_available":
      return null;
    case "cache_available":
      return {
        label: "Cache",
        className: "border-sky-300/80 bg-sky-50 text-sky-700 dark:border-sky-500/40 dark:bg-sky-500/10 dark:text-sky-200",
        title: tr("Caché disponible", "Cache available"),
      };
    case "running":
      return {
        label: "Run",
        className: "border-brand-300/80 bg-brand-50 text-brand-700 dark:border-brand-500/40 dark:bg-brand-500/10 dark:text-brand-200",
        title: tr("Ejecutando ahora", "Running now"),
      };
    case "error":
      return {
        label: "Error",
        className: "border-rose-300/80 bg-rose-50 text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200",
        title: tr("Última ejecución con error", "Last execution failed"),
      };
    default:
      return null;
  }
}

function fileNameFromPath(value: unknown): string {
  const text = String(value ?? "").trim();
  return text.split(/[\\/]/).filter(Boolean).pop() || text;
}

function countMapping(value: unknown): number {
  return value && typeof value === "object" && !Array.isArray(value)
    ? Object.keys(value as Record<string, unknown>).filter(Boolean).length
    : 0;
}

function listLength(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

type TranslationSelector = (es: string, en: string) => string;

function flowStatusLabel(status: NodeVisualStatus | string | null | undefined, tr: TranslationSelector): string {
  const labels: Record<string, [string, string]> = {
    pending: ["Pendiente", "Pending"],
    queued: ["En cola", "Queued"],
    running: ["Ejecutando", "Running"],
    waiting: ["En espera", "Waiting"],
    checking: ["Revisando", "Checking"],
    condition_met: ["Condición cumplida", "Condition met"],
    success: ["Ejecutado", "Completed"],
    failed: ["Falló", "Failed"],
    cancelled: ["Cancelado", "Cancelled"],
    paused: ["Pausado", "Paused"],
    skipped: ["Saltado", "Skipped"],
  };
  const label = status ? labels[status] : undefined;
  return label ? tr(...label) : "";
}

function flowStatusToVisual(status?: NodeVisualStatus | string | null) {
  if (!status) return null;
  if (status === "failed") return "failed";
  return status;
}

function clampProgress(value?: number | null): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function progressColor(
  flowStatus: NodeVisualStatus | string | undefined | null,
  executionStatus: DagflowNodeData["execution_status"] | undefined,
  validationStatus: DagflowNodeData["validation_status"] | undefined,
  hasReadyOutput: boolean,
) {
  if (flowStatus) {
    if (flowStatusShowsActiveProgress(flowStatus)) return "rgb(var(--color-node-running))";
    if (flowStatus === "waiting") return visualStatusHex("waiting");
    if (flowStatus === "condition_met") return visualStatusHex("condition_met");
    if (flowStatus === "queued") return visualStatusHex("queued");
    if (flowStatus === "paused") return visualStatusHex("paused");
    if (flowStatus === "failed" || flowStatus === "cancelled") return "rgb(var(--color-error))";
    if (flowStatus === "skipped") return visualStatusHex("skipped");
    if (flowStatus === "success") return "rgb(var(--node-progress-success))";
    return visualStatusHex("pending");
  }
  if (executionStatus === "running") return "rgb(var(--color-node-running))";
  if (
    executionStatus === "error" ||
    validationStatus === "error"
  ) {
    return "rgb(var(--color-error))";
  }
  if (
    executionStatus === "success" ||
    hasReadyOutput
  ) {
    return "rgb(var(--node-progress-success))";
  }
  if (validationStatus === "warning") return visualStatusHex("pending_config");
  return visualStatusHex("pending");
}

function progressLabel(
  flowStatus: NodeVisualStatus | string | undefined | null,
  executionStatus: DagflowNodeData["execution_status"] | undefined,
  validationStatus: DagflowNodeData["validation_status"] | undefined,
  hasReadyOutput: boolean,
  tr: TranslationSelector,
) {
  if (flowStatus) {
    if (flowStatus === "running") return tr("Ejecutando", "Running");
    if (flowStatus === "checking") return tr("Revisando", "Checking");
    if (flowStatus === "waiting") return tr("En espera", "Waiting");
    if (flowStatus === "condition_met") return tr("Condición cumplida", "Condition met");
    if (flowStatus === "queued") return tr("En cola", "Queued");
    if (flowStatus === "paused") return tr("Pausado", "Paused");
    if (flowStatus === "failed" || flowStatus === "cancelled") return tr("Con error", "Error");
    if (flowStatus === "skipped") return tr("Saltado", "Skipped");
    if (flowStatus === "success") return tr("Ejecutado", "Completed");
    if (flowStatus === "pending") return tr("Pendiente", "Pending");
    return tr("Pendiente", "Pending");
  }
  if (executionStatus === "running") return tr("Ejecutando", "Running");
  if (
    executionStatus === "error" ||
    validationStatus === "error"
  ) {
    return tr("Con error", "Error");
  }
  if (
    executionStatus === "success" ||
    hasReadyOutput
  ) {
    return tr("Ejecutado", "Completed");
  }
  if (validationStatus === "warning") return tr("Pendiente de configuración", "Configuration pending");
  return tr("Pendiente", "Pending");
}

function nodeProgressFromState(
  d: DagflowNodeData,
  flowStatus: NodeVisualStatus | string | undefined | null,
  executionStatus: DagflowNodeData["execution_status"],
): number {
  const explicit = clampProgress(d.flow_execution_progress);
  if (flowStatus) {
    if (flowStatus === "failed" || flowStatus === "cancelled") {
      return explicit !== null ? Math.min(explicit, 99) : 0;
    }
    if (flowStatusShowsActiveProgress(flowStatus)) return explicit ?? 0;
    if (flowStatus === "paused" || flowStatus === "waiting") return 0;
    if (flowStatus === "success" || flowStatus === "skipped") return 100;
    if (flowStatus === "condition_met") return 100;
    if (flowStatus === "waiting" || flowStatus === "checking") return explicit ?? 0;
    if (explicit !== null) return explicit;
    return 0;
  }
  if (executionStatus === "error") return explicit !== null ? Math.min(explicit, 99) : 0;
  if (explicit !== null) return explicit;
  if (executionStatus === "running") return 0;
  if (executionStatus === "success") return 100;
  if (
    d.etl_cache_available ||
    d.etl_preview_available ||
    d.etl_runtime_state === "preview_available" ||
    d.etl_runtime_state === "cache_available"
  ) {
    return 100;
  }
  return 0;
}

function organicRunningProgress(d: DagflowNodeData, measuredProgress: number | null, flowDurationMs: number | null): number {
  if (measuredProgress !== null && measuredProgress > 0) {
    return Math.min(measuredProgress, 99);
  }
  const durationMs =
    typeof flowDurationMs === "number" && Number.isFinite(flowDurationMs)
      ? flowDurationMs
      : 0;
  const seconds = Math.max(0, durationMs / 1000);
  const warmup = Math.min(18, 4 + seconds * 7);
  const cruising = 18 + 68 * (1 - Math.exp(-Math.max(0, seconds - 2) / 28));
  const lateDrift = Math.min(8, Math.log1p(seconds) * 1.6);
  const estimate = seconds < 2 ? warmup : cruising + lateDrift;
  return Math.max(3, Math.min(96, Math.round(estimate)));
}

interface NodePort {
  id?: string;
  label?: string;
  title?: string;
  top?: string;
}

const LOCAL_NODE_RUN_STARTS = new Map<string, number>();
const SENSOR_DISABLED_RETURN_CODE = 76;

const ETL_READ_NODE_TYPES = new Set<NodeType>([
  "etl_read_csv",
  "etl_read_excel",
  "etl_read_parquet",
]);
const UNION_MIN_INPUT_PORT_COUNT = 2;
const UNION_MAX_INPUT_PORT_COUNT = 3;

function CompactNodeTitle({
  label,
  nodeId,
  editable,
  editing,
  onEditingChange,
  onCommit,
}: {
  label: string;
  nodeId: string;
  editable: boolean;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  onCommit?: (nodeId: string, label: string) => void;
}) {
  const tr = useTr();
  const [draft, setDraft] = useState(label);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!editing) setDraft(label);
  }, [editing, label]);

  useEffect(() => {
    if (!editing) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing]);

  const finishEditing = (save: boolean) => {
    const normalized = draft.replace(/\s+/g, " ").trim();
    if (save && normalized && normalized !== label) onCommit?.(nodeId, normalized);
    setDraft(label);
    onEditingChange(false);
  };

  if (editing) {
    return (
      <textarea
        ref={inputRef}
        rows={3}
        value={draft}
        className="nodrag nopan node-title-editor-compact"
        aria-label={tr("Editar nombre del nodo", "Edit node name")}
        onChange={(event) => setDraft(event.target.value)}
        onPointerDown={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onBlur={() => finishEditing(true)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Escape") {
            event.preventDefault();
            finishEditing(false);
          }
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            finishEditing(true);
          }
        }}
      />
    );
  }

  return (
    <div
      className={`node-title-slot-compact${editable ? " has-edit-action" : ""}`}
      title={editable ? tr(`${label} · doble clic para abrir la configuración`, `${label} double click to open settings`) : label}
    >
      {editable && (
        <button
          type="button"
          className="nodrag nopan node-title-edit-compact"
          title={tr("Editar nombre del nodo", "Edit node name")}
          aria-label={tr("Editar nombre del nodo", "Edit node name")}
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onEditingChange(true);
          }}
        >
          <Pencil aria-hidden="true" />
        </button>
      )}
      <span className="node-title node-title-compact">{label}</span>
    </div>
  );
}

function unionInputCount(config: Record<string, unknown> = {}): number {
  const configuredRows = Array.isArray(config.input_paths) ? config.input_paths.length : 0;
  const explicitCount = Number(config.input_count);
  const requestedCount = Number.isFinite(explicitCount) ? explicitCount : configuredRows;
  return Math.max(
    UNION_MIN_INPUT_PORT_COUNT,
    Math.min(UNION_MAX_INPUT_PORT_COUNT, Math.trunc(requestedCount || UNION_MIN_INPUT_PORT_COUNT)),
  );
}

function flowControlLineCount(config: Record<string, unknown> = {}): number {
  return Math.max(2, Math.min(5, Math.trunc(Number(config.branch_count ?? 2) || 2)));
}

function flowControlPortTop(index: number, count: number): string {
  if (count <= 2) return index === 0 ? "40%" : "64%";
  if (count === 3) return ["32%", "52%", "72%"][index] ?? "52%";
  return `${Math.round((20 + index * 64 / (count - 1)) * 100) / 100}%`;
}

function unionNodeHeight(inputCount: number, compact: boolean): number {
  if (inputCount <= 2) return compact ? COMPACT_NODE_HEIGHT : 118;
  const verticalPadding = compact ? 16 : 24;
  const portGap = compact ? 16 : 24;
  const baseHeight = compact ? COMPACT_NODE_HEIGHT : 118;
  return Math.max(baseHeight, verticalPadding * 2 + (inputCount - 1) * portGap);
}

function unionPortTopPx(index: number, count: number, nodeHeight: number, compact: boolean): string {
  const safeCount = Math.max(1, count);
  const topReserve = compact ? (safeCount <= 2 ? 43 : 37) : (safeCount <= 2 ? 46 : 42);
  const bottomReserve = compact ? (safeCount <= 2 ? 43 : 24) : (safeCount <= 2 ? 38 : 22);
  const firstTop = Math.min(topReserve, Math.max(0, nodeHeight / 2));
  const lastTop = Math.max(firstTop, nodeHeight - bottomReserve);
  const step = safeCount <= 1 ? 0 : (lastTop - firstTop) / (safeCount - 1);
  return `${Math.round(firstTop + index * step)}px`;
}

function targetPortsForNode(
  type: NodeType,
  config: Record<string, unknown> = {},
  options: { nodeHeight?: number; compact?: boolean } = {},
): NodePort[] {
  if (ETL_READ_NODE_TYPES.has(type)) {
    return [{ id: "trigger", title: "Trigger de ejecución" }];
  }
  if (type === "etl_join") {
    return [
      { id: "etl-left", label: "L", title: "Dataset izquierdo", top: "38%" },
      { id: "etl-right", label: "R", title: "Dataset derecho", top: "62%" },
    ];
  }
  if (type === "etl_dataset_comparison") {
    return [
      { id: "etl-left", label: "L", title: "Dataset izquierdo", top: "38%" },
      { id: "etl-right", label: "R", title: "Dataset derecho", top: "62%" },
    ];
  }
  if (type === "etl_psi") {
    return [{}];
  }
  if (type === "etl_union") {
    const configuredInputs = unionInputCount(config);
    const compact = Boolean(options.compact);
    const nodeHeight = Math.max(
      options.nodeHeight ?? 0,
      unionNodeHeight(configuredInputs, compact) || (compact ? COMPACT_NODE_HEIGHT : 118),
    );
    return Array.from({ length: configuredInputs }, (_, index) => ({
      id: `etl-input-${index + 1}`,
      label: String(index + 1),
      title: `Dataset ${index + 1}`,
      top: unionPortTopPx(index, configuredInputs, nodeHeight, compact),
    }));
  }
  if (type === "flow_control") {
    if (String(config.mode ?? "join") === "split") {
      return [{ id: "flow-trigger", title: "Entrada que abre las ramas" }];
    }
    const count = flowControlLineCount(config);
    return Array.from({ length: count }, (_, index) => ({
      id: `flow-input-${index + 1}`,
      label: String(index + 1),
      title: `Línea de ejecución ${index + 1}`,
      top: flowControlPortTop(index, count),
    }));
  }
  return [{}];
}

function summarize(
  type: NodeType,
  config: Record<string, unknown>,
  t: (key: MessageKey) => string,
): string {
  switch (type) {
    case "nexo":
      return config.nexo_plan_id
        ? t("node.nexoPlan").replace("{id}", String(config.nexo_plan_id))
        : t("node.configure");
    case "paradox":
      return config.paradox_plan_id
        ? t("node.paradoxPlan").replace("{id}", String(config.paradox_plan_id))
        : t("node.configure");
    case "mimic": {
      if (!config.mimic_plan_id) return t("node.configure");
      const key = config.role === "primary" ? "node.mimicPrimary" : config.role === "lookup" ? "node.mimicLookup" : "node.mimicPlan";
      return t(key).replace("{id}", String(config.mimic_plan_id));
    }
    case "python_project":
      if (!config.project_id) return t("node.configure");
      return `${t("node.projectRef").replace("{id}", String(config.project_id))}${
        config.password_secret_id ? " · vault" : ""
      }`;
    case "python_script":
      if (Array.isArray(config.scripts)) {
        const activeScripts = config.scripts
          .map((item, index) => {
            const record = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
            return {
              path: String(record.path ?? record.script_path ?? ""),
              enabled: record.enabled !== false,
              priority: Number(record.priority ?? index),
              index,
            };
          })
          .filter((item) => item.enabled && item.path.trim())
          .sort((a, b) => {
            const priorityA = Number.isFinite(a.priority) ? a.priority : a.index;
            const priorityB = Number.isFinite(b.priority) ? b.priority : b.index;
            return priorityA - priorityB || a.index - b.index;
          });
        if (activeScripts.length) {
          const firstPath = activeScripts[0].path;
          const firstName = firstPath.split(/[\\/]/).pop() || firstPath;
          return `${activeScripts.length} scripts · ${firstName}`;
        }
      }
      return (config.script_path as string) || t("node.configure");
    case "shell_command":
      {
        const mode = shellMode(config);
        if (mode === "batch") {
          const files = shellBatchFiles(config);
          return files.length ? `${files.length} .bat · ${files[0].split(/[\\/]/).pop()}` : t("node.configure");
        }
        if (mode !== "protected") {
          return String(config.command ?? "").trim() ? { cmd: "CMD", powershell: "PowerShell", bash: "Bash" }[mode] : t("node.configure");
        }
        const steps = String(config.command ?? "")
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line && !line.startsWith("#"));
        return steps.length ? `${steps.length} paso(s) · ${steps[0]}` : t("node.configure");
      }
    case "wait":
      return `${config.seconds ?? 0}s`;
    case "http_request":
      return `${(config.method as string) || "GET"} ${(config.url as string) || ""}`;
    case "send_email": {
      if (config.message_mode === "by_result" && config.share_recipients === false) {
        return t("node.emailRecipientsByResult");
      }
      const to = config.to as string | string[] | undefined;
      const toStr = Array.isArray(to) ? to.join(", ") : to ?? "";
      return toStr ? `Tulki Outlook → ${toStr}` : t("node.configure");
    }
    case "sub_workflow":
      return config.workflow_id
        ? t("node.workflowRef").replace("{id}", String(config.workflow_id))
        : t("node.configure");
    case "query_lz":
      return config.connection_id
        ? `Impala · ${t("node.connectionRef").replace("{id}", String(config.connection_id))}`
        : t("node.configureImpala");
    case "data_quality_lz": {
      const count = (config.configuration_mode === "simple" || (!config.configuration_mode && !(config.tables as unknown[])?.length)) && typeof config.simple_tables === "string"
        ? new Set(config.simple_tables.split(/[\n,;]/).map((name) => name.trim().toLowerCase()).filter(Boolean)).size
        : Array.isArray(config.tables) ? config.tables.length : 0;
      return count ? `${count} tabla(s) · calidad SQL` : t("node.configureImpala");
    }
    case "table_ingestion_stats": {
      const tables = Array.isArray(config.tables)
        ? config.tables.map(String).filter(Boolean)
        : String(config.tables ?? "").split(/[\n,;]/).map((item) => item.trim()).filter(Boolean);
      return tables.length
        ? `${tables.length} tabla(s) · SHOW TABLE STATS`
        : t("node.configureImpala");
    }
    case "harbor": {
      const operation = String(config.operation ?? "migrate_to_cdp");
      const labels: Record<string, string> = {
        migrate_to_cdp: "OnPrem → CDP",
        migrate_to_onprem: "CDP → OnPrem",
        download_onprem: "Download OnPrem",
        download_cdp: "Download CDP",
        list_partitions: "Particiones",
      };
      const firstTable = String(config.source_table ?? "")
        .split(/[\n,;]/)
        .map((item) => item.trim())
        .find(Boolean);
      return firstTable
        ? `Harbor · ${labels[operation] ?? operation} · ${firstTable}`
        : t("node.configureHarbor");
    }
    case "sparky": {
      const uploadMode = String(config.upload_mode ?? "dataframe");
      const sourceLabel = uploadMode === "dataframe" ? "Dataset" : uploadMode.toUpperCase();
      const targetTable = String(config.target_table ?? "").trim();
      return targetTable ? `Sparky · ${sourceLabel} -> ${targetTable}` : "Configura Sparky";
    }
    case "run_cdp_job":
      return config.job_name
        ? `${config.job_name} · ${config.project_name || "CDP"}`
        : t("node.selectCdpJob");
    case "atlas_generator_yaml": {
      const yamlPath = String(config.yaml_path ?? "");
      const fileName = yamlPath.split(/[\\/]/).filter(Boolean).pop();
      const modules = Array.isArray(config.selected_modules) ? config.selected_modules.length : 0;
      return fileName
        ? `Atlas · ${fileName}${modules ? ` · ${modules} modules` : ""}`
        : t("node.configureAtlasYaml");
    }
    case "branch":
      return (config.expression as string) || t("node.branchSummary");
    case "sensor": {
      const sensorType = (config.sensor_type as string) || "query_lz_ingestion";
      if (sensorType === TABLE_CONDITION) {
        const table = String(config.condition_table ?? "");
        return table ? `Condición · ${table}` : t("node.configureImpala");
      }
      if (sensorType === "recurrence") {
        if (String(config.recurrence_mode ?? "interval") === "once") return "Recurrencia · una vez";
        const intervalSeconds = Math.max(1, Number(config.poke_interval_seconds ?? 300) || 300);
        return `Recurrencia · cada ${formatDurationMs(intervalSeconds * 1000)}`;
      }
      if (sensorType === "query_lz_ingestion") {
        const mode = (config.ingestion_mode as string) || "parameters";
        if (mode === "table_has_date") {
          const table = String(config.table ?? config.stats_table ?? "");
          return table
            ? `Última ingestión · ${table}`
            : t("node.configureImpala");
        }
        if (mode === "compare_tables") {
          const sourceTable = String(config.source_table ?? "");
          const targetTable = String(config.target_table ?? "");
          return sourceTable || targetTable
            ? `Última ingestión · ${sourceTable || "fuente"} → ${targetTable || "resultado"}`
            : t("node.configureImpala");
        }
        return config.connection_id
          ? `Última ingestión · ${t("node.connectionRef").replace("{id}", String(config.connection_id))}`
          : t("node.configureImpala");
      }
      return t("node.sensorSummary");
    }
    case "sensor_control": {
      const action = String(config.action ?? "pause") === "resume" ? "Reactivar" : "Pausar";
      const scope = String(config.target_scope ?? "all") === "selected" ? "sensores elegidos" : "rama conectada";
      const resumePolicy = String(config.resume_policy ?? "manual");
      const resumeLabel =
        resumePolicy === "in_1_hour"
          ? " · reactivar en 1h"
          : resumePolicy === "in_4_hours"
            ? " · reactivar en 4h"
            : resumePolicy === "next_day"
              ? " · reactivar mañana"
              : resumePolicy === "next_business_day"
                ? " · reactivar día hábil"
                : resumePolicy === "in_x_days"
                  ? ` · reactivar en ${Math.max(1, Number(config.resume_days ?? 1) || 1)} días`
                  : resumePolicy === "in_7_days"
                    ? " · reactivar en 7 días"
                    : "";
      return action === "Pausar"
        ? `${action} ${scope}${resumeLabel}`
        : `${action} ${scope}`;
    }
    case "flow_control": {
      const mode = String(config.mode ?? "join") === "split" ? "Dividir" : "Unir";
      const count = flowControlLineCount(config);
      return `${mode} ${count} líneas`;
    }
    case "human_approval": {
      const title = String(config.title ?? "").trim();
      const timeout = Math.max(0, Number(config.timeout_minutes ?? 0) || 0);
      return `${title || "Decisión manual"}${timeout ? ` · ${timeout} min` : " · sin vencimiento"}`;
    }
    case "super_node":
      return `${Array.isArray(config.internal_nodes) ? config.internal_nodes.length : 0} nodos`;
    case "etl_read_csv":
    case "etl_read_excel":
    case "etl_read_parquet":
      return fileNameFromPath(config.path) || t("node.configure");
    case "etl_write_csv":
    case "etl_write_excel":
    case "etl_write_parquet":
      return fileNameFromPath(config.output_path) || t("node.configure");
    case "etl_join": {
      const keys = listLength(config.on) || Math.max(listLength(config.left_on), listLength(config.right_on));
      return `${String(config.how ?? "inner")} · ${keys || 0} llave(s)`;
    }
    case "etl_dataset_comparison":
      return `${countMapping(config.key_map) || listLength(config.keys)} llave(s) · ${countMapping(config.column_map)} columna(s)`;
    case "etl_union":
      return Array.isArray(config.input_paths) ? `${unionInputCount(config)} dataset(s)` : t("node.configure");
    case "etl_group_by":
      return `${listLength(config.keys)} llave(s) · ${listLength(config.aggregations)} agregación(es)`;
    case "etl_table_preview":
      return Number(config.limit ?? 10_000) <= 0 ? "Todas las filas" : `${config.limit ?? 10_000} rows`;
    case "etl_data_quality_profile":
    case "etl_missing_values":
    case "etl_duplicate_analysis":
    case "etl_psi":
    case "etl_model_backtesting":
      return config.input_path ? "Reporte visual" : t("node.configure");
    case "etl_model_scoring":
      return `${listLength(config.feature_columns ?? config.columns)} variable(s)`;
    case "etl_select_columns":
      return `${listLength(config.columns)} columna(s)`;
    case "etl_rename_columns":
      return `${countMapping(config.columns)} renombre(s)`;
    case "etl_filter_rows":
      return `${listLength(config.filters)} filtro(s)`;
    case "etl_sort_rows":
      return `${listLength(config.columns)} orden(es)`;
    case "etl_cast_types":
      return `${countMapping(config.types)} cast(s)`;
    case "etl_add_column":
      return String(config.name ?? "") || t("node.configure");
    case "etl_drop_duplicates":
      return listLength(config.subset) ? `${listLength(config.subset)} columna(s)` : "Todas las columnas";
    default:
      return "";
  }
}

function DagflowNode({ id, data, selected }: NodeProps) {
  const tr = useTr();
  const d = data as DagflowNodeData;
  const { t } = useLanguage();
  const { theme } = useTheme();
  const runtimeResetActive = d.runtime_reset_active === true;
  const runtimeHydrating = !runtimeResetActive && d.runtime_hydrating === true;
  const flowStatus = runtimeResetActive ? undefined : d.flow_execution_status;
  const rawFlowVisualStatus = (
    runtimeResetActive
      ? undefined
      : stableFlowVisualStatus(flowStatus, d.flow_execution_visual_status)
  ) as NodeVisualStatus | string | undefined;
  const validationStatus = d.validation_status ?? "valid";
  const executionStatus = runtimeResetActive ? "idle" : d.execution_status ?? "idle";
  const hasCurrentValidationIssue = validationStatus === "error" || validationStatus === "warning";
  const displayFlowStatus = rawFlowVisualStatus;
  const isFlowRunning = flowStatusShowsActiveProgress(displayFlowStatus);
  const isNodeRunning = !runtimeResetActive && (isFlowRunning || flowExecutionIsRunning(d));
  const localRunStartedAtRef = useRef<number | null>(LOCAL_NODE_RUN_STARTS.get(id) ?? null);
  const sensorToggleLastPointerUpRef = useRef(0);
  const [runtimeClockMs, setRuntimeClockMs] = useState(() => Date.now());
  useEffect(() => {
    if (!isNodeRunning) {
      localRunStartedAtRef.current = null;
      LOCAL_NODE_RUN_STARTS.delete(id);
      return undefined;
    }
    if (parseTimestampMs(d.flow_execution_started_at) === null) {
      const startedAt = LOCAL_NODE_RUN_STARTS.get(id) ?? Date.now();
      LOCAL_NODE_RUN_STARTS.set(id, startedAt);
      localRunStartedAtRef.current = startedAt;
    } else {
      LOCAL_NODE_RUN_STARTS.delete(id);
      localRunStartedAtRef.current = null;
    }
    setRuntimeClockMs(Date.now());
    const timer = window.setInterval(() => {
      setRuntimeClockMs(Date.now());
    }, 100);
    return () => window.clearInterval(timer);
  }, [d.flow_execution_started_at, id, isNodeRunning]);
  const flowDurationMs = flowExecutionDurationMs(
    d,
    localRunStartedAtRef.current,
    typeof d.flow_execution_clock === "number" && Number.isFinite(d.flow_execution_clock)
      ? d.flow_execution_clock
      : runtimeClockMs,
  );
  const hasReusedResult = !runtimeResetActive && !isNodeRunning && d.flow_execution_cache_reused === true;
  const isReused = hasReusedResult && d.flow_execution_show_reused === true;
  const displayFlowDurationMs = runtimeResetActive ? null : hasReusedResult ? d.flow_execution_reused_duration_ms ?? null : flowDurationMs;
  const meta = NODE_META[d.type];
  if (!meta) return null;
  const Icon = meta.icon;
  const isDark = theme === "dark";
  const c = isDark ? meta.darkColor : meta.color;
  const isEtl = isEtlNodeType(d.type);
  const isCompact = Boolean(d.compact);
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);
  const [titleEditing, setTitleEditing] = useState(false);
  const nodeDescription = String(d.description ?? "").trim();
  const isFlowSuccess = !runtimeResetActive && (flowStatus === "success" || rawFlowVisualStatus === "condition_met");
  const isFlowError = !runtimeResetActive && (flowStatus === "failed" || flowStatus === "cancelled");
  const hasCurrentFlowStatus = !runtimeResetActive && Boolean(flowStatus);
  const isNodePreparing =
    hasCurrentFlowStatus &&
    nodeShouldShowPreparing(d.flow_execution_preparing, displayFlowStatus);
  const isSensorWaiting = d.type === "sensor" && rawFlowVisualStatus === "waiting";
  const isSensorChecking = d.type === "sensor" && rawFlowVisualStatus === "checking";
  const isSensorConfiguredPaused = d.type === "sensor" && d.config?.enabled === false;
  const isSensorPaused =
    rawFlowVisualStatus === "paused" ||
    isSensorConfiguredPaused ||
    (d.type === "sensor" &&
      flowStatus === "skipped" &&
      Number(d.flow_execution_return_code) === SENSOR_DISABLED_RETURN_CODE);
  const hasHistoricalSuccess = !hasCurrentFlowStatus && executionStatus === "success";
  const hasHistoricalError = !hasCurrentFlowStatus && executionStatus === "error";
  const isNodeFailure =
    flowStatus === "failed" ||
    flowStatus === "cancelled" ||
    hasHistoricalError;
  const hasReadyOutput =
    !runtimeResetActive &&
    Boolean(
      d.etl_cache_available ||
        d.etl_preview_available ||
        d.etl_runtime_state === "preview_available" ||
        d.etl_runtime_state === "cache_available",
    );
  const flowVisualToken = flowStatusToVisual(displayFlowStatus);
  const effectiveStatus =
    flowStatusShowsActiveProgress(displayFlowStatus)
      ? "running"
      : displayFlowStatus === "failed"
        ? "error"
        : displayFlowStatus === "success"
          ? "success"
          : validationStatus === "error"
            ? "error"
            : validationStatus === "warning"
              ? "idle"
              : executionStatus !== "idle"
                ? executionStatus
                : "idle";
  const StatusIcon =
    runtimeHydrating
      ? Loader2
      : isNodeRunning
      ? Activity
      : isSensorPaused
        ? PauseCircle
      : isSensorWaiting
        ? Clock
      : effectiveStatus === "error" || displayFlowStatus === "failed"
        ? AlertTriangle
        : displayFlowStatus === "pending"
          ? Clock
        : validationStatus === "warning"
          ? AlertTriangle
        : effectiveStatus === "success"
          ? CheckCircle2
        : Clock;
  const statusLabel =
    runtimeHydrating
      ? tr("Sincronizando", "Syncing")
      : isSensorPaused
      ? tr("Pausado", "Paused")
      : isSensorChecking
      ? tr("Revisando", "Checking")
      : isSensorWaiting
      ? tr("En espera", "Waiting")
      : displayFlowStatus
      ? flowStatusLabel(displayFlowStatus, tr)
      : executionStatus === "running"
      ? isEtl
        ? tr("Ejecutando", "Running")
        : tr("Ejecutando", "Running")
      : effectiveStatus === "error"
        ? t("node.error")
        : validationStatus === "warning"
          ? isEtl
            ? tr("No configurado", "Not configured")
            : t("node.pendingConfig")
          : isEtl && hasReadyOutput
            ? tr("Datos listos", "Data ready")
          : tr("Pendiente", "Pending");
  const validationColor =
    runtimeHydrating
      ? "rgb(var(--ink-muted))"
      : isNodeRunning
      ? "rgb(var(--color-node-running))"
      : isSensorPaused || isSensorWaiting
      ? visualStatusHex("pending")
      : validationStatus === "error"
      ? visualStatusHex("error")
      : validationStatus === "warning"
        ? visualStatusHex("pending_config")
        : flowVisualToken
          ? visualStatusHex(flowVisualToken)
          : executionStatus === "success"
          ? visualStatusHex("success")
        : visualStatusHex("pending");
  const handleStyle = {
    borderColor: c,
    width: 12,
    height: 12,
    minWidth: 12,
    minHeight: 12,
    maxWidth: 12,
    maxHeight: 12,
    padding: 0,
    borderWidth: 2,
    borderRadius: "999px",
    background: isDark ? "rgb(var(--flow-canvas-alt))" : "#ffffff",
    zIndex: 30,
  };
  const targetHandleStyle = { ...handleStyle, left: -6 };
  const sourceHandleStyle = { ...handleStyle, right: -6 };
  const labeledTargetHandleStyle = {
    ...handleStyle,
    left: -6,
    background: isDark ? "rgb(var(--bg-panel))" : "#ffffff",
  };
  const conditionalTrueHandleStyle = { ...sourceHandleStyle, top: "42%" };
  const conditionalFalseHandleStyle = { ...sourceHandleStyle, top: "62%" };
  const isBranch = d.type === "branch";
  const isSensor = d.type === "sensor";
  const isHumanApproval = d.type === "human_approval";
  const hasConditionalOutputs = isBranch || isSensor || isHumanApproval;
  const conditionalHandlePrefix = isBranch ? "branch" : isSensor ? "sensor" : "approval";
  const sensorOutputMode = isSensor ? normalizeSensorOutputMode(d.config) : "both";
  const showTrueOutput = isBranch || isHumanApproval || (isSensor && sensorOutputMode !== "false");
  const showFalseOutput = isBranch || isHumanApproval || (isSensor && sensorOutputMode !== "true");
  const conditionalTrueTop = showTrueOutput && showFalseOutput ? "42%" : "52%";
  const conditionalFalseTop = showTrueOutput && showFalseOutput ? "62%" : "52%";
  const isUnion = d.type === "etl_union";
  const unionInputs = isUnion ? unionInputCount(d.config) : 0;
  const compactUnionHeight = isUnion
    ? Math.max(unionNodeHeight(unionInputs, true), COMPACT_NODE_HEIGHT)
    : COMPACT_NODE_HEIGHT;
  const expandedUnionMinHeight = isUnion ? unionNodeHeight(unionInputs, false) : 0;
  const targetPorts = targetPortsForNode(d.type, d.config, {
    compact: isCompact,
    nodeHeight: isCompact ? compactUnionHeight : expandedUnionMinHeight,
  });
  const isFlowControl = d.type === "flow_control";
  const flowControlMode = isFlowControl && String(d.config.mode ?? "join") === "split" ? "split" : "join";
  const flowControlLines = isFlowControl ? flowControlLineCount(d.config) : 0;
  // A runtime reset clears execution/cache history, but the schema inferred
  // from the current node configuration remains valid and must stay visible.
  const etlColumnCount = Array.isArray(d.etl_schema_columns) ? d.etl_schema_columns.length : 0;
  const etlSchemaSource = d.etl_schema_source ?? "unknown";
  const etlStateLabel = isEtl
    ? etlColumnCount > 0
      ? `${etlColumnCount} cols`
      : d.etl_schema_message
        ? tr("Sin columnas", "No columns")
        : tr("Pendiente", "Pending")
    : "";
  const etlSourceLabel: Record<string, string> = {
    cache: tr("Listo", "Ready"),
    file: tr("Archivo", "File"),
    derived: tr("Derivado", "Derived"),
    unknown: tr("Pendiente", "Pending"),
  };
  const etlWarnings = !runtimeResetActive && isEtl ? etlPerformanceWarnings(d, tr) : [];
  const etlBadge = !runtimeResetActive && isEtl ? etlRuntimeBadge(d, tr) : null;
  const explicitProgress = runtimeResetActive ? null : clampProgress(d.flow_execution_progress);
  const qualityProgress = d.type === "data_quality_lz" && !runtimeResetActive ? d.flow_quality_progress : null;
  const qualityHasTable = Boolean(qualityProgress && Number(qualityProgress.table_index) > 0 && Number(qualityProgress.checks_total) > 0);
  const qualityPosition = qualityHasTable
    ? `${qualityProgress!.table_index}T`
    : null;
  const qualityChecks = qualityHasTable
    ? `${qualityProgress!.checks_completed ?? 0}/${qualityProgress!.checks_total}`
    : qualityProgress ? `${qualityProgress.completed}/${qualityProgress.total}` : null;
  const qualityElapsed = formatDurationMs(displayFlowDurationMs);
  const qualityProgressText = qualityProgress && qualityProgress.total > 0
    ? `${qualityPosition ? `${qualityPosition} · ` : ""}${qualityChecks}`
    : null;
  const hasMeasuredProgress = explicitProgress !== null && explicitProgress > 0;
  const hasActiveFlowProgress =
    isNodeRunning &&
    (flowStatusShowsActiveProgress(displayFlowStatus) || flowStatusShowsActiveProgress(flowStatus));
  const nodeProgress =
    hasActiveFlowProgress
      ? d.type === "data_quality_lz" ? explicitProgress ?? 0 : organicRunningProgress(d, explicitProgress, displayFlowDurationMs)
      : nodeProgressFromState(d, displayFlowStatus, executionStatus);
  const hasVisibleRunningProgress = hasActiveFlowProgress;
  const nodeProgressFillWidth =
    isSensorPaused || isSensorWaiting
      ? 0
      : isNodeFailure
      ? d.type === "data_quality_lz" ? Math.min(nodeProgress, 99) : Math.max(12, Math.min(nodeProgress, 99))
      : isNodePreparing
        ? 24
      : hasMeasuredProgress || hasVisibleRunningProgress || isFlowSuccess || executionStatus === "success" || hasReadyOutput
        ? nodeProgress
        : 0;
  const loopIteration = Number(d.flow_loop_iteration ?? 0);
  const loopTotal = Number(d.flow_loop_total ?? 0);
  const loopValue = String(d.flow_loop_label ?? "").trim();
  const compactLoopValue =
    loopValue.length > 18 ? `${loopValue.slice(0, 17)}…` : loopValue;
  const loopIterationText =
    d.flow_loop_active === true &&
    Number.isInteger(loopIteration) &&
    Number.isInteger(loopTotal) &&
    loopIteration > 0 &&
    loopTotal > 0
      ? `${tr("Iteración", "Iteration")} ${Math.min(loopIteration, loopTotal)}/${loopTotal}${
          loopValue ? ` · ${tr("Valor", "Value")}: ${loopValue}` : ""
        }`
      : null;
  const nodeProgressValueLabel =
    qualityProgressText ?? (runtimeHydrating
      ? tr("Sincronizando", "Syncing")
      : loopIterationText
        ? loopIterationText
        : isNodeFailure
          ? displayFlowStatus === "cancelled"
            ? tr("Cancelado", "Cancelled")
            : tr("Falló", "Failed")
        : isSensorPaused
          ? tr("Pausado", "Paused")
        : isSensorWaiting
          ? tr("En espera", "Waiting")
        : hasActiveFlowProgress
          ? tr("En vivo", "Live")
        : isNodePreparing
          ? tr("Preparando", "Preparing")
        : displayFlowStatus === "checking"
          ? tr("Revisando", "Checking")
        : displayFlowStatus === "pending"
          ? tr("Pendiente", "Pending")
          : displayFlowStatus === "queued"
            ? tr("En cola", "Queued")
          : displayFlowStatus === "waiting"
            ? tr("En espera", "Waiting")
          : displayFlowStatus === "condition_met"
            ? "OK"
          : displayFlowStatus === "success"
            ? "OK"
          : displayFlowStatus === "skipped"
              ? tr("Omitido", "Skipped")
              : executionStatus === "success" || hasReadyOutput
                ? "OK"
              : hasMeasuredProgress
                ? `${nodeProgress}%`
                : tr("Pendiente", "Pending"));
  const compactProgressValueLabel =
    isEtl &&
    !hasCurrentFlowStatus &&
    executionStatus === "idle" &&
    etlColumnCount > 0
      ? etlStateLabel
      : nodeProgressValueLabel;
  const originalDurationLabel = formatDurationMs(displayFlowDurationMs);
  const flowDurationLabel = isReused
    ? `${tr("Reutilizado", "Reused")} · ${originalDurationLabel || "—"}`
    : d.type === "loop_end" && originalDurationLabel
      ? `${tr("Total", "Total")} · ${originalDurationLabel}`
      : originalDurationLabel;
  const flowDurationTitle = flowDurationLabel
    ? isReused
      ? `${tr("Resultado reutilizado", "Reused result")}${d.flow_execution_reused_from_execution_id ? ` · #${d.flow_execution_reused_from_execution_id}` : ""}. ${tr("Duración original", "Original duration")}: ${originalDurationLabel || tr("no disponible", "unavailable")}. ${tr("No se volvió a ejecutar en esta corrida.", "Not executed again in this run.")}`
      : `${tr("Tiempo de ejecución", "Execution time")}: ${flowDurationLabel}${isNodeRunning ? tr(" (en vivo)", " (live)") : ""}`
    : undefined;
  const sensorNextCheckLabel = d.type === "sensor" ? formatClockTime(d.sensor_next_check_at) : "";
  const sensorFooterStatus =
    isSensorPaused
      ? tr("Pausado", "Paused")
      : isSensorChecking
      ? tr("Revisando", "Checking")
      : isSensorWaiting
      ? sensorNextCheckLabel
        ? `${tr("En espera", "Waiting")} · ${sensorNextCheckLabel}`
        : tr("En espera", "Waiting")
      : displayFlowStatus
        ? flowStatusLabel(displayFlowStatus, tr)
        : statusLabel;
  const nodeProgressColor = progressColor(
    isSensorPaused ? "paused" : isSensorWaiting ? "waiting" : displayFlowStatus,
    executionStatus,
    validationStatus,
    hasReadyOutput,
  );
  const nodeProgressLabel = isSensorPaused
    ? tr("Pausado", "Paused")
    : isSensorWaiting
    ? tr("En espera", "Waiting")
    : progressLabel(
        displayFlowStatus,
        executionStatus,
        validationStatus,
        hasReadyOutput,
        tr,
      );
  const qualityProgressTitle = qualityProgress && qualityProgress.total > 0
    ? `${qualityProgress.table_name ? `${tr("Tabla", "Table")} ${qualityProgress.table_index}/${qualityProgress.table_total}: ${qualityProgress.table_name}. ` : ""}${qualityProgress.period_label ? `${tr("Período", "Period")} ${qualityProgress.period_index}/${qualityProgress.period_total}: ${qualityProgress.period_label}. ` : ""}${qualityChecks} ${tr("controles finalizados en esta tabla y período", "checks completed for this table and period")}. ${tr("Avance global", "Overall progress")}: ${qualityProgress.completed}/${qualityProgress.total}${qualityElapsed ? ` · ${qualityElapsed}` : ""}`
    : null;
  const canPreview = !runtimeResetActive && hasReadyOutput;
  const typeLabel = t(meta.labelKey);
  const displayLabel =
    d.type === "etl_data_quality_profile" && d.label.trim().toLowerCase() === "data quality profile"
      ? typeLabel
      : d.label;
  const sourceHandles = hasConditionalOutputs ? (
    <>
      {showTrueOutput && <span
        aria-hidden="true"
        className="pointer-events-none absolute right-2 z-20 -translate-y-1/2 text-[7px] font-black text-emerald-600 dark:text-emerald-300"
        style={{ top: conditionalTrueTop }}
      >
        {isHumanApproval ? "A" : "T"}
      </span>}
      {showTrueOutput && <Handle
        className="dagflow-handle"
        id={`${conditionalHandlePrefix}-true`}
        type="source"
        position={Position.Right}
        title={isHumanApproval
          ? tr(`Salida APROBADO de ${displayLabel}`, `${displayLabel} APPROVED output`)
          : tr(`Salida TRUE de ${displayLabel}: la condición se cumplió`, `${displayLabel} output TRUE: condition was met`)}
        style={{
          ...conditionalTrueHandleStyle,
          top: conditionalTrueTop,
          borderColor: "rgb(var(--color-success))",
          background: "rgb(var(--color-success) / 0.18)",
        }}
      />}
      {showFalseOutput && <span
        aria-hidden="true"
        className="pointer-events-none absolute right-2 z-20 -translate-y-1/2 text-[7px] font-black text-rose-600 dark:text-rose-300"
        style={{ top: conditionalFalseTop }}
      >
        {isHumanApproval ? "R" : "F"}
      </span>}
      {showFalseOutput && <Handle
        className="dagflow-handle"
        id={`${conditionalHandlePrefix}-false`}
        type="source"
        position={Position.Right}
        title={isHumanApproval
          ? tr(`Salida RECHAZADO de ${displayLabel}`, `${displayLabel} REJECTED output`)
          : tr(`Salida FALSE de ${displayLabel}: la evaluación terminó sin coincidencias`, `FALSE output from ${displayLabel}: evaluation ended with no matches`)}
        style={{
          ...conditionalFalseHandleStyle,
          top: conditionalFalseTop,
          borderColor: "rgb(var(--color-error))",
          background: "rgb(var(--color-error) / 0.16)",
        }}
      />}
    </>
  ) : isFlowControl && flowControlMode === "split" ? (
    <>
      {Array.from({ length: flowControlLines }, (_, index) => {
        const top = flowControlPortTop(index, flowControlLines);
        return (
          <Fragment key={`flow-output-${index + 1}`}>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute right-2 z-20 flex h-4 min-w-4 -translate-y-1/2 items-center justify-center rounded-full border border-line bg-bg-panel/95 px-1 font-mono text-[8px] font-bold shadow-sm"
              style={{ top, color: c, borderColor: hexToRgba(c, isDark ? 0.5 : 0.32) }}
            >
              {index + 1}
            </span>
            <Handle
              className="dagflow-handle"
              id={`flow-output-${index + 1}`}
              type="source"
              position={Position.Right}
              title={`${tr("Rama paralela", "Parallel branch")} ${index + 1}`}
              style={{ ...sourceHandleStyle, top }}
            />
          </Fragment>
        );
      })}
    </>
  ) : (
    <Handle
      className="dagflow-handle"
      id={isFlowControl ? "flow-joined" : undefined}
      type="source"
      position={Position.Right}
      title={`Salida de ${displayLabel}`}
      style={sourceHandleStyle}
    />
  );
  const showTypeLabel = displayLabel.trim().toLowerCase() !== typeLabel.trim().toLowerCase();
  const descriptionBlock =
    !isCompact && nodeDescription ? (
      <div className="nodrag nopan mt-1.5">
        <button
          type="button"
          className="inline-flex max-w-full items-center gap-1 rounded border border-line bg-bg-input/70 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-ink-muted transition hover:border-current/30 hover:text-ink-primary"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setDescriptionExpanded((expanded) => !expanded);
          }}
          title={descriptionExpanded ? tr("Ocultar descripción", "Hide description") : tr("Mostrar descripción", "Show description")}
          aria-expanded={descriptionExpanded}
        >
          <ChevronDown className={"h-3 w-3 shrink-0 transition " + (descriptionExpanded ? "rotate-180" : "")} />
          <span className="truncate"><T es={"Descripción"} en={"Description"} /></span>
        </button>
        {descriptionExpanded && (
          <p
            className="mt-1.5 max-h-24 overflow-auto rounded-md border px-2 py-1.5 text-[10px] font-medium leading-4 text-ink-secondary"
            style={{
              borderColor: hexToRgba(c, isDark ? 0.28 : 0.18),
              background: hexToRgba(c, isDark ? 0.08 : 0.05),
            }}
          >
            {nodeDescription}
          </p>
        )}
      </div>
    ) : null;
  if (d.type === "super_node" && !isCompact) {
    const childCount = Array.isArray(d.config?.internal_nodes) ? d.config.internal_nodes.length : 0;
    return (
      <div
        className={
          "dagflow-node relative min-w-[210px] max-w-[230px] overflow-visible rounded-lg border bg-bg-panel transition-all duration-150 " +
          (selected ? "" : "border-line")
        }
        style={{
          borderColor: selected ? c : hexToRgba(c, isDark ? 0.34 : 0.24),
          boxShadow: selected
            ? `0 0 0 1px ${hexToRgba(c, 0.72)}, 0 12px 28px -14px ${hexToRgba(c, 0.7)}`
            : isDark
              ? `0 0 0 1px ${hexToRgba(c, 0.18)}, 0 18px 34px -24px rgba(0,0,0,0.72)`
              : `0 12px 26px -18px ${hexToRgba(c, 0.44)}`,
        }}
      >
        <Handle
          className="dagflow-handle"
          type="target"
          position={Position.Left}
          title={`${tr("Entrada de", "Input to")} ${displayLabel}`}
          style={targetHandleStyle}
        />
        <Handle
          className="dagflow-handle"
          type="source"
          position={Position.Right}
          title={`Salida de ${displayLabel}`}
          style={sourceHandleStyle}
        />
        <div
          className="absolute inset-y-0 left-0 w-1 rounded-l-lg"
          style={{ background: `linear-gradient(180deg, ${c}, ${hexToRgba(c, 0.44)})` }}
        />
        <div className="px-3 py-3 pl-4">
          <div className="flex items-center gap-2">
            <span
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border"
              style={{
                color: c,
                borderColor: hexToRgba(c, isDark ? 0.42 : 0.28),
                background: isDark ? hexToRgba(c, 0.14) : hexToRgba(c, 0.1),
              }}
            >
              <Icon className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-[13px] font-bold text-ink-primary">{displayLabel}</div>
              <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
                <T es={"Super nodo"} en={"Super node"} />
              </div>
            </div>
          </div>
          {descriptionBlock}
          <div className="mt-3 flex items-center justify-between gap-2">
            <span className="truncate text-xs text-ink-muted"><T es={"Doble clic para abrir"} en={"Double click to open"} /></span>
            <span
              className="rounded-full border px-2 py-1 text-[10px] font-bold text-ink-muted"
              style={{ borderColor: hexToRgba(c, isDark ? 0.35 : 0.24), background: hexToRgba(c, isDark ? 0.08 : 0.06) }}
            >
              {childCount} <T es={"nodos"} en={"nodes"} />
            </span>
          </div>
        </div>
      </div>
    );
  }
  const statusTitle =
    (runtimeHydrating ? tr("Sincronizando el estado guardado", "Syncing saved state") : "") ||
    d.validation_message ||
    (isSensorWaiting && sensorNextCheckLabel
      ? `${tr("Próxima verificación", "Next check")}: ${sensorNextCheckLabel}`
      : "") ||
    (displayFlowStatus
      ? flowStatusLabel(displayFlowStatus, tr)
      : validationStatus === "valid"
        ? statusLabel
        : validationStatus === "warning"
          ? t("node.pendingConfig")
          : t("node.error"));
  const canToggleSensor = d.type === "sensor" && typeof d.on_sensor_toggle === "function";
  const sensorToggleLoading = d.type === "sensor" && Boolean(d.sensor_toggle_loading);
  const sensorToggleError = d.type === "sensor" ? String(d.sensor_toggle_error ?? "") : "";
  const sensorControlDisabled = !canToggleSensor || sensorToggleLoading;
  const sensorControlTitle =
    sensorToggleError ||
    (isSensorConfiguredPaused ? tr("Activar sensor", "Enable sensor") : tr("Pausar sensor", "Pause sensor"));
  const triggerSensorToggle = () => {
    if (sensorControlDisabled) return;
    d.on_sensor_toggle?.(id, isSensorConfiguredPaused);
  };
  const sensorControl = d.type === "sensor" && !isCompact ? (
    <span
      role="button"
      tabIndex={sensorControlDisabled ? -1 : 0}
      aria-disabled={sensorControlDisabled}
      className={
        "nodrag nopan absolute z-50 inline-flex items-center justify-center rounded border font-black uppercase leading-none tracking-normal shadow-sm transition " +
        "left-1 top-1 h-4 max-w-[58px] gap-0.5 px-1 text-[7px] " +
        (!sensorControlDisabled ? "cursor-pointer hover:-translate-y-0.5 hover:shadow-card" : "cursor-default") +
        (sensorToggleError ? " border-rose-300 bg-rose-100 text-rose-800 dark:border-rose-400/60 dark:bg-rose-950 dark:text-rose-100"
          : isSensorConfiguredPaused
            ? " border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-500/60 dark:bg-slate-950 dark:text-slate-100"
            : " border-emerald-300 bg-emerald-100 text-emerald-800 dark:border-emerald-400/60 dark:bg-emerald-950 dark:text-emerald-100")
      }
      title={sensorControlTitle}
      aria-label={sensorControlTitle}
      onPointerDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (event.button !== 0) return;
        sensorToggleLastPointerUpRef.current = window.performance.now();
        triggerSensorToggle();
      }}
      onPointerUp={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (window.performance.now() - sensorToggleLastPointerUpRef.current < 400) return;
        triggerSensorToggle();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        event.stopPropagation();
        triggerSensorToggle();
      }}
    >
      {sensorToggleLoading ? (
        <Loader2 className="h-2 w-2 shrink-0 animate-spin" />
      ) : isSensorConfiguredPaused ? (
        <PauseCircle className="h-2 w-2 shrink-0" />
      ) : (
        <PlayCircle className="h-2 w-2 shrink-0" />
      )}
      {!isCompact && <span className="truncate">{isSensorConfiguredPaused ? tr("Pausado", "Paused") : tr("Activo", "Active")}</span>}
    </span>
  ) : null;
  const nodeActionDock = (
    <div className={"node-action-dock absolute" + (canPreview || d.type === "loop_end" ? " has-preview" : "")}>
      {d.type === "loop_end" && typeof d.on_node_action === "function" ? (
        <button
          type="button"
          className="node-action-button node-action-preview nodrag nopan"
          title={tr("Previsualizar iteraciones", "Preview iterations")}
          aria-label={tr("Previsualizar iteraciones", "Preview iterations")}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            d.on_node_action?.(id, "preview");
          }}
          style={{
            color: c,
            borderColor: hexToRgba(c, isDark ? 0.42 : 0.28),
            background: isDark ? hexToRgba(c, 0.14) : "rgb(var(--bg-panel) / 0.96)",
          }}
        >
          <NodePreviewIcon />
        </button>
      ) : canPreview && (
        <span
          className="node-action-button node-action-preview"
          title={tr("Preview disponible", "Preview available")}
          aria-label={tr("Preview disponible", "Preview available")}
          style={{
            color: c,
            borderColor: hexToRgba(c, isDark ? 0.42 : 0.28),
            background: isDark ? hexToRgba(c, 0.14) : "rgb(var(--bg-panel) / 0.96)",
          }}
        >
          <NodePreviewIcon />
        </span>
      )}
      <span
        className={
          "node-action-button node-action-status " +
          (isNodeRunning ? "is-running" : "")
        }
        title={statusTitle}
        aria-label={statusTitle}
        style={{ background: validationColor }}
      >
        <StatusIcon className={runtimeHydrating ? "animate-spin" : undefined} />
      </span>
    </div>
  );
  const compactPresentation = nodePresentationFor(
    isSensorPaused
      ? "paused"
      : isSensorWaiting
        ? "queued"
        : flowStatus ?? (hasHistoricalSuccess ? "success" : hasHistoricalError ? "failed" : undefined),
    isSensorPaused ? "paused" : isSensorWaiting ? "waiting" : displayFlowStatus,
    Number(d.flow_execution_attempt ?? 0),
    loopIteration > 0 && loopTotal > 0,
  );
  const compactPreviewKind = nodePreviewKind(d.type);
  const compactHasTerminal = d.terminal_preview_available === true || nodeHasTerminalPreview(d.type);
  const compactHasReport = compactPreviewKind === "report";
  const compactHasStandardPreview = compactPreviewKind === "table" || compactHasReport || d.type === "sensor" || d.type === "loop_end";
  const compactStandardPreviewAvailable = d.type === "sensor" || d.type === "loop_end" || canPreview;
  const compactProgressText =
    (qualityProgressText ? `${qualityProgressText}${qualityElapsed ? ` · ${qualityElapsed}` : ""}` : (loopIterationText
      ? `${Math.min(loopIteration, loopTotal)}/${loopTotal}${compactLoopValue ? ` · ${compactLoopValue}` : ""}`
      : flowDurationLabel)) ||
    (isNodeRunning
      ? compactProgressValueLabel
      : isNodePreparing
        ? tr("Preparando", "Preparing")
        : "—");
  const compactProgressTextColor = progressTextColorFor(compactPresentation.color);
  const triggerNodeAction = (
    event: React.MouseEvent<HTMLButtonElement>,
    action: "execute" | "reset" | "preview" | "report" | "terminal" | "configure" | "more",
  ) => {
    event.preventDefault();
    event.stopPropagation();
    d.on_node_action?.(
      id,
      action,
      action === "more" ? { clientX: event.clientX, clientY: event.clientY } : undefined,
    );
  };
  const humanApprovalDecisionLoading = d.human_approval_decision_loading ?? null;
  const canResolveHumanApproval =
    isHumanApproval &&
    displayFlowStatus === "paused" &&
    d.human_approval_pending === true &&
    !d.read_only &&
    typeof d.on_human_approval_decision === "function";
  const triggerHumanApprovalDecision = (
    event: React.MouseEvent<HTMLButtonElement>,
    decision: "approve" | "reject",
  ) => {
    event.preventDefault();
    event.stopPropagation();
    if (!canResolveHumanApproval || humanApprovalDecisionLoading) return;
    d.on_human_approval_decision?.(id, decision);
  };
  const humanApprovalControls = canResolveHumanApproval ? (
    <div
      className="human-approval-mini-actions nodrag nopan"
      aria-label={tr("Decidir aprobación pendiente", "Resolve pending approval")}
    >
      <button
        type="button"
        className="human-approval-mini-action is-approve"
        title={d.human_approval_requires_comment
          ? tr("Aprobar (requiere comentario)", "Approve (comment required)")
          : tr("Aprobar y continuar", "Approve and continue")}
        aria-label={tr("Aprobar ejecución", "Approve execution")}
        disabled={Boolean(humanApprovalDecisionLoading)}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => triggerHumanApprovalDecision(event, "approve")}
      >
        {humanApprovalDecisionLoading === "approve"
          ? <Loader2 className="animate-spin" />
          : <Check />}
      </button>
      <button
        type="button"
        className="human-approval-mini-action is-reject"
        title={d.human_approval_requires_comment
          ? tr("Rechazar (requiere comentario)", "Reject (comment required)")
          : tr("Rechazar y continuar", "Reject and continue")}
        aria-label={tr("Rechazar ejecución", "Reject execution")}
        disabled={Boolean(humanApprovalDecisionLoading)}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => triggerHumanApprovalDecision(event, "reject")}
      >
        {humanApprovalDecisionLoading === "reject"
          ? <Loader2 className="animate-spin" />
          : <X />}
      </button>
    </div>
  ) : null;

  if (isCompact) {
    return (
      <div
        className={
          "dagflow-node dagflow-node-compact relative overflow-visible rounded-xl border bg-bg-panel transition-all duration-150 " +
          (isNodeRunning ? "is-running " : "") +
          ((isFlowSuccess || hasHistoricalSuccess) && !hasCurrentValidationIssue ? "is-success " : "") +
          (isFlowError || hasHistoricalError || validationStatus === "error" ? "is-error " : "") +
          (selected ? "is-selected " : "border-line")
        }
        style={{
          width: COMPACT_NODE_WIDTH,
          minWidth: COMPACT_NODE_WIDTH,
          maxWidth: COMPACT_NODE_WIDTH,
          height: compactUnionHeight,
          minHeight: compactUnionHeight,
          maxHeight: compactUnionHeight,
          borderColor: selected ? "rgb(var(--color-accent))" : isDark ? "rgb(var(--line-strong) / 0.42)" : undefined,
          boxShadow: selected
            ? isDark
              ? "0 0 0 2px rgb(var(--color-accent) / .72), 0 14px 30px -20px rgba(0,0,0,.82)"
              : "0 0 0 2px rgb(var(--color-accent) / .62), 0 14px 28px -20px rgba(15,23,42,.36)"
            : isDark
              ? "0 0 0 1px rgb(var(--line) / .24), 0 14px 28px -22px rgba(0,0,0,.82)"
              : "0 12px 26px -22px rgba(15,23,42,.32)",
          ["--node-family-color" as string]: c,
          ["--node-state-soft" as string]: compactPresentation.softColor,
          ["--node-progress-filled-ink" as string]: compactProgressTextColor,
          ["--node-progress-filled-shadow" as string]:
            compactProgressTextColor === "#ffffff" ? "0 1px 2px rgb(0 0 0 / 0.42)" : "none",
        }}
        title={`${displayLabel} · ${typeLabel} · ${t(compactPresentation.labelKey)}`}
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key !== "F2" || d.read_only || typeof d.on_node_rename !== "function") return;
          event.preventDefault();
          event.stopPropagation();
          setTitleEditing(true);
        }}
      >
        <div className="node-family-rail" />
        {sensorControl}
        {targetPorts.map((port, index) => (
          <Fragment key={port.id ?? `target-${index}`}>
            {(() => {
              const embedPortLabel =
                Boolean(port.label) &&
                (d.type === "etl_join" || d.type === "etl_dataset_comparison" || d.type === "etl_union" || d.type === "flow_control");
              return (
            <Handle
              className={"dagflow-handle" + (embedPortLabel ? " dagflow-handle-labeled" : "")}
              data-port-label={embedPortLabel ? port.label : undefined}
              id={port.id}
              type="target"
              position={Position.Left}
              title={port.title ?? `${tr("Entrada de", "Input to")} ${displayLabel}`}
              style={{
                ...(embedPortLabel ? labeledTargetHandleStyle : targetHandleStyle),
                ...(port.top ? { top: port.top } : {}),
                ...(embedPortLabel ? { color: c, borderColor: c } : {}),
              }}
            />
              );
            })()}
            {port.label && d.type !== "etl_join" && d.type !== "etl_dataset_comparison" && d.type !== "etl_union" && d.type !== "flow_control" && (
              <span
                className="pointer-events-none absolute left-1 z-20 flex h-3.5 min-w-3.5 items-center justify-center rounded-full border border-line bg-bg-panel/95 px-0.5 font-mono text-[7px] font-bold shadow-sm"
                style={{ top: port.top, transform: "translateY(-50%)", color: c, borderColor: hexToRgba(c, isDark ? 0.5 : 0.32) }}
              >
                {port.label}
              </span>
            )}
          </Fragment>
        ))}
        <div className="node-compact-header">
          <span
            className="node-icon node-family-icon"
            style={{
              color: c,
              borderColor: hexToRgba(c, isDark ? 0.36 : 0.24),
              background: isDark ? hexToRgba(c, 0.12) : hexToRgba(c, 0.10),
            }}
          >
            <Icon />
          </span>
          <span
            className={
              "node-state-badge " +
              (compactPresentation.active ? "is-active" : "")
            }
            style={{
              color: isDark ? "rgb(var(--ink-primary))" : compactPresentation.textColor,
              borderColor: hexToRgba(compactPresentation.color, 0.24),
              background: compactPresentation.softColor,
            }}
            title={statusTitle}
            aria-label={statusTitle}
          >
            <StatusIcon className={runtimeHydrating ? "animate-spin" : undefined} />
            {runtimeHydrating ? tr("Sincronizando", "Syncing") : t(compactPresentation.labelKey)}
          </span>
        </div>
        <CompactNodeTitle
          label={displayLabel}
          nodeId={id}
          editable={!d.read_only && typeof d.on_node_rename === "function"}
          editing={titleEditing}
          onEditingChange={setTitleEditing}
          onCommit={d.on_node_rename}
        />
        <div
          className={"node-progress-compact" + (flowDurationLabel ? " has-duration" : "") +
            (qualityProgressText ? " has-quality-progress" : "") +
            (isReused ? " is-reused" : "") +
            (compactPresentation.state === "success" && !isNodePreparing ? " is-complete" : "")}
          title={isReused ? flowDurationTitle : qualityProgressTitle ?? `${tr("Estado del nodo", "Node status")}: ${nodeProgressValueLabel} · ${nodeProgressLabel}`}
        >
          {humanApprovalControls ?? <div className="node-progress-track flex-1">
            <div
              className={
                "node-progress-fill " +
                (compactPresentation.active || isNodePreparing ? "node-progress-fill-running" : "")
              }
              style={{
                width: `${nodeProgressFillWidth}%`,
                backgroundColor: compactPresentation.state === "success" ? "rgb(var(--node-progress-success))" : compactPresentation.color,
              }}
            />
            <span className="node-progress-value node-progress-value-empty">
              {!isReused && !qualityProgressText && <Zap aria-hidden="true" />}
              {isReused ? <><span className="node-reuse-label">{tr("Reutilizado", "Reused")}</span><span className="node-reuse-duration">{originalDurationLabel || "—"}</span></> : compactProgressText}
            </span>
            <span
              className="node-progress-value node-progress-value-filled"
              style={{ clipPath: `inset(0 ${100 - nodeProgressFillWidth}% 0 0)` }}
              aria-hidden="true"
            >
              {!isReused && !qualityProgressText && <Zap aria-hidden="true" />}
              {isReused ? <><span className="node-reuse-label">{tr("Reutilizado", "Reused")}</span><span className="node-reuse-duration">{originalDurationLabel || "—"}</span></> : compactProgressText}
            </span>
          </div>}
        </div>
        {typeof d.on_node_action === "function" && (
          <div className="node-quick-actions nodrag nopan" aria-label={tr("Acciones rápidas del nodo", "Node Quick Actions")}>
            <button
              type="button"
              className="node-footer-run"
              title={tr("Ejecutar hasta este nodo", "Run up to this node")}
              aria-label={tr("Ejecutar hasta este nodo", "Run up to this node")}
              disabled={Boolean(d.read_only || compactPresentation.active)}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => triggerNodeAction(event, "execute")}
            >
              <PlayCircle />
            </button>
            <button
              type="button"
              className="node-footer-reset"
              title={tr("Reiniciar ejecución desde este nodo", "Restart execution from this node")}
              aria-label={tr("Reiniciar ejecución desde este nodo", "Restart execution from this node")}
              disabled={Boolean(d.read_only || compactPresentation.active)}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => triggerNodeAction(event, "reset")}
            >
              <RotateCcw />
            </button>
            {d.type === "sensor" && (
              <button
                type="button"
                className={`node-footer-sensor ${isSensorConfiguredPaused ? "is-paused" : "is-active"}`}
                title={sensorControlTitle}
                aria-label={sensorControlTitle}
                disabled={sensorControlDisabled}
                onPointerDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  if (event.button !== 0) return;
                  sensorToggleLastPointerUpRef.current = window.performance.now();
                  triggerSensorToggle();
                }}
                onPointerUp={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                }}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  if (window.performance.now() - sensorToggleLastPointerUpRef.current < 400) return;
                  triggerSensorToggle();
                }}
              >
                {sensorToggleLoading ? (
                  <Loader2 className="animate-spin" />
                ) : isSensorConfiguredPaused ? (
                  <Power />
                ) : (
                  <Pause />
                )}
              </button>
            )}
            {compactHasStandardPreview && (
              <button
                type="button"
                className="node-footer-preview"
                title={compactStandardPreviewAvailable ? "Previsualizar" : tr("Previsualizar (disponible después de ejecutar)", "Preview (available after running)")}
                aria-label={compactStandardPreviewAvailable ? "Previsualizar" : tr("Previsualizar (disponible después de ejecutar)", "Preview (available after running)")}
                disabled={!compactStandardPreviewAvailable}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => triggerNodeAction(event, "preview")}
              >
                <NodePreviewIcon />
              </button>
            )}
            {compactHasTerminal && (
              <button
                type="button"
                className="node-footer-terminal"
                title={tr("Previsualizar consola", "Preview console")}
                aria-label={tr("Previsualizar consola", "Preview console")}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => triggerNodeAction(event, "terminal")}
              >
                <Terminal />
              </button>
            )}
            {compactHasReport && (
              <button
                type="button"
                className="node-footer-report"
                title={canPreview ? tr("Abrir reporte", "Open report") : tr("Reporte (disponible después de ejecutar)", "Report (available after running)")}
                aria-label={canPreview ? tr("Abrir reporte", "Open report") : tr("Reporte (disponible después de ejecutar)", "Report (available after running)")}
                disabled={!canPreview}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => triggerNodeAction(event, "report")}
              >
                <ChartLine />
              </button>
            )}
            <button
              type="button"
              title={tr("Más acciones", "More actions")}
              aria-label={tr("Más acciones", "More actions")}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => triggerNodeAction(event, "more")}
            >
              <MoreHorizontal />
            </button>
          </div>
        )}
        {sourceHandles}
      </div>
    );
  }

  return (
    <div
      className={
        "dagflow-node relative min-w-[190px] max-w-[228px] overflow-visible rounded-lg border bg-bg-panel transition-all duration-150 " +
        (isNodeRunning ? "is-running " : "") +
        ((isFlowSuccess || hasHistoricalSuccess) && !hasCurrentValidationIssue ? "is-success " : "") +
        (isFlowError || hasHistoricalError || validationStatus === "error" ? "is-error " : "") +
        (selected ? "" : "border-line")
      }
      style={{
        minHeight: expandedUnionMinHeight || undefined,
        borderColor: selected ? c : isDark ? hexToRgba(c, 0.22) : undefined,
        boxShadow: selected
          ? isDark
            ? `0 0 0 1px ${hexToRgba(c, 0.72)}, 0 0 28px -8px ${hexToRgba(c, 0.86)}, 0 20px 42px -24px ${hexToRgba(c, 0.78)}`
            : `0 0 0 1px ${hexToRgba(c, 0.58)}, 0 10px 28px -14px ${hexToRgba(c, 0.58)}`
          : isDark
            ? `0 0 0 1px ${hexToRgba(c, 0.20)}, 0 18px 34px -24px rgba(0,0,0,0.72), 0 0 24px -17px ${hexToRgba(c, 0.95)}`
          : `0 12px 26px -18px ${hexToRgba(c, 0.44)}`,
      }}
      title={`${displayLabel} · ${typeLabel} · ${statusLabel}`}
    >
      <div
        className="absolute inset-y-0 left-0 w-1"
        style={{
          background: `linear-gradient(180deg, ${c}, ${hexToRgba(c, 0.44)})`,
          boxShadow: isDark ? `0 0 16px ${hexToRgba(c, 0.42)}` : undefined,
        }}
      />
      {sensorControl}
      {targetPorts.map((port, index) => (
        <Fragment key={port.id ?? `target-${index}`}>
          {(() => {
            const embedPortLabel =
              Boolean(port.label) &&
              (d.type === "etl_join" || d.type === "etl_dataset_comparison" || d.type === "etl_union" || d.type === "flow_control");
            return (
              <Handle
                className={"dagflow-handle" + (embedPortLabel ? " dagflow-handle-labeled" : "")}
                data-port-label={embedPortLabel ? port.label : undefined}
                id={port.id}
                type="target"
                position={Position.Left}
                title={port.title ?? `${tr("Entrada de", "Input to")} ${displayLabel}`}
                style={{
                  ...(embedPortLabel ? labeledTargetHandleStyle : targetHandleStyle),
                  ...(port.top ? { top: port.top } : {}),
                  ...(embedPortLabel ? { color: c, borderColor: c } : {}),
                }}
              />
            );
          })()}
          {port.label && d.type !== "etl_join" && d.type !== "etl_dataset_comparison" && d.type !== "etl_union" && d.type !== "flow_control" && (
            <span
              className="pointer-events-none absolute left-2 z-20 flex h-4 min-w-4 items-center justify-center rounded-full border border-line bg-bg-panel/95 px-1 font-mono text-[8px] font-bold shadow-sm"
              style={{ top: port.top, transform: "translateY(-50%)", color: c, borderColor: hexToRgba(c, isDark ? 0.5 : 0.32) }}
            >
              {port.label}
            </span>
          )}
        </Fragment>
      ))}
      {nodeActionDock}
      <div className={"px-3 pt-2.5 pl-4 " + (flowDurationLabel ? "pb-10" : "pb-6")}>
        <div className="flex items-center gap-2 pr-16">
          <span
            className="node-icon flex h-6 w-6 shrink-0 items-center justify-center rounded-md border"
            style={{
              color: c,
              borderColor: hexToRgba(c, isDark ? 0.36 : 0.24),
              background: isDark ? hexToRgba(c, 0.12) : hexToRgba(c, 0.10),
              boxShadow: isDark ? `0 0 18px -10px ${c}` : undefined,
            }}
          >
              <Icon className="h-3 w-3" />
          </span>
          <div className="min-w-0">
            {showTypeLabel && (
              <div
                className="node-type-label truncate text-[9px] font-bold uppercase tracking-wider"
                style={{
                  color: c,
                  textShadow: isDark ? `0 0 12px ${hexToRgba(c, 0.36)}` : undefined,
                }}
              >
                {typeLabel}
              </div>
            )}
            <div className="node-title truncate text-[13px] font-semibold leading-tight text-ink-primary">{displayLabel}</div>
          </div>
        </div>
        {descriptionBlock}
        <div className="node-summary mt-0.5 truncate pr-3 font-mono text-[10px] text-ink-muted">
          {summarize(d.type, d.config, t)}
        </div>
        {isEtl && (
          <div
            className="mt-1.5 flex min-h-5 flex-wrap items-center gap-1 pr-1 text-[9px] font-semibold"
            title={d.etl_schema_message || (etlColumnCount > 0 ? d.etl_schema_columns?.join(", ") : undefined)}
          >
            <span
              className="inline-flex max-w-[104px] items-center gap-1 truncate rounded border px-1.5 py-0.5"
              style={{
                borderColor: hexToRgba(c, isDark ? 0.38 : 0.26),
                background: hexToRgba(c, isDark ? 0.14 : 0.09),
                color: c,
              }}
            >
              <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: c }} />
              <span className="truncate">{etlStateLabel}</span>
            </span>
            {typeof d.etl_row_count === "number" && (
              <span className="inline-flex max-w-[74px] items-center truncate rounded border border-line bg-bg-input px-1.5 py-0.5 font-mono text-ink-muted">
                {compactNumber(d.etl_row_count)} <T es={"filas"} en={"rows"} />
              </span>
            )}
            {formatBytes(d.etl_cache_bytes) && (
              <span className="inline-flex max-w-[66px] items-center truncate rounded border border-line bg-bg-input px-1.5 py-0.5 font-mono text-ink-muted">
                {formatBytes(d.etl_cache_bytes)}
              </span>
            )}
            {!d.etl_cache_bytes && (
              <span className="inline-flex max-w-[72px] items-center truncate rounded border border-line bg-bg-input px-1.5 py-0.5 text-ink-muted">
                {d.etl_cache_available ? tr("Listo", "Ready") : etlSourceLabel[etlSchemaSource] ?? tr("Columnas", "Columns")}
              </span>
            )}
            {etlBadge && (
              <span
                className={"inline-flex max-w-[76px] items-center truncate rounded border px-1.5 py-0.5 " + etlBadge.className}
                title={etlBadge.title}
              >
                {etlBadge.label}
              </span>
            )}
            {etlWarnings.map((warning) => (
              <span
                key={warning}
                className="inline-flex max-w-[86px] items-center gap-1 truncate rounded border border-amber-300/80 bg-amber-50 px-1.5 py-0.5 text-amber-700 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200"
                title={`${tr("Advertencia de rendimiento", "Performance warning")}: ${warning}`}
              >
                <AlertTriangle className="h-2.5 w-2.5 shrink-0" />
                <span className="truncate">{warning}</span>
              </span>
            ))}
          </div>
        )}
        <div className="node-footer mt-1.5 flex items-center justify-between gap-2 border-t border-line/60 pt-1.5 text-[9px] font-medium text-ink-muted">
          <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
            <span
              className={
                "h-1.5 w-1.5 shrink-0 rounded-full " +
                (isNodeRunning ? "animate-pulse" : "")
              }
              style={{ background: displayFlowStatus ? visualStatusHex(displayFlowStatus) : validationColor }}
            />
            <span className="truncate">{sensorFooterStatus}</span>
          </span>
          {d.last_run_at ? (
            <span className="shrink-0"><T es={"última ejecución"} en={"last run"} /></span>
          ) : null}
        </div>
        <div
          className={"node-progress" + (flowDurationLabel ? " has-runtime" : "")}
          title={qualityProgressTitle ?? `${tr("Estado del nodo", "Node status")}: ${nodeProgressValueLabel} · ${nodeProgressLabel}`}
        >
          {humanApprovalControls ?? <div className="node-progress-track flex-1">
            <div
              className={
                "node-progress-fill " +
                (isNodeRunning || isNodePreparing ? "node-progress-fill-running" : "")
              }
              style={{
                width: `${nodeProgressFillWidth}%`,
                backgroundColor: nodeProgressColor,
              }}
            />
            <span className="node-progress-value">{nodeProgressValueLabel}</span>
          </div>}
        </div>
        {flowDurationLabel && !qualityProgressText && (
          <div className="node-runtime" title={flowDurationTitle}>
            <Clock className="h-3 w-3 shrink-0" />
            <span className="truncate">{flowDurationLabel}</span>
          </div>
        )}
      </div>
      {sourceHandles}
    </div>
  );
}

export const NODE_TYPES = {
  dagflow: DagflowNode,
};

function paletteNode(type: NodeType): PaletteNodeDefinition {
  const meta = NODE_META[type];
  return { type, labelKey: meta.labelKey, icon: meta.icon, color: meta.color };
}

export const DEVELOPMENT_PALETTE_GROUP: PaletteGroupDefinition = {
  id: "development", labelKey: "flow.paletteGroupDevelopment", items: [paletteNode("semantic"), paletteNode("mimic"), paletteNode("paradox"), paletteNode("nexo")],
};

const PALETTE_NODE_TYPES: NodeType[] = [
  "python_project",
  "python_script",
  "shell_command",
  "query_lz",
  "table_ingestion_stats",
  "data_quality_lz",
  "harbor",
  "sparky",
  "run_cdp_job",
  "atlas_generator_yaml",
  "sensor",
  "sensor_control",
  "flow_control",
  "human_approval",
  "branch",
  "loop_start",
  "loop_end",
  "super_node",
  "sub_workflow",
  "wait",
  "send_email",
  "etl_read_csv",
  "etl_read_excel",
  "etl_read_parquet",
  "etl_select_columns",
  "etl_rename_columns",
  "etl_filter_rows",
  "etl_sort_rows",
  "etl_cast_types",
  "etl_add_column",
  "etl_drop_duplicates",
  "etl_join",
  "etl_union",
  "etl_group_by",
  "etl_data_quality_profile",
  "etl_missing_values",
  "etl_duplicate_analysis",
  "etl_dataset_comparison",
  "etl_model_backtesting",
  "etl_model_scoring",
  "etl_write_csv",
  "etl_write_excel",
  "etl_write_parquet",
];

export const PALETTE: PaletteNodeDefinition[] = PALETTE_NODE_TYPES.map(paletteNode);

const paletteByType = new Map(PALETTE.map((item) => [item.type, item]));

function paletteItems(types: NodeType[]): PaletteNodeDefinition[] {
  return types
    .map((type) => paletteByType.get(type))
    .filter((item): item is PaletteNodeDefinition => Boolean(item));
}

export const PALETTE_GROUPS: PaletteGroupDefinition[] = [
  {
    id: "python_data",
    labelKey: "flow.paletteGroupPythonData",
    items: paletteItems(["python_project", "python_script", "query_lz", "table_ingestion_stats", "data_quality_lz", "harbor", "sparky", "run_cdp_job", "atlas_generator_yaml", "shell_command"]),
  },
  {
    id: "etl",
    labelKey: "flow.paletteGroupEtl",
    items: paletteItems([
      "etl_read_csv",
      "etl_read_excel",
      "etl_read_parquet",
      "etl_select_columns",
      "etl_rename_columns",
      "etl_filter_rows",
      "etl_sort_rows",
      "etl_cast_types",
      "etl_add_column",
      "etl_drop_duplicates",
      "etl_join",
      "etl_union",
      "etl_group_by",
      "etl_data_quality_profile",
      "etl_missing_values",
      "etl_duplicate_analysis",
      "etl_dataset_comparison",
      "etl_model_backtesting",
      "etl_model_scoring",
      "etl_write_csv",
      "etl_write_excel",
      "etl_write_parquet",
    ]),
  },
  {
    id: "control",
    labelKey: "flow.paletteGroupControl",
    items: paletteItems(["sensor", "sensor_control", "flow_control", "human_approval", "branch", "loop_start", "loop_end", "sub_workflow", "wait", "super_node"]),
  },
  {
    id: "notifications",
    labelKey: "flow.paletteGroupNotifications",
    items: paletteItems(["send_email"]),
  },
];

export const DEFAULT_CONFIG: Record<NodeType, Record<string, unknown>> = {
  python_project: { project_id: null, execution_mode: "project", main_file: "", args: "", password_secret_id: null },
  python_script: {
    script_path: "",
    scripts: [],
    args: "",
    cwd: "",
    input_node_key: "",
    input_path: "",
    dataframe_engine: "polars",
  },
  shell_command: { command: "", cwd: "" },
  wait: { seconds: 30 },
  http_request: { url: "", method: "GET", headers: {}, body: null },
  send_email: {
    to: "",
    subject: "",
    body: "",
    attachments: [],
    attachment_node_keys: [],
    body_table_node_keys: [],
    html: true,
  },
  email_trigger: {},
  super_node: { internal_nodes: [], internal_edges: [], internal_notes: [] },
  loop_start: {
    iteration_mode: "range",
    date_mode: "monthly_range",
    date_start: bogotaYearMonth(),
    date_end: "now()",
    range_start: 1,
    range_count: 3,
    range_step: 1,
    input_node_key: "",
    dataset_node_key: "",
    iteration_column: "",
    dataset_filter_body: true,
    dataset_unique_values: true,
    dataset_drop_nulls: true,
    item_parameter: "loop.item",
    index_parameter: "loop.index",
    total_parameter: "loop.total",
    date_parts_enabled: true,
    year_parameter: "loop.year",
    month_parameter: "loop.month",
    day_parameter: "loop.day",
    max_iterations: 500,
    fail_fast: true,
  },
  loop_end: { aggregation: "summary" },
  sub_workflow: { workflow_id: null, wait_for_completion: true },
  semantic: { concept: "", definition_version: null, development_revision: 1 },
  nexo: { nexo_plan_id: null, development_revision: 1 },
  paradox: { paradox_plan_id: null, development_revision: 1 },
  mimic: { mimic_plan_id: null, development_revision: 1 },
  query_lz: {
    connection_id: null,
    sql: "",
    query_timeout_enabled: true,
    query_timeout_minutes: 55,
    result_mode: "preview",
    preview_limit: 10000,
    fetch_batch_size: 50000,
    max_preview_cells: 5000000,
    max_batch_cells: 5000000,
  },
  table_ingestion_stats: {
    connection_id: null,
    tables: [],
    reference_date: "$fechahoy",
    query_timeout_seconds: 60,
    filters: [],
    filter_combine: "and",
    fail_on_table_error: false,
  },
  data_quality_lz: {
    configuration_mode: "simple", simple_checks: ["row_count", "null_pct"],
    connection_id: null, tables: [], batch_size: 25, query_timeout_seconds: 300,
    reuse_reference: false, fail_on_incomplete: true, email_only_issues: true,
  },
  harbor: {
    operation: "migrate_to_cdp",
    source_connection_id: null,
    target_connection_id: null,
    source_table: "",
    target_table: "",
    process_zone: "",
    target_process_zone: "",
    onprem_password_secret_id: null,
    partition_mode: "none",
    partitions: "",
    partition_start: "",
    partition_end: "",
    partitions_by_table: "",
    fmt: "parquet",
    strategy: "multiple",
    delimiter: ";",
    output_dir: "",
    webhdfs_url: "",
    fail_fast: false,
    install_harbor: true,
    python_executable: "",
    cwd: "",
  },
  sparky: {
    environment: "onpremise",
    upload_mode: "dataframe",
    connection_id: null,
    password_secret_id: null,
    hostname: "sbmdeblze003.bancolombia.corp",
    project_name: "dagflow_sparky",
    input_node_key: "",
    input_path: "",
    file_path: "",
    target_table: "",
    modo: "overwrite",
    spark_options: "",
    partition: "",
    parquet: false,
    csv_sep: ";",
    csv_header: true,
    encoding: "utf-8",
    sheet_name: "",
    extra_options: "",
  },
  run_cdp_job: {
    api_mode: "v2",
    cml_host: "",
    project_id: "",
    project_name: "",
    job_id: "",
    job_name: "",
    legacy_job_url: "",
    legacy_owner: "",
    legacy_project_name: "",
    legacy_job_id: "",
    api_key_secret_id: null,
    wait_for_completion: true,
    poll_interval_seconds: 15,
    request_timeout_seconds: 60,
  },
  atlas_generator_yaml: {
    yaml_path: "",
    yaml_text_override: "",
    python_executable: "",
    install_atlas_generator: true,
    configure_atlas_params: false,
    memory_size_limit: "",
    dsn_preferencia: "",
    process_zone: "",
    frequency: "monthly",
    forced_date: "",
    selected_modules: [],
    selected_features: {},
    feature_overrides: {},
    configure_auto_join: false,
    auto_join: {
      output_table: "",
      use_compute: false,
      use_compute_result: false,
      exclude_columns: "",
      join_batch_size: 2,
    },
  },
  branch: {
    expression: "true",
  },
  sensor: {
    enabled: false,
    sensor_type: "query_lz_ingestion",
    recurrence_mode: "once",
    ingestion_mode: "parameters",
    connection_id: null,
    source_sql: "",
    target_sql: "",
    expected_dates: "$fechahoy",
    sensor_output_mode: "true",
    date_selection_mode: "matched",
    table: "",
    date_expression: "",
    target_date: "$fechahoy",
    source_table: "",
    target_table: "",
    source_date_expression: "",
    target_date_expression: "",
    stats_date_config_version: 2,
    query_timeout_seconds: 60,
    poke_interval_seconds: 300,
    sensor_timeout_minutes: 60,
  },
  sensor_control: {
    action: "pause",
    target_scope: "all",
    target_sensor_node_keys: [],
    resume_policy: "manual",
    reactivate_time: "06:00",
    timezone: "America/Bogota",
  },
  flow_control: {
    mode: "join",
    branch_count: 2,
    completion_policy: "all_success",
  },
  human_approval: {
    title: "Aprobación requerida",
    message: "Revisa el resultado anterior antes de continuar.",
    required_comment: false,
    timeout_minutes: 0,
    timeout_action: "reject",
    allowed_roles: [],
  },
  etl_read_csv: {
    path: "",
    separator: ",",
    has_header: true,
    infer_schema_length: 1000,
    null_values: "None,NULL,null,NaN,nan",
    ignore_errors: false,
  },
  etl_read_excel: { path: "", sheet_name: "" },
  etl_read_parquet: { path: "" },
  etl_select_columns: { input_path: "", columns: [] },
  etl_rename_columns: { input_path: "", columns: {} },
  etl_filter_rows: { input_path: "", filters: [], combine: "and" },
  etl_sort_rows: { input_path: "", columns: [], descending: false },
  etl_cast_types: { input_path: "", types: {} },
  etl_add_column: { input_path: "", name: "", mode: "literal", value: "", right_kind: "column" },
  etl_drop_duplicates: { input_path: "", subset: [], keep: "first" },
  etl_join: { left_path: "", right_path: "", on: [], how: "inner", suffix: "_right" },
  etl_union: { input_paths: [], how: "vertical_relaxed" },
  etl_group_by: {
    input_path: "",
    keys: [],
    aggregations: [{ column: "", op: "count", alias: "rows_count" }],
  },
  etl_data_quality_profile: {
    input_path: "",
    selected_reports: ["profile", "missing", "duplicates"],
    analysis_date_column: "",
    psi_columns: [],
    psi_bins: 10,
    duplicate_subset: [],
  },
  etl_missing_values: { input_path: "" },
  etl_duplicate_analysis: { input_path: "", subset: [] },
  etl_psi: { input_path: "", date_column: "", columns: [], bins: 10 },
  etl_dataset_comparison: {
    left_path: "",
    right_path: "",
    key_map: {},
    column_map: {},
    numeric_tolerance: 0,
    ignore_case: false,
    trim_strings: true,
    null_equals_null: true,
  },
  etl_model_backtesting: {
    input_path: "",
    y_true_column: "",
    y_proba_column: "",
    y_pred_column: "",
    target_column: "",
    score_column: "",
    threshold: 0.5,
    period_column: "",
    segment_column: "",
    segment_columns: [],
    metrics: ["auc", "gini", "ks", "precision", "recall", "f1", "accuracy", "specificity"],
    engine: "polars",
    auc_method: "approximate",
    auc_bins: 1000,
  },
	  etl_model_scoring: {
	    input_path: "",
	    input_node_key: "",
	    model_path: "",
	    model_format: "auto",
	    feature_source: "auto",
	    feature_columns: [],
	    prediction_column: "",
	    proba_column: "",
	    bucket_column: "",
	    append_input: true,
	    scoring_mode: "full",
	    batch_size: 1000000,
	    positive_class_index: 1,
	    sklearn_version_policy: "warn",
	  },
  etl_write_csv: { input_path: "", output_path: "", separator: ",", overwrite: true },
  etl_write_excel: { input_path: "", output_path: "", sheet_name: "data", overwrite: true },
  etl_write_parquet: { input_path: "", output_path: "", overwrite: true },
  etl_table_preview: { input_path: "", limit: 10_000 },
};
