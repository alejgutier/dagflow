import { useListPreference } from "../../hooks/useListContext";
import type { CanvasReviewRequest } from "./FlowEditor/canvasReviewContext";
import { newestWorkflowRevision } from "../../lib/workflowRevision";
import type { ConfigurationTarget } from "../../lib/resourceConfiguration";
import { useRememberOpened } from "../../hooks/useWorkspacePreferences";
import { T, useTr } from "../../lib/i18n";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { useParams, Link, useNavigate, useSearchParams, useLocation } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Play,
  Loader2,
  Pencil,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  GitBranch,
  Calendar,
  ListTree,
  Plus,
  Save,
  Trash2,
  Braces,
  ChevronDown,
  ChevronRight,
  PauseCircle,
  Radar,
  HardDrive,
  History,
  PencilRuler,
  Sparkles,
  ShieldCheck,
  XCircle,
} from "lucide-react";

import {
  WorkflowsApi,
  ExecutionsApi,
  SchedulesApi,
  SettingsApi,
  WorkflowTriggersApi,
  readWorkflowEditorBootstrapSnapshot,
} from "../../lib/api";
import { friendlyErrorMessage } from "../../lib/errors";
import { useLanguage } from "../../lib/i18n";
import { isTunneledAccess, pollInterval } from "../../lib/networkProfile";
import { StatusBadge } from "../../components/StatusBadge";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Modal } from "../../components/Modal";
import { EmptyState } from "../../components/EmptyState";
import { ExecutionStartedModal } from "../../components/ExecutionStartedModal";
import {
  DEFAULT_RECOVERY_POLICY,
  RecoveryPolicyModal,
} from "../../components/RecoveryPolicyModal";
import { useToast } from "../../components/Toast";
import { PageLoading } from "../../components/PageLoading";
import { formatDate, formatDuration, describeFrequency } from "../../lib/format";
import { formatBogotaDate } from "../../lib/bogotaTime";
import { executionReturnState } from "../../lib/executionNavigation";
import type {
  Execution,
  ExecutionDetail,
  WorkflowDetail as WorkflowDetailType,
  WorkflowRecoveryPolicy,
  WorkflowEditorBootstrap,
  WorkflowSensorSummary,
  WorkflowTriggerStatus,
} from "../../lib/types";
import {
  DATE_PARAMETER_FORMATS,
  type DateOffsetUnit,
  createDateOffsetDefinition,
  evaluateDateOffsetParameter,
  isDateOffsetParameter,
  systemDateParameters,
} from "../../lib/workflowParameters";
import type { CanvasResourceSummary } from "./FlowEditor/canvasResourceTypes";
import { FirstFlowGuide, buildFirstFlowExample } from "./FirstFlowGuide";

const FlowEditor = lazy(() =>
  import("./FlowEditor/FlowEditor").then((module) => ({ default: module.FlowEditor })),
);

interface WorkflowParameterRow {
  id: string;
  key: string;
  kind: "static" | "date_offset";
  value: string;
  amount: number;
  unit: DateOffsetUnit;
  format: (typeof DATE_PARAMETER_FORMATS)[number];
}

const TRIGGER_LABELS: Record<WorkflowTriggerStatus, string> = {
  success: "al terminar con éxito",
  failure: "al fallar",
  always: "siempre",
};

const LIVE_EXECUTION_STATUSES = new Set(["pending", "queued", "running", "paused"]);

function apiErrorMessage(error: any, fallback: string) {
  return friendlyErrorMessage(error, fallback);
}

function workflowSensorSummaryFromDetail(workflowId: number, workflow?: { nodes: Array<{ node_key: string; name: string; type: string; config: Record<string, unknown> }> }): WorkflowSensorSummary | undefined {
  if (!workflow) return undefined;
  const sensors = workflow.nodes
    .filter((node) => node.type === "sensor")
    .map((node) => {
      const enabled = node.config?.enabled !== false;
      return {
        workflow_id: workflowId,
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
    workflow_id: workflowId,
    total: sensors.length,
    active,
    paused,
    error: 0,
    status: sensors.length === 0 ? "none" : active === sensors.length ? "active" : paused === sensors.length ? "paused" : "mixed",
    sensors,
  };
}

function hydrateWorkflowEditorBootstrap(
  qc: ReturnType<typeof useQueryClient>,
  payload: WorkflowEditorBootstrap,
) {
  const workflowId = payload.workflow.id;
  const workflow = qc.setQueryData<WorkflowDetailType>(["workflow", workflowId], (current) => newestWorkflowRevision(current, payload.workflow));
  if (payload.node_executions) {
    qc.setQueryData(["workflow-node-runtime", workflowId], payload.node_executions);
  }
  qc.setQueryData<Execution[]>(["workflow-executions", workflowId], (current) => {
    if (!current?.length) return payload.executions;
    const currentById = new Map(current.map((execution) => [execution.id, execution]));
    return payload.executions.map((execution) => {
      const existing = currentById.get(execution.id);
      return existing && Number(existing.state_version || 0) > Number(execution.state_version || 0)
        ? existing
        : execution;
    });
  });
  qc.setQueryData(["workflow-schedules", workflowId], payload.schedules);
  if (payload.sensor_summary) {
    qc.setQueryData(["workflow-sensors", workflowId], payload.sensor_summary);
  }
  qc.setQueryData(["workflow-sensor-outputs", workflowId], payload.sensor_outputs);
  if (payload.etl_state) {
    qc.setQueryData(["etl-runtime-states", workflowId], payload.etl_state);
  }
  if (payload.latest_execution) {
    qc.setQueryData<ExecutionDetail>(
      ["flow-execution-detail", payload.latest_execution.id],
      (current) => {
        if (!current || current.id !== payload.latest_execution?.id) return payload.latest_execution!;
        if (Number(current.state_version || 0) > Number(payload.latest_execution.state_version || 0)) {
          return current;
        }
        const currentNodes = new Map(
          current.node_executions.map((node) => [node.node_key, node]),
        );
        return {
          ...payload.latest_execution,
          node_executions: payload.latest_execution.node_executions.map((node) => {
            const existing = currentNodes.get(node.node_key);
            return existing && Number(existing.state_version || 0) > Number(node.state_version || 0)
              ? existing
              : node;
          }),
        };
      },
    );
  }
  return workflow ?? payload.workflow;
}

function rowsFromParameters(parameters: Record<string, unknown> | null | undefined): WorkflowParameterRow[] {
  return Object.entries(parameters ?? {}).map(([key, value]) => ({
    id: `${key}_${Math.random().toString(36).slice(2)}`,
    key,
    kind: isDateOffsetParameter(value) ? "date_offset" : "static",
    value:
      isDateOffsetParameter(value)
        ? ""
        : typeof value === "string"
          ? value
          : value == null
            ? ""
            : JSON.stringify(value),
    amount: isDateOffsetParameter(value) ? Number(value.amount) || 0 : 0,
    unit: isDateOffsetParameter(value) ? value.unit : "months",
    format: isDateOffsetParameter(value) ? value.format : "yyyyMM",
  }));
}

function parametersFromRows(rows: WorkflowParameterRow[]): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const row of rows) {
    const key = row.key.trim();
    if (!key) continue;
    result[key] =
      row.kind === "date_offset"
        ? createDateOffsetDefinition(row.amount, row.unit, row.format)
        : row.value;
  }
  return result;
}

function parameterKeyIsValid(key: string) {
  return /^[\p{L}_][\p{L}\p{N}_.-]*$/u.test(key.trim());
}

