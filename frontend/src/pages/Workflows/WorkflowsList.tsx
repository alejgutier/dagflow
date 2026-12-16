import { useListPreference, useListScroll, useListSelection } from "../../hooks/useListContext";
import { T, useTr } from "../../lib/i18n";
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type Ref } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import type { Edge, Node } from "@xyflow/react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Boxes,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Eye,
  FolderOpen,
  GitBranch,
  LayoutTemplate,
  Loader2,
  PauseCircle,
  Pencil,
  Pin,
  Play,
  Plus,
  Radar,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Download,
  UserRound,
  XCircle,
} from "lucide-react";

import { EtlApi, SecretsApi, WorkflowTemplatesApi, WorkflowsApi } from "../../lib/api";
import { friendlyErrorMessage } from "../../lib/errors";
import { PageHeader } from "../../components/PageHeader";
import { EmptyState } from "../../components/EmptyState";
import { PageLoading } from "../../components/PageLoading";
import { ListLoadError } from "../../components/ListLoadError";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Modal } from "../../components/Modal";
import { StatusBadge } from "../../components/StatusBadge";
import { useToast } from "../../components/Toast";
import { ExecutionStartedModal } from "../../components/ExecutionStartedModal";
import { ViewModeToggle, type ViewMode } from "../../components/ViewModeToggle";
import { WorkflowForm } from "./WorkflowForm";
import { WorkflowExportMenu } from "./components/WorkflowExportMenu";
import { WorkflowExportDialog } from "./components/WorkflowExportDialog";
import { WorkflowImportMenu } from "./components/WorkflowImportMenu";
import { NODE_META } from "./FlowEditor/nodeTypes";
import { validateFlowGraph } from "./FlowEditor/graphValidation";
import { formatDate } from "../../lib/format";
import { useLanguage, type MessageKey } from "../../lib/i18n";
import { isTunneledAccess, pollInterval } from "../../lib/networkProfile";
import type {
  EdgeIn,
  NodeIn,
  NodeType,
  Workflow,
  WorkflowActiveExecution,
  WorkflowDetail,
  WorkflowSensorSummary,
  WorkflowTemplate,
  Execution,
  WorkflowPreflight,
  WorkflowTemplateCategory,
  DagflowProjectImportPreview,
  DagflowProjectResourceKind,
  DagflowProjectResourceMappings,
  WorkflowExportExclusions,
} from "../../lib/types";

const CONFIGURATION_ISSUE_CODES = new Set([
  "python_project_missing_project",
  "python_project_missing_main_file",
  "python_project_invalid_main_file",
  "python_script_missing_path",
  "shell_missing_command",
  "shell_invalid_command",
  "http_missing_url",
  "send_email_incomplete",
  "sub_workflow_missing_target",
  "query_lz_incomplete",
  "sparky_incomplete",
  "harbor_incomplete",
  "run_cdp_job_incomplete",
  "atlas_generator_yaml_incomplete",
  "branch_missing_expression",
  "sensor_incomplete",
  "etl_incomplete",
]);

const WORKFLOW_LIST_GRID_TEMPLATE =
  "44px minmax(220px,1.45fr) minmax(96px,.55fr) minmax(112px,.65fr) minmax(120px,.7fr) minmax(128px,.8fr) minmax(120px,.7fr) minmax(140px,.85fr) 220px";

const TEMPLATE_CATEGORY_LABELS: Record<WorkflowTemplateCategory, MessageKey> = {
  automation: "template.automation",
  etl: "template.etl",
  monitoring: "template.monitoring",
  starter: "template.starter",
};

function graphCountLabel(
  nodes: number,
  edges: number,
  translate: (spanish: string, english: string) => string,
) {
  const nodeLabel = translate(nodes === 1 ? "nodo" : "nodos", nodes === 1 ? "node" : "nodes");
  const edgeLabel = translate(
    edges === 1 ? "conexión" : "conexiones",
    edges === 1 ? "link" : "links",
  );
  return `${nodes} ${nodeLabel} · ${edges} ${edgeLabel}`;
}

function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json",
  });
  downloadBlob(filename, blob);
}

function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/(^_+|_+$)/g, "")
    || "workflow";
}


type ProjectImportSource =
  | { kind: "json"; payload: Record<string, unknown>; azureProjects: string[] }
  | { kind: "zip"; file: File }
  | { kind: "folder"; files: File[] }
  | { kind: "azure"; repo_url: string; branch: string; project_path: string; azure_pat?: string };

interface ProjectImportResolution {
  source: ProjectImportSource;
  preview: DagflowProjectImportPreview;
  mappings: DagflowProjectResourceMappings;
}

function projectResourceSection(kind: DagflowProjectResourceKind): keyof DagflowProjectResourceMappings {
  if (kind === "project") return "projects";
  if (kind === "connection") return "connections";
  return "secrets";
}

function mappingsFromPreview(preview: DagflowProjectImportPreview): DagflowProjectResourceMappings {
  return preview.resources.reduce<DagflowProjectResourceMappings>((acc, item) => {
    if (item.can_restore) return acc;
    const section = projectResourceSection(item.kind);
    acc[section] = { ...(acc[section] ?? {}), [item.alias]: item.resolved_id ?? null };
    return acc;
  }, {});
}

function jsonAzureProjects(payload: unknown): string[] {
  const projects = (payload as { projects?: unknown } | null)?.projects;
  if (!Array.isArray(projects)) return [];
  return projects.filter((project) => project?.source === "azure_devops" && typeof project.name === "string")
    .map((project) => project.name);
}

function resolvedAzureProjects(resolution: ProjectImportResolution | null): string[] {
  if (!resolution) return [];
  if (resolution.source.kind === "json") return resolution.source.azureProjects;
  return resolution.preview.resources.flatMap((item) => {
    if (item.kind !== "project") return [];
    const selected = resolution.mappings.projects?.[item.alias];
    if (selected === undefined && item.can_restore && item.provider === "azure_devops") return [item.name || item.alias];
    const target = item.options.find((option) => option.id === selected);
    return target?.source === "azure_devops" ? [target.name] : [];
  });
}

function AzureImportPatField({ projects, inputRef, busy }: { projects: string[]; inputRef: Ref<HTMLInputElement>; busy: boolean }) {
  const tr = useTr();
  return (
    <div className="space-y-2 rounded-lg border border-line bg-bg-base p-3">
      <label className="block">
        <span className="form-label">{tr("Tu PAT de Azure DevOps", "Your Azure DevOps PAT")}</span>
        <input ref={inputRef} type="password" autoComplete="off" maxLength={4096} className="input" disabled={busy} />
      </label>
      <p className="break-words text-xs text-ink-secondary">{[...new Set(projects)].join(", ")}</p>
      <p className="text-xs text-ink-muted">{tr(
        "Usa un PAT de tu cuenta con acceso de lectura. Si Dagflow comprueba el acceso, lo guarda en los proyectos de destino. Deja el campo vacío si prefieres preparar el origen después.",
        "Use a PAT from your account with read access. Dagflow saves it in the destination projects after verifying access. Leave it blank to prepare the source later.",
      )}</p>
    </div>
  );
}

function meshActorName(workflow: Workflow): string {
  const provenance = workflow.mesh_provenance;
  return (
    provenance?.requester?.display_name ||
    provenance?.original_owner?.display_name ||
    provenance?.requester?.username ||
    provenance?.original_owner?.username ||
    "usuario"
  );
}

function meshAdminName(workflow: Workflow): string {
  const provenance = workflow.mesh_provenance;
  return (
    provenance?.operational_owner?.display_name ||
    provenance?.operational_owner?.username ||
    "admin"
  );
}

function meshRequestLabel(workflow: Workflow): string {
  const provenance = workflow.mesh_provenance;
  return provenance?.request_uid || (provenance?.request_id ? `REQ-SRV-${provenance.request_id}` : "N/A");
}

function meshFrequencyLabel(workflow: Workflow): string {
  const provenance = workflow.mesh_provenance;
  if (!provenance?.frequency) return "malla";
  if (provenance.frequency === "cron" && provenance.cron_expression) {
    return `cron ${provenance.cron_expression}`;
  }
  return provenance.frequency;
}

function clearWorkflowCache(qc: QueryClient, workflowId: number) {
  qc.removeQueries({ queryKey: ["workflow", workflowId] });
  qc.removeQueries({ queryKey: ["workflow-preflight", workflowId] });
  qc.removeQueries({ queryKey: ["workflow-executions", workflowId] });
  qc.removeQueries({ queryKey: ["workflow-permissions", workflowId] });
  qc.removeQueries({ queryKey: ["workflow-triggers", workflowId] });
  qc.removeQueries({ queryKey: ["workflow-presence", workflowId] });
  qc.removeQueries({ queryKey: ["etl-runtime-states", workflowId] });
  qc.removeQueries({ queryKey: ["etl-source-schemas", workflowId] });
}

function workflowDetailToValidationFlow(workflow: WorkflowDetail): { nodes: Node[]; edges: Edge[] } {
  return {
    nodes: workflow.nodes.map((node) => ({
      id: node.node_key,
      type: "dagflow",
      position: { x: node.position_x, y: node.position_y },
      data: {
        label: node.name,
        type: node.type,
        config: node.config ?? {},
      },
    })),
    edges: workflow.edges.map((edge) => ({
      id: `${edge.source_node_key}->${edge.target_node_key}`,
      source: edge.source_node_key,
      target: edge.target_node_key,
      data: { condition: edge.condition },
    })),
  };
}

function getConfigurationSummary(workflow: Workflow, detail?: WorkflowDetail) {
  if (!detail) return { count: 0, messages: [] as string[] };
  const flow = workflowDetailToValidationFlow(detail);
  const issues = validateFlowGraph({
    workflowId: workflow.id,
    nodes: flow.nodes,
    edges: flow.edges,
  }).filter((issue) => CONFIGURATION_ISSUE_CODES.has(issue.code));
  const nodeKeys = new Set(issues.map((issue) => issue.node_key).filter(Boolean));
  return {
    count: nodeKeys.size || issues.length,
    messages: issues.map((issue) => issue.message),
  };
}

function getPreflightTone(
  preflight: WorkflowPreflight | undefined,
  fallbackPending: number,
  tr: (es: string, en: string) => string,
) {
  if (!preflight) {
    if (fallbackPending > 0) {
      return {
        status: "warning" as const,
        label: `${fallbackPending} ${tr("pendiente(s)", "pending")}`,
      };
    }
    return {
      status: "loading" as const,
      label: tr("Revisando", "Checking"),
    };
  }
  if (preflight.errors > 0) {
    return {
      status: "error" as const,
      label: `${preflight.errors} ${tr("error(es)", "error(s)")}`,
    };
  }
  if (preflight.warnings > 0) {
    return {
      status: "warning" as const,
      label: `${preflight.warnings} ${tr("alerta(s)", "warning(s)")}`,
    };
  }
  return {
    status: "ready" as const,
    label: tr("Listo", "Ready"),
  };
}

function workflowSensorSummaryFromDetail(workflow: Workflow, detail?: WorkflowDetail): WorkflowSensorSummary | undefined {
  if (!detail) return undefined;
  const sensors = detail.nodes
    .filter((node) => node.type === "sensor")
    .map((node) => {
      const enabled = node.config?.enabled !== false;
      return {
        workflow_id: workflow.id,
        node_key: node.node_key,
        name: node.name,
        status: enabled ? "active" as const : "paused" as const,
        enabled,
        sensor_type: String(node.config?.sensor_type ?? "query_lz_ingestion"),
        updated_at: null,
        updated_by: null,
        last_check_at: null,
        next_check_at: null,
      };
    });
  const active = sensors.filter((sensor) => sensor.enabled).length;
  const paused = sensors.length - active;
  return {
    workflow_id: workflow.id,
    total: sensors.length,
    active,
    paused,
    error: 0,
    status: sensors.length === 0 ? "none" : active === sensors.length ? "active" : paused === sensors.length ? "paused" : "mixed",
    sensors,
  };
}

const MINI_NODE_COLORS: Record<NodeType, string> = {
  python_project: "#6366f1",
  python_script: "#8b5cf6",
  shell_command: "#0e7490",
  wait: "#64748b",
  http_request: "#06b6d4",
  send_email: "#3b82f6",
  sub_workflow: "#a855f7",
  email_trigger: "#be185d",
  query_lz: "#14b8a6",
  semantic: "#0e7490",
  paradox: "#0d9488",
  nexo: "#0369a1",
  mimic: "#7c3aed",
  table_ingestion_stats: "#7c3aed",
  data_quality_lz: "#7c3aed",
  harbor: "#06b6d4",
  sparky: "#8b5cf6",
  run_cdp_job: "#0ea5e9",
  atlas_generator_yaml: "#f97316",
  branch: "#ec4899",
  sensor: "#84cc16",
  sensor_control: "#be185d",
  flow_control: "#be185d",
  human_approval: "#be185d",
  super_node: "#b45309",
  loop_start: "#be185d",
  loop_end: "#be185d",
  etl_read_csv: "#047857",
  etl_read_excel: "#047857",
  etl_read_parquet: "#047857",
  etl_select_columns: "#2563eb",
  etl_rename_columns: "#2563eb",
  etl_filter_rows: "#2563eb",
  etl_sort_rows: "#2563eb",
  etl_cast_types: "#2563eb",
  etl_add_column: "#2563eb",
  etl_drop_duplicates: "#2563eb",
  etl_join: "#2563eb",
  etl_union: "#2563eb",
  etl_group_by: "#2563eb",
  etl_data_quality_profile: "#2563eb",
  etl_missing_values: "#2563eb",
  etl_duplicate_analysis: "#2563eb",
  etl_psi: "#2563eb",
  etl_dataset_comparison: "#2563eb",
  etl_model_backtesting: "#2563eb",
  etl_model_scoring: "#2563eb",
  etl_write_csv: "#c2410c",
  etl_write_excel: "#c2410c",
  etl_write_parquet: "#c2410c",
  etl_table_preview: "#2563eb",
};

const TEMPLATE_NODE_TYPE_LABELS: Partial<Record<NodeType, string>> = {
  python_project: "Proyecto Python",
  python_script: "Script Python",
  shell_command: "Comando shell",
  wait: "Espera",
  http_request: "HTTP",
  send_email: "Email",
  sub_workflow: "Subflujo",
  email_trigger: "Trigger email",
  query_lz: "Query LZ",
  harbor: "Harbor",
  sparky: "Sparky",
  run_cdp_job: "CDP Job",
  atlas_generator_yaml: "Atlas YAML",
  branch: "Condición",
  sensor: "Sensor",
  super_node: "Super nodo",
  loop_start: "Loop Start",
  loop_end: "Loop End",
  etl_read_csv: "Leer CSV",
  etl_read_excel: "Leer Excel",
  etl_read_parquet: "Leer Parquet",
  etl_select_columns: "Seleccionar columnas",
  etl_rename_columns: "Renombrar columnas",
  etl_filter_rows: "Filtrar filas",
  etl_sort_rows: "Ordenar filas",
  etl_cast_types: "Convertir tipos",
  etl_add_column: "Agregar columna",
  etl_drop_duplicates: "Eliminar duplicados",
  etl_join: "Join",
  etl_union: "Unir datasets",
  etl_group_by: "Agrupar",
  etl_data_quality_profile: "Data Quality",
  etl_missing_values: "Valores faltantes",
  etl_duplicate_analysis: "Análisis duplicados",
  etl_psi: "PSI",
  etl_dataset_comparison: "Comparar datasets",
  etl_model_backtesting: "Backtesting",
  etl_model_scoring: "Model scoring",
  etl_write_csv: "Guardar CSV",
  etl_write_excel: "Guardar Excel",
  etl_write_parquet: "Guardar Parquet",
  etl_table_preview: "Previsualizar tabla",
};

function templateNodeTypeLabel(type: NodeType) {
  const meta = NODE_META[type];
  return TEMPLATE_NODE_TYPE_LABELS[type] ?? (meta ? meta.labelKey.replace(/^node\./, "").replace(/_/g, " ") : type.replace(/_/g, " "));
}

function templateNodeColor(type: NodeType) {
  return NODE_META[type]?.color ?? MINI_NODE_COLORS[type] ?? "#6366f1";
}

function hexToRgba(hex: string, alpha: number): string {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function conditionColor(condition: EdgeIn["condition"]) {
  if (condition === "on_failure") return "#ef4444";
  if (condition === "always") return "#f8fafc";
  return "#22c55e";
}

function conditionLabel(condition: EdgeIn["condition"]) {
  if (condition === "on_failure") return "falla";
  if (condition === "always") return "siempre";
  return "ok";
}

const TEMPLATE_NODE_WIDTH = 92;
const TEMPLATE_NODE_HEIGHT = 74;

interface TemplateGraphDimensions {
  width: number;
  height: number;
  paddingX: number;
  paddingY: number;
  scale: number;
}

const DEFAULT_MINI_GRAPH_DIMENSIONS: TemplateGraphDimensions = {
  width: 360,
  height: 128,
  paddingX: 34,
  paddingY: 30,
  scale: 0.36,
};

function normalizeMiniNodes(
  nodes: NodeIn[],
  dimensions: TemplateGraphDimensions = DEFAULT_MINI_GRAPH_DIMENSIONS,
) {
  const visibleNodes = nodes.slice(0, 24);
  const xs = visibleNodes.map((node) => Number(node.position_x) || 0);
  const ys = visibleNodes.map((node) => Number(node.position_y) || 0);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const availableWidth = Math.max(TEMPLATE_NODE_WIDTH, dimensions.width - dimensions.paddingX * 2);
  const availableHeight = Math.max(TEMPLATE_NODE_HEIGHT, dimensions.height - dimensions.paddingY * 2);
  const scale = Math.max(
    0.24,
    Math.min(
      dimensions.scale,
      availableWidth / (spanX + TEMPLATE_NODE_WIDTH),
      availableHeight / (spanY + TEMPLATE_NODE_HEIGHT),
    ),
  );
  const contentWidth = spanX * scale + TEMPLATE_NODE_WIDTH;
  const contentHeight = spanY * scale + TEMPLATE_NODE_HEIGHT;
  const left = Math.max(dimensions.paddingX, (dimensions.width - contentWidth) / 2);
  const top = Math.max(dimensions.paddingY, (dimensions.height - contentHeight) / 2);

  return visibleNodes.map((node, index) => {
    const rawX = Number(node.position_x) || 0;
    const rawY = Number(node.position_y) || 0;
    const x =
      nodes.length === 1
        ? dimensions.width / 2
        : left + (rawX - minX) * scale + TEMPLATE_NODE_WIDTH / 2;
    const y =
      nodes.length === 1
        ? dimensions.height / 2
        : top + (rawY - minY) * scale + TEMPLATE_NODE_HEIGHT / 2;
    return {
      node,
      x: Number.isFinite(x) ? x : 60 + index * 34,
      y: Number.isFinite(y) ? y : dimensions.height / 2,
    };
  });
}

function templateTargetPortsForNode(node: NodeIn): Array<{ label?: string; top: string; title?: string }> {
  if (["etl_read_csv", "etl_read_excel", "etl_read_parquet"].includes(node.type)) return [];
  if (node.type === "etl_join" || node.type === "etl_dataset_comparison") {
    return [
      { label: "L", top: "38%", title: "Dataset izquierdo" },
      { label: "R", top: "62%", title: "Dataset derecho" },
    ];
  }
  if (node.type === "etl_union") {
    const inputPaths = Array.isArray(node.config?.input_paths) ? node.config.input_paths.length : 2;
    const count = Math.max(2, Math.min(5, inputPaths));
    return Array.from({ length: count }, (_, index) => ({
      label: String(index + 1),
      top: count === 1 ? "50%" : `${Math.round(24 + (index / (count - 1)) * 52)}%`,
      title: `Dataset ${index + 1}`,
    }));
  }
  return [{ top: "50%" }];
}

function templateSourcePortsForNode(node: NodeIn): Array<{ top: string; color?: string; title?: string }> {
  if (node.type === "branch" || node.type === "sensor") {
    return [
      { top: "42%", color: "rgb(var(--color-success))", title: "true / éxito" },
      { top: "62%", color: "rgb(var(--color-error))", title: "false / fallo" },
    ];
  }
  return [{ top: "50%" }];
}

function templatePortTopFraction(top: string): number {
  const numeric = Number(String(top).replace("%", ""));
  if (!Number.isFinite(numeric)) return 0.5;
  return Math.max(0, Math.min(1, numeric / 100));
}

function templateIncomingEdgeIndex(edge: EdgeIn, edges: EdgeIn[]): number {
  return edges
    .filter((candidate) => candidate.target_node_key === edge.target_node_key)
    .findIndex(
      (candidate) =>
        candidate.source_node_key === edge.source_node_key &&
        candidate.target_node_key === edge.target_node_key &&
        candidate.condition === edge.condition,
    );
}

function templateSourcePortFraction(edge: EdgeIn, sourceNode: NodeIn): number {
  if (sourceNode.type === "branch" || sourceNode.type === "sensor") {
    if (edge.condition === "on_failure") return 0.62;
    return 0.42;
  }
  return templatePortTopFraction(templateSourcePortsForNode(sourceNode)[0]?.top ?? "50%");
}

function templateTargetPortFraction(edge: EdgeIn, targetNode: NodeIn, edges: EdgeIn[]): number {
  const ports = templateTargetPortsForNode(targetNode);
  if (ports.length === 0) return 0.5;
  if (ports.length === 1) return templatePortTopFraction(ports[0].top);
  const incomingIndex = templateIncomingEdgeIndex(edge, edges);
  const port = ports[Math.max(0, Math.min(ports.length - 1, incomingIndex))];
  return templatePortTopFraction(port?.top ?? "50%");
}

function templateEdgePath(
  edge: EdgeIn,
  source: { node: NodeIn; x: number; y: number },
  target: { node: NodeIn; x: number; y: number },
  edges: EdgeIn[],
) {
  const sourceFraction = templateSourcePortFraction(edge, source.node);
  const targetFraction = templateTargetPortFraction(edge, target.node, edges);
  const sourceX = source.x + TEMPLATE_NODE_WIDTH / 2 + 8;
  const targetX = target.x - TEMPLATE_NODE_WIDTH / 2 - 8;
  const sourceY = source.y + (sourceFraction - 0.5) * TEMPLATE_NODE_HEIGHT;
  const targetY = target.y + (targetFraction - 0.5) * TEMPLATE_NODE_HEIGHT;
  const dx = targetX - sourceX;
  const curve = Math.max(26, Math.abs(dx) * 0.42);
  const c1x = sourceX + (dx >= 0 ? curve : -curve);
  const c2x = targetX - (dx >= 0 ? curve : -curve);
  return `M ${sourceX} ${sourceY} C ${c1x} ${sourceY}, ${c2x} ${targetY}, ${targetX} ${targetY}`;
}

function TemplateCanvasNode({
  node,
  selected = false,
  onSelect,
}: {
  node: NodeIn;
  selected?: boolean;
  onSelect?: () => void;
}) {
  const tr = useTr();
  const meta = NODE_META[node.type] ?? NODE_META.python_script;
  const Icon = meta.icon;
  const color = templateNodeColor(node.type);
  const targetPorts = templateTargetPortsForNode(node);
  const sourcePorts = templateSourcePortsForNode(node);
  const isInteractive = Boolean(onSelect);

  return (
    <button
      type="button"
      data-template-node="true"
      onClick={onSelect}
      className={
        "dagflow-node dagflow-node-compact absolute flex h-[74px] w-[92px] flex-col items-center justify-center overflow-visible rounded-lg border bg-bg-panel px-1.5 pb-4 pt-2 text-center transition-all duration-150 " +
        (selected ? "" : "border-line ") +
        (isInteractive ? "cursor-pointer hover:-translate-y-0.5" : "cursor-default")
      }
      style={{
        width: TEMPLATE_NODE_WIDTH,
        minWidth: TEMPLATE_NODE_WIDTH,
        maxWidth: TEMPLATE_NODE_WIDTH,
        height: TEMPLATE_NODE_HEIGHT,
        minHeight: TEMPLATE_NODE_HEIGHT,
        maxHeight: TEMPLATE_NODE_HEIGHT,
        borderColor: selected ? color : hexToRgba(color, 0.28),
        boxShadow: selected
          ? `0 0 0 1px ${hexToRgba(color, 0.7)}, 0 12px 24px -15px ${hexToRgba(color, 0.8)}`
          : `0 10px 20px -18px ${hexToRgba(color, 0.45)}`,
      }}
      title={`${node.name} · ${templateNodeTypeLabel(node.type)}`}
    >
      <div
        className="absolute inset-x-0 top-0 h-1 rounded-t-lg"
        style={{ background: `linear-gradient(90deg, ${color}, ${hexToRgba(color, 0.45)})` }}
      />
      {targetPorts.map((port, index) => (
        <span
          key={`${node.node_key}-target-${index}`}
          className="absolute z-20 flex h-3 w-3 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 bg-bg-panel text-[7px] font-black leading-none"
          style={{
            left: -1,
            top: port.top,
            borderColor: color,
            color,
            boxShadow: "0 1px 4px rgb(15 23 42 / 0.16)",
          }}
          title={port.title}
        >
          {port.label}
        </span>
      ))}
      <span
        className="absolute -right-2 -top-2 z-20 flex h-5 w-5 items-center justify-center rounded-full border border-emerald-300 bg-emerald-50 text-emerald-600 shadow-sm dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200"
        title={tr("Plantilla lista para revisar", "Template ready for review")}
      >
        <CheckCircle2 className="h-3 w-3" />
      </span>
      <span
        className="node-icon mb-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border"
        style={{
          color,
          borderColor: hexToRgba(color, 0.24),
          background: hexToRgba(color, 0.1),
        }}
      >
        <Icon className="h-3.5 w-3.5" />
      </span>
      <div
        className="node-title node-title-compact w-full text-[10px] font-bold leading-[1.05] text-ink-primary"
        title={node.name}
      >
        {node.name}
      </div>
      <div className="node-progress-compact" title={tr("Vista previa de plantilla: el flujo aún no se ha creado", "Template preview: the workflow has not been created yet")}>
        <div className="node-progress-track flex-1">
          <div className="node-progress-fill" style={{ width: "0%", backgroundColor: "rgb(var(--color-node-running))" }} />
          <span className="node-progress-value">0%</span>
        </div>
      </div>
      {sourcePorts.map((port, index) => (
        <span
          key={`${node.node_key}-source-${index}`}
          className="absolute z-20 h-3 w-3 -translate-y-1/2 translate-x-1/2 rounded-full border-2 bg-bg-panel"
          style={{
            right: -1,
            top: port.top,
            borderColor: port.color ?? color,
            background: "rgb(var(--bg-panel))",
            boxShadow: "0 1px 4px rgb(15 23 42 / 0.16)",
          }}
          title={port.title}
        />
      ))}
    </button>
  );
}

function templateGraphDimensions(variant: "side" | "full"): TemplateGraphDimensions {
  return variant === "full"
    ? { width: 980, height: 560, paddingX: 78, paddingY: 72, scale: 0.72 }
    : { width: 560, height: 260, paddingX: 54, paddingY: 50, scale: 0.48 };
}

function TemplateMiniGraph({
  nodes,
  edges,
  variant = "side",
  selectedNodeKey,
  onSelectNode,
}: {
  nodes: NodeIn[];
  edges: EdgeIn[];
  variant?: "side" | "full";
  selectedNodeKey?: string | null;
  onSelectNode?: (nodeKey: string) => void;
}) {
  const tr = useTr();
  const { language } = useLanguage();
  const dimensions = templateGraphDimensions(variant);
  const heightClass = variant === "full" ? "h-[560px]" : "h-72";
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const panRef = useRef({
    active: false,
    pointerId: 0,
    startX: 0,
    startY: 0,
    scrollLeft: 0,
    scrollTop: 0,
  });
  const [isPanning, setIsPanning] = useState(false);

  const centerCanvas = (behavior: ScrollBehavior = "smooth") => {
    const element = scrollRef.current;
    if (!element) return;
    element.scrollTo({
      left: Math.max(0, (element.scrollWidth - element.clientWidth) / 2),
      top: Math.max(0, (element.scrollHeight - element.clientHeight) / 2),
      behavior,
    });
  };

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const element = scrollRef.current;
      if (!element) return;
      element.scrollTop = Math.max(0, (element.scrollHeight - element.clientHeight) / 2);
      if (variant === "full") {
        element.scrollLeft = Math.max(0, (element.scrollWidth - element.clientWidth) / 2);
      } else {
        element.scrollLeft = 0;
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [variant, nodes.length, edges.length]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (onSelectNode && target.closest("[data-template-node='true']")) return;
    const element = scrollRef.current;
    if (!element) return;
    panRef.current = {
      active: true,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      scrollLeft: element.scrollLeft,
      scrollTop: element.scrollTop,
    };
    setIsPanning(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!panRef.current.active || panRef.current.pointerId !== event.pointerId) return;
    const element = scrollRef.current;
    if (!element) return;
    element.scrollLeft = panRef.current.scrollLeft - (event.clientX - panRef.current.startX);
    element.scrollTop = panRef.current.scrollTop - (event.clientY - panRef.current.startY);
  };

  const stopPanning = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!panRef.current.active || panRef.current.pointerId !== event.pointerId) return;
    panRef.current.active = false;
    setIsPanning(false);
    event.currentTarget.releasePointerCapture(event.pointerId);
  };

  if (nodes.length === 0) {
    return (
      <div className={`relative ${heightClass} overflow-hidden rounded-xl border border-line bg-bg-base`}>
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_1px_1px,rgb(var(--ink-muted)_/_0.14)_1px,transparent_0)] [background-size:18px_18px]" />
      </div>
    );
  }

  const positionedNodes = normalizeMiniNodes(nodes, dimensions);
  const positionedByKey = Object.fromEntries(
    positionedNodes.map((item) => [item.node.node_key, item]),
  );
  const visibleEdges = edges.filter(
    (edge) => positionedByKey[edge.source_node_key] && positionedByKey[edge.target_node_key],
  );

  return (
    <div className={`relative ${heightClass} overflow-hidden rounded-xl border border-line bg-bg-base`}>
      <div
        ref={scrollRef}
        data-template-preview-canvas="true"
        className={
          "absolute inset-0 overflow-auto overscroll-contain [scrollbar-width:thin] " +
          (isPanning ? "cursor-grabbing" : "cursor-grab")
        }
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={stopPanning}
        onPointerCancel={stopPanning}
      >
        <div className="relative" style={{ width: dimensions.width, height: dimensions.height }}>
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_1px_1px,rgb(var(--ink-muted)_/_0.16)_1px,transparent_0)] [background-size:18px_18px]" />
          <div className="absolute inset-0 bg-gradient-to-br from-brand-500/8 via-transparent to-sky-500/8" />
          <svg
            className="absolute left-0 top-0"
            width={dimensions.width}
            height={dimensions.height}
            viewBox={`0 0 ${dimensions.width} ${dimensions.height}`}
            aria-hidden="true"
          >
            {visibleEdges.map((edge) => {
              const source = positionedByKey[edge.source_node_key];
              const target = positionedByKey[edge.target_node_key];
              return (
                <path
                  key={`${edge.source_node_key}-${edge.target_node_key}-${edge.condition}`}
                  d={templateEdgePath(edge, source, target, visibleEdges)}
                  fill="none"
                  stroke={conditionColor(edge.condition)}
                  strokeWidth={variant === "full" ? "4" : "3"}
                  strokeLinecap="round"
                  strokeOpacity={0.76}
                  strokeDasharray={edge.condition === "always" ? "6 7" : undefined}
                />
              );
            })}
          </svg>
          {positionedNodes.map(({ node, x, y }) => {
            return (
              <div
                key={node.node_key}
                className="absolute"
                style={{
                  left: x,
                  top: y,
                  transform: "translate(-50%, -50%)",
                }}
              >
                <TemplateCanvasNode
                  node={node}
                  selected={selectedNodeKey === node.node_key}
                  onSelect={onSelectNode ? () => onSelectNode(node.node_key) : undefined}
                />
              </div>
            );
          })}
        </div>
      </div>
      <div className="absolute right-3 top-3 flex items-center gap-2">
        <button
          type="button"
          className="flex h-7 w-7 items-center justify-center rounded-full border border-line bg-bg-panel/90 text-ink-secondary shadow-sm hover:bg-bg-hover"
          onClick={() => centerCanvas()}
          title={tr("Centrar canvas", "Center canvas")}
          aria-label={tr("Centrar canvas", "Center canvas")}
        >
          <Boxes className="h-3.5 w-3.5" />
        </button>
        <div className="rounded-full border border-line bg-bg-panel/90 px-2 py-0.5 text-[10px] font-semibold text-ink-secondary">
          {graphCountLabel(nodes.length, edges.length, tr)}
        </div>
      </div>
    </div>
  );
}

function orderedTemplateNodes(nodes: NodeIn[]) {
  return [...nodes].sort((left, right) => {
    const xDelta = (Number(left.position_x) || 0) - (Number(right.position_x) || 0);
    if (Math.abs(xDelta) > 40) return xDelta;
    return (Number(left.position_y) || 0) - (Number(right.position_y) || 0);
  });
}