function NewWorkflowDraft() {
  const tr = useTr();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const userSettings = useQuery({ queryKey: ["settings", "me"], queryFn: SettingsApi.me, staleTime: 60_000 });
  const [draft] = useState<WorkflowDetailType>(() => ({
    id: 0, graph_revision: 0, owner_id: null, name: "", description: null, parameters: {},
    is_active: true, is_pinned: false, access_level: "owner", can_edit: true, can_manage: true,
    created_at: "", updated_at: "", nodes: [], edges: [], canvas_notes: [],
  }));
  const openSavedWorkflow = useCallback((workflow: WorkflowDetailType) => {
    qc.setQueryData(["workflow", workflow.id], workflow);
    navigate(`/workflows/${workflow.id}`, { replace: true });
  }, [navigate, qc]);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-bg-panel px-3 py-2">
        <Link to="/workflows" className="btn-secondary" aria-label={tr("Volver a Flujos", "Back to workflows")}>
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <h1 className="font-semibold text-ink-primary">{tr("Nuevo flujo", "New workflow")}</h1>
        <p className="text-sm text-ink-secondary">{tr("Agrega un nodo para guardar el flujo.", "Add a node to save the workflow.")}</p>
      </div>
      <div className="relative">
        <Suspense fallback={<PageLoading />}>
          <FlowEditor workflow={draft} onDraftSaved={openSavedWorkflow} active={false} canRunWorkflow={false} compactChrome />
        </Suspense>
        <FirstFlowGuide workflow={draft} canEdit visible={userSettings.data?.settings.canvas.show_first_flow_guide ?? true} />
      </div>
    </div>
  );
}

export function WorkflowDetail() {
  const { id } = useParams();
  return id === "new" ? <NewWorkflowDraft /> : <SavedWorkflowDetail key={id} />;
}