function TemplateNodeDetails({ nodes, edges }: { nodes: NodeIn[]; edges: EdgeIn[] }) {
  const orderedNodes = orderedTemplateNodes(nodes);
  const nodeByKey = new Map(nodes.map((node) => [node.node_key, node]));
  const visibleEdges = edges
    .filter((edge) => nodeByKey.has(edge.source_node_key) && nodeByKey.has(edge.target_node_key));

  if (!nodes.length) return null;

  return (
    <div className="rounded-xl border border-line bg-bg-base p-3">
      <div className="flex items-center justify-between gap-3">
        <div className="text-xs font-bold uppercase tracking-[0.16em] text-ink-muted">
          <T es={"Nodos reales"} en={"Real nodes"} />
        </div>
        <span className="rounded-md border border-line bg-bg-panel px-2 py-0.5 text-[10px] font-semibold text-ink-secondary">
          {nodes.length}
        </span>
      </div>
      <div className="mt-3 max-h-52 space-y-2 overflow-y-auto pr-1">
        {orderedNodes.map((node, index) => {
          const color = templateNodeColor(node.type);
          const outgoing = edges
            .filter((edge) => edge.source_node_key === node.node_key)
            .map((edge) => nodeByKey.get(edge.target_node_key)?.name)
            .filter(Boolean);
          return (
            <div key={node.node_key} className="rounded-lg border border-line bg-bg-panel px-3 py-2">
              <div className="flex items-start gap-2">
                <span
                  className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[10px] font-black text-white"
                  style={{ backgroundColor: color }}
                >
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-bold text-ink-primary" title={node.name}>
                    {node.name}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] font-semibold text-ink-muted">
                    {templateNodeTypeLabel(node.type)}
                  </div>
                  {outgoing.length > 0 && (
                    <div className="mt-1 flex min-w-0 items-center gap-1 text-[10px] font-semibold text-ink-secondary">
                      <ArrowRight className="h-3 w-3 shrink-0 text-ink-muted" />
                      <span className="truncate" title={outgoing.join(", ")}>
                        {outgoing.slice(0, 2).join(", ")}
                        {outgoing.length > 2 ? ` +${outgoing.length - 2}` : ""}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {visibleEdges.length > 0 && (
        <div className="mt-3 border-t border-line pt-3">
          <div className="mb-2 text-[10px] font-bold uppercase tracking-[0.14em] text-ink-muted">
            <T es={"Conexiones"} en={"Connections"} />
          </div>
          <div className="max-h-28 space-y-1.5 overflow-y-auto pr-1">
            {visibleEdges.map((edge) => {
              const source = nodeByKey.get(edge.source_node_key);
              const target = nodeByKey.get(edge.target_node_key);
              return (
                <div
                  key={`${edge.source_node_key}-${edge.target_node_key}-${edge.condition}`}
                  className="flex min-w-0 items-center gap-2 text-[11px] font-semibold text-ink-secondary"
                >
                  <span className="truncate" title={source?.name}>{source?.name}</span>
                  <ArrowRight className="h-3 w-3 shrink-0 text-ink-muted" />
                  <span className="truncate text-ink-primary" title={target?.name}>{target?.name}</span>
                  <span className="ml-auto shrink-0 rounded-md border border-line bg-bg-panel px-1.5 py-0.5 text-[9px] uppercase tracking-[0.08em] text-ink-muted">
                    {conditionLabel(edge.condition)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function formatTemplateConfigValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "sin definir";
  if (typeof value === "boolean") return value ? "si" : "no";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") {
    if (value.includes("/") || value.includes("\\")) {
      return value.split(/[\\/]/).filter(Boolean).pop() || value;
    }
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return "vacio";
    if (value.every((item) => ["string", "number", "boolean"].includes(typeof item))) {
      return value.slice(0, 4).map(String).join(", ") + (value.length > 4 ? ` +${value.length - 4}` : "");
    }
    return `${value.length} item(s)`;
  }
  if (typeof value === "object") {
    const keys = Object.keys(value as Record<string, unknown>);
    if (keys.length === 0) return "vacio";
    return `${keys.length} campo(s): ${keys.slice(0, 3).join(", ")}${keys.length > 3 ? "..." : ""}`;
  }
  return String(value);
}

function templateConfigRows(node: NodeIn): Array<[string, string]> {
  return Object.entries(node.config ?? {})
    .filter(([key]) => !["password", "token", "secret", "api_key"].some((sensitive) => key.toLowerCase().includes(sensitive)))
    .map(([key, value]) => [key, formatTemplateConfigValue(value)]);
}

function TemplatePreviewModal({
  template,
  creating,
  onClose,
  onCreate,
}: {
  template: WorkflowTemplate;
  creating: boolean;
  onClose: () => void;
  onCreate: () => void;
}) {
  const tr = useTr();
  const [selectedNodeKey, setSelectedNodeKey] = useState<string | null>(template.nodes[0]?.node_key ?? null);

  useEffect(() => {
    setSelectedNodeKey(template.nodes[0]?.node_key ?? null);
  }, [template.id, template.nodes]);

  const selectedNode =
    template.nodes.find((node) => node.node_key === selectedNodeKey) ??
    template.nodes[0] ??
    null;
  const nodeByKey = new Map(template.nodes.map((node) => [node.node_key, node]));
  const incoming = selectedNode
    ? template.edges
        .filter((edge) => edge.target_node_key === selectedNode.node_key)
        .map((edge) => nodeByKey.get(edge.source_node_key)?.name)
        .filter(Boolean)
    : [];
  const outgoing = selectedNode
    ? template.edges
        .filter((edge) => edge.source_node_key === selectedNode.node_key)
        .map((edge) => nodeByKey.get(edge.target_node_key)?.name)
        .filter(Boolean)
    : [];
  const configRows = selectedNode ? templateConfigRows(selectedNode) : [];

  return (
    <Modal
      open
      onClose={onClose}
      title={`Preview de plantilla · ${template.name}`}
      widthClassName="max-w-7xl"
      bodyClassName="px-5 py-4"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            <T es={"Cerrar sin guardar"} en={"Close without saving"} />
          </button>
          <button type="button" className="btn-primary" disabled={creating} onClick={onCreate}>
            <Plus className="h-4 w-4" />
            {creating ? "Creando..." : tr("Crear flujo", "Create flow")}
          </button>
        </>
      }
    >
      <div className="grid max-h-[78vh] grid-cols-1 gap-4 overflow-hidden lg:grid-cols-[minmax(0,1fr)_340px]">
        <section className="min-w-0 space-y-3 overflow-y-auto pr-1">
          <div className="rounded-xl border border-line bg-bg-base/70 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-bold uppercase tracking-[0.18em] text-ink-muted">
                  <T es={"Preview sin guardar"} en={"Preview without saving"} />
                </div>
                <h3 className="mt-1 text-lg font-semibold text-ink-primary">{template.name}</h3>
                <p className="mt-1 max-w-3xl text-sm text-ink-secondary">{template.description}</p>
              </div>
              <div className="flex flex-wrap gap-2 text-xs font-semibold text-ink-secondary">
                <span className="rounded-md border border-line bg-bg-panel px-2 py-1">{template.nodes.length} <T es={"nodos"} en={"nodes"} /></span>
                <span className="rounded-md border border-line bg-bg-panel px-2 py-1">{template.edges.length} <T es={"conexiones"} en={"connections"} /></span>
                {typeof template.estimated_minutes === "number" && (
                  <span className="rounded-md border border-line bg-bg-panel px-2 py-1">{template.estimated_minutes} min</span>
                )}
              </div>
            </div>
          </div>
          <TemplateMiniGraph
            nodes={template.nodes}
            edges={template.edges}
            variant="full"
            selectedNodeKey={selectedNode?.node_key}
            onSelectNode={setSelectedNodeKey}
          />
        </section>

        <aside className="min-h-0 overflow-y-auto rounded-xl border border-line bg-bg-base p-3">
          <div className="text-xs font-bold uppercase tracking-[0.16em] text-ink-muted">
            <T es={"Nodos de la plantilla"} en={"Template nodes"} />
          </div>
          <div className="mt-3 max-h-56 space-y-2 overflow-y-auto pr-1">
            {orderedTemplateNodes(template.nodes).map((node, index) => {
              const meta = NODE_META[node.type] ?? NODE_META.python_script;
              const Icon = meta.icon;
              const color = templateNodeColor(node.type);
              const selected = node.node_key === selectedNode?.node_key;
              return (
                <button
                  key={node.node_key}
                  type="button"
                  className={
                    "flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left transition-colors " +
                    (selected ? "border-brand-500/70 bg-brand-500/10" : "border-line bg-bg-panel hover:bg-bg-hover")
                  }
                  onClick={() => setSelectedNodeKey(node.node_key)}
                >
                  <span
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border"
                    style={{
                      borderColor: hexToRgba(color, 0.28),
                      background: hexToRgba(color, 0.1),
                      color,
                    }}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-bold text-ink-primary">{index + 1}. {node.name}</span>
                    <span className="block truncate text-[11px] font-semibold text-ink-muted">{templateNodeTypeLabel(node.type)}</span>
                  </span>
                </button>
              );
            })}
          </div>

          {selectedNode && (
            <div className="mt-4 border-t border-line pt-4">
              <div className="text-xs font-bold uppercase tracking-[0.16em] text-ink-muted">
                <T es="Inspector" en="Inspector" />
              </div>
              <div className="mt-2 rounded-lg border border-line bg-bg-panel p-3">
                <div className="text-sm font-bold text-ink-primary">{selectedNode.name}</div>
                <div className="mt-1 text-xs font-semibold text-ink-muted">{templateNodeTypeLabel(selectedNode.type)}</div>
                <div className="mt-3 grid grid-cols-2 gap-2 text-[11px]">
                  <div className="rounded-md border border-line bg-bg-base px-2 py-1.5">
                    <div className="font-bold uppercase tracking-wide text-ink-muted"><T es={"Entrada"} en={"Input"} /></div>
                    <div className="mt-1 truncate text-ink-primary" title={incoming.join(", ")}>
                      {incoming.length ? incoming.join(", ") : "Inicio"}
                    </div>
                  </div>
                  <div className="rounded-md border border-line bg-bg-base px-2 py-1.5">
                    <div className="font-bold uppercase tracking-wide text-ink-muted"><T es="Salida" en="Output" /></div>
                    <div className="mt-1 truncate text-ink-primary" title={outgoing.join(", ")}>
                      {outgoing.length ? outgoing.join(", ") : "Fin"}
                    </div>
                  </div>
                </div>
                <div className="mt-3">
                  <div className="mb-2 text-[10px] font-bold uppercase tracking-[0.14em] text-ink-muted">
                    <T es="Configuración incluida" en="Included configuration" />
                  </div>
                  {configRows.length === 0 ? (
                    <div className="rounded-md border border-line bg-bg-base px-2 py-2 text-xs text-ink-secondary">
                      <T es="Sin configuración previa." en="No prior configuration." />
                    </div>
                  ) : (
                    <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
                      {configRows.slice(0, 12).map(([key, value]) => (
                        <div key={key} className="grid grid-cols-[120px_minmax(0,1fr)] gap-2 rounded-md border border-line bg-bg-base px-2 py-1.5 text-[11px]">
                          <span className="truncate font-bold text-ink-muted" title={key}>{key}</span>
                          <span className="truncate font-mono text-ink-primary" title={value}>{value}</span>
                        </div>
                      ))}
                      {configRows.length > 12 && (
                        <div className="text-[11px] font-semibold text-ink-muted">+{configRows.length - 12} <T es={"campo(s) adicionales"} en={"additional field(s)"} /></div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {template.onboarding_steps?.length ? (
            <div className="mt-4 rounded-lg border border-line bg-bg-panel p-3">
              <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-ink-muted">
                <T es={"Como usarla"} en={"How to use it"} />
              </div>
              <div className="mt-2 space-y-2">
                {template.onboarding_steps.map((step, index) => (
                  <div key={`${template.id}-step-${index}`} className="flex gap-2 text-xs text-ink-secondary">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-line bg-bg-base font-bold text-ink-muted">
                      {index + 1}
                    </span>
                    <span>{step}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </aside>
      </div>
    </Modal>
  );
}

function edgePath(
  source: { x: number; y: number },
  target: { x: number; y: number },
  sourceOffset = 0,
  targetOffset = 0,
) {
  const sourceX = source.x + sourceOffset;
  const targetX = target.x - targetOffset;
  const dx = targetX - sourceX;
  const curve = Math.max(30, Math.abs(dx) * 0.45);
  const c1x = sourceX + (dx >= 0 ? curve : -curve);
  const c2x = targetX - (dx >= 0 ? curve : -curve);
  return `M ${sourceX} ${source.y} C ${c1x} ${source.y}, ${c2x} ${target.y}, ${targetX} ${target.y}`;
}

function WorkflowMiniGraph({
  workflow,
  detail,
  loading,
}: {
  workflow: Workflow;
  detail?: WorkflowDetail;
  loading: boolean;
}) {
  const { language } = useLanguage();
  const tr = (es: string, en: string) => (language === "en" ? en : es);
  const nodes = detail?.nodes ?? [];
  const edges = detail?.edges ?? [];
  const active = workflow.is_active;

  if (loading && !detail) {
    return (
	      <div className="relative h-20 overflow-hidden rounded-xl border border-line bg-bg-base">
        <div className="absolute inset-3 rounded-lg bg-bg-hover/70" />
        <div className="absolute left-7 top-1/2 h-8 w-12 -translate-y-1/2 rounded-lg bg-line/50" />
        <div className="absolute left-[132px] top-6 h-8 w-14 rounded-lg bg-line/45" />
        <div className="absolute right-8 top-1/2 h-8 w-12 -translate-y-1/2 rounded-lg bg-line/50" />
      </div>
    );
  }

  if (nodes.length === 0) {
    return (
	      <div className="relative h-20 overflow-hidden rounded-xl border border-line bg-bg-base">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_1px_1px,rgb(var(--ink-muted)_/_0.16)_1px,transparent_0)] [background-size:18px_18px]" />
        <div className="absolute inset-0 bg-gradient-to-br from-brand-500/8 to-transparent" />
        <div className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-full border border-line bg-bg-panel/90 px-3 py-1.5 text-xs font-semibold text-ink-secondary">
          <GitBranch className="h-3.5 w-3.5 text-brand-300" />
          {tr("Diseña el primer nodo", "Design the first node")}
        </div>
      </div>
    );
  }

  const positionedNodes = normalizeMiniNodes(nodes);
  const positionedByKey = Object.fromEntries(
    positionedNodes.map((item) => [item.node.node_key, item]),
  );
  const visibleEdges = edges.filter(
    (edge) => positionedByKey[edge.source_node_key] && positionedByKey[edge.target_node_key],
  );

  return (
	    <div className="relative h-20 overflow-hidden rounded-xl border border-line bg-bg-base">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_1px_1px,rgb(var(--ink-muted)_/_0.18)_1px,transparent_0)] [background-size:18px_18px]" />
      <div className="absolute inset-0 bg-gradient-to-br from-brand-500/8 via-transparent to-sky-500/8" />
      <svg className="absolute inset-0 h-full w-full" viewBox="0 0 360 128" aria-hidden="true">
        {visibleEdges.map((edge) => {
          const source = positionedByKey[edge.source_node_key];
          const target = positionedByKey[edge.target_node_key];
          return (
            <path
              key={`${edge.source_node_key}-${edge.target_node_key}-${edge.condition}`}
              d={edgePath(source, target)}
              fill="none"
              stroke={conditionColor(edge.condition)}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeOpacity={active ? 0.72 : 0.38}
              strokeDasharray={edge.condition === "always" ? "6 7" : undefined}
            />
          );
        })}
        {positionedNodes.map(({ node, x, y }) => {
          const color = MINI_NODE_COLORS[node.type] ?? "#6366f1";
          const label = node.name?.slice(0, 2).toUpperCase() || "N";
          return (
            <g key={node.node_key}>
              <title>{node.name}</title>
              <rect
                x={x - 20}
                y={y - 13}
                width="40"
                height="26"
                rx="8"
                fill={color}
                fillOpacity={active ? 0.18 : 0.1}
                stroke={color}
                strokeOpacity={active ? 0.75 : 0.38}
                strokeWidth="1.5"
              />
              <circle cx={x - 13} cy={y} r="3" fill={color} fillOpacity={active ? 0.95 : 0.55} />
              <text
                x={x + 4}
                y={y + 4}
                textAnchor="middle"
                fontSize="8"
                fontWeight="700"
                fill="rgb(var(--ink-primary))"
                opacity={active ? 0.9 : 0.48}
              >
                {label}
              </text>
            </g>
          );
        })}
      </svg>
      {nodes.length > positionedNodes.length && (
        <div className="absolute bottom-3 right-3 rounded-full border border-line bg-bg-panel/95 px-2 py-0.5 text-[10px] font-semibold text-ink-secondary">
          +{nodes.length - positionedNodes.length}
        </div>
      )}
      <div className="absolute right-3 top-3 rounded-full border border-line bg-bg-panel/90 px-2 py-0.5 text-[10px] font-semibold text-ink-secondary">
        {graphCountLabel(nodes.length, edges.length, tr)}
      </div>
    </div>
  );
}

export function WorkflowsList() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { language, t } = useLanguage();
  const tr = (es: string, en: string) => (language === "en" ? en : es);
  const tunneledAccess = isTunneledAccess();
  const [templateOpen, setTemplateOpen] = useState(false);
  const [viewMode, setViewMode] = useListPreference<ViewMode>("workflows.view", "cards");
  const workflows = useQuery({
    queryKey: ["workflows", "index"],
    queryFn: ({ signal }) => WorkflowsApi.indexBootstrap(signal),
    staleTime: tunneledAccess ? 15_000 : 30_000,
  });
  const stableWorkflowListRef = useRef<Workflow[]>([]);
  const workflowIndexEntries = workflows.data?.workflows ?? [];
  const queriedWorkflows = workflows.data?.workflows.map((entry) => entry.workflow);
  const workflowList =
    workflows.isFetching && (queriedWorkflows?.length ?? 0) === 0 && stableWorkflowListRef.current.length > 0
      ? stableWorkflowListRef.current
      : queriedWorkflows ?? stableWorkflowListRef.current;
  useEffect(() => {
    if (!queriedWorkflows) return;
    if (queriedWorkflows.length > 0 || !workflows.isFetching || stableWorkflowListRef.current.length === 0) {
      stableWorkflowListRef.current = queriedWorkflows;
    }
  }, [queriedWorkflows, workflows.isFetching]);

  const sensorSummaries = useQuery({
    queryKey: ["workflow-sensors-summary"],
    queryFn: ({ signal }) => WorkflowsApi.sensorSummaries(signal),
    enabled: workflowList.length > 0,
    staleTime: 10_000,
    refetchInterval: tunneledAccess ? false : pollInterval(15_000, 45_000),
    retry: 1,
  });
  const [activeExecutionPollMs, setActiveExecutionPollMs] = useState(() =>
    pollInterval(5_000, 15_000),
  );
  const activeExecutions = useQuery({
    queryKey: ["workflow-active-executions"],
    queryFn: ({ signal }) => WorkflowsApi.activeExecutions(signal),
    enabled: workflowList.length > 0,
    staleTime: 400,
    refetchInterval: activeExecutionPollMs,
    refetchIntervalInBackground: false,
    retry: 1,
  });
  useEffect(() => {
    setActiveExecutionPollMs(
      activeExecutions.data?.length
        ? pollInterval(1_000, 4_000)
        : pollInterval(5_000, 15_000),
    );
  }, [activeExecutions.data?.length]);
  const detailsById = new Map<number, WorkflowDetail>();
  workflowIndexEntries.forEach((entry) => detailsById.set(entry.workflow.id, entry.workflow));
  const preflightById = new Map<number, WorkflowPreflight>();
  workflowIndexEntries.forEach((entry) => {
    if (entry.preflight) preflightById.set(entry.preflight.workflow_id, entry.preflight);
  });
  const sensorSummaryByWorkflowId = new Map<number, WorkflowSensorSummary>();
  workflowIndexEntries.forEach((entry) => {
    if (entry.sensor_summary) {
      sensorSummaryByWorkflowId.set(entry.workflow.id, entry.sensor_summary);
    }
  });
  (sensorSummaries.data ?? []).forEach((summary) => {
    sensorSummaryByWorkflowId.set(summary.workflow_id, summary);
  });
  const activeExecutionByWorkflowId = new Map<number, WorkflowActiveExecution>();
  workflowIndexEntries.forEach((entry) => {
    if (entry.active_execution) {
      activeExecutionByWorkflowId.set(entry.workflow.id, entry.active_execution);
    }
  });
  (activeExecutions.data ?? []).forEach((summary) => {
    activeExecutionByWorkflowId.set(summary.workflow_id, summary);
  });
  const templates = useQuery({
    queryKey: ["workflow-templates"],
    queryFn: WorkflowTemplatesApi.list,
    enabled: !tunneledAccess || templateOpen,
    staleTime: tunneledAccess ? 10 * 60_000 : 60_000,
  });
  const [editing, setEditing] = useState<Workflow | null>(null);
  const [templateCategory, setTemplateCategory] =
    useState<WorkflowTemplateCategory | "all">("all");
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [previewTemplateId, setPreviewTemplateId] = useState<string | null>(null);
  const [preflightTarget, setPreflightTarget] = useState<Workflow | null>(null);
  const [startedExecution, setStartedExecution] = useState<Execution | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Workflow | null>(null);
  const [sensorMenuWorkflowId, setSensorMenuWorkflowId] = useState<number | null>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [selectedWorkflowIds, setSelectedWorkflowIds] = useListSelection("workflows.selection");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const projectFileInputRef = useRef<HTMLInputElement>(null);
  const projectFolderInputRef = useRef<HTMLInputElement>(null);
  const importMenuRef = useRef<HTMLDivElement>(null);
  const workflowExportMenuRef = useRef<HTMLDivElement>(null);
  const [importMenuOpen, setImportMenuOpen] = useState(false);
  const [workflowExportMenuId, setWorkflowExportMenuId] = useState<number | null>(null);
  const [workflowExportTarget, setWorkflowExportTarget] = useState<{
    workflow: Workflow;
    format: "json" | "zip";
    includeVersions: boolean;
  } | null>(null);
  const [azureImportOpen, setAzureImportOpen] = useState(false);
  const [azurePublishTarget, setAzurePublishTarget] = useState<Workflow | null>(null);
  const [projectImportResolution, setProjectImportResolution] = useState<ProjectImportResolution | null>(null);
  const projectImportPatRef = useRef<HTMLInputElement>(null);
  const projectImportAzureProjects = resolvedAzureProjects(projectImportResolution);
  const importingJson = projectImportResolution?.source.kind === "json";
  const mustResolveVault = projectImportResolution?.preview.resources.some((item) => item.required) ?? false;
  const importVault = useQuery({
    queryKey: ["secrets"],
    queryFn: SecretsApi.list,
    enabled: mustResolveVault,
    refetchOnWindowFocus: "always",
  });
  const activeVaultSecrets = importVault.data?.filter((secret) => secret.is_active);
  const pendingRequiredResources = projectImportResolution?.preview.resources.filter((item) => {
    if (!item.required) return false;
    const id = projectImportResolution.mappings.secrets?.[item.alias];
    return !id || (activeVaultSecrets && !activeVaultSecrets.some((secret) => secret.id === id));
  }).length ?? 0;
  const [azureSyncResult, setAzureSyncResult] = useState<null | {
    changed_files: string[];
    message: string;
    commit: string | null;
    pushed: boolean;
  }>(null);
  const [azureDraft, setAzureDraft] = useState({
    repo_url: "",
    branch: "master",
    project_path: "",
    commit_message: "",
    create_branch: true,
    azure_pat: "",
  });
  useEffect(() => {
    const input = projectFolderInputRef.current;
    if (!input) return;
    input.setAttribute("webkitdirectory", "");
    input.setAttribute("directory", "");
  }, []);
  useEffect(() => {
    if (!importMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as globalThis.Node | null;
      if (target && importMenuRef.current?.contains(target)) return;
      setImportMenuOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [importMenuOpen]);
  useEffect(() => {
    if (workflowExportMenuId === null) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as globalThis.Node | null;
      if (target && workflowExportMenuRef.current?.contains(target)) return;
      setWorkflowExportMenuId(null);
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [workflowExportMenuId]);
  const selectedPreflightOnDemand = useQuery({
    queryKey: ["workflow-preflight", preflightTarget?.id],
    queryFn: ({ signal }) => WorkflowsApi.preflight(preflightTarget!.id, signal),
    enabled: Boolean(preflightTarget),
    staleTime: 0,
  });

  const remove = useMutation({
    mutationFn: WorkflowsApi.remove,
    onSuccess: (_result, workflowId) => {
      clearWorkflowCache(qc, workflowId);
      setDeleteTarget(null);
      qc.invalidateQueries({ queryKey: ["workflows"] });
      toast.success(t("workflows.deleted"));
    },
    onError: (e: any) =>
      toast.error(t("workflows.deleteErrorTitle"), friendlyErrorMessage(e, "No se pudo eliminar el flujo.")),
  });

  const bulkRemove = useMutation({
    mutationFn: async (workflowIds: number[]) => {
      return WorkflowsApi.bulkRemove(workflowIds);
    },
    onMutate: async (workflowIds) => {
      await qc.cancelQueries({ queryKey: ["workflows"] });
      const previousWorkflows = qc.getQueryData<Workflow[]>(["workflows"]);
      const selectedIds = new Set(workflowIds);
      qc.setQueryData<Workflow[]>(["workflows"], (current) =>
        current ? current.filter((workflow) => !selectedIds.has(workflow.id)) : current,
      );
      return { previousWorkflows };
    },
    onSuccess: (result) => {
      const workflowIds = result.deleted_ids;
      workflowIds.forEach((workflowId) => clearWorkflowCache(qc, workflowId));
      setSelectedWorkflowIds(new Set());
      setBulkDeleteOpen(false);
      qc.invalidateQueries({ queryKey: ["workflows"] });
      toast.success(
        tr("Flujos eliminados", "Workflows deleted"),
        tr(`${result.deleted_count} flujo(s) eliminados.`, `${result.deleted_count} workflow(s) deleted.`),
      );
    },
    onError: (e: any, _workflowIds, context) => {
      if (context?.previousWorkflows) {
        qc.setQueryData<Workflow[]>(["workflows"], context.previousWorkflows);
      }
      toast.error(t("workflows.deleteErrorTitle"), friendlyErrorMessage(e, "No se pudieron eliminar los flujos."));
    },
  });

  const cleanupSelectedCache = useMutation({
    mutationFn: async (workflowIds: number[]) =>
      Promise.all(
        workflowIds.map((workflowId) =>
          EtlApi.cleanupCache(workflowId, {
            keep_latest: false,
            dry_run: false,
            max_age_hours: 0,
          }),
        ),
      ),
    onSuccess: (results, workflowIds) => {
      workflowIds.forEach((workflowId) => clearWorkflowCache(qc, workflowId));
      const deletedFiles = results.reduce((sum, result) => sum + result.deleted_files, 0);
      toast.success(
        tr("Cache limpiado", "Cache cleared"),
        tr(
          `${deletedFiles} archivo(s) de cache eliminados.`,
          `${deletedFiles} cache file(s) deleted.`,
        ),
      );
    },
    onError: (e: any) =>
      toast.error(
        tr("No se pudo limpiar el cache", "Could not clear cache"),
        friendlyErrorMessage(e, "No se pudo limpiar el cache del flujo."),
      ),
  });

  const run = useMutation({
    mutationFn: (id: number) => WorkflowsApi.run(id),
    onSuccess: (ex) => {
      qc.invalidateQueries({ queryKey: ["recent-executions"] });
      qc.invalidateQueries({ queryKey: ["dashboard-bootstrap"] });
      qc.invalidateQueries({ queryKey: ["workflow-active-executions"] });
      setPreflightTarget(null);
      setStartedExecution(ex);
      toast.success(t("workflows.runStarted"), `#${ex.id}`);
    },
    onError: (e: any) =>
      toast.error(t("workflows.runErrorTitle"), friendlyErrorMessage(e, "No se pudo ejecutar el flujo.")),
  });

  const toggleWorkflowSensors = useMutation({
    mutationFn: ({ workflowId, enabled }: { workflowId: number; enabled: boolean }) =>
      WorkflowsApi.updateSensors(workflowId, enabled),
    onMutate: async ({ workflowId, enabled }) => {
      await qc.cancelQueries({ queryKey: ["workflow-sensors-summary"] });
      const previousSummaries = qc.getQueryData<WorkflowSensorSummary[]>(["workflow-sensors-summary"]);
      qc.setQueryData<WorkflowSensorSummary[]>(["workflow-sensors-summary"], (current) =>
        current?.map((summary) => {
          if (summary.workflow_id !== workflowId) return summary;
          const sensors = summary.sensors.map((sensor) => ({
            ...sensor,
            enabled,
            status: enabled ? "active" as const : "paused" as const,
          }));
          return {
            ...summary,
            sensors,
            active: enabled ? summary.total : 0,
            paused: enabled ? 0 : summary.total,
            status: summary.total === 0 ? "none" : enabled ? "active" : "paused",
          };
        }),
      );
      setSensorMenuWorkflowId(null);
      return { previousSummaries };
    },
    onSuccess: (summary, { workflowId, enabled }) => {
      qc.setQueryData<WorkflowSensorSummary[]>(["workflow-sensors-summary"], (current) => {
        const existing = current ?? [];
        const found = existing.some((item) => item.workflow_id === workflowId);
        return found
          ? existing.map((item) => (item.workflow_id === workflowId ? summary : item))
          : [...existing, summary];
      });
      qc.setQueryData<WorkflowSensorSummary>(["workflow-sensors", workflowId], summary);
      qc.invalidateQueries({ queryKey: ["workflow", workflowId] });
      qc.invalidateQueries({ queryKey: ["workflows"] });
      toast.success(
        enabled ? tr("Sensores activados", "Sensors activated") : tr("Sensores pausados", "Sensors paused"),
        enabled
          ? tr("Se reprograman desde este momento, sin atrasados.", "They reschedule from now, without backlog.")
          : tr("No se crearán nuevas verificaciones.", "No new checks will be scheduled."),
      );
    },
    onError: (error: any, _variables, context) => {
      if (context?.previousSummaries) {
        qc.setQueryData(["workflow-sensors-summary"], context.previousSummaries);
      }
      toast.error(
        tr("No se pudieron actualizar los sensores", "Could not update sensors"),
        friendlyErrorMessage(error, tr("Intenta nuevamente.", "Try again.")),
      );
    },
  });

  const exportMut = useMutation({
    mutationFn: ({ id, name }: { id: number; name: string }) =>
      WorkflowsApi.exportJson(id).then((data) => ({ data, name })),
    onSuccess: ({ data, name }) => {
      downloadJson(`${slugify(name)}.dagflow.json`, data);
      toast.success(t("workflows.exported"), name);
      setWorkflowExportTarget(null);
    },
    onError: (e: any) =>
      toast.error(t("workflows.exportErrorTitle"), friendlyErrorMessage(e, "No se pudo exportar el flujo.")),
  });

  const exportProjectMut = useMutation({
    mutationFn: ({ id, name, exclusions, includeVersions }: {
      id: number;
      name: string;
      exclusions: WorkflowExportExclusions;
      includeVersions: boolean;
    }) => WorkflowsApi.exportProjectZip(id, exclusions, includeVersions).then((data) => ({ data, name })),
    onSuccess: ({ data, name }) => {
      downloadBlob(`${slugify(name)}.zip`, data);
      toast.success(tr("Proyecto Dagflow exportado", "Dagflow Project exported"), name);
      setWorkflowExportTarget(null);
    },
    onError: (e: any) =>
      toast.error(
        tr("No se pudo exportar el Proyecto Dagflow", "Could not export Dagflow Project"),
        friendlyErrorMessage(e, "No se pudo exportar el Proyecto Dagflow."),
      ),
  });

  const pinWorkflow = useMutation({
    mutationFn: ({ workflow, isPinned }: { workflow: Workflow; isPinned: boolean }) =>
      WorkflowsApi.update(workflow.id, { is_pinned: isPinned }),
    onSuccess: (_, variables) => {
      qc.invalidateQueries({ queryKey: ["workflows"] });
      qc.invalidateQueries({ queryKey: ["dashboard-bootstrap"] });
      toast.success(
        variables.isPinned ? tr("Flujo fijado", "Workflow pinned") : tr("Flujo desfijado", "Workflow unpinned"),
        variables.workflow.name,
      );
    },
    onError: (error) => {
      toast.error(
        tr("No se pudo actualizar el pin", "Could not update pin"),
        friendlyErrorMessage(error, tr("Intenta de nuevo.", "Try again.")),
      );
    },
  });

  const importMut = useMutation({
    mutationFn: (payload: unknown) => WorkflowsApi.importJson(payload),
    onSuccess: (wf) => {
      toast.success(t("workflows.imported"), wf.name);
      if (wf.azure_source_warnings?.length) {
        toast.warning(tr("Repositorios por preparar", "Repositories to prepare"), wf.azure_source_warnings.join("\n"));
      }
      clearWorkflowCache(qc, wf.id);
      qc.setQueryData(["workflow", wf.id], wf);
      qc.invalidateQueries({ queryKey: ["workflows"] });
      qc.invalidateQueries({ queryKey: ["projects"] });
    },
    onError: (e: any) =>
      toast.error(t("workflows.importErrorTitle"), friendlyErrorMessage(e, "No se pudo importar el flujo.")),
  });

  const inspectJsonMut = useMutation({
    mutationFn: (payload: Record<string, unknown>) => WorkflowsApi.inspectJson(payload),
    onSuccess: (preview, payload) => {
      const azureProjects = jsonAzureProjects(payload);
      if (preview.resources.length || azureProjects.length) {
        setProjectImportResolution({
          source: { kind: "json", payload, azureProjects }, preview, mappings: mappingsFromPreview(preview),
        });
      } else {
        importMut.mutate(payload);
      }
    },
    onError: (error) =>
      toast.error(t("workflows.importErrorTitle"), friendlyErrorMessage(error, "No se pudo leer el flujo.")),
  });

  const inspectProjectZipMut = useMutation({
    mutationFn: (file: File) => WorkflowsApi.inspectProjectZip(file),
    onSuccess: (preview, file) => {
      setProjectImportResolution({ source: { kind: "zip", file }, preview, mappings: mappingsFromPreview(preview) });
    },
    onError: (e: any) =>
      toast.error(
        tr("No se pudo inspeccionar el Proyecto Dagflow", "Could not inspect Dagflow Project"),
        friendlyErrorMessage(e, "No se pudo leer el Proyecto Dagflow."),
      ),
  });

  const inspectProjectFolderMut = useMutation({
    mutationFn: (files: File[]) => WorkflowsApi.inspectProjectFolder(files),
    onSuccess: (preview, files) => {
      setProjectImportResolution({ source: { kind: "folder", files }, preview, mappings: mappingsFromPreview(preview) });
    },
    onError: (e: any) =>
      toast.error(
        tr("No se pudo inspeccionar la carpeta", "Could not inspect folder"),
        friendlyErrorMessage(e, "No se pudo leer la carpeta del Proyecto Dagflow."),
      ),
  });

  const inspectAzureMut = useMutation({
    mutationFn: () =>
      WorkflowsApi.inspectProjectAzure({
        repo_url: azureDraft.repo_url,
        branch: azureDraft.branch || "master",
        project_path: azureDraft.project_path,
        azure_pat: azureDraft.azure_pat,
      }),
    onSuccess: (preview) => {
      setProjectImportResolution({
        source: {
          kind: "azure",
          repo_url: azureDraft.repo_url,
          branch: azureDraft.branch || "master",
          project_path: azureDraft.project_path,
          azure_pat: azureDraft.azure_pat,
        },
        preview,
        mappings: mappingsFromPreview(preview),
      });
    },
    onError: (e: any) =>
      toast.error(
        tr("No se pudo inspeccionar desde Azure", "Could not inspect from Azure"),
        friendlyErrorMessage(e, "Revisa repo, rama, ruta y AZURE_DEVOPS_PAT."),
      ),
  });

  const importProjectMut = useMutation({
    mutationFn: (resolution: ProjectImportResolution) => {
      const input = projectImportPatRef.current;
      const pat = input?.value.trim();
      if (input) input.value = "";
      if (resolution.source.kind === "json") {
        return WorkflowsApi.importJson({ ...resolution.source.payload, secret_mappings: resolution.mappings.secrets }, pat);
      }
      if (resolution.source.kind === "zip") {
        return WorkflowsApi.importProjectZip(resolution.source.file, resolution.mappings, pat);
      }
      if (resolution.source.kind === "folder") {
        return WorkflowsApi.importProjectFolder(resolution.source.files, resolution.mappings, pat);
      }
      return WorkflowsApi.importProjectAzure({
        repo_url: resolution.source.repo_url,
        branch: resolution.source.branch || "master",
        project_path: resolution.source.project_path,
        resource_mappings: resolution.mappings,
        azure_pat: resolution.source.azure_pat,
      }, pat);
    },
    onSuccess: (wf, resolution) => {
      toast.success(resolution.source.kind === "json" ? t("workflows.imported") : tr("Proyecto Dagflow importado", "Dagflow Project imported"), wf.name);
      if (wf.azure_source_warnings?.length) {
        toast.warning(tr("Repositorios por preparar", "Repositories to prepare"), wf.azure_source_warnings.join("\n"));
      }
      setProjectImportResolution(null);
      setAzureImportOpen(false);
      clearWorkflowCache(qc, wf.id);
      qc.setQueryData(["workflow", wf.id], wf);
      qc.invalidateQueries({ queryKey: ["workflows"] });
      qc.invalidateQueries({ queryKey: ["projects"] });
    },
    onError: (e: any) =>
      toast.error(
        tr("No se pudo importar el Proyecto Dagflow", "Could not import Dagflow Project"),
        friendlyErrorMessage(e, "No se pudo importar el Proyecto Dagflow."),
      ),
  });

  const publishAzureMut = useMutation({
    mutationFn: (workflow: Workflow) =>
      WorkflowsApi.publishProjectAzure(workflow.id, {
        repo_url: azureDraft.repo_url,
        branch: azureDraft.branch || "master",
        project_path: azureDraft.project_path || workflow.name,
        commit_message: azureDraft.commit_message || `Update Dagflow project ${workflow.name}`,
        create_branch: azureDraft.create_branch,
        azure_pat: azureDraft.azure_pat,
      }),
    onSuccess: (result) => {
      toast.success(
        tr("Proyecto publicado en Azure", "Project published to Azure"),
        result.commit ? `${result.branch} · ${result.commit.slice(0, 8)}` : result.message,
      );
      setAzurePublishTarget(null);
    },
    onError: (e: any) =>
      toast.error(
        tr("No se pudo publicar en Azure", "Could not publish to Azure"),
        friendlyErrorMessage(e, "Revisa repo, rama y AZURE_DEVOPS_PAT."),
      ),
  });

  const syncAzureMut = useMutation({
    mutationFn: (args: { workflow: Workflow; dryRun: boolean }) =>
      WorkflowsApi.syncProjectAzure(args.workflow.id, {
        repo_url: azureDraft.repo_url,
        branch: azureDraft.branch || "master",
        project_path: azureDraft.project_path || args.workflow.name,
        commit_message: azureDraft.commit_message || `Sync Dagflow project ${args.workflow.name}`,
        dry_run: args.dryRun,
        push: true,
        azure_pat: azureDraft.azure_pat,
      }),
    onSuccess: (result) => {
      setAzureSyncResult({
        changed_files: result.changed_files,
        message: result.message,
        commit: result.commit,
        pushed: result.pushed,
      });
      toast.success(
        result.commit ? tr("Sync enviado a Azure", "Sync pushed to Azure") : tr("Diff calculado", "Diff calculated"),
        result.commit ? `${result.branch} · ${result.commit.slice(0, 8)}` : result.message,
      );
    },
    onError: (e: any) =>
      toast.error(
        tr("No se pudo sincronizar con Azure", "Could not sync with Azure"),
        friendlyErrorMessage(e, "Revisa repo, rama y AZURE_DEVOPS_PAT."),
      ),
  });

  const createFromTemplate = useMutation({
    mutationFn: (templateId: string) =>
      WorkflowTemplatesApi.create(templateId, { is_active: true }),
    onSuccess: (workflow) => {
      toast.success(t("workflows.templateCreated"), workflow.name);
      clearWorkflowCache(qc, workflow.id);
      qc.setQueryData(["workflow", workflow.id], workflow);
      qc.invalidateQueries({ queryKey: ["workflows"] });
      qc.invalidateQueries({ queryKey: ["workflow-preflight", workflow.id] });
      setTemplateOpen(false);
      setPreviewTemplateId(null);
      navigate(`/workflows/${workflow.id}`);
    },
    onError: (e: any) =>
      toast.error(t("workflows.templateCreateErrorTitle"), friendlyErrorMessage(e, "No se pudo crear el flujo desde template.")),
  });

  const handleImportFile = async (file: File) => {
    try {
      const text = await file.text();
      const payload = JSON.parse(text);
      inspectJsonMut.mutate(payload);
    } catch (e: any) {
      toast.error(t("workflows.invalidJson"), e.message);
    }
  };

  const handleImportProjectFile = (file: File) => {
    inspectProjectZipMut.mutate(file);
  };

  const handleImportProjectFolder = (fileList: FileList | null) => {
    const files = Array.from(fileList ?? []);
    if (!files.length) return;
    const hasManifest = files.some((file) => {
      const relativePath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      return relativePath.replace(/\\/g, "/").endsWith("dagflow.yaml");
    });
    if (!hasManifest) {
      toast.error(
        tr("Carpeta inválida", "Invalid folder"),
        tr("Selecciona una carpeta que contenga dagflow.yaml.", "Select a folder that contains dagflow.yaml."),
      );
      return;
    }
    inspectProjectFolderMut.mutate(files);
  };

  const updateProjectImportMapping = (
    kind: DagflowProjectResourceKind,
    alias: string,
    value: number | null | undefined,
  ) => {
    const section = projectResourceSection(kind);
    setProjectImportResolution((current) => {
      if (!current) return current;
      const mappings = { ...(current.mappings[section] ?? {}) };
      if (value === undefined) delete mappings[alias];
      else mappings[alias] = value;
      return {
        ...current,
        mappings: {
          ...current.mappings,
          [section]: mappings,
        },
      };
    });
  };

  const activeCount = workflowList.filter((workflow) => workflow.is_active).length;
  const editableCount = workflowList.filter((workflow) => workflow.can_edit).length;
  const sharedCount = workflowList.filter((workflow) => workflow.access_level !== "owner").length;
  const meshHandoffCount = workflowList.filter((workflow) => workflow.mesh_provenance?.is_mesh_handoff).length;
  const removableWorkflows = useMemo(
    () => workflowList.filter((workflow) => workflow.can_manage),
    [workflowList],
  );
  const selectedWorkflowList = useMemo(
    () => workflowList.filter((workflow) => workflow.can_manage && selectedWorkflowIds.has(workflow.id)),
    [selectedWorkflowIds, workflowList],
  );
  const selectedWorkflowCount = selectedWorkflowList.length;
  const allRemovableSelected =
    removableWorkflows.length > 0 &&
    removableWorkflows.every((workflow) => selectedWorkflowIds.has(workflow.id));
  const toggleWorkflowSelection = (workflow: Workflow) => {
    if (!workflow.can_manage) return;
    setSelectedWorkflowIds((previous) => {
      const next = new Set(previous);
      if (next.has(workflow.id)) {
        next.delete(workflow.id);
      } else {
        next.add(workflow.id);
      }
      return next;
    });
  };
  const toggleAllWorkflows = () => {
    setSelectedWorkflowIds((previous) => {
      if (allRemovableSelected) return new Set();
      const next = new Set(previous);
      removableWorkflows.forEach((workflow) => next.add(workflow.id));
      return next;
    });
  };
  const selectAllWorkflows = () => {
    setSelectedWorkflowIds(new Set(removableWorkflows.map((workflow) => workflow.id)));
  };
  const selectedPreflight = preflightTarget
    ? selectedPreflightOnDemand.data ?? preflightById.get(preflightTarget.id)
    : undefined;
  const selectedPreflightLoading = Boolean(
    selectedPreflightOnDemand.isLoading ||
      selectedPreflightOnDemand.isFetching,
  );
  const selectedPreflightItems = selectedPreflight?.items.filter((item) => item.key !== "ready") ?? [];
  const openAzurePublishModal = (workflow: Workflow) => {
    setAzureDraft((current) => ({
      ...current,
      project_path: slugify(workflow.name),
      commit_message: `Update Dagflow project ${workflow.name}`,
    }));
    setAzureSyncResult(null);
    setAzurePublishTarget(workflow);
    setWorkflowExportMenuId(null);
  };
  const renderWorkflowExportMenu = (workflow: Workflow, compact = false, placement: "card" | "list" = "card") => {
    const open = workflowExportMenuId === workflow.id;
    return (
      <WorkflowExportMenu
        workflow={workflow}
        open={open}
        compact={compact}
        placement={placement}
        menuRef={workflowExportMenuRef}
        exportJsonPending={exportMut.isPending}
        exportProjectPending={exportProjectMut.isPending}
        publishAzurePending={publishAzureMut.isPending}
        onToggle={() => setWorkflowExportMenuId((current) => (current === workflow.id ? null : workflow.id))}
        onExportJson={() => {
          setWorkflowExportMenuId(null);
          setWorkflowExportTarget({ workflow, format: "json", includeVersions: true });
        }}
        onExportProject={() => {
          setWorkflowExportMenuId(null);
          setWorkflowExportTarget({ workflow, format: "zip", includeVersions: false });
        }}
        onPublishAzure={() => openAzurePublishModal(workflow)}
        tr={tr}
      />
    );
  };
  const renderWorkflowSensorControl = (workflow: Workflow, detail?: WorkflowDetail, compact = false) => {
    if (!workflow.can_edit) return null;
    const summary = sensorSummaryByWorkflowId.get(workflow.id) ?? workflowSensorSummaryFromDetail(workflow, detail);
    if (!summary || summary.total === 0) return null;
    const status = summary.status;
    const mixedOpen = sensorMenuWorkflowId === workflow.id && status === "mixed";
    const busy =
      toggleWorkflowSensors.isPending &&
      toggleWorkflowSensors.variables?.workflowId === workflow.id;
    const label =
      status === "active"
        ? tr("Pausar sensores", "Pause sensors")
        : status === "paused"
          ? tr("Activar sensores", "Activate sensors")
          : tr("Sensores mixtos", "Mixed sensors");
    const title =
      status === "active"
        ? tr("Pausar todos los sensores del flujo", "Pause all workflow sensors")
        : status === "paused"
          ? tr("Activar todos los sensores desde ahora", "Activate all sensors from now")
          : tr("Hay sensores activos y pausados. Haz clic para elegir.", "Some sensors are active and some are paused. Click to choose.");
    const tone =
      status === "active"
        ? "text-amber-500 hover:bg-amber-500/10"
        : status === "paused"
          ? "text-emerald-500 hover:bg-emerald-500/10"
          : "text-sky-500 hover:bg-sky-500/10";
    return (
      <div className="flex items-center gap-1">
        <button
          className={`btn-ghost ${tone}`}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (status === "mixed") {
              setSensorMenuWorkflowId((current) => (current === workflow.id ? null : workflow.id));
              return;
            }
            toggleWorkflowSensors.mutate({ workflowId: workflow.id, enabled: status !== "active" });
          }}
          disabled={busy}
          title={title}
        >
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : status === "active" ? (
            <PauseCircle className="h-4 w-4" />
          ) : (
            <Radar className="h-4 w-4" />
          )}
          {!compact && <span>{label}</span>}
          <span className="rounded-full border border-current/20 px-1.5 py-0.5 text-[10px] leading-none">
            {summary.active}/{summary.total}
          </span>
        </button>
        {mixedOpen && (
          <>
            <button
              type="button"
              className="btn-ghost text-emerald-500 hover:bg-emerald-500/10"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                toggleWorkflowSensors.mutate({ workflowId: workflow.id, enabled: true });
              }}
              title={tr("Activar todos desde ahora", "Activate all from now")}
            >
              <Radar className="h-4 w-4" />
            </button>
            <button
              type="button"
              className="btn-ghost text-amber-500 hover:bg-amber-500/10"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                toggleWorkflowSensors.mutate({ workflowId: workflow.id, enabled: false });
              }}
              title={tr("Pausar todos", "Pause all")}
            >
              <PauseCircle className="h-4 w-4" />
            </button>
          </>
        )}
      </div>
    );
  };
  const filteredTemplates = useMemo(
    () =>
      (templates.data ?? []).filter((template) =>
        templateCategory === "all" ? true : template.category === templateCategory,
      ),
    [templateCategory, templates.data],
  );
  const selectedTemplate = useMemo(
    () =>
      filteredTemplates.find((template) => template.id === selectedTemplateId) ??
      filteredTemplates[0] ??
      null,
    [filteredTemplates, selectedTemplateId],
  );
  const previewTemplate = useMemo(
    () =>
      (templates.data ?? []).find((template) => template.id === previewTemplateId) ??
      null,
    [previewTemplateId, templates.data],
  );
  const initialLoading =
    workflows.isLoading && !workflows.data && stableWorkflowListRef.current.length === 0;
  useListScroll("workflows", !initialLoading);
  const importBusy =
    importMut.isPending ||
    inspectJsonMut.isPending ||
    inspectProjectZipMut.isPending ||
    inspectProjectFolderMut.isPending ||
    inspectAzureMut.isPending ||
    importProjectMut.isPending;

  useEffect(() => {
    if (!templateOpen) return;
    if (filteredTemplates.length === 0) {
      if (selectedTemplateId !== null) setSelectedTemplateId(null);
      return;
    }
    if (!selectedTemplateId || !filteredTemplates.some((template) => template.id === selectedTemplateId)) {
      setSelectedTemplateId(filteredTemplates[0].id);
    }
  }, [filteredTemplates, selectedTemplateId, templateOpen]);

  useEffect(() => {
    if (!workflows.data) return;
    const validIds = new Set(removableWorkflows.map((workflow) => workflow.id));
    setSelectedWorkflowIds((previous) => {
      const next = new Set([...previous].filter((workflowId) => validIds.has(workflowId)));
      return next.size === previous.size ? previous : next;
    });
  }, [removableWorkflows, setSelectedWorkflowIds, workflows.data]);

  return (
    <>
      <PageHeader
        title={t("workflows.title")}
        subtitle={t("workflows.subtitle")}
        actions={
          <>
            <ViewModeToggle
              value={viewMode}
              onChange={setViewMode}
              cardsLabel={tr("Tarjetas", "Cards")}
              listLabel={tr("Lista", "List")}
            />
            <WorkflowImportMenu
              fileInputRef={fileInputRef}
              projectFileInputRef={projectFileInputRef}
              projectFolderInputRef={projectFolderInputRef}
              menuRef={importMenuRef}
              open={importMenuOpen}
              busy={importBusy}
              importingLabel={t("workflows.importing")}
              onOpenChange={setImportMenuOpen}
              onImportJson={handleImportFile}
              onImportProjectZip={handleImportProjectFile}
              onImportProjectFolder={handleImportProjectFolder}
              onOpenAzureImport={() => {
                setAzureDraft((current) => ({ ...current, commit_message: "" }));
                setAzureImportOpen(true);
              }}
              tr={tr}
            />
            <button
              className="btn-secondary"
              onClick={() => setTemplateOpen(true)}
            >
              <LayoutTemplate className="h-4 w-4" />
              {t("workflows.templates")}
            </button>
            <button
              type="button"
              className="new-entity-btn"
              onClick={() => navigate("/workflows/new")}
            >
              <Plus aria-hidden="true" />
              <span>{t("workflows.new")}</span>
            </button>
          </>
        }
      />

      {workflowExportTarget && (
        <WorkflowExportDialog key={`${workflowExportTarget.workflow.id}-${workflowExportTarget.format}`}
          workflowId={workflowExportTarget.workflow.id}
          workflowName={workflowExportTarget.workflow.name} format={workflowExportTarget.format}
          includeVersions={workflowExportTarget.includeVersions}
          busy={exportMut.isPending || exportProjectMut.isPending}
          onClose={() => setWorkflowExportTarget(null)}
          onUseZip={() => setWorkflowExportTarget({ ...workflowExportTarget, format: "zip" })}
          onExport={(exclusions) => {
            const { workflow: { id, name }, includeVersions } = workflowExportTarget;
            return workflowExportTarget.format === "json"
              ? exportMut.mutateAsync({ id, name })
              : exportProjectMut.mutateAsync({ id, name, exclusions, includeVersions });
          }} />
      )}

      <Modal
        open={azureImportOpen}
        onClose={() => setAzureImportOpen(false)}
        title={tr("Importar Proyecto Dagflow desde Azure", "Import Dagflow Project from Azure")}
        widthClassName="max-w-2xl"
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setAzureImportOpen(false)}>
              {tr("Cancelar", "Cancel")}
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={inspectAzureMut.isPending || !azureDraft.repo_url.trim()}
              onClick={() => inspectAzureMut.mutate()}
            >
              <GitBranch className="h-4 w-4" />
              {inspectAzureMut.isPending ? tr("Inspeccionando...", "Inspecting...") : tr("Inspeccionar", "Inspect")}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="form-label"><T es={"Repositorio Azure DevOps"} en={"Azure DevOps Repository"} /></label>
            <input
              className="input"
              value={azureDraft.repo_url}
              onChange={(event) => setAzureDraft((current) => ({ ...current, repo_url: event.target.value }))}
              placeholder="https://dev.azure.com/org/project/_git/repo"
            />
          </div>
          <div>
            <label className="form-label"><T es={"Token de acceso personal"} en={"Personal access token"} /></label>
            <input
              className="input"
              type="password"
              value={azureDraft.azure_pat}
              onChange={(event) => setAzureDraft((current) => ({ ...current, azure_pat: event.target.value }))}
              placeholder={tr("Opcional: vacío usa AZURE_DEVOPS_PAT", "Optional: empty uses AZURE_DEVOPS_PAT")}
              autoComplete="off"
            />
            <p className="mt-1 text-xs text-ink-muted">
              {tr(
                "Se usa solo para esta operación y no se guarda en el flujo.",
                "Used only for this operation and never stored in the workflow.",
              )}
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-[180px_minmax(0,1fr)]">
            <div>
              <label className="form-label"><T es={"Rama"} en={"Branch"} /></label>
              <input
                className="input"
                value={azureDraft.branch}
                onChange={(event) => setAzureDraft((current) => ({ ...current, branch: event.target.value }))}
                placeholder="master"
              />
            </div>
            <div>
              <label className="form-label">{tr("Ruta del proyecto", "Project path")}</label>
              <input
                className="input"
                value={azureDraft.project_path}
                onChange={(event) => setAzureDraft((current) => ({ ...current, project_path: event.target.value }))}
                placeholder="riesgos/modelo-originacion"
              />
            </div>
          </div>
          <div className="rounded-lg border border-line bg-bg-base px-3 py-2 text-xs text-ink-secondary">
            {tr(
              "Dagflow clonará el repo, leerá dagflow.yaml y te dejará resolver conexiones y secretos antes de importar.",
              "Dagflow clones the repo, reads dagflow.yaml, and lets you resolve pending resources such as connections and secrets before import.",
            )}
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(projectImportResolution)}
        onClose={() => { if (!importProjectMut.isPending) setProjectImportResolution(null); }}
        closeOnBackdrop={!importProjectMut.isPending} closeOnEscape={!importProjectMut.isPending}
        title={importingJson ? tr("Importar flujo", "Import workflow") : tr("Resolver Proyecto Dagflow", "Resolve Dagflow Project")}
        widthClassName="max-w-4xl"
        footer={
          <>
            <button type="button" className="btn-secondary" disabled={importProjectMut.isPending} onClick={() => setProjectImportResolution(null)}>
              {tr("Cancelar", "Cancel")}
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={!projectImportResolution || importProjectMut.isPending || pendingRequiredResources > 0}
              onClick={() => projectImportResolution && importProjectMut.mutate(projectImportResolution)}
            >
              <Boxes className="h-4 w-4" />
              {importProjectMut.isPending ? tr("Importando...", "Importing...") : importingJson ? tr("Importar flujo", "Import workflow") : tr("Importar proyecto", "Import project")}
            </button>
          </>
        }
      >
        {projectImportResolution ? (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-line bg-bg-base p-3">
                <div className="text-xs font-bold uppercase tracking-wide text-ink-muted"><T es={"Flujo de trabajo"} en={"Workflow"} /></div>
                <div className="mt-1 truncate text-sm font-bold text-ink-primary">
                  {projectImportResolution.preview.workflow.name}
                </div>
              </div>
              <div className="rounded-lg border border-line bg-bg-base p-3">
                <div className="text-xs font-bold uppercase tracking-wide text-ink-muted"><T es={"Formato"} en={"Format"} /></div>
                <div className="mt-1 text-sm font-bold text-ink-primary">
                  {projectImportResolution.preview.format_version}
                  {projectImportResolution.preview.format_version !== projectImportResolution.preview.latest_format_version
                    ? ` -> ${projectImportResolution.preview.latest_format_version}`
                    : ""}
                </div>
              </div>
              <div className="rounded-lg border border-line bg-bg-base p-3">
                <div className="text-xs font-bold uppercase tracking-wide text-ink-muted"><T es={"Nodos"} en={"Nodes"} /></div>
                <div className="mt-1 text-sm font-bold text-ink-primary">
                  {graphCountLabel(
                    projectImportResolution.preview.summary.nodes,
                    projectImportResolution.preview.summary.edges,
                    tr,
                  )}
                </div>
              </div>
              <div className="rounded-lg border border-line bg-bg-base p-3">
                <div className="text-xs font-bold uppercase tracking-wide text-ink-muted"><T es={"Recursos"} en={"Resources"} /></div>
                <div className="mt-1 text-sm font-bold text-ink-primary">
                  {projectImportResolution.preview.summary.pending} {tr("pendiente(s)", "pending")}
                </div>
              </div>
            </div>

            {projectImportAzureProjects.length > 0 && (
              <AzureImportPatField projects={projectImportAzureProjects} inputRef={projectImportPatRef} busy={importProjectMut.isPending} />
            )}
            {mustResolveVault && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-bg-base p-3 text-sm">
                <p>{tr("Vincula cada contraseña de Python Project con un secreto activo de tu Bóveda.", "Link each Python Project password to an active secret in your Vault.")}</p>
                <Link className="btn-secondary" to="/secrets" target="_blank" rel="noopener noreferrer">
                  {tr("Abrir Bóveda", "Open Vault")}
                </Link>
              </div>
            )}
            {projectImportResolution.preview.resources.length === 0 ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-3 text-sm font-semibold text-emerald-700">
                {tr("Este proyecto no requiere resolver recursos externos.", "This project does not require external resources.")}
              </div>
            ) : (
              <div className="space-y-3">
                {projectImportResolution.preview.resources.map((item) => {
                  const section = projectResourceSection(item.kind);
                  const mappings = projectImportResolution.mappings[section] ?? {};
                  const hasMapping = Object.prototype.hasOwnProperty.call(mappings, item.alias);
                  const included = item.can_restore && !hasMapping;
                  const selectedValue = hasMapping
                    ? mappings[item.alias] : included ? "__included__" : item.resolved_id ?? "";
                  const options = item.kind === "secret" && activeVaultSecrets
                    ? activeVaultSecrets.map(({ id, name }) => ({ id, name, label: name }))
                    : item.options;
                  const resolved = included || options.some((option) => option.id === selectedValue);
                  return (
                    <div
                      key={`${item.kind}:${item.alias}`}
                      className="grid gap-3 rounded-lg border border-line bg-bg-base p-3 md:grid-cols-[minmax(0,1fr)_minmax(260px,360px)]"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-md border border-line bg-bg-panel px-2 py-1 text-xs font-bold uppercase tracking-wide text-ink-muted">
                            {item.required ? tr("Bóveda", "Vault") : item.kind}
                          </span>
                          <span className="truncate text-sm font-bold text-ink-primary">
                            {item.name || (item.required ? tr("Contraseña de Python Project", "Python Project password") : item.alias)}
                          </span>
                          <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${resolved ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
                            {included ? tr("Incluido", "Included") : resolved ? tr("Resuelto", "Resolved") : tr("Pendiente", "Pending")}
                          </span>
                        </div>
                        {!item.required && <div className="mt-1 truncate text-xs font-mono text-ink-muted">{item.alias}</div>}
                        {item.required_by.length > 0 ? (
                          <div className="mt-2 text-xs text-ink-secondary">
                            {tr("Usado por", "Used by")}: {item.required_by.slice(0, 5).join(", ")}
                            {item.required_by.length > 5 ? ` +${item.required_by.length - 5}` : ""}
                          </div>
                        ) : null}
                      </div>
                      <div>
                        <label className="form-label" htmlFor={`import-${item.kind}-${item.alias}`}>{tr("Resolver con", "Resolve with")}</label>
                        <select
                          id={`import-${item.kind}-${item.alias}`}
                          className="input"
                          value={included || resolved ? selectedValue ?? "" : ""}
                          onChange={(event) => {
                            const raw = event.target.value;
                            updateProjectImportMapping(item.kind, item.alias,
                              raw === "__included__" ? undefined : raw ? Number(raw) : null);
                          }}
                        >
                          <option value="">{item.required ? tr("Elige un secreto", "Choose a secret") : tr("Dejar pendiente", "Leave pending")}</option>
                          {item.can_restore && (
                            <option value="__included__">{tr("Usar proyecto incluido", "Use included project")}</option>
                          )}
                          {options.map((option) => (
                            <option key={option.id} value={option.id}>
                              {option.label || option.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(azurePublishTarget)}
        onClose={() => setAzurePublishTarget(null)}
        title={tr("Publicar Proyecto Dagflow en Azure", "Publish Dagflow Project to Azure")}
        widthClassName="max-w-2xl"
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setAzurePublishTarget(null)}>
              {tr("Cancelar", "Cancel")}
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={syncAzureMut.isPending || !azureDraft.repo_url.trim() || !azurePublishTarget}
              onClick={() => azurePublishTarget && syncAzureMut.mutate({ workflow: azurePublishTarget, dryRun: true })}
            >
              <Eye className="h-4 w-4" />
              {syncAzureMut.isPending ? tr("Sincronizando...", "Syncing...") : tr("Ver diff", "View diff")}
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={syncAzureMut.isPending || !azureDraft.repo_url.trim() || !azurePublishTarget}
              onClick={() => azurePublishTarget && syncAzureMut.mutate({ workflow: azurePublishTarget, dryRun: false })}
            >
              <GitBranch className="h-4 w-4" />
              {tr("Commit + push", "Commit + push")}
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={publishAzureMut.isPending || !azureDraft.repo_url.trim() || !azurePublishTarget}
              onClick={() => azurePublishTarget && publishAzureMut.mutate(azurePublishTarget)}
            >
              <GitBranch className="h-4 w-4" />
              {publishAzureMut.isPending ? tr("Publicando...", "Publishing...") : tr("Publicar", "Publish")}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="rounded-lg border border-line bg-bg-base px-3 py-2 text-sm font-semibold text-ink-primary">
            {azurePublishTarget?.name}
          </div>
          <div>
            <label className="form-label"><T es={"Repositorio Azure DevOps"} en={"Azure DevOps Repository"} /></label>
            <input
              className="input"
              value={azureDraft.repo_url}
              onChange={(event) => setAzureDraft((current) => ({ ...current, repo_url: event.target.value }))}
              placeholder="https://dev.azure.com/org/project/_git/repo"
            />
          </div>
          <div>
            <label className="form-label"><T es={"Token de acceso personal"} en={"Personal access token"} /></label>
            <input
              className="input"
              type="password"
              value={azureDraft.azure_pat}
              onChange={(event) => setAzureDraft((current) => ({ ...current, azure_pat: event.target.value }))}
              placeholder={tr("Opcional: vacío usa AZURE_DEVOPS_PAT", "Optional: empty uses AZURE_DEVOPS_PAT")}
              autoComplete="off"
            />
            <p className="mt-1 text-xs text-ink-muted">
              {tr(
                "Se envía únicamente al hacer diff, commit o push; Dagflow no lo persiste.",
                "Sent only for diff, commit, or push; Dagflow does not persist it.",
              )}
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-[180px_minmax(0,1fr)]">
            <div>
              <label className="form-label"><T es="Rama base" en="Base branch" /></label>
              <input
                className="input"
                value={azureDraft.branch}
                onChange={(event) => setAzureDraft((current) => ({ ...current, branch: event.target.value }))}
                placeholder="master"
              />
            </div>
            <div>
              <label className="form-label">{tr("Ruta destino", "Target path")}</label>
              <input
                className="input"
                value={azureDraft.project_path}
                onChange={(event) => setAzureDraft((current) => ({ ...current, project_path: event.target.value }))}
                placeholder="riesgos/modelo-originacion"
              />
            </div>
          </div>
          <div>
            <label className="form-label"><T es="Commit" en="Commit" /></label>
            <input
              className="input"
              value={azureDraft.commit_message}
              onChange={(event) => setAzureDraft((current) => ({ ...current, commit_message: event.target.value }))}
              placeholder="Update Dagflow project"
            />
          </div>
          <label className="flex items-center gap-2 rounded-lg border border-line bg-bg-base px-3 py-2 text-sm font-semibold text-ink-secondary">
            <input
              type="checkbox"
              checked={azureDraft.create_branch}
              onChange={(event) => setAzureDraft((current) => ({ ...current, create_branch: event.target.checked }))}
            />
            {tr("Crear branch dagflow/* antes de hacer push", "Create dagflow/* branch before push")}
          </label>
          {azureSyncResult ? (
            <div className="rounded-lg border border-line bg-bg-base p-3 text-sm">
              <div className="flex items-center justify-between gap-3">
                <div className="font-bold text-ink-primary">{azureSyncResult.message}</div>
                {azureSyncResult.commit ? (
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-700">
                    {azureSyncResult.pushed ? "pushed" : "commit"} · {azureSyncResult.commit.slice(0, 8)}
                  </span>
                ) : null}
              </div>
              <div className="mt-2 max-h-40 overflow-auto rounded-md border border-line bg-bg-panel p-2 font-mono text-xs text-ink-secondary">
                {azureSyncResult.changed_files.length > 0
                  ? azureSyncResult.changed_files.slice(0, 80).map((file) => <div key={file}>{file}</div>)
                  : tr("Sin archivos cambiados.", "No changed files.")}
                {azureSyncResult.changed_files.length > 80 ? <div>+{azureSyncResult.changed_files.length - 80}</div> : null}
              </div>
            </div>
          ) : null}
        </div>
      </Modal>

      {workflows.isError && (
        <ListLoadError message={tr("No se pudieron cargar los flujos.", "Workflows could not be loaded.")}
          onRetry={() => void workflows.refetch()} retrying={workflows.isFetching} />
      )}
      {initialLoading ? (
        <PageLoading
          variant="panel"
          title={tr("Cargando flujos", "Loading workflows")}
          description={tr("Recuperando tus grafos y permisos.", "Preparing your graphs and permissions.")}
        />
      ) : workflows.isError && !workflowList.length ? null : workflowList.length === 0 ? (
        <EmptyState
          title={t("workflows.emptyTitle")}
          action={
            <button className="new-entity-btn" onClick={() => navigate("/workflows/new")}>
              <Plus aria-hidden="true" /> {t("workflows.createFirst")}
            </button>
          }
        />
      ) : (
        <div className="space-y-5">
          {selectedWorkflowCount > 0 && (
            <section className="flex flex-col gap-3 rounded-2xl border border-rose-200/70 bg-rose-50/90 p-3 shadow-card dark:border-brand-400/35 dark:bg-slate-950 dark:shadow-[0_18px_50px_-32px_rgba(0,0,0,0.92)] sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/10 text-rose-500 dark:bg-brand-400/15 dark:text-brand-200">
                  <CheckCircle2 className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 dark:text-slate-50">
                    {selectedWorkflowCount} {tr("flujo(s) seleccionado(s)", "workflow(s) selected")}
                  </div>
                  <div className="truncate text-xs text-slate-600 dark:text-slate-300">
                    {selectedWorkflowList.map((workflow) => workflow.name).slice(0, 3).join(", ")}
                    {selectedWorkflowCount > 3 ? ` +${selectedWorkflowCount - 3}` : ""}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  className="btn-secondary"
                  onClick={selectAllWorkflows}
                  disabled={
                    allRemovableSelected ||
                    removableWorkflows.length === 0 ||
                    bulkRemove.isPending ||
                    cleanupSelectedCache.isPending
                  }
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {allRemovableSelected ? tr("Todos seleccionados", "All selected") : tr("Seleccionar todos", "Select all")}
                </button>
                <button
                  className="btn-secondary"
                  onClick={() => setSelectedWorkflowIds(new Set())}
                  disabled={bulkRemove.isPending || cleanupSelectedCache.isPending}
                >
                  <XCircle className="h-4 w-4" />
                  {tr("Quitar selección", "Clear selection")}
                </button>
                <button
                  className="btn-secondary"
                  onClick={() => {
                    const ids = selectedWorkflowList.map((workflow) => workflow.id);
                    if (ids.length > 0) cleanupSelectedCache.mutate(ids);
                  }}
                  disabled={bulkRemove.isPending || cleanupSelectedCache.isPending}
                >
                  <Sparkles className="h-4 w-4" />
                  {cleanupSelectedCache.isPending
                    ? tr("Limpiando cache...", "Clearing cache...")
                    : tr("Limpiar cache", "Clear cache")}
                </button>
                <button
                  className="btn-danger"
                  onClick={() => setBulkDeleteOpen(true)}
                  disabled={bulkRemove.isPending || cleanupSelectedCache.isPending}
                >
                  <Trash2 className="h-4 w-4" />
                  {tr("Eliminar seleccionados", "Delete selected")}
                </button>
              </div>
            </section>
          )}
          <section className="grid overflow-hidden rounded-xl border border-line bg-bg-panel shadow-card divide-y divide-line md:grid-cols-4 md:divide-x md:divide-y-0">
            <div className="flex items-center gap-3 p-3.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-500/10 text-brand-300">
                <GitBranch className="h-[18px] w-[18px]" />
              </div>
              <div className="min-w-0">
                <div className="text-xl font-bold leading-none text-ink-primary">{workflowList.length}</div>
                <div className="mt-1 truncate text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                  {t("workflows.title")}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3 p-3.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-400">
                <Play className="h-[18px] w-[18px]" />
              </div>
              <div className="min-w-0">
                <div className="text-xl font-bold leading-none text-ink-primary">{activeCount}</div>
                <div className="mt-1 truncate text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                  {tr("Activos", "Active")}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3 p-3.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-500/10 text-sky-400">
                <ShieldCheck className="h-[18px] w-[18px]" />
              </div>
              <div className="min-w-0">
                <div className="text-xl font-bold leading-none text-ink-primary">{editableCount}</div>
                <div className="mt-1 truncate text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                  {sharedCount > 0 ? tr("Colaborativos", "Collaborative") : tr("Editables", "Editable")}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3 p-3.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-500/10 text-amber-400">
                <CalendarClock className="h-[18px] w-[18px]" />
              </div>
              <div className="min-w-0">
                <div className="text-xl font-bold leading-none text-ink-primary">{meshHandoffCount}</div>
                <div className="mt-1 truncate text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                  {tr("Malla", "Mesh")}
                </div>
              </div>
            </div>
          </section>

          {viewMode === "cards" ? (
          <section
            className="grid items-stretch justify-start gap-4"
            style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 320px), 1fr))" }}
          >
            {workflowList.map((w) => {
              const parameterCount = Object.keys(w.parameters ?? {}).length;
              const detail = detailsById.get(w.id);
              const detailLoading = workflows.isLoading && !detail;
              const configurationSummary = getConfigurationSummary(w, detail);
              const preflight = preflightById.get(w.id);
              const preflightTone = getPreflightTone(preflight, configurationSummary.count, tr);
              const mesh = w.mesh_provenance?.is_mesh_handoff ? w.mesh_provenance : null;
              const meshRequester = meshActorName(w);
              const meshAdmin = meshAdminName(w);
              const meshRequest = meshRequestLabel(w);
              const workflowSelected = selectedWorkflowIds.has(w.id);
              const activeExecution = activeExecutionByWorkflowId.get(w.id);
              const permissionLabel =
                w.access_level === "owner"
                  ? tr("Propietario", "Owner")
                  : w.access_level === "edit"
                    ? t("workflows.sharedEdit")
                    : t("workflows.sharedView");

              return (
	                <article
	                  key={w.id}
	                  data-workflow-summary-id={w.id}
	                  className={`group relative flex h-full min-h-[304px] flex-col overflow-hidden rounded-xl border bg-bg-panel shadow-card transition-colors duration-150 hover:border-brand-500/35 ${
	                    workflowSelected
                        ? "border-rose-300 ring-2 ring-rose-200/60"
                        : activeExecution
                          ? "border-emerald-400/70 ring-2 ring-emerald-400/20 shadow-emerald-500/15"
                        : w.is_pinned
                          ? "border-amber-400/50 shadow-amber-500/10"
                          : "border-line"
	                  }`}
	                >
                  <div className={`absolute inset-x-0 top-0 h-0.5 ${activeExecution ? "animate-pulse bg-emerald-400" : w.is_pinned ? "bg-amber-400" : "bg-brand-500/75"}`} />
                  <div className="flex min-h-[40px] items-center justify-between gap-2 px-3.5 pt-2.5">
                    {w.can_manage ? (
                      <label
                        className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-line bg-bg-panel/95 shadow-sm transition-colors hover:border-brand-500/50"
                        title={tr("Seleccionar flujo", "Select workflow")}
                        onClick={(event) => event.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded border-line text-brand-500 focus:ring-brand-500"
                          checked={workflowSelected}
                          onChange={() => toggleWorkflowSelection(w)}
                          aria-label={tr(`Seleccionar ${w.name}`, `Select ${w.name}`)}
                        />
                      </label>
                    ) : (
                      <span className="h-8 w-8 shrink-0" aria-hidden="true" />
                    )}
                    {activeExecution ? (
                      <span className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-emerald-400/45 bg-emerald-400/15 px-2 py-1 text-[11px] font-bold text-emerald-300">
                        <span className="relative flex h-2 w-2 shrink-0">
                          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-70" />
                          <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
                        </span>
                        <span className="truncate">
                          {activeExecution.running_count > 0
                            ? tr("En ejecución", "Running")
                            : tr("Preparando", "Preparing")}
                          {activeExecution.execution_count > 1 ? ` · ${activeExecution.execution_count}` : ""}
                        </span>
                      </span>
                    ) : w.is_pinned && (
                      <span className="inline-flex min-w-0 items-center gap-1 rounded-full border border-amber-400/40 bg-amber-400/15 px-2 py-1 text-[11px] font-semibold text-amber-300">
                        <Pin className="h-3 w-3 shrink-0" />
                        <span className="truncate">{tr("Crítico", "Pinned")}</span>
                      </span>
                    )}
                  </div>
	                  <Link
	                    to={`/workflows/${w.id}`}
	                    onPointerEnter={() => {
	                      void qc.prefetchQuery({
	                        queryKey: ["workflow-editor-bootstrap", w.id],
	                        queryFn: () => WorkflowsApi.editorBootstrap(w.id),
	                        staleTime: 5_000,
	                      });
	                    }}
	                    onFocus={() => {
	                      void qc.prefetchQuery({
	                        queryKey: ["workflow-editor-bootstrap", w.id],
	                        queryFn: () => WorkflowsApi.editorBootstrap(w.id),
	                        staleTime: 5_000,
	                      });
	                    }}
	                    className="flex flex-1 flex-col px-3.5 pb-3 pt-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500/60"
	                    aria-label={tr(`Abrir flujo ${w.name}`, `Open workflow ${w.name}`)}
	                  >
	                    <WorkflowMiniGraph workflow={w} detail={detail} loading={detailLoading} />

	                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      <StatusBadge
                        status={w.is_active ? "ready" : "inactive"}
                        label={w.is_active ? t("workflows.active") : t("workflows.paused")}
                        compact
                      />
                      <span className="inline-flex items-center rounded-full border border-line bg-bg-base px-2.5 py-1 text-xs font-medium text-ink-secondary">
                        {permissionLabel}
                      </span>
                      {mesh && (
                        <span
                          className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-amber-400/35 bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-300"
                          title={tr(
                            `Solicitante: ${meshRequester}. Dueño operativo: ${meshAdmin}. Solicitud ${meshRequest}.`,
                            `Requester: ${meshRequester}. Operational owner: ${meshAdmin}. Request ${meshRequest}.`,
                          )}
                        >
                          <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{tr("Malla", "Mesh")} · {meshRequester}</span>
                        </span>
                      )}
                      <StatusBadge
                        status={preflightTone.status}
                        label={preflightTone.label}
                        compact
                        className="shrink-0"
                        title={
                          preflight
                            ? preflight.items
                                .filter((item) => item.key !== "ready")
                                .slice(0, 4)
                                .map((item) => item.message)
                                .join("\n")
                            : configurationSummary.messages.slice(0, 3).join("\n")
                        }
                      />
                      {parameterCount > 0 && (
                        <span className="inline-flex items-center px-0.5 text-xs font-medium text-ink-muted">
                          {parameterCount} {tr("parámetro(s)", "parameter(s)")}
                        </span>
                      )}
                    </div>

	                    <div className="mt-2.5 min-h-[68px]">
	                      <h2 className="line-clamp-2 text-lg font-semibold leading-6 text-ink-primary transition-colors group-hover:text-brand-300">
	                        {w.name}
	                      </h2>
	                      <p className="mt-1 line-clamp-2 text-sm leading-5 text-ink-secondary">
	                        {w.description || tr("Flujo listo para diseñar, ejecutar y monitorear desde el editor visual.", "Ready to design, run, and monitor from the visual editor.")}
	                      </p>
	                    </div>

	                    {mesh && (
	                      <div className="mt-2 rounded-lg border border-amber-400/20 bg-amber-500/[0.07] px-2.5 py-2 text-xs text-ink-secondary">
                        <div className="mb-1 flex items-center gap-1.5 font-semibold text-ink-primary">
                          <UserRound className="h-3.5 w-3.5 text-amber-300" />
                          {tr("Calendarización en malla", "Mesh calendarization")}
                        </div>
                        <div className="line-clamp-2">
                          {tr("Solicitada por", "Requested by")} <span className="font-semibold text-ink-primary">{meshRequester}</span>
                          {" · "}
                          {tr("operada por", "operated by")} <span className="font-semibold text-ink-primary">{meshAdmin}</span>
                          {" · "}
                          {meshFrequencyLabel(w)}
                        </div>
                      </div>
                    )}

	                    <div className="mt-auto flex items-center justify-between gap-3 border-t border-line pt-2.5">
                      <div className="flex min-w-0 items-center gap-2 text-xs text-ink-secondary">
                        <Clock3 className="h-4 w-4 shrink-0 text-ink-muted" />
                        <span className="truncate">{formatDate(w.updated_at, language)}</span>
                      </div>
                      <span className="inline-flex items-center gap-1 text-sm font-semibold text-brand-300 transition-colors group-hover:text-brand-200">
                        {tr("Abrir flujo", "Open workflow")}
                        <ArrowRight className="h-4 w-4" />
                      </span>
                    </div>
                  </Link>

	                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-bg-base/30 px-3.5 py-1.5">
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        className="btn-ghost text-emerald-500 hover:bg-emerald-500/10"
                        onClick={() => {
                          setPreflightTarget(w);
                        }}
                        disabled={!w.is_active || !w.can_edit || run.isPending}
                        title={t("workflows.runNow")}
                        aria-label={`${t("workflows.runNow")}: ${w.name}`}
                      >
                        <Play className="h-4 w-4" />
                        {tr("Ejecutar", "Run")}
                      </button>
                      {renderWorkflowSensorControl(w, detail)}
                    </div>
                    <div className="flex items-center gap-1">
                      {w.can_edit && (
                        <button
                          className={`btn-ghost ${w.is_pinned ? "text-amber-400 hover:bg-amber-500/10" : ""}`}
                          onClick={() => pinWorkflow.mutate({ workflow: w, isPinned: !w.is_pinned })}
                          disabled={pinWorkflow.isPending}
                          title={w.is_pinned ? tr("Quitar de críticos", "Unpin") : tr("Fijar como crítico", "Pin")}
                          aria-label={w.is_pinned ? tr(`Quitar ${w.name} de críticos`, `Unpin ${w.name}`) : tr(`Fijar ${w.name} como crítico`, `Pin ${w.name}`)}
                        >
                          <Pin className="h-4 w-4" />
                        </button>
                      )}
                      {renderWorkflowExportMenu(w, true, "card")}
                      {w.can_edit ? (
                        <button
                          className="btn-ghost"
                          onClick={() => setEditing(w)}
                          title={t("workflows.edit")}
                          aria-label={`${t("workflows.edit")}: ${w.name}`}
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                      ) : (
                        <Link
                          className="btn-ghost"
                          to={`/workflows/${w.id}`}
                          title={t("workflows.view")}
                          aria-label={`${t("workflows.view")}: ${w.name}`}
                        >
                          <Eye className="h-4 w-4" />
                        </Link>
                      )}
                      {w.can_manage && (
                        <button
                          className="btn-ghost text-rose-500 hover:bg-rose-500/10"
                          onClick={() => setDeleteTarget(w)}
                          title={t("workflows.delete")}
                          aria-label={`${t("workflows.delete")}: ${w.name}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </section>
        ) : (
          <section className="overflow-hidden rounded-2xl border border-line bg-bg-panel shadow-card">
            <div className="overflow-x-auto">
              <div className="min-w-[1280px]">
                <div
                  className="grid gap-3 border-b border-line bg-bg-base/55 px-4 py-3 text-[11px] font-bold uppercase tracking-wide text-ink-muted"
                  style={{ gridTemplateColumns: WORKFLOW_LIST_GRID_TEMPLATE }}
                >
                  <div className="flex items-center justify-center">
                    <input
                      type="checkbox"
                      className="h-4 w-4 rounded border-line text-brand-500 focus:ring-brand-500"
                      checked={allRemovableSelected}
                      onChange={toggleAllWorkflows}
                      disabled={removableWorkflows.length === 0}
                      aria-label={tr("Seleccionar todos los flujos", "Select all workflows")}
                    />
                  </div>
                  <div>{tr("Flujo", "Workflow")}</div>
                  <div>{tr("Estado", "Status")}</div>
                  <div>{tr("Origen", "Origin")}</div>
                  <div>{tr("Permisos", "Permissions")}</div>
                  <div>{tr("Grafo", "Graph")}</div>
                  <div>{tr("Config.", "Config")}</div>
                  <div>{tr("Actualizado", "Updated")}</div>
                  <div className="text-right">{tr("Acciones", "Actions")}</div>
                </div>
                <div className="divide-y divide-line">
            {workflowList.map((w) => {
                    const parameterCount = Object.keys(w.parameters ?? {}).length;
                    const detail = detailsById.get(w.id);
                    const detailLoading = workflows.isLoading && !detail;
                    const configurationSummary = getConfigurationSummary(w, detail);
                    const preflight = preflightById.get(w.id);
                    const preflightTone = getPreflightTone(preflight, configurationSummary.count, tr);
                    const mesh = w.mesh_provenance?.is_mesh_handoff ? w.mesh_provenance : null;
                    const meshRequester = meshActorName(w);
                    const meshRequest = meshRequestLabel(w);
                    const workflowSelected = selectedWorkflowIds.has(w.id);
                    const activeExecution = activeExecutionByWorkflowId.get(w.id);
                    const permissionLabel =
                      w.access_level === "owner"
                        ? tr("Propietario", "Owner")
                        : w.access_level === "edit"
                          ? t("workflows.sharedEdit")
                          : t("workflows.sharedView");
                    return (
                      <div
                        key={w.id}
                        data-workflow-summary-id={w.id}
                        className={`grid items-center gap-3 px-4 py-3 transition-colors hover:bg-bg-hover/70 ${
                          workflowSelected
                            ? "bg-rose-50/70"
                            : activeExecution
                              ? "bg-emerald-500/[0.07]"
                              : ""
                        }`}
                        style={{ gridTemplateColumns: WORKFLOW_LIST_GRID_TEMPLATE }}
                      >
                    <div className="flex items-center justify-center">
                      {w.can_manage ? (
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded border-line text-brand-500 focus:ring-brand-500"
                          checked={workflowSelected}
                          onChange={() => toggleWorkflowSelection(w)}
                          aria-label={tr(`Seleccionar ${w.name}`, `Select ${w.name}`)}
                        />
                      ) : (
                        <span className="h-4 w-4 rounded border border-line bg-bg-base/70" aria-hidden="true" />
                      )}
                    </div>
                    <Link to={`/workflows/${w.id}`} className="min-w-0">
                      <div className="flex min-w-0 items-center gap-2 truncate text-sm font-semibold text-ink-primary hover:text-brand-300">
                        {w.is_pinned && <Pin className="h-3.5 w-3.5 shrink-0 text-amber-400" />}
                        <span className="truncate">{w.name}</span>
                        {activeExecution && (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-400/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                            <Activity className="h-3 w-3 animate-pulse" />
                            {tr("EN VIVO", "LIVE")}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 truncate text-xs text-ink-secondary">
                        {w.description || tr("Abrir editor visual", "Open visual editor")}
                      </div>
                    </Link>
                    <div className="min-w-0">
                      {activeExecution ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-400/15 px-2 py-0.5 text-[11px] font-bold text-emerald-300">
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                          {activeExecution.running_count > 0
                            ? tr("Ejecutando", "Running")
                            : tr("Preparando", "Preparing")}
                        </span>
                      ) : (
                        <StatusBadge
                          status={w.is_active ? "ready" : "inactive"}
                          label={w.is_active ? t("workflows.active") : t("workflows.paused")}
                          compact
                        />
                      )}
                    </div>
                    <div className="min-w-0">
                      {mesh ? (
                        <div
                          className="min-w-0"
                          title={tr(
                            `Calendarización en malla solicitada por ${meshRequester}. Solicitud ${meshRequest}.`,
                            `Mesh calendarization requested by ${meshRequester}. Request ${meshRequest}.`,
                          )}
                        >
                          <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-amber-400/35 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                            <CalendarClock className="h-3 w-3 shrink-0" />
                            <span className="truncate">{tr("Malla", "Mesh")}</span>
                          </span>
                          <div className="mt-1 truncate text-[11px] text-ink-secondary">{meshRequester}</div>
                        </div>
                      ) : (
                        <span className="inline-flex items-center rounded-full border border-line bg-bg-base px-2 py-0.5 text-[11px] font-medium text-ink-secondary">
                          {tr("Manual", "Manual")}
                        </span>
                      )}
                    </div>
                    <div className="truncate text-xs font-medium text-ink-secondary">
                      {permissionLabel}
                    </div>
                    <div className="min-w-0 truncate text-xs text-ink-secondary">
                      {detailLoading && !detail
                        ? tr("Cargando...", "Loading...")
                        : graphCountLabel(detail?.nodes.length ?? 0, detail?.edges.length ?? 0, tr)}
                      {parameterCount > 0 ? ` · ${parameterCount} param.` : ""}
                    </div>
                    <div className="min-w-0">
                      {preflight || configurationSummary.count > 0 ? (
                        <StatusBadge
                          status={preflightTone.status}
                          label={preflightTone.label}
                          compact
                          title={
                            preflight
                              ? preflight.items
                                  .filter((item) => item.key !== "ready")
                                  .slice(0, 4)
                                  .map((item) => item.message)
                                  .join("\n")
                              : configurationSummary.messages.slice(0, 3).join("\n")
                          }
                        />
                      ) : detailLoading && !detail ? (
                        <StatusBadge status="loading" label={tr("Validando...", "Checking...")} compact />
                      ) : (
                        <StatusBadge status="ready" label={tr("Lista", "Ready")} compact />
                      )}
                    </div>
                    <div className="truncate text-xs text-ink-secondary">
                      {formatDate(w.updated_at, language)}
                    </div>
                    <div className="flex min-w-0 justify-end gap-1">
                      {renderWorkflowSensorControl(w, detail, true)}
                      <button
                        className="btn-ghost text-emerald-500 hover:bg-emerald-500/10"
                        onClick={() => {
                          setPreflightTarget(w);
                        }}
                        disabled={!w.is_active || !w.can_edit || run.isPending}
                        title={t("workflows.runNow")}
                      >
                        <Play className="h-4 w-4" />
                      </button>
                      {w.can_edit && (
                        <button
                          className={`btn-ghost ${w.is_pinned ? "text-amber-400 hover:bg-amber-500/10" : ""}`}
                          onClick={() => pinWorkflow.mutate({ workflow: w, isPinned: !w.is_pinned })}
                          disabled={pinWorkflow.isPending}
                          title={w.is_pinned ? tr("Quitar de críticos", "Unpin") : tr("Fijar como crítico", "Pin")}
                        >
                          <Pin className="h-4 w-4" />
                        </button>
                      )}
                      {renderWorkflowExportMenu(w, true, "list")}
                      {w.can_edit ? (
                        <button className="btn-ghost" onClick={() => setEditing(w)} title={t("workflows.edit")}>
                          <Pencil className="h-4 w-4" />
                        </button>
                      ) : (
                        <Link className="btn-ghost" to={`/workflows/${w.id}`} title={t("workflows.view")}>
                          <Eye className="h-4 w-4" />
                        </Link>
                      )}
                      {w.can_manage && (
                        <button
                          className="btn-ghost text-rose-500 hover:bg-rose-500/10"
                          onClick={() => setDeleteTarget(w)}
                          title={t("workflows.delete")}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>
        )}
        </div>
      )}

      <Modal
        open={editing !== null}
        onClose={() => {
          setEditing(null);
        }}
        title={
          editing
            ? t("workflows.editModalTitle").replace("{name}", editing.name)
            : t("workflows.newModalTitle")
        }
      >
        <WorkflowForm
          initial={editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      </Modal>

      <Modal
        open={preflightTarget !== null}
        onClose={() => setPreflightTarget(null)}
        title={preflightTarget ? tr("Preflight de ejecución", "Execution preflight") : ""}
        widthClassName="max-w-2xl"
        footer={
          <>
            <button type="button" className="btn-secondary" disabled={selectedPreflightLoading} onClick={() => void selectedPreflightOnDemand.refetch()}>
              {tr("Revisar de nuevo", "Check again")}
            </button>
            <button type="button" className="btn-secondary" onClick={() => setPreflightTarget(null)}>
              {tr("Cancelar", "Cancel")}
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={
                !preflightTarget ||
                selectedPreflightLoading ||
                selectedPreflightOnDemand.isError ||
                !selectedPreflight?.can_run ||
                run.isPending
              }
              onClick={() => preflightTarget && run.mutate(preflightTarget.id)}
            >
              <Play className="h-4 w-4" />
              {run.isPending ? tr("Iniciando...", "Starting...") : tr("Ejecutar", "Run")}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-line bg-bg-base/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-ink-primary">
                  {preflightTarget?.name}
                </div>
                <div className="mt-1 text-xs text-ink-secondary">
                  {tr(
                    "Dagflow revisa grafo, nodos, proyectos, conexiones, secrets y parámetros antes de iniciar.",
                    "Dagflow checks graph, nodes, projects, connections, secrets, and parameters before starting.",
                  )}
                </div>
              </div>
              {selectedPreflight ? (
                <StatusBadge
                  status={selectedPreflight.can_run ? "ready" : "error"}
                  label={selectedPreflight.can_run ? tr("Puede ejecutarse", "Ready to run") : tr("Bloqueado", "Blocked")}
                />
              ) : (
                <StatusBadge status="loading" label={tr("Revisando...", "Checking...")} />
              )}
            </div>
            {selectedPreflight && (
              <>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="rounded-lg border border-rose-300/70 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
                    <div className="text-base font-bold">{selectedPreflight.errors}</div>
                    <div>{tr("Bloqueos", "Blockers")}</div>
                  </div>
                  <div className="rounded-lg border border-amber-300/70 bg-amber-50 px-3 py-2 text-xs text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                    <div className="text-base font-bold">{selectedPreflight.warnings}</div>
                    <div>{tr("Alertas", "Warnings")}</div>
                  </div>
                  <div className="rounded-lg border border-emerald-300/70 bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
                    <div className="text-base font-bold">{selectedPreflight.ok}</div>
                    <div>{tr("OK", "OK")}</div>
                  </div>
                  <div className="rounded-lg border border-line bg-bg-panel px-3 py-2 text-xs text-ink-secondary">
                    <div className="text-base font-bold capitalize text-ink-primary">{selectedPreflight.risk_level}</div>
                    <div>{tr("Riesgo", "Risk")}</div>
                  </div>
                </div>
                {selectedPreflight.last_success_at && (
                  <div className="mt-3 rounded-lg border border-line bg-bg-panel px-3 py-2 text-xs text-ink-secondary">
                    {tr("Último éxito", "Last success")}: {formatDate(selectedPreflight.last_success_at, language)}
                    {selectedPreflight.last_success_duration_seconds != null
                      ? ` · ${Math.round(selectedPreflight.last_success_duration_seconds)}s`
                      : ""}
                  </div>
                )}
                {selectedPreflight.last_execution_status && (
                  <div className="mt-2 rounded-lg border border-line bg-bg-panel px-3 py-2 text-xs text-ink-secondary">
                    {tr("Última ejecución", "Last run")}: {selectedPreflight.last_execution_status}
                  </div>
                )}
              </>
            )}
          </div>

          {selectedPreflightOnDemand.isError && (
            <div className="rounded-lg border border-rose-300 px-3 py-2 text-sm text-rose-600 dark:text-rose-300">
              {friendlyErrorMessage(selectedPreflightOnDemand.error, tr("No se pudo completar la revisión previa.", "Preflight checks could not be completed."))}
            </div>
          )}
          {selectedPreflightLoading ? (
            <div className="rounded-lg border border-line bg-bg-base px-4 py-6 text-center text-sm text-ink-secondary">
              {tr("Ejecutando revisión previa...", "Running preflight checks...")}
            </div>
          ) : selectedPreflightItems.length === 0 ? (
            <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
              {tr("Todo listo. No hay bloqueos ni alertas relevantes.", "Everything is ready. No blockers or relevant warnings.")}
            </div>
          ) : (
            <div className="max-h-[46vh] space-y-2 overflow-y-auto pr-1">
              {selectedPreflightItems.map((item) => {
                const Icon = item.status === "error" ? XCircle : item.status === "warning" ? AlertTriangle : CheckCircle2;
                const tone =
                  item.status === "error"
                    ? "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200"
                    : item.status === "warning"
                      ? "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
                      : "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200";
                return (
                  <div key={item.key} className={`flex gap-3 rounded-lg border px-3 py-2 text-sm ${tone}`}>
                    <Icon className="mt-0.5 h-4 w-4 shrink-0" />
                    <div className="min-w-0">
                      <div className="font-semibold">{item.label}</div>
                      <div className="mt-0.5 text-current/85">{item.message}</div>
                      {item.action && (
                        <div className="mt-1 text-xs font-medium opacity-90">
                          {tr("Acción sugerida", "Suggested action")}: {item.action}
                        </div>
                      )}
                      {item.node_key && (
                        <div className="mt-1 font-mono text-[11px] opacity-75">{item.node_key}</div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={templateOpen}
        onClose={() => setTemplateOpen(false)}
        title={t("workflows.templatesTitle")}
        widthClassName="max-w-6xl"
      >
        <div className="space-y-4">
          <p className="text-sm text-ink-secondary">
            {t("workflows.templatesDescription")}
          </p>
          <div className="flex flex-wrap gap-2">
            {(["all", "automation", "etl", "monitoring", "starter"] as const).map((category) => (
              <button
                key={category}
                className={
                  "rounded-md border px-3 py-1.5 text-xs font-medium transition-colors " +
                  (templateCategory === category
                    ? "border-brand-500 bg-brand-500/10 text-brand-400"
                    : "border-line bg-bg-input text-ink-secondary hover:bg-bg-hover hover:text-ink-primary")
                }
                onClick={() => setTemplateCategory(category)}
              >
                {category === "all" ? t("workflows.allTemplates") : t(TEMPLATE_CATEGORY_LABELS[category])}
              </button>
            ))}
          </div>

          {templates.isLoading ? (
            <div className="py-8 text-center text-sm text-ink-secondary">
              {t("workflows.loadingTemplates")}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
              <div className="max-h-[62vh] space-y-3 overflow-y-auto pr-1">
                {filteredTemplates.length === 0 ? (
                  <div className="rounded-xl border border-line bg-bg-base px-4 py-8 text-center text-sm text-ink-secondary">
                    {t("workflows.noTemplates")}
                  </div>
                ) : (
                  filteredTemplates.map((template) => {
                    const isSelected = selectedTemplate?.id === template.id;
                    return (
                      <button
                        key={template.id}
                        type="button"
                        className={
                          "w-full rounded-xl border bg-bg-base p-4 text-left transition-all hover:-translate-y-0.5 hover:border-brand-500/45 hover:bg-bg-hover/70 " +
                          (isSelected
                            ? "border-brand-500/70 shadow-[0_0_0_1px_rgb(var(--color-accent)_/_0.25),0_18px_46px_rgb(var(--color-accent)_/_0.1)]"
                            : "border-line")
                        }
                        onClick={() => setSelectedTemplateId(template.id)}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 items-start gap-3">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-500/10 text-brand-400">
                              {template.requires_configuration ? (
                                <Boxes className="h-4 w-4" />
                              ) : (
                                <Sparkles className="h-4 w-4" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-ink-primary">
                                {template.name}
                              </div>
                              <div className="mt-1 line-clamp-2 text-xs text-ink-secondary">
                                {template.description}
                              </div>
                            </div>
                          </div>
                          <span className="shrink-0 rounded-md bg-bg-hover px-2 py-0.5 text-[10px] font-semibold text-ink-secondary">
                            {t(TEMPLATE_CATEGORY_LABELS[template.category])}
                          </span>
                        </div>
                        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                          <span>{template.nodes.length} {t("workflows.templateNodes")}</span>
                          <span>·</span>
                          <span>{template.edges.length} {t("workflows.templateEdges")}</span>
                          {typeof template.estimated_minutes === "number" && (
                            <>
                              <span>·</span>
                              <span>{template.estimated_minutes} min</span>
                            </>
                          )}
                          {template.requires_configuration && (
                            <>
                              <span>·</span>
                              <span className="font-medium text-amber-500">{t("workflows.templateRequiresConfig")}</span>
                            </>
                          )}
                          {!template.requires_configuration && template.category === "etl" && (
                            <>
                              <span>·</span>
                              <span className="font-medium text-emerald-600 dark:text-emerald-300"><T es={"listo para ejecutar"} en={"ready to run"} /></span>
                            </>
                          )}
                          {isSelected && (
                            <span className="ml-auto rounded-full border border-brand-500/35 bg-brand-500/10 px-2 py-0.5 text-[10px] font-semibold text-brand-400">
                              {t("workflows.templateSelected")}
                            </span>
                          )}
                        </div>
                        {template.tags?.length ? (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {template.tags.slice(0, 4).map((tag) => (
                              <span key={tag} className="rounded-md border border-line bg-bg-hover px-2 py-0.5 text-[10px] font-semibold text-ink-muted">
                                {tag}
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </button>
                    );
                  })
                )}
              </div>

              <aside className="rounded-2xl border border-line bg-bg-panel p-4 shadow-card">
                {selectedTemplate ? (
                  <div className="flex h-full flex-col gap-4">
                    <div>
                      <div className="text-xs font-semibold uppercase tracking-[0.18em] text-ink-muted">
                        {t("workflows.templatePreviewTitle")}
                      </div>
                      <h3 className="mt-2 text-lg font-semibold text-ink-primary">
                        {selectedTemplate.name}
                      </h3>
                      <p className="mt-1 text-sm text-ink-secondary">
                        {selectedTemplate.description}
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {typeof selectedTemplate.estimated_minutes === "number" && (
                          <span className="inline-flex items-center gap-1.5 rounded-md border border-line bg-bg-base px-2 py-1 text-xs font-semibold text-ink-secondary">
                            <Clock3 className="h-3.5 w-3.5" />
                            {selectedTemplate.estimated_minutes} min
                          </span>
                        )}
                        <span
                          className={
                            "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-semibold " +
                            (selectedTemplate.requires_configuration
                              ? "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200"
                              : "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200")
                          }
                        >
                          {selectedTemplate.requires_configuration ? (
                            <Boxes className="h-3.5 w-3.5" />
                          ) : (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          )}
                          {selectedTemplate.requires_configuration ? t("workflows.templateRequiresConfig") : tr("listo para ejecutar", "ready to run")}
                        </span>
                      </div>
                    </div>
                    <TemplateMiniGraph nodes={selectedTemplate.nodes} edges={selectedTemplate.edges} />
                    <TemplateNodeDetails nodes={selectedTemplate.nodes} edges={selectedTemplate.edges} />
                    {selectedTemplate.tags?.length ? (
                      <div className="flex flex-wrap gap-1.5">
                        {selectedTemplate.tags.map((tag) => (
                          <span key={tag} className="rounded-md border border-line bg-bg-base px-2 py-1 text-[11px] font-semibold text-ink-muted">
                            {tag}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="rounded-lg border border-line bg-bg-base p-3">
                        <div className="font-semibold text-ink-primary">{selectedTemplate.nodes.length}</div>
                        <div className="mt-1 text-ink-muted">{t("workflows.templateNodes")}</div>
                      </div>
                      <div className="rounded-lg border border-line bg-bg-base p-3">
                        <div className="font-semibold text-ink-primary">{selectedTemplate.edges.length}</div>
                        <div className="mt-1 text-ink-muted">{t("workflows.templateEdges")}</div>
                      </div>
                    </div>
                    {selectedTemplate.requires_configuration && (
                      <div className="rounded-lg border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-600 dark:text-amber-200">
                        {t("workflows.templateConfigHint")}
                      </div>
                    )}
                    <div className="mt-auto flex items-center justify-end gap-2 border-t border-line pt-4">
                      <button
                        className="btn-secondary"
                        type="button"
                        onClick={() => setTemplateOpen(false)}
                      >
                        {t("app.cancel")}
                      </button>
                      <button
                        className="btn-secondary"
                        type="button"
                        disabled={createFromTemplate.isPending}
                        onClick={() => createFromTemplate.mutate(selectedTemplate.id)}
                      >
                        <Plus className="h-4 w-4" />
                        {createFromTemplate.isPending
                          ? t("workflows.creatingFromTemplate")
                          : t("workflows.useTemplate")}
                      </button>
                      <button
                        className="btn-primary"
                        type="button"
                        onClick={() => setPreviewTemplateId(selectedTemplate.id)}
                      >
                        <Eye className="h-4 w-4" />
                        <T es={"Previsualizar"} en={"Preview"} />
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex h-56 items-center justify-center rounded-xl border border-dashed border-line text-center text-sm text-ink-secondary">
                    {t("workflows.templatePreviewEmpty")}
                  </div>
                )}
              </aside>
            </div>
          )}
        </div>
      </Modal>

      {previewTemplate && (
        <TemplatePreviewModal
          template={previewTemplate}
          creating={createFromTemplate.isPending}
          onClose={() => setPreviewTemplateId(null)}
          onCreate={() => createFromTemplate.mutate(previewTemplate.id)}
        />
      )}

      <ExecutionStartedModal
        execution={startedExecution}
        onClose={() => setStartedExecution(null)}
      />
      <ConfirmDialog
        open={deleteTarget !== null}
        title={tr("Eliminar flujo", "Delete workflow")}
        description={
          deleteTarget
            ? t("workflows.deleteConfirm").replace("{name}", deleteTarget.name)
            : ""
        }
        confirmLabel={remove.isPending ? tr("Eliminando...", "Deleting...") : t("workflows.delete")}
        loading={remove.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) remove.mutate(deleteTarget.id);
        }}
      />
      <ConfirmDialog
        open={bulkDeleteOpen}
        title={tr("Eliminar flujos seleccionados", "Delete selected workflows")}
        description={tr(
          `Se eliminarán ${selectedWorkflowCount} flujo(s). Esta acción no se puede deshacer.`,
          `${selectedWorkflowCount} workflow(s) will be deleted. This action cannot be undone.`,
        )}
        confirmLabel={bulkRemove.isPending ? tr("Eliminando...", "Deleting...") : tr("Eliminar seleccionados", "Delete selected")}
        loading={bulkRemove.isPending}
        onCancel={() => setBulkDeleteOpen(false)}
        onConfirm={() => {
          const ids = selectedWorkflowList.map((workflow) => workflow.id);
          if (ids.length > 0) bulkRemove.mutate(ids);
        }}
      />
    </>
  );
}