function SavedWorkflowDetail() {
  const tr = useTr();
  const { t, language } = useLanguage();
  const { id } = useParams();
  const wfId = Number(id);
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const requestedNode = searchParams.get("configure");
  const requestedSuperNode = searchParams.get("supernode");
  const requestedField = searchParams.get("field");
  const configurationTarget = useMemo<ConfigurationTarget | undefined>(() => requestedNode ? {
    nodeKey: requestedNode,
    superNodeKey: requestedSuperNode ?? undefined,
    field: requestedField ?? undefined,
    requestKey: location.key,
  } : undefined, [requestedNode, requestedSuperNode, requestedField, location.key]);
  const qc = useQueryClient();
  const toast = useToast();
  const tunneledAccess = isTunneledAccess();
  const [dependencyOpen, setDependencyOpen] = useState(false);
  const [dependencySourceId, setDependencySourceId] = useState("");
  const [dependencyStatus, setDependencyStatus] =
    useState<WorkflowTriggerStatus>("success");
  const [parameterRows, setParameterRows] = useState<WorkflowParameterRow[]>([]);
  const [parametersOpen, setParametersOpen] = useState(false);
  const [preflightOpen, setPreflightOpen] = useState(false);
  const [recoveryPolicyOpen, setRecoveryPolicyOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameName, setRenameName] = useState("");
  const [startedExecution, setStartedExecution] = useState<Execution | null>(null);
  const [deleteExecutionTarget, setDeleteExecutionTarget] = useState<Execution | null>(null);
  const requestedTab = searchParams.get("tab");
  const activeTab = requestedTab === "runs" || requestedTab === "dependencies" ? requestedTab : "canvas";
  const [canvasView, setCanvasView] = useListPreference<"design" | "execution">(`canvas-view.${wfId}`, "design");
  const showCanvasDesign = useCallback(() => setCanvasView("design"), [setCanvasView]);
  const [reviewRequest, setReviewRequest] = useState<CanvasReviewRequest | null>(null);
  const openCanvasReview = (request: CanvasReviewRequest) => {
    setReviewRequest(request);
    setCanvasView("execution");
    if (activeTab !== "canvas") {
      const next = new URLSearchParams(searchParams);
      next.delete("tab");
      setSearchParams(next);
    }
  };
  const [sensorMenuOpen, setSensorMenuOpen] = useState(false);
  const [resourceManagerOpen, setResourceManagerOpen] = useState(false);
  const [canvasResourceSummary, setCanvasResourceSummary] = useState<CanvasResourceSummary>({
    nodeCount: 0,
    cacheFileCount: 0,
    cacheTotalBytes: 0,
    cacheTotalLabel: "0 B",
  });

  const [initialEditorBootstrap] = useState(() => readWorkflowEditorBootstrapSnapshot(wfId));
  const [editorBootstrapHydrated, setEditorBootstrapHydrated] = useState(false);

  useLayoutEffect(() => {
    if (initialEditorBootstrap) {
      hydrateWorkflowEditorBootstrap(qc, initialEditorBootstrap);
    }
    setEditorBootstrapHydrated(true);
  }, [initialEditorBootstrap, qc]);

  const wf = useQuery({
    queryKey: ["workflow", wfId],
    queryFn: async ({ signal }) => {
      const payload = await qc.fetchQuery({
        queryKey: ["workflow-editor-bootstrap", wfId],
        queryFn: () => WorkflowsApi.editorBootstrap(wfId, signal),
        staleTime: 5_000,
      });
      return hydrateWorkflowEditorBootstrap(qc, payload);
    },
    initialData: initialEditorBootstrap?.workflow,
    initialDataUpdatedAt: 0,
    staleTime: tunneledAccess ? 5 * 60_000 : 0,
    refetchOnMount: "always",
  });
  const recoveryPolicy = useQuery({
    queryKey: ["workflow", wfId, "recovery-policy"],
    queryFn: () => WorkflowsApi.recoveryPolicy(wfId),
    enabled: Number.isFinite(wfId) && wfId > 0,
    staleTime: 30_000,
  });
  const saveRecoveryPolicy = useMutation({
    mutationFn: (policy: WorkflowRecoveryPolicy) => WorkflowsApi.updateRecoveryPolicy(wfId, policy),
    onSuccess: (policy) => {
      qc.setQueryData(["workflow", wfId, "recovery-policy"], policy);
      setRecoveryPolicyOpen(false);
      toast.success(
        policy.enabled
          ? tr("Recuperación automática activada", "Automatic recovery enabled")
          : tr("Recuperación automática desactivada", "Automatic recovery disabled"),
      );
    },
    onError: (error) => {
      toast.error(
        tr("No se guardó la recuperación automática", "Automatic recovery was not saved"),
        apiErrorMessage(error, tr("Intenta de nuevo.", "Try again.")),
      );
    },
  });
  const executions = useQuery({
    queryKey: ["workflow-executions", wfId],
    queryFn: ({ signal }) => ExecutionsApi.list(wfId, 20, signal),
    enabled: activeTab === "runs",
    staleTime: tunneledAccess ? 2 * 60_000 : 0,
    refetchInterval:
      activeTab !== "runs" || tunneledAccess ? false : pollInterval(4_000, 15_000),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
  });
  const removeExecution = useMutation({
    mutationFn: (execution: Execution) => ExecutionsApi.remove(execution.id),
    onSuccess: (_result, deleted) => {
      qc.setQueryData<Execution[]>(["workflow-executions", wfId], (current) =>
        (current ?? []).filter((execution) => execution.id !== deleted.id),
      );
      qc.invalidateQueries({ queryKey: ["executions"] });
      qc.invalidateQueries({ queryKey: ["workflow-node-runtime", wfId] });
      qc.invalidateQueries({ queryKey: ["workflow-sensor-outputs", wfId] });
      qc.invalidateQueries({ queryKey: ["dashboard-bootstrap"] });
      qc.invalidateQueries({ queryKey: ["recent-executions"] });
      setDeleteExecutionTarget(null);
      toast.success(
        tr("Ejecución eliminada", "Execution deleted"),
        `#${deleted.id}`,
      );
    },
    onError: (error) => {
      toast.error(
        tr("No se pudo eliminar la ejecución", "Could not delete execution"),
        apiErrorMessage(error, tr("Intenta nuevamente.", "Try again.")),
      );
    },
  });
  const schedules = useQuery({
    queryKey: ["workflow-schedules", wfId],
    queryFn: ({ signal }) => SchedulesApi.list(wfId, signal),
    staleTime: tunneledAccess ? 5 * 60_000 : 0,
  });
  const workflows = useQuery({
    queryKey: ["workflows"],
    queryFn: ({ signal }) => WorkflowsApi.listCancellable(signal),
    staleTime: tunneledAccess ? 5 * 60_000 : 0,
  });
  const triggers = useQuery({
    queryKey: ["workflow-triggers", wfId],
    queryFn: () => WorkflowTriggersApi.list(wfId),
    staleTime: tunneledAccess ? 5 * 60_000 : 0,
  });
  const userSettings = useQuery({
    queryKey: ["settings", "me"],
    queryFn: SettingsApi.me,
    staleTime: 60_000,
  });
  const preflight = useQuery({
    queryKey: ["workflow-preflight", wfId],
    queryFn: ({ signal }) => WorkflowsApi.preflight(wfId, signal),
    enabled: Boolean(wf.data) && !tunneledAccess,
    staleTime: tunneledAccess ? 5 * 60_000 : 60_000,
    refetchInterval: tunneledAccess ? false : pollInterval(120_000, 300_000),
  });
  useEffect(() => {
    if (preflightOpen) void preflight.refetch();
  }, [preflightOpen, preflight.refetch]);
  const sensors = useQuery({
    queryKey: ["workflow-sensors", wfId],
    queryFn: ({ signal }) => WorkflowsApi.sensorSummary(wfId, signal),
    enabled: Boolean(wf.data?.nodes.some((node) => node.type === "sensor")),
    staleTime: 5_000,
    refetchInterval:
      activeTab === "canvas" || tunneledAccess ? false : pollInterval(10_000, 30_000),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
    retry: 1,
  });

  const run = useMutation({
    mutationFn: () => WorkflowsApi.run(wfId),
    onSuccess: (execution) => {
      setPreflightOpen(false);
      setStartedExecution(execution);
      qc.invalidateQueries({ queryKey: ["workflow-executions", wfId] });
      qc.invalidateQueries({ queryKey: ["dashboard-bootstrap"] });
    },
  });
  const toggleSensors = useMutation({
    mutationFn: (enabled: boolean) => WorkflowsApi.updateSensors(wfId, enabled),
    onSuccess: (summary, enabled) => {
      setSensorMenuOpen(false);
      qc.setQueryData<WorkflowSensorSummary>(["workflow-sensors", wfId], summary);
      qc.invalidateQueries({ queryKey: ["workflow", wfId] });
      qc.invalidateQueries({ queryKey: ["workflows"] });
      qc.invalidateQueries({ queryKey: ["workflow-sensors-summary"] });
      toast.success(
        enabled ? tr("Sensores activados", "Sensors activated") : tr("Sensores pausados", "Sensors paused"),
        enabled
          ? tr("Se reprograman desde este momento, sin atrasados.", "They reschedule from now, without backlog.")
          : tr("No se crearán nuevas verificaciones.", "No new checks will be scheduled."),
      );
    },
    onError: (error) => {
      toast.error(
        tr("No se pudieron actualizar los sensores", "Could not update sensors"),
        apiErrorMessage(error, tr("Intenta nuevamente.", "Try again.")),
      );
    },
  });
  const createDependency = useMutation({
    mutationFn: () =>
      WorkflowTriggersApi.create({
        source_workflow_id: Number(dependencySourceId),
        target_workflow_id: wfId,
        on_status: dependencyStatus,
        is_active: true,
      }),
    onSuccess: () => {
      setDependencyOpen(false);
      setDependencySourceId("");
      setDependencyStatus("success");
      qc.invalidateQueries({ queryKey: ["workflow-triggers", wfId] });
    },
  });
  const deleteDependency = useMutation({
    mutationFn: (triggerId: number) => WorkflowTriggersApi.remove(triggerId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["workflow-triggers", wfId] });
    },
  });
  const saveParameters = useMutation({
    mutationFn: () => {
      const invalid = parameterRows.find((row) => row.key.trim() && !parameterKeyIsValid(row.key));
      if (invalid) {
        throw new Error(`Parámetro inválido: ${invalid.key}. Usa nombres tipo año, periodo o fecha_corte.`);
      }
      return WorkflowsApi.update(wfId, { parameters: parametersFromRows(parameterRows) });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["workflow", wfId] });
    },
  });
  const renameWorkflow = useMutation({
    mutationFn: () => {
      const name = renameName.trim();
      if (!name) {
        throw new Error("El nombre del flujo no puede quedar vacío.");
      }
      return WorkflowsApi.update(wfId, { name });
    },
    onSuccess: () => {
      setRenameOpen(false);
      qc.invalidateQueries({ queryKey: ["workflow", wfId] });
      qc.invalidateQueries({ queryKey: ["workflows"] });
      qc.invalidateQueries({ queryKey: ["dashboard-bootstrap"] });
      toast.success(tr("Nombre actualizado", "Name updated"));
    },
    onError: (error) => {
      toast.error(
        tr("No se pudo renombrar", "Could not rename"),
        apiErrorMessage(error, tr("Revisa el nombre e intenta de nuevo.", "Check the name and try again.")),
      );
    },
  });
  const createFirstFlowExample = useMutation({
    mutationFn: async () => {
      const current = qc.getQueryData<WorkflowDetailType>(["workflow", wfId]) ?? wf.data;
      if (!current) throw new Error("No se pudo leer el flujo actual.");
      if (current.nodes.length > 0 || current.edges.length > 0 || current.canvas_notes.length > 0) {
        throw new Error("El flujo de ejemplo solo se puede crear cuando el canvas está vacío.");
      }
      return WorkflowsApi.saveGraph(wfId, {
        ...buildFirstFlowExample(),
        canvas_notes: [],
        base_revision: current.graph_revision ?? 0,
      });
    },
    onSuccess: (updatedWorkflow) => {
      qc.setQueryData(["workflow", wfId], updatedWorkflow);
      qc.invalidateQueries({ queryKey: ["workflow", wfId] });
      qc.invalidateQueries({ queryKey: ["workflows"] });
      qc.invalidateQueries({ queryKey: ["dashboard-bootstrap"] });
      qc.invalidateQueries({ queryKey: ["workflow-preflight", wfId] });
      toast.success(
        tr("Flujo de ejemplo creado", "Example flow created"),
        tr("Configura el CSV y ejecuta el primer nodo cuando quieras probarlo.", "Configure the CSV and run the first node when you are ready."),
      );
    },
    onError: (error) => {
      toast.error(
        tr("No se pudo crear el ejemplo", "Could not create the example"),
        apiErrorMessage(error, tr("Revisa el estado del flujo e intenta nuevamente.", "Check the workflow state and try again.")),
      );
    },
  });

  useEffect(() => {
    if (!wf.data) return;
    setParameterRows(rowsFromParameters(wf.data.parameters));
  }, [wf.data?.id, wf.data?.updated_at]);

  useEffect(() => {
    if (!wf.data || renameOpen) return;
    setRenameName(wf.data.name);
  }, [renameOpen, wf.data?.id, wf.data?.name]);

  useRememberOpened("workflow", wf.isError ? undefined : wf.data?.id);
  if (wf.isLoading || !editorBootstrapHydrated) {
    return (
      <PageLoading
        title={tr("Cargando flujo", "Loading flow")}
        description={tr("Preparando editor visual, parámetros y dependencias.", "Preparing visual editor, parameters and dependencies.")}
      />
    );
  }
  if (wf.isError) {
    return (
      <EmptyState
        title={tr("No se pudo abrir el flujo", "The workflow could not be opened")}
        description={apiErrorMessage(wf.error, tr("Dagflow no pudo consultar este flujo. Reintenta o vuelve a la lista.", "Dagflow was unable to query this flow. Retry or return to the list."))}
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <button type="button" className="btn-secondary" onClick={() => wf.refetch()}>
              <T es={"Reintentar"} en={"Retry"} />
            </button>
            <Link to="/workflows" className="btn-primary">
              <T es={"Volver a flujos"} en={"Back to flows"} />
            </Link>
          </div>
        }
      />
    );
  }
  if (!wf.data) {
    return (
      <EmptyState
        title={tr("Flujo no disponible", "Flow not available")}
        description={tr("Puede que todavía se esté sincronizando, haya sido eliminado o no tengas acceso a este recurso.", "It may still be syncing, may have been deleted, or you may not have access to this resource.")}
        action={
          <Link to="/workflows" className="btn-primary">
            <T es={"Volver a flujos"} en={"Back to flows"} />
          </Link>
        }
      />
    );
  }

  const w = wf.data;
  const allWorkflows = workflows.data ?? [];
  const workflowName = (workflowId: number) =>
    allWorkflows.find((item) => item.id === workflowId)?.name ?? `Workflow #${workflowId}`;
  const incomingTriggers = (triggers.data ?? []).filter(
    (trigger) => trigger.target_workflow_id === wfId,
  );
  const outgoingTriggers = (triggers.data ?? []).filter(
    (trigger) => trigger.source_workflow_id === wfId,
  );
  const dependencySources = allWorkflows.filter((item) => item.id !== wfId);
  const systemParameters = systemDateParameters();
  const customParameterCount = parameterRows.filter((row) => row.key.trim()).length;
  const dynamicParameterCount = parameterRows.filter(
    (row) => row.key.trim() && row.kind === "date_offset",
  ).length;
  const latestActiveExecution = (executions.data ?? []).find((execution) =>
    LIVE_EXECUTION_STATUSES.has(execution.status),
  );
  const startedExecutionIsLive = Boolean(
    startedExecution && LIVE_EXECUTION_STATUSES.has(startedExecution.status),
  );
  const activeCanvasExecutionId =
    latestActiveExecution?.id ??
    (startedExecutionIsLive ? startedExecution?.id : null) ??
    null;
  const totalParameterCount = systemParameters.length + customParameterCount;
  const preflightHasIssues = Boolean(
    preflight.data && (preflight.data.errors > 0 || preflight.data.warnings > 0),
  );
  const topStatus = preflightHasIssues
    ? preflight.data && preflight.data.errors > 0
      ? {
          label: `${preflight.data.errors} bloqueo(s)`,
          className: "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/10 dark:text-rose-200",
          icon: AlertTriangle,
        }
      : {
          label: `${preflight.data?.warnings ?? 0} alerta(s)`,
          className: "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-500/35 dark:bg-amber-500/10 dark:text-amber-200",
          icon: AlertTriangle,
        }
    : {
        label: w.is_active ? "Listo para operar" : "Inactivo",
        className: w.is_active
          ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/10 dark:text-emerald-200"
          : "border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-500/30 dark:bg-slate-500/10 dark:text-slate-300",
          icon: w.is_active ? CheckCircle2 : XCircle,
      };
  const TopStatusIcon = topStatus.icon;
  const sensorSummary = sensors.data ?? workflowSensorSummaryFromDetail(wfId, w);
  const hasSensors = Boolean(sensorSummary && sensorSummary.total > 0);
  const sensorStatus = sensorSummary?.status ?? "none";
  const sensorActionLabel =
    sensorStatus === "active"
      ? tr("Pausar sensores", "Pause sensors")
      : sensorStatus === "paused"
        ? tr("Activar sensores", "Activate sensors")
        : tr("Sensores mixtos", "Mixed sensors");
  const sensorActionTitle =
    sensorStatus === "active"
      ? tr("Pausar todos los sensores del flujo", "Pause all workflow sensors")
      : sensorStatus === "paused"
        ? tr("Activar todos los sensores desde ahora", "Activate all sensors from now")
        : tr("Hay sensores activos y pausados. Elige una acción.", "Some sensors are active and some are paused. Choose an action.");

  return (
    <>
      <div className="workflow-detail-header mb-1 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-1">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <Link
            to="/workflows"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-line bg-bg-input text-ink-secondary transition-colors hover:bg-bg-hover hover:text-ink-primary"
            title={t("flow.back")}
            aria-label={t("flow.back")}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </Link>
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-2">
              <h1 className="workflow-title truncate" title={w.name}>
                {w.name}
              </h1>
              {w.development_mode && <span className="shrink-0 rounded-full bg-brand-500/10 px-2 py-0.5 text-xs font-semibold text-brand-700 dark:text-brand-300">
                {tr("Flujo privado de prueba", "Private test workflow")}
              </span>}
              {w.can_edit && (
                <button
                  type="button"
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-bg-input text-ink-secondary transition-colors hover:bg-bg-hover hover:text-ink-primary"
                  title={tr("Cambiar nombre", "Rename")}
                  aria-label={tr("Cambiar nombre", "Rename")}
                  onClick={() => {
                    setRenameName(w.name);
                    setRenameOpen(true);
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              )}
              {preflightHasIssues ? (
                <button
                  type="button"
                  className={`flow-status-chip transition-colors hover:brightness-110 ${topStatus.className}`}
                  onClick={() => setPreflightOpen(true)}
                  title={tr("Ver preflight", "View preflight")}
                >
                  <TopStatusIcon className="h-3.5 w-3.5" />
                  {topStatus.label}
                </button>
              ) : (
                <span className={`flow-status-chip ${topStatus.className}`}>
                  <TopStatusIcon className="h-3.5 w-3.5" />
                  {topStatus.label}
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            className={`btn-secondary h-8 px-3 ${recoveryPolicy.data?.enabled ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300" : ""}`}
            onClick={() => setRecoveryPolicyOpen(true)}
            disabled={!w.can_edit || recoveryPolicy.isLoading}
            title={tr("Configurar recuperación automática", "Configure automatic recovery")}
          >
            {recoveryPolicy.isLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <ShieldCheck className="h-4 w-4" />
            )}
            <span className="hidden sm:inline">
              {recoveryPolicy.data?.enabled
                ? tr("Auto activa", "Auto on")
                : tr("Auto-recuperación", "Auto recovery")}
            </span>
          </button>
          <button
            type="button"
            className="btn-run h-8 px-3"
            onClick={() => setPreflightOpen(true)}
            disabled={!w.is_active || !w.can_edit || run.isPending}
            title={run.isPending ? tr("Ejecutando flujo completo", "Running full flow") : tr("Ejecutar flujo completo", "Run full flow")}
          >
            <Play className="h-4 w-4 fill-current" />
            <span className="hidden lg:inline">{run.isPending ? tr("Ejecutando...", "Running...") : tr("Ejecutar flujo completo", "Run full flow")}</span>
          </button>
        </div>
      </div>

      <div
        className="workflow-parameters-card mb-1 card overflow-hidden"
        data-testid="workflow-parameters-card"
      >
        <button
          type="button"
          className="workflow-parameters-trigger flex w-full flex-wrap items-center justify-between gap-2 border-b px-3.5 py-1.5 text-left transition-colors"
          onClick={() => setParametersOpen((value) => !value)}
        >
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
              {parametersOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
              <Braces className="h-4 w-4" /> {tr("Parámetros del flujo", "Flow parameters")}
              <span className="workflow-parameters-count rounded-full border px-2 py-0.5 text-[11px] font-semibold">
                {totalParameterCount} {tr("activos", "active")}
              </span>
            </h2>
            <p className="mt-0.5 text-[11px] text-ink-secondary">
              {systemParameters.length} {tr("del sistema", "system")} · {customParameterCount} {tr("personalizados", "custom")} · {dynamicParameterCount} {tr("dinámicos", "dynamic")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="hidden gap-1 md:flex">
              {systemParameters.slice(0, 5).map((item) => (
                <span
                  key={item.key}
                  className="workflow-parameter-chip rounded-md border px-2 py-1 font-mono text-[11px]"
                  title={`${item.key} = ${item.value}`}
                >
                  ${item.key}
                </span>
              ))}
            </div>
            {w.can_edit && parametersOpen && (
              <span
                className="btn-primary"
                onClick={(event) => {
                  event.stopPropagation();
                  saveParameters.mutate();
                }}
              >
                <Save className="h-4 w-4" />
                {saveParameters.isPending ? tr("Guardando...", "Saving...") : tr("Guardar parámetros", "Save parameters")}
              </span>
            )}
          </div>
        </button>

        {parametersOpen && (
          <div className="space-y-3 p-3">
            <section>
              <div className="mb-2 flex items-center justify-between gap-3">
                <div>
                  <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                    <Sparkles className="h-3.5 w-3.5 text-brand-400" />
                    <T es={"Biblioteca diaria automática"} en={"Automatic daily library"} />
                  </h3>
                  <p className="mt-1 text-xs text-ink-secondary">
                    <T es={"Activos en todos los flujos. Se recalculan cada día con zona horaria Bogotá."} en={"Active in all flows. They are recalculated every day with the Bogotá time zone."} />
                  </p>
                </div>
                <span className="rounded-full bg-emerald-500/10 px-2 py-1 text-[11px] font-semibold text-emerald-300">
                  <T es={"siempre activos"} en={"always active"} />
                </span>
              </div>
              <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
                {systemParameters.map((item) => (
                  <div key={item.key} title={item.label} className="flex min-w-0 items-center justify-between gap-2 rounded-md border border-line bg-bg-base/70 px-2 py-1">
                    <span className="truncate font-mono text-[11px] font-semibold text-brand-300">${item.key}</span>
                    <span className="truncate font-mono text-xs text-ink-primary">{item.value}</span>
                  </div>
                ))}
              </div>
            </section>

            <section className="space-y-3">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  <T es={"Parámetros personalizados"} en={"Custom parameters"} />
                </h3>
                <p className="mt-1 text-xs text-ink-secondary">
                  <T es={"Usa estos valores en cualquier nodo escribiendo"} en={"Use these values ​​on any node by writing"} /> <code className="rounded bg-bg-hover px-1 py-0.5 text-brand-400">$nombre</code>.
                </p>
              </div>

              {parameterRows.length === 0 ? (
                <div className="rounded-lg border border-dashed border-line bg-bg-base px-4 py-5 text-center text-sm text-ink-secondary">
                  <T es={"Sin parámetros personalizados. La biblioteca diaria ya está disponible, por ejemplo"} en={"No custom parameters. The daily library is now available, for example"} /> <span className="font-mono text-brand-400">$fechahoy</span>.
                </div>
              ) : (
                parameterRows.map((row) => (
                  <div
                    key={row.id}
                    className="grid grid-cols-1 gap-2 rounded-lg border border-line bg-bg-base/55 p-3 md:grid-cols-[220px_140px_minmax(0,1fr)_auto]"
                  >
                    <div>
                      <input
                        className="input-mono"
                        value={row.key}
                        disabled={!w.can_edit}
                        onChange={(event) =>
                          setParameterRows((rows) =>
                            rows.map((item) =>
                              item.id === row.id ? { ...item, key: event.target.value } : item,
                            ),
                          )
                        }
                        placeholder={row.kind === "date_offset" ? "mes_anterior" : tr("año", "year")}
                      />
                      {row.key.trim() && (
                        <div className="mt-1 text-[11px] text-ink-muted">
                          <T es={"simbólico:"} en={"symbolic:"} /> <span className="font-mono text-brand-400">${row.key.trim()}</span>
                        </div>
                      )}
                    </div>

                    <select
                      className="input"
                      value={row.kind}
                      disabled={!w.can_edit}
                      onChange={(event) =>
                        setParameterRows((rows) =>
                          rows.map((item) =>
                            item.id === row.id
                              ? { ...item, kind: event.target.value as WorkflowParameterRow["kind"] }
                              : item,
                          ),
                        )
                      }
                    >
                      <option value="static"><T es={"Fijo"} en={"Fixed"} /></option>
                      <option value="date_offset"><T es={"Fecha dinámica"} en={"Dynamic date"} /></option>
                    </select>

                    {row.kind === "date_offset" ? (
                      <div className="grid grid-cols-1 gap-2 md:grid-cols-[120px_150px_150px_1fr]">
                        <input
                          type="number"
                          className="input"
                          value={row.amount}
                          disabled={!w.can_edit}
                          onChange={(event) =>
                            setParameterRows((rows) =>
                              rows.map((item) =>
                                item.id === row.id ? { ...item, amount: Number(event.target.value) || 0 } : item,
                              ),
                            )
                          }
                          title={tr("Usa negativo para restar y positivo para sumar", "Use a negative value to subtract and a positive value to add")}
                        />
                        <select
                          className="input"
                          value={row.unit}
                          disabled={!w.can_edit}
                          onChange={(event) =>
                            setParameterRows((rows) =>
                              rows.map((item) =>
                                item.id === row.id ? { ...item, unit: event.target.value as DateOffsetUnit } : item,
                              ),
                            )
                          }
                        >
                          <option value="days"><T es={"día(s)"} en={"days)"} /></option>
                          <option value="months"><T es={"mes(es)"} en={"months)"} /></option>
                          <option value="years"><T es={"año(s)"} en={"years)"} /></option>
                        </select>
                        <select
                          className="input"
                          value={row.format}
                          disabled={!w.can_edit}
                          onChange={(event) =>
                            setParameterRows((rows) =>
                              rows.map((item) =>
                                item.id === row.id
                                  ? { ...item, format: event.target.value as WorkflowParameterRow["format"] }
                                  : item,
                              ),
                            )
                          }
                        >
                          {DATE_PARAMETER_FORMATS.map((format) => (
                            <option key={format} value={format}>
                              {format}
                            </option>
                          ))}
                        </select>
                        <div className="rounded-md border border-line bg-bg-input px-3 py-2 font-mono text-sm text-ink-primary">
                          {evaluateDateOffsetParameter(createDateOffsetDefinition(row.amount, row.unit, row.format))}
                        </div>
                      </div>
                    ) : (
                      <input
                        className="input-mono"
                        value={row.value}
                        disabled={!w.can_edit}
                        onChange={(event) =>
                          setParameterRows((rows) =>
                            rows.map((item) =>
                              item.id === row.id ? { ...item, value: event.target.value } : item,
                            ),
                          )
                        }
                        placeholder="2026"
                      />
                    )}

                    {w.can_edit && (
                      <button
                        className="btn-ghost text-rose-600 hover:bg-rose-500/10"
                        onClick={() =>
                          setParameterRows((rows) => rows.filter((item) => item.id !== row.id))
                        }
                        title={tr("Eliminar parámetro", "Delete parameter")}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                ))
              )}

              {w.can_edit && (
                <div className="flex flex-wrap gap-2">
                  <button
                    className="btn-secondary"
                    onClick={() =>
                      setParameterRows((rows) =>
                        rows.concat({
                          id: `param_${Date.now()}_${Math.random().toString(36).slice(2)}`,
                          key: "",
                          kind: "static",
                          value: "",
                          amount: 0,
                          unit: "months",
                          format: "yyyyMM",
                        }),
                      )
                    }
                  >
                    <Plus className="h-4 w-4" />
                    <T es={"Agregar fijo"} en={"Add fixed"} />
                  </button>
                  <button
                    className="btn-secondary"
                    onClick={() =>
                      setParameterRows((rows) =>
                        rows.concat({
                          id: `param_${Date.now()}_${Math.random().toString(36).slice(2)}`,
                          key: "",
                          kind: "date_offset",
                          value: "",
                          amount: -1,
                          unit: "months",
                          format: "yyyyMM",
                        }),
                      )
                    }
                  >
                    <Calendar className="h-4 w-4" />
                    <T es={"Agregar dinámico"} en={"Add dynamic"} />
                  </button>
                </div>
              )}
            </section>

            {saveParameters.isError && (
              <div className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
                {apiErrorMessage(saveParameters.error, tr("No se pudieron guardar los parámetros.", "Parameters could not be saved."))}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="workflow-detail-tabs mb-1 flex flex-wrap items-center justify-between gap-2 rounded-lg border p-0.5">
        <div className="flex flex-wrap items-center gap-1">
        {[
          { id: "canvas", label: t("flow.tabCanvas"), icon: GitBranch },
          { id: "runs", label: t("flow.tabRuns"), icon: ListTree },
          { id: "dependencies", label: t("flow.tabDependencies"), icon: GitBranch },
        ].map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors " +
                (active
                  ? "bg-brand-500/15 text-ink-primary shadow-sm"
                  : "text-ink-secondary hover:bg-bg-hover hover:text-ink-primary")
              }
              onClick={() => setSearchParams((current) => {
                const next = new URLSearchParams(current);
                if (item.id === "canvas") next.delete("tab");
                else next.set("tab", item.id);
                return next;
              }, { replace: true })}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
        {activeTab === "canvas" && (
          <div className="ml-1 flex shrink-0 items-center gap-0.5 border-l border-line pl-2"
            role="group" aria-label={tr("Vista del canvas", "Canvas view")}>
            {([
              { value: "design", label: tr("Diseño", "Design"), icon: PencilRuler },
              { value: "execution", label: tr("Recorrido de ejecución", "Execution path"), icon: History },
            ] as const).map(({ value, label, icon: Icon }) => (
              <button key={value} type="button" aria-pressed={canvasView === value}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                  canvasView === value ? "bg-brand-500/15 text-ink-primary shadow-sm" : "text-ink-secondary hover:bg-bg-hover hover:text-ink-primary"
                }`}
                onClick={() => setCanvasView(value)}>
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
        )}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-md border border-line bg-bg-input px-2.5 py-1.5 text-[11px] font-semibold text-ink-secondary transition-colors hover:border-brand-400/35 hover:bg-bg-hover hover:text-ink-primary"
            onClick={() => setResourceManagerOpen(true)}
            title={tr("Ver recursos de este canvas y gobierno global de cache", "View this canvas resources and global cache governance")}
          >
            <HardDrive className="h-3.5 w-3.5" />
            {tr("Recursos", "Resources")}
            <span className="rounded-full border border-current/20 px-1.5 py-0.5 text-[10px] leading-none">
              {canvasResourceSummary.nodeCount}
            </span>
            {canvasResourceSummary.cacheFileCount > 0 && (
              <span className="hidden rounded-full border border-current/20 px-1.5 py-0.5 text-[10px] leading-none opacity-80 sm:inline">
                {canvasResourceSummary.cacheFileCount} cache
              </span>
            )}
          </button>
          {w.can_edit && hasSensors && sensorSummary && (
            <div className="relative">
              <button
                type="button"
                className={`inline-flex items-center gap-1.5 rounded-md border bg-bg-input px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                  sensorStatus === "active"
                    ? "border-amber-400/45 text-amber-700 hover:bg-amber-500/10 dark:text-amber-300"
                    : sensorStatus === "paused"
                      ? "border-emerald-400/45 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300"
                      : "border-line text-ink-secondary hover:bg-bg-hover hover:text-ink-primary"
                }`}
                onClick={() => {
                  if (sensorStatus === "mixed") {
                    setSensorMenuOpen((open) => !open);
                    return;
                  }
                  toggleSensors.mutate(sensorStatus !== "active");
                }}
                disabled={toggleSensors.isPending}
                title={sensorActionTitle}
              >
                {toggleSensors.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : sensorStatus === "active" ? (
                  <PauseCircle className="h-3.5 w-3.5" />
                ) : (
                  <Radar className="h-3.5 w-3.5" />
                )}
                <span className="hidden sm:inline">{sensorActionLabel}</span>
                <span className="rounded-full border border-current/20 px-1.5 py-0.5 text-[10px] leading-none">
                  {sensorSummary.active}/{sensorSummary.total}
                </span>
              </button>
              {sensorMenuOpen && sensorStatus === "mixed" && (
                <div className="absolute right-0 top-[calc(100%+6px)] z-40 w-60 rounded-lg border border-line bg-bg-panel p-2 text-xs shadow-modal">
                  <div className="px-2 py-1.5 font-semibold text-ink-primary">
                    {sensorSummary.active} <T es={"activos ·"} en={"assets ·"} /> {sensorSummary.paused} <T es={"pausados"} en={"leisurely"} />
                  </div>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-ink-secondary transition-colors hover:bg-bg-hover hover:text-ink-primary"
                    onClick={() => toggleSensors.mutate(true)}
                  >
                    <Radar className="h-3.5 w-3.5 text-emerald-400" />
                    {tr("Activar todos desde ahora", "Activate all from now")}
                  </button>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-ink-secondary transition-colors hover:bg-bg-hover hover:text-ink-primary"
                    onClick={() => toggleSensors.mutate(false)}
                  >
                    <PauseCircle className="h-3.5 w-3.5 text-amber-400" />
                    {tr("Pausar todos", "Pause all")}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className={activeTab === "canvas" ? "relative mb-4" : "hidden"} aria-hidden={activeTab !== "canvas"}>
        <Suspense
          fallback={
            <div className="flex min-h-[520px] items-center justify-center rounded-lg border border-line bg-bg-panel/80 text-sm font-semibold text-ink-secondary">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              <T es={"Preparando editor visual..."} en={"Preparing visual editor..."} />
            </div>
          }
        >
          <FlowEditor
            workflow={w}
            active={activeTab === "canvas"}
            canvasView={canvasView}
            reviewRequest={reviewRequest}
            onReviewExecution={openCanvasReview}
            onShowDesign={showCanvasDesign}
            configurationTarget={configurationTarget}
            readOnly={!w.can_edit}
            onRunWorkflow={() => setPreflightOpen(true)}
            runWorkflowPending={run.isPending}
            runWorkflowPreparing={preflightOpen || run.isPending}
            canRunWorkflow={w.is_active && w.can_edit}
            activeExecutionId={activeCanvasExecutionId}
            compactChrome
            resourceManagerOpen={resourceManagerOpen}
            onResourceManagerOpenChange={setResourceManagerOpen}
            onCanvasResourceSummaryChange={setCanvasResourceSummary}
          />
        </Suspense>
        <FirstFlowGuide
          workflow={w}
          canEdit={w.can_edit}
          visible={userSettings.data?.settings.canvas.show_first_flow_guide ?? true}
          creatingExample={createFirstFlowExample.isPending}
          onCreateExample={() => createFirstFlowExample.mutateAsync().then(() => undefined)}
        />
      </div>

      {activeTab === "runs" && (
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="space-y-6">
          <div className="card">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
                <Calendar className="h-4 w-4" /> <T es={"Calendarización"} en={"Scheduling"} />
              </h2>
              <Link
                to="/schedules"
                className="text-xs text-brand-400 hover:underline"
              >
                <T es={"Administrar"} en={"Manage"} />
              </Link>
            </div>
            <div className="divide-y divide-line">
              {(schedules.data ?? []).length === 0 ? (
                <div className="px-4 py-6 text-center text-sm text-ink-secondary">
                  <T es="Sin calendarizaciones" en="No schedules" />
                </div>
              ) : (
                schedules.data!.map((s) => (
                  <div key={s.id} className="px-4 py-3 text-sm">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-ink-primary">{s.name}</span>
                      {s.is_active ? (
                        <span className="text-xs text-emerald-300"><T es={"activo"} en={"asset"} /></span>
                      ) : (
                        <span className="text-xs text-ink-secondary"><T es={"pausado"} en={"slow"} /></span>
                      )}
                    </div>
                    <div className="text-xs text-ink-secondary">{describeFrequency(s)}</div>
                    <div className="text-xs text-ink-muted">
                      <T es={"Próximo:"} en={"Next:"} /> {formatBogotaDate(s.next_run_at)}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

        </div>
        <div className="space-y-6">
          <div className="card">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
                <ListTree className="h-4 w-4" /> <T es={"Últimas ejecuciones"} en={"Latest executions"} />
              </h2>
              <Link
                to={`/executions?workflow_id=${w.id}`}
                state={executionReturnState(w.id, "runs")}
                className="text-xs text-brand-400 hover:underline"
              >
                <T es={"Ver todas"} en={"See all"} />
              </Link>
            </div>
            <div className="divide-y divide-line">
              {(executions.data ?? []).slice(0, 8).map((e) => (
                <div
                  key={e.id}
                  className="flex items-center gap-2 px-4 py-2 text-sm hover:bg-bg-hover"
                >
                  <Link
                    to={`/executions/${e.id}`}
                    state={executionReturnState(w.id, "runs")}
                    className="flex min-w-0 flex-1 items-center justify-between gap-3"
                  >
                    <div>
                      <div className="text-ink-primary">#{e.id}</div>
                      <div className="text-xs text-ink-secondary">
                        {formatDate(e.started_at)} · {formatDuration(e.started_at, e.finished_at)}
                      </div>
                    </div>
                    <StatusBadge status={e.status} />
                  </Link>
                  {w.can_edit && !LIVE_EXECUTION_STATUSES.has(e.status) && (
                    <button
                      type="button"
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-rose-500/25 text-rose-400 transition hover:bg-rose-500/10 hover:text-rose-300"
                      title={tr(`Eliminar ejecución #${e.id}`, `Delete execution #${e.id}`)}
                      aria-label={tr(`Eliminar ejecución #${e.id}`, `Delete execution #${e.id}`)}
                      onClick={() => setDeleteExecutionTarget(e)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}
              {(executions.data ?? []).length === 0 && (
                <div className="px-4 py-6 text-center text-sm text-ink-secondary">
                  <T es={"Sin ejecuciones"} en={"No executions"} />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      )}

      {activeTab === "dependencies" && (
      <div className="mt-6 card">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
            <GitBranch className="h-4 w-4" /> <T es={"Dependencias"} en={"Dependencies"} />
          </h2>
          <button
            className="btn-primary"
            onClick={() => setDependencyOpen(true)}
            disabled={dependencySources.length === 0}
          >
            <Plus className="h-4 w-4" />
            <T es={"Agregar dependencia"} en={"Add dependency"} />
          </button>
        </div>
        <div className="grid grid-cols-1 divide-y divide-line lg:grid-cols-2 lg:divide-x lg:divide-y-0">
          <div className="p-4">
            <div className="mb-3 text-xs font-semibold uppercase tracking-wide text-ink-secondary">
              <T es={"Como destino"} en={"as destination"} />
            </div>
            {incomingTriggers.length === 0 ? (
              <div className="rounded-md border border-line bg-bg-base px-3 py-4 text-center text-sm text-ink-secondary">
                <T es={"Sin dependencias entrantes"} en={"No incoming dependencies"} />
              </div>
            ) : (
              <div className="space-y-2">
                {incomingTriggers.map((trigger) => (
                  <div
                    key={trigger.id}
                    className="flex items-center justify-between gap-3 rounded-md border border-line bg-bg-base px-3 py-2 text-sm"
                  >
                    <div>
                      <Link
                        to={`/workflows/${trigger.source_workflow_id}`}
                        className="badge bg-brand-500/10 text-brand-400 ring-brand-500/30 hover:underline"
                      >
                        {workflowName(trigger.source_workflow_id)}
                      </Link>
                      <span className="ml-2 text-xs text-ink-secondary">
                        {TRIGGER_LABELS[trigger.on_status]}
                      </span>
                    </div>
                    <button
                      className="btn-ghost p-1.5"
                      onClick={() => deleteDependency.mutate(trigger.id)}
                      disabled={deleteDependency.isPending}
                      aria-label={tr("Eliminar dependencia", "Remove dependency")}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="p-4">
            <div className="mb-3 text-xs font-semibold uppercase tracking-wide text-ink-secondary">
              <T es={"Como fuente"} en={"as source"} />
            </div>
            {outgoingTriggers.length === 0 ? (
              <div className="rounded-md border border-line bg-bg-base px-3 py-4 text-center text-sm text-ink-secondary">
                <T es={"Sin dependencias salientes"} en={"No outgoing dependencies"} />
              </div>
            ) : (
              <div className="space-y-2">
                {outgoingTriggers.map((trigger) => (
                  <div
                    key={trigger.id}
                    className="flex items-center justify-between gap-3 rounded-md border border-line bg-bg-base px-3 py-2 text-sm"
                  >
                    <div>
                      <Link
                        to={`/workflows/${trigger.target_workflow_id}`}
                        className="badge bg-purple-500/10 text-purple-400 ring-purple-500/30 hover:underline"
                      >
                        {workflowName(trigger.target_workflow_id)}
                      </Link>
                      <span className="ml-2 text-xs text-ink-secondary">
                        {TRIGGER_LABELS[trigger.on_status]}
                      </span>
                    </div>
                    <button
                      className="btn-ghost p-1.5"
                      onClick={() => deleteDependency.mutate(trigger.id)}
                      disabled={deleteDependency.isPending}
                      aria-label={tr("Eliminar dependencia", "Remove dependency")}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
      )}

      <Modal
        open={renameOpen}
        onClose={() => setRenameOpen(false)}
        title={tr("Cambiar nombre del flujo", "Rename workflow")}
        widthClassName="max-w-md"
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setRenameOpen(false)}>
              {tr("Cancelar", "Cancel")}
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={() => renameWorkflow.mutate()}
              disabled={renameWorkflow.isPending || !renameName.trim()}
            >
              <Save className="h-4 w-4" />
              {renameWorkflow.isPending ? tr("Guardando...", "Saving...") : tr("Guardar", "Save")}
            </button>
          </>
        }
      >
        <label className="block">
          <span className="label">{tr("Nombre", "Name")}</span>
          <input
            className="input mt-1"
            value={renameName}
            autoFocus
            maxLength={255}
            onChange={(event) => setRenameName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && renameName.trim() && !renameWorkflow.isPending) {
                renameWorkflow.mutate();
              }
            }}
          />
        </label>
      </Modal>

      <Modal
        open={preflightOpen}
        onClose={() => setPreflightOpen(false)}
        title={tr("Preflight de ejecución", "Execution preflight")}
        widthClassName="max-w-2xl"
        footer={
          <>
            <button type="button" className="btn-secondary" disabled={preflight.isFetching} onClick={() => void preflight.refetch()}>
              {tr("Revisar de nuevo", "Check again")}
            </button>
            <button type="button" className="btn-secondary" onClick={() => setPreflightOpen(false)}>
              {tr("Cancelar", "Cancel")}
            </button>
            <button
              type="button"
              className="btn-run"
              disabled={preflight.isFetching || preflight.isError || !preflight.data?.can_run || run.isPending}
              onClick={() => run.mutate()}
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
                <div className="text-sm font-semibold text-ink-primary">{w.name}</div>
                <div className="mt-1 text-xs text-ink-secondary">
                  {tr(
                    "Revisión de grafo, nodos, proyectos, conexiones, secrets y parámetros.",
                    "Graph, nodes, projects, connections, secrets, and parameters check.",
                  )}
                </div>
              </div>
              {preflight.data ? (
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
                    preflight.data.can_run
                      ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/10 dark:text-emerald-300"
                      : "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/10 dark:text-rose-300"
                  }`}
                >
                  {preflight.data.can_run ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                  {preflight.data.can_run ? tr("Puede ejecutarse", "Ready to run") : tr("Bloqueado", "Blocked")}
                </span>
              ) : (
                <span className="rounded-full border border-line bg-bg-input px-3 py-1 text-xs font-semibold text-ink-muted">
                  {tr("Revisando...", "Checking...")}
                </span>
              )}
            </div>
          </div>

          {run.isError && (
            <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/10 dark:text-rose-200">
              {apiErrorMessage(run.error, tr("No se pudo ejecutar el flujo.", "The flow could not be executed."))}
            </div>
          )}

          {preflight.isError && (
            <div className="rounded-lg border border-rose-300 px-3 py-2 text-sm text-rose-600 dark:text-rose-300">
              {apiErrorMessage(preflight.error, tr("No se pudo completar la revisión previa.", "Preflight checks could not be completed."))}
            </div>
          )}
          {preflight.isFetching ? (
            <div className="rounded-lg border border-line bg-bg-base px-4 py-6 text-center text-sm text-ink-secondary">
              {tr("Ejecutando revisión previa...", "Running preflight checks...")}
            </div>
          ) : (preflight.data?.items ?? []).filter((item) => item.key !== "ready").length === 0 ? (
            <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
              {tr("Todo listo. No hay bloqueos ni alertas relevantes.", "Everything is ready. No blockers or relevant warnings.")}
            </div>
          ) : (
            <div className="max-h-[46vh] space-y-2 overflow-y-auto pr-1">
              {(preflight.data?.items ?? [])
                .filter((item) => item.key !== "ready")
                .map((item) => {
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
                        {item.node_key && w.can_edit && (
                          <button type="button" className="btn-secondary mt-2" onClick={() => {
                            const node = w.nodes.find((candidate) => candidate.node_key === item.node_key);
                            const field = item.key.startsWith("graph:python_project_") && item.key.includes("main_file") ? "main_file"
                              : item.category === "projects" || item.key.startsWith("graph:python_project_missing_project") ? "project_id" : item.category === "connections"
                              ? (["source_connection_id", "target_connection_id", "connection_id"].find((key) =>
                                  node?.config?.[key] != null && item.key.endsWith(`:${node.config[key]}`)) ?? "connection_id")
                              : item.category === "secrets" ? item.key.split(":").at(-1) : undefined;
                            const next = new URLSearchParams(searchParams);
                            next.delete("tab");
                            next.delete("supernode");
                            next.delete("field");
                            next.set("configure", item.node_key!);
                            if (field) next.set("field", field);
                            setCanvasView("design");
                            setPreflightOpen(false);
                            setSearchParams(next);
                          }}>
                            {tr("Abrir configuración del nodo", "Open node configuration")}
                          </button>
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
        open={dependencyOpen}
        onClose={() => setDependencyOpen(false)}
        title={tr("Agregar dependencia", "Add dependency")}
        footer={
          <>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setDependencyOpen(false)}
            >
              <T es={"Cancelar"} en={"Cancel"} />
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={!dependencySourceId || createDependency.isPending}
              onClick={() => createDependency.mutate()}
            >
              {createDependency.isPending ? "Guardando..." : tr("Agregar", "Add")}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="label"><T es={"fuente de flujo de trabajo"} en={"workflow source"} /></label>
            <select
              className="input mt-1"
              value={dependencySourceId}
              onChange={(e) => setDependencySourceId(e.target.value)}
            >
              <option value=""><T es={"— Selecciona un workflow —"} en={"— Select a workflow —"} /></option>
              {dependencySources.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label"><T es={"Condición"} en={"Condition"} /></label>
            <select
              className="input mt-1"
              value={dependencyStatus}
              onChange={(e) => setDependencyStatus(e.target.value as WorkflowTriggerStatus)}
            >
              <option value="success"><T es={"Al terminar con éxito"} en={"Upon successful completion"} /></option>
              <option value="failure"><T es={"Al fallar"} en={"When failing"} /></option>
              <option value="always"><T es={"Siempre"} en={"Always"} /></option>
            </select>
          </div>
          {createDependency.isError && (
            <div className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
              {(createDependency.error as any)?.response?.data?.detail ??
                (createDependency.error as any)?.message ??
                tr("No se pudo crear la dependencia", "Could not create dependency")}
            </div>
          )}
        </div>
      </Modal>

      <RecoveryPolicyModal
        open={recoveryPolicyOpen}
        policy={recoveryPolicy.data ?? DEFAULT_RECOVERY_POLICY}
        loading={recoveryPolicy.isLoading}
        saving={saveRecoveryPolicy.isPending}
        onClose={() => setRecoveryPolicyOpen(false)}
        onSave={(policy) => saveRecoveryPolicy.mutate(policy)}
        tr={tr}
      />

      <ExecutionStartedModal
        execution={startedExecution}
        onClose={() => setStartedExecution(null)}
        onReviewInCanvas={(execution) => {
          setStartedExecution(null);
          openCanvasReview({ run: execution, path: [], nodeKey: null });
        }}
        navigationState={executionReturnState(wfId, activeTab === "runs" ? "runs" : "canvas")}
      />
      <ConfirmDialog
        open={deleteExecutionTarget !== null}
        title={tr("Eliminar ejecución", "Delete execution")}
        description={
          deleteExecutionTarget
            ? tr(
                `Se eliminará permanentemente la ejecución #${deleteExecutionTarget.id}, junto con sus logs y valores publicados. Esta acción no se puede deshacer.`,
                `Execution #${deleteExecutionTarget.id}, its logs, and published values will be permanently deleted. This action cannot be undone.`,
              )
            : ""
        }
        confirmLabel={
          removeExecution.isPending
            ? tr("Eliminando...", "Deleting...")
            : tr("Eliminar ejecución", "Delete execution")
        }
        loading={removeExecution.isPending}
        onCancel={() => setDeleteExecutionTarget(null)}
        onConfirm={() => deleteExecutionTarget && removeExecution.mutate(deleteExecutionTarget)}
      />
    </>
  );
}
