import { T, useTr } from "../../lib/i18n";
import { useEffect, useMemo, useRef, useState, type SyntheticEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Database,
  FileCode2,
  FileJson2,
  FolderTree,
  GripVertical,
  ListChecks,
  Plus,
  Save,
  Search,
  SlidersHorizontal,
  ToggleLeft,
  ToggleRight,
} from "lucide-react";

import { ProjectsApi } from "../../lib/api";
import {
  nodeOrchestratorSnapshotsEqual,
  reconcileNodeOrchestratorSteps,
  snapshotNodeOrchestratorSteps,
  type NodeOrchestratorStepSnapshot,
} from "../../lib/nodeOrchestratorPlan";
import type {
  ProjectOrchestrator,
  ProjectOrchestratorParameter,
  ProjectOrchestratorStep,
  ProjectOrchestratorTask,
} from "../../lib/types";
import {
  ProjectOrchestratorWorkspace,
  type ProjectOrchestratorWorkspaceMode,
} from "./orchestrator/ProjectOrchestratorWorkspaces";

interface EditableParameter {
  id: string;
  key: string;
  valueRaw: string;
}

interface EditableTask {
  id: string;
  name: string;
  kwargsRaw: string;
}

interface EditableStep {
  id: string;
  name: string;
  enabled: boolean;
  source_enabled: boolean;
  order: number;
  module_path: string | null;
  file_exists: boolean;
  create_file: boolean;
  parameters: EditableParameter[];
  tasks: EditableTask[];
}

function cloneEditableSteps(steps: EditableStep[]): EditableStep[] {
  return steps.map((step) => ({
    ...step,
    parameters: step.parameters.map((parameter) => ({ ...parameter })),
    tasks: step.tasks.map((task) => ({ ...task })),
  }));
}

function rawValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2);
}

function parseLooseValue(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (!/^(?:[{"\dtnf-]|\[)/i.test(trimmed)) return raw;
  try {
    return JSON.parse(trimmed);
  } catch {
    return raw;
  }
}

function parseStrictJson(raw: string, label: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  try {
    return JSON.parse(trimmed);
  } catch {
    throw new Error(`${label} debe ser JSON válido.`);
  }
}

function parameterToEditable(parameter: ProjectOrchestratorParameter, index: number): EditableParameter {
  return {
    id: `param:${index}:${parameter.key || "param"}`,
    key: parameter.key,
    valueRaw: rawValue(parameter.value),
  };
}

function taskToEditable(task: ProjectOrchestratorTask, index: number): EditableTask {
  return {
    id: `task:${index}:${task.name || "task"}`,
    name: task.name,
    kwargsRaw: rawValue(task.kwargs || []),
  };
}

function stepToEditable(step: ProjectOrchestratorStep): EditableStep {
  return {
    id: `step:${step.name}`,
    name: step.name,
    enabled: step.enabled,
    source_enabled: step.source_enabled ?? step.enabled,
    order: step.order,
    module_path: step.module_path,
    file_exists: step.file_exists,
    create_file: step.create_file,
    parameters: step.parameters.map(parameterToEditable),
    tasks: step.tasks.map(taskToEditable),
  };
}

function normalizeSteps(steps: EditableStep[]) {
  return steps.map((step, index) => ({ ...step, order: index }));
}

function validateStepName(name: string) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);
}

function stopPanelEvent(event: SyntheticEvent) {
  event.stopPropagation();
}

function pathFilename(value: string | null) {
  const segments = String(value || "")
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean);
  return segments.at(-1) || "Sin archivo";
}

function StepEnabledSwitch({
  enabled,
  stepName,
  onToggle,
}: {
  enabled: boolean;
  stepName: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label={`${enabled ? "Desactivar" : "Activar"} paso ${stepName}`}
      title={`${enabled ? "Desactivar" : "Activar"} paso`}
      className={`relative h-6 w-11 shrink-0 rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 ${
        enabled
          ? "border-emerald-500/50 bg-emerald-500/20"
          : "border-line-strong bg-bg-hover"
      }`}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
    >
      <span
        aria-hidden="true"
        className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full shadow-sm transition-transform ${
          enabled ? "translate-x-5 bg-emerald-400" : "translate-x-0 bg-ink-muted"
        }`}
      />
    </button>
  );
}

function toPayloadSteps(steps: EditableStep[]): ProjectOrchestratorStep[] {
  return normalizeSteps(steps).map((step) => ({
    name: step.name.trim(),
    enabled: step.enabled,
    source_enabled: step.source_enabled,
    order: step.order,
    module_path: step.module_path,
    file_exists: step.file_exists,
    create_file: step.create_file,
    parameters: step.parameters
      .filter((parameter) => parameter.key.trim())
      .map((parameter) => ({
        key: parameter.key.trim(),
        value: parseLooseValue(parameter.valueRaw),
      })),
    tasks: step.tasks
      .filter((task) => task.name.trim())
      .map((task) => ({
        name: task.name.trim(),
        kwargs: parseStrictJson(task.kwargsRaw, `kwargs de ${task.name}`),
      })),
  }));
}

function toPayloadParameters(parameters: EditableParameter[]): ProjectOrchestratorParameter[] {
  return parameters
    .filter((parameter) => parameter.key.trim())
    .map((parameter) => ({
      key: parameter.key.trim(),
      value: parseLooseValue(parameter.valueRaw),
    }));
}

export function ProjectOrchestratorPanel({
  projectId,
  compact = false,
  argsOverride,
  workbenchOnly = false,
  onDirtyChange,
  nodeStepSnapshots,
  onNodeStepSnapshotsChange,
}: {
  projectId: number | null;
  compact?: boolean;
  argsOverride?: string;
  workbenchOnly?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  nodeStepSnapshots?: unknown;
  onNodeStepSnapshotsChange?: (steps: NodeOrchestratorStepSnapshot[]) => void;
}) {
  const tr = useTr();
  const qc = useQueryClient();
  const forceWorkbench = workbenchOnly;
  const nodeScopedPlan = Boolean(onNodeStepSnapshotsChange);
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  const [steps, setSteps] = useState<EditableStep[]>([]);
  const stepsRef = useRef<EditableStep[]>([]);
  const nodePlanBaselineRef = useRef<EditableStep[]>([]);
  const nodePlanBaselineProjectRef = useRef<number | null>(null);
  const [globalParameters, setGlobalParameters] = useState<EditableParameter[]>([]);
  const [newStepName, setNewStepName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [sourceSearchOpen, setSourceSearchOpen] = useState(false);
  const [draggingStepId, setDraggingStepId] = useState<string | null>(null);
  const [expandedPythonFileStepId, setExpandedPythonFileStepId] = useState<string | null>(null);
  const [workspaceMode, setWorkspaceMode] = useState<ProjectOrchestratorWorkspaceMode | null>(
    forceWorkbench ? "structure" : null,
  );

  useEffect(() => {
    if (forceWorkbench) setWorkspaceMode("structure");
  }, [projectId, forceWorkbench]);

  const orchestrator = useQuery({
    queryKey: ["project-orchestrator", projectId],
    queryFn: () => ProjectsApi.orchestrator(projectId!),
    enabled: Boolean(projectId),
    staleTime: 10_000,
    refetchInterval: forceWorkbench ? 30_000 : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
  });

  useEffect(() => {
    if (!orchestrator.data || (!nodeScopedPlan && dirty)) return;
    const sourceSteps = nodeScopedPlan
      ? reconcileNodeOrchestratorSteps(orchestrator.data.steps, nodeStepSnapshots)
      : orchestrator.data.steps;
    const nextSteps = sourceSteps.map(stepToEditable);
    stepsRef.current = nextSteps;
    setSteps(nextSteps);
    setGlobalParameters(orchestrator.data.global_parameters.map(parameterToEditable));
    setSelectedStepId((current) =>
      current && nextSteps.some((step) => step.id === current)
        ? current
        : nextSteps[0]?.id ?? null,
    );
    setError(null);
    if (nodeScopedPlan) {
      if (!dirty || nodePlanBaselineProjectRef.current !== projectId) {
        nodePlanBaselineRef.current = cloneEditableSteps(nextSteps);
        nodePlanBaselineProjectRef.current = projectId;
      }
      const snapshot = snapshotNodeOrchestratorSteps(sourceSteps);
      if (!nodeOrchestratorSnapshotsEqual(nodeStepSnapshots, snapshot)) {
        onNodeStepSnapshotsChange?.(snapshot);
      }
    }
  }, [dirty, nodeScopedPlan, nodeStepSnapshots, onNodeStepSnapshotsChange, orchestrator.data, projectId]);

  const selectedStep = useMemo(
    () => steps.find((step) => step.id === selectedStepId) ?? steps[0] ?? null,
    [selectedStepId, steps],
  );
  const enabledStepCount = useMemo(
    () => steps.reduce((count, step) => count + Number(step.enabled), 0),
    [steps],
  );

  const save = useMutation({
    mutationFn: (stepsOverride?: EditableStep[]) => {
      if (!projectId) throw new Error("Selecciona un proyecto.");
      const stepsToSave = stepsOverride ?? stepsRef.current;
      for (const step of stepsToSave) {
        if (!validateStepName(step.name.trim())) {
          throw new Error(`El paso "${step.name}" no es un nombre Python válido.`);
        }
      }
      return ProjectsApi.updateOrchestrator(projectId, {
        steps: toPayloadSteps(stepsToSave),
        global_parameters: toPayloadParameters(globalParameters),
      });
    },
    onSuccess: (data) => {
      qc.setQueryData(["project-orchestrator", projectId], data);
      qc.invalidateQueries({ queryKey: ["project-orchestrator", projectId] });
      qc.invalidateQueries({ queryKey: ["projects", "overview"] });
      qc.invalidateQueries({ queryKey: ["project-orchestrator-studio", projectId] });
      qc.invalidateQueries({ queryKey: ["project-orchestrator-file", projectId, "execution"] });
      qc.invalidateQueries({ queryKey: ["project-orchestrator-tree", projectId] });
      setDirty(false);
      setError(null);
    },
    onError: (err: any) => {
      setError(err?.response?.data?.detail ?? err.message ?? "No se pudo guardar el orquestador.");
    },
  });

  const mutateSteps = (updater: (current: EditableStep[]) => EditableStep[]) => {
    const nextSteps = normalizeSteps(updater(stepsRef.current));
    stepsRef.current = nextSteps;
    setSteps(nextSteps);
    setDirty(true);
    if (nodeScopedPlan) {
      onNodeStepSnapshotsChange?.(snapshotNodeOrchestratorSteps(nextSteps));
    }
  };

  const updateSelectedStep = (patch: Partial<EditableStep>) => {
    if (!selectedStep) return;
    const synchronizedPatch = patch.enabled === undefined || nodeScopedPlan
      ? patch
      : { ...patch, source_enabled: patch.enabled };
    mutateSteps((current) =>
      current.map((step) => (step.id === selectedStep.id ? { ...step, ...synchronizedPatch } : step)),
    );
  };

  const moveStep = (stepId: string, delta: number) => {
    mutateSteps((current) => {
      const index = current.findIndex((step) => step.id === stepId);
      const nextIndex = index + delta;
      if (index < 0 || nextIndex < 0 || nextIndex >= current.length) return current;
      const next = [...current];
      const [moved] = next.splice(index, 1);
      next.splice(nextIndex, 0, moved);
      return next;
    });
  };

  const toggleStep = (stepId: string) => {
    mutateSteps((current) =>
      current.map((step) =>
        step.id === stepId
          ? {
              ...step,
              enabled: !step.enabled,
              source_enabled: nodeScopedPlan ? step.source_enabled : !step.enabled,
            }
          : step,
      ),
    );
  };

  const toggleStepAndSave = (stepId: string) => {
    const nextSteps = normalizeSteps(
      stepsRef.current.map((step) =>
        step.id === stepId
          ? {
              ...step,
              enabled: !step.enabled,
              source_enabled: nodeScopedPlan ? step.source_enabled : !step.enabled,
            }
          : step,
      ),
    );
    stepsRef.current = nextSteps;
    setSteps(nextSteps);
    setDirty(true);
    if (nodeScopedPlan) {
      onNodeStepSnapshotsChange?.(snapshotNodeOrchestratorSteps(nextSteps));
    } else {
      save.mutate(nextSteps);
    }
  };

  const reorderStepAndSave = (sourceStepId: string, targetStepId: string) => {
    if (sourceStepId === targetStepId || (!nodeScopedPlan && save.isPending)) return;
    const sourceIndex = stepsRef.current.findIndex((step) => step.id === sourceStepId);
    const targetIndex = stepsRef.current.findIndex((step) => step.id === targetStepId);
    if (sourceIndex < 0 || targetIndex < 0) return;
    const reordered = [...stepsRef.current];
    const [moved] = reordered.splice(sourceIndex, 1);
    reordered.splice(targetIndex, 0, moved);
    const nextSteps = normalizeSteps(reordered);
    stepsRef.current = nextSteps;
    setSteps(nextSteps);
    setDirty(true);
    if (nodeScopedPlan) {
      onNodeStepSnapshotsChange?.(snapshotNodeOrchestratorSteps(nextSteps));
    } else {
      save.mutate(nextSteps);
    }
  };

  const applyNodeExecutionSteps = (snapshots: NodeOrchestratorStepSnapshot[]) => {
    if (!nodeScopedPlan) return;
    const currentByName = new Map(stepsRef.current.map((step) => [step.name, step]));
    const nextSteps = snapshots
      .map((snapshot, order) => {
        const current = currentByName.get(snapshot.name);
        return current ? { ...current, enabled: snapshot.enabled, order } : null;
      })
      .filter((step): step is EditableStep => Boolean(step));
    if (nextSteps.length !== stepsRef.current.length) return;
    stepsRef.current = nextSteps;
    setSteps(nextSteps);
    setDirty(true);
    onNodeStepSnapshotsChange?.(snapshotNodeOrchestratorSteps(nextSteps));
  };

  const discardPlanChanges = () => {
    if (!orchestrator.data) return;
    const nextSteps = nodeScopedPlan
      ? cloneEditableSteps(nodePlanBaselineRef.current)
      : orchestrator.data.steps.map(stepToEditable);
    if (!nextSteps.length && stepsRef.current.length) return;
    stepsRef.current = nextSteps;
    setSteps(nextSteps);
    setGlobalParameters(orchestrator.data.global_parameters.map(parameterToEditable));
    setSelectedStepId((current) => (
      current && nextSteps.some((step) => step.id === current)
        ? current
        : nextSteps[0]?.id ?? null
    ));
    setDirty(false);
    setError(null);
    if (nodeScopedPlan) {
      onNodeStepSnapshotsChange?.(snapshotNodeOrchestratorSteps(nextSteps));
    }
  };

  const addStep = () => {
    const name = newStepName.trim();
    if (!validateStepName(name)) {
      setError("El nombre del paso debe ser un identificador Python, por ejemplo resultado_alerta.");
      return;
    }
    if (steps.some((step) => step.name === name)) {
      setError(`El paso "${name}" ya existe.`);
      return;
    }
    const step: EditableStep = {
      id: `step:${name}`,
      name,
      enabled: true,
      source_enabled: true,
      order: steps.length,
      module_path: orchestrator.data?.package_path
        ? `${orchestrator.data.package_path}/${name}.py`
        : null,
      file_exists: false,
      create_file: true,
      parameters: [],
      tasks: [],
    };
    mutateSteps((current) => [...current, step]);
    setSelectedStepId(step.id);
    setNewStepName("");
    setError(null);
  };

  if (!projectId) {
    return (
      <div className="rounded-xl border border-line bg-bg-base px-4 py-6 text-sm text-ink-secondary">
        <T es={"Selecciona un proyecto para administrar su orquestador."} en={"Select a project to manage your orchestrator."} />
      </div>
    );
  }

  if (orchestrator.isLoading) {
    return (
      <div className="rounded-xl border border-line bg-bg-panel p-4">
        <div className="mb-3 text-xs font-semibold uppercase tracking-[0.12em] text-ink-muted">
          <T es={"Sincronizando orquestador"} en={"Synchronizing orchestrator"} />
        </div>
        <div className="space-y-3">
          <div className="h-4 w-52 animate-pulse rounded bg-bg-hover" />
          <div className="grid grid-cols-2 gap-3">
            <div className="h-24 animate-pulse rounded-lg bg-bg-hover" />
            <div className="h-24 animate-pulse rounded-lg bg-bg-hover" />
          </div>
          <div className="h-36 animate-pulse rounded-lg bg-bg-hover" />
        </div>
      </div>
    );
  }

  if (orchestrator.isError) {
    return (
      <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
        <T es={"No se pudo cargar el orquestador del proyecto."} en={"The project orchestrator could not be loaded."} />
      </div>
    );
  }

  const data = orchestrator.data as ProjectOrchestrator;

  if (!data.available) {
    return (
      <div className="space-y-4">
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          <T es={"No encontré una estructura orquestable. Se requiere al menos un"} en={"I didn't find an orchestrable structure. It requires at least one"} />
          <code className="mx-1">ejecucion.py</code> <T es={"con pasos detectables; si existe"} en={"with detectable steps; if it exists"} />
          <code className="mx-1">static/config.json</code><T es={", Dagflow lo usará para parámetros y tareas."} en={", Dagflow will use it for parameters and tasks."} />
        </div>
        {data.warnings.map((warning) => (
          <div key={warning} className="text-sm text-ink-secondary">
            {warning}
          </div>
        ))}
      </div>
    );
  }

  if (workspaceMode && (selectedStep || sourceSearchOpen)) {
    return (
      <ProjectOrchestratorWorkspace
        projectId={projectId}
        mode={workspaceMode}
        selectedStepName={selectedStep?.name ?? ""}
        startInSearch={sourceSearchOpen}
        steps={steps.map((step) => ({
          name: step.name,
          order: step.order,
          enabled: step.enabled,
          source_enabled: step.source_enabled,
          file_exists: step.file_exists,
        }))}
        argsOverride={argsOverride}
        onModeChange={setWorkspaceMode}
        onStepChange={(stepName) => {
          const step = stepsRef.current.find((item) => item.name === stepName);
          if (step) setSelectedStepId(step.id);
        }}
        onStepToggle={(stepName) => {
          const step = stepsRef.current.find((item) => item.name === stepName);
          if (step && (nodeScopedPlan || !save.isPending)) toggleStepAndSave(step.id);
        }}
        onStepReorder={(sourceStepName, targetStepName) => {
          const sourceStep = stepsRef.current.find((item) => item.name === sourceStepName);
          const targetStep = stepsRef.current.find((item) => item.name === targetStepName);
          if (sourceStep && targetStep) reorderStepAndSave(sourceStep.id, targetStep.id);
        }}
        planDirty={dirty}
        planSaving={nodeScopedPlan ? false : save.isPending}
        planError={error}
        onPlanSave={nodeScopedPlan ? undefined : () => save.mutate(undefined)}
        onPlanDiscard={discardPlanChanges}
        nodeScopedPlan={nodeScopedPlan}
        onNodeExecutionStepsChange={nodeScopedPlan ? applyNodeExecutionSteps : undefined}
        onDirtyChange={onDirtyChange}
        onClose={forceWorkbench && selectedStep ? undefined : () => {
          setSourceSearchOpen(false);
          setWorkspaceMode(null);
        }}
      />
    );
  }

  return (
    <div
      className={compact ? "space-y-4" : "space-y-5"}
      onPointerDown={stopPanelEvent}
      onMouseDown={stopPanelEvent}
      onClick={stopPanelEvent}
      onDoubleClick={stopPanelEvent}
    >
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-bg-base/70 p-2">
        <button type="button" className="btn-secondary" onClick={() => setWorkspaceMode("structure")}>
          <FolderTree className="h-4 w-4" />
          <T es={"Estructura"} en={"Structure"} />
        </button>
        <button type="button" className="btn-secondary" onClick={() => {
          setSourceSearchOpen(true);
          setWorkspaceMode("structure");
        }}>
          <Search className="h-4 w-4" />
          <T es="Buscar y reemplazar en el proyecto" en="Find and replace in project" />
        </button>
        <span className="min-w-0 flex-1 truncate px-2 font-mono text-[10px] text-ink-muted" title={data.package_name ?? "No inferido"}>
          {data.package_name ?? "Paquete no inferido"}
        </span>
        <button
          type="button"
          className="btn-secondary max-w-[280px]"
          onClick={() => setWorkspaceMode("config")}
          title={data.config_path ?? tr("Se creará static/config.json al guardar", "static/config.json will be created on save")}
        >
          <FileJson2 className="h-4 w-4" />
          <span className="truncate">{data.config_path ? pathFilename(data.config_path) : "config.json"}</span>
        </button>
        <button
          type="button"
          className="btn-secondary max-w-[280px]"
          onClick={() => setWorkspaceMode("execution")}
          title={data.execution_path ?? "No inferida"}
        >
          <FileCode2 className="h-4 w-4" />
          <span className="truncate">{data.execution_path ? pathFilename(data.execution_path) : "ejecucion.py"}</span>
        </button>
      </div>

      {data.warnings.length > 0 && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>{data.warnings.join(" ")}</div>
        </div>
      )}

      <div className={`grid grid-cols-1 gap-4 ${compact ? "" : "xl:grid-cols-[320px_1fr]"}`}>
        <div
          role="region"
          aria-label={tr("Perfil de ejecución", "Execution profile")}
          className="overflow-hidden rounded-xl border border-line bg-bg-base/70 shadow-sm"
        >
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                <T es={"Orquestación"} en={"Orchestration"} />
              </div>
              <div className="text-sm font-semibold text-ink-primary">{steps.length} <T es={"pasos"} en={"steps"} /></div>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
              <CheckCircle2 className="h-3 w-3" />
              {enabledStepCount} {enabledStepCount === 1 ? "activo" : "activos"}
            </span>
          </div>
          <div className="max-h-[440px] space-y-2 overflow-y-auto p-3">
            {steps.map((step, index) => (
              <div
                key={step.id}
                draggable
                className={
                  "group w-full rounded-lg border px-3 py-2.5 text-left transition-all " +
                  (draggingStepId === step.id ? "opacity-55 ring-1 ring-brand-500/50 " : "") +
                  (selectedStep?.id === step.id
                    ? "border-brand-500/60 bg-brand-500/10"
                    : "border-line bg-bg-input hover:border-brand-500/35 hover:bg-bg-hover")
                }
                onDragStart={(event) => {
                  setDraggingStepId(step.id);
                  event.dataTransfer.setData("text/plain", step.id);
                  event.dataTransfer.effectAllowed = "move";
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const sourceStepId =
                    event.dataTransfer.getData("text/plain") || draggingStepId;
                  if (sourceStepId) reorderStepAndSave(sourceStepId, step.id);
                  setDraggingStepId(null);
                }}
                onDragEnd={() => setDraggingStepId(null)}
              >
                <div className="flex items-center gap-2">
                  <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-ink-muted transition-colors group-hover:text-ink-secondary" />
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
                    onClick={() => setSelectedStepId(step.id)}
                  >
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-brand-300/45 bg-brand-500/10 font-mono text-[11px] font-bold text-brand-700 dark:text-brand-200">
                      {index + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-sm font-semibold text-ink-primary">{step.name}</span>
                        <span
                          className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide ${
                            step.enabled
                              ? "border-brand-500/30 bg-brand-500/10 text-brand-700 dark:text-brand-200"
                              : "border-line bg-bg-base text-ink-muted"
                          }`}
                        >
                          {step.enabled ? "Ejecuta" : "Omitido"}
                        </span>
                      </span>
                      <span
                        className="mt-0.5 line-clamp-2 block font-mono text-[10px] leading-4 text-ink-muted [overflow-wrap:anywhere]"
                        title={step.file_exists ? step.module_path ?? undefined : tr("Archivo pendiente", "Pending file")}
                      >
                        {step.file_exists ? step.module_path : tr("archivo pendiente", "pending file")}
                      </span>
                    </span>
                  </button>
                  <StepEnabledSwitch
                    enabled={step.enabled}
                    stepName={step.name}
                    onToggle={() => toggleStep(step.id)}
                  />
                </div>
              </div>
            ))}
          </div>
          <div className="border-t border-line p-3">
            <div className="flex gap-2">
              <input
                className="input-mono"
                value={newStepName}
                onChange={(event) => setNewStepName(event.target.value)}
                placeholder="nuevo_paso"
              />
              <button type="button" className="btn-secondary shrink-0" onClick={addStep}>
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        <div className="overflow-hidden rounded-xl border border-line bg-bg-base/70 shadow-sm">
          {selectedStep ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    <T es={"Paso seleccionado"} en={"Selected step"} />
                  </div>
                  <div className="truncate text-base font-semibold text-ink-primary">
                    {selectedStep.name}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={!selectedStep.file_exists}
                    title={selectedStep.file_exists ? tr("Abrir código del paso", "Open step code") : tr("El archivo aún no existe", "The file does not exist yet")}
                    onClick={() => setWorkspaceMode("code")}
                  >
                    <Code2 className="h-4 w-4" />
                    <T es={"Código"} en={"Code"} />
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setWorkspaceMode("sql")}
                  >
                    <Database className="h-4 w-4" />
                    <T es={"Ver SQL"} en={"View SQL"} />
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => moveStep(selectedStep.id, -1)}
                    disabled={selectedStep.order === 0}
                  >
                    <ArrowUp className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => moveStep(selectedStep.id, 1)}
                    disabled={selectedStep.order === steps.length - 1}
                  >
                    <ArrowDown className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    className={selectedStep.enabled ? "btn-primary" : "btn-secondary"}
                    onClick={() => updateSelectedStep({ enabled: !selectedStep.enabled })}
                  >
                    {selectedStep.enabled ? (
                      <ToggleRight className="h-4 w-4" />
                    ) : (
                      <ToggleLeft className="h-4 w-4" />
                    )}
                    {selectedStep.enabled ? "Ejecuta" : "Omitido"}
                  </button>
                </div>
              </div>

              <div className="max-h-[560px] space-y-5 overflow-y-auto p-4">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <label className="label"><T es={"Nombre del paso"} en={"Step name"} /></label>
                    <input
                      className="input-mono mt-1"
                      value={selectedStep.name}
                      onChange={(event) => updateSelectedStep({ name: event.target.value })}
                    />
                  </div>
                  <div className="rounded-lg border border-line bg-bg-input">
                    <button
                      type="button"
                      aria-expanded={expandedPythonFileStepId === selectedStep.id}
                      aria-controls={`python-file-details-${selectedStep.order}`}
                      className="flex min-h-14 w-full items-center gap-2 px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-inset"
                      onClick={() =>
                        setExpandedPythonFileStepId((current) =>
                          current === selectedStep.id ? null : selectedStep.id,
                        )
                      }
                    >
                      <FileCode2 className="h-4 w-4 shrink-0 text-ink-muted" />
                      <span className="min-w-0 flex-1">
                        <span className="label block"><T es={"Archivo Python"} en={"Python file"} /></span>
                        <span
                          className="block truncate font-mono text-xs text-ink-secondary"
                          title={selectedStep.module_path ?? "No inferido"}
                        >
                          {pathFilename(selectedStep.module_path)}
                        </span>
                      </span>
                      {expandedPythonFileStepId === selectedStep.id ? (
                        <ChevronDown className="h-4 w-4 shrink-0 text-ink-muted" />
                      ) : (
                        <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted" />
                      )}
                    </button>
                    {expandedPythonFileStepId === selectedStep.id ? (
                      <div
                        id={`python-file-details-${selectedStep.order}`}
                        className="border-t border-line px-3 py-2.5"
                      >
                        <div
                          className="whitespace-normal break-words font-mono text-xs leading-5 text-ink-secondary [overflow-wrap:anywhere]"
                          title={selectedStep.module_path ?? "No inferido"}
                        >
                          {selectedStep.module_path ?? "No inferido"}
                        </div>
                        {!selectedStep.file_exists ? (
                          <label className="mt-2 flex items-center gap-2 text-xs text-ink-secondary">
                            <input
                              type="checkbox"
                              checked={selectedStep.create_file}
                              onChange={(event) => updateSelectedStep({ create_file: event.target.checked })}
                            />
                            <T es={"Crear archivo al guardar"} en={"Create file on save"} />
                          </label>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </div>

                <section className="rounded-xl border border-line bg-bg-panel/55">
                  <div className="flex items-center justify-between border-b border-line px-3 py-2.5">
                    <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
                      <SlidersHorizontal className="h-4 w-4 text-brand-400" />
                      <T es={"Parámetros del paso"} en={"Step parameters"} />
                    </div>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => {
                        updateSelectedStep({
                          parameters: [
                            ...selectedStep.parameters,
                            { id: `param_${Date.now()}`, key: "", valueRaw: "" },
                          ],
                        });
                      }}
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="space-y-2 p-3">
                    {selectedStep.parameters.map((parameter) => (
                      <div key={parameter.id} className="grid grid-cols-1 gap-2 md:grid-cols-[220px_1fr_auto]">
                        <input
                          className="input-mono"
                          value={parameter.key}
                          placeholder="nombre_parametro"
                          onChange={(event) =>
                            updateSelectedStep({
                              parameters: selectedStep.parameters.map((item) =>
                                item.id === parameter.id ? { ...item, key: event.target.value } : item,
                              ),
                            })
                          }
                        />
                        <input
                          className="input-mono"
                          value={parameter.valueRaw}
                          placeholder="valor"
                          onChange={(event) =>
                            updateSelectedStep({
                              parameters: selectedStep.parameters.map((item) =>
                                item.id === parameter.id ? { ...item, valueRaw: event.target.value } : item,
                              ),
                            })
                          }
                        />
                        <button
                          type="button"
                          className="btn-ghost text-rose-400"
                          onClick={() =>
                            updateSelectedStep({
                              parameters: selectedStep.parameters.filter((item) => item.id !== parameter.id),
                            })
                          }
                        >
                          <T es={"Quitar"} en={"Remove"} />
                        </button>
                      </div>
                    ))}
                    {selectedStep.parameters.length === 0 && (
                      <div className="py-4 text-center text-sm text-ink-secondary">
                        <T es="Sin parámetros propios." en="No custom parameters." />
                      </div>
                    )}
                  </div>
                </section>

                <section className="rounded-xl border border-line bg-bg-panel/55">
                  <div className="flex items-center justify-between border-b border-line px-3 py-2.5">
                    <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
                      <ListChecks className="h-4 w-4 text-emerald-400" />
                      <T es={"Tareas internas"} en={"Internal tasks"} />
                    </div>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => {
                        updateSelectedStep({
                          tasks: [
                            ...selectedStep.tasks,
                            { id: `task_${Date.now()}`, name: "", kwargsRaw: "[]" },
                          ],
                        });
                      }}
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="space-y-3 p-3">
                    {selectedStep.tasks.map((task, index) => (
                      <div key={task.id} className="rounded-xl border border-line bg-bg-input p-3">
                        <div className="grid grid-cols-1 gap-2 md:grid-cols-[1fr_auto]">
                          <div>
                            <label className="label"><T es={"Tarea #"} en={"Task #"} />{index + 1}</label>
                            <input
                              className="input-mono mt-1"
                              value={task.name}
                              placeholder="ejecutar_modulos"
                              onChange={(event) =>
                                updateSelectedStep({
                                  tasks: selectedStep.tasks.map((item) =>
                                    item.id === task.id ? { ...item, name: event.target.value } : item,
                                  ),
                                })
                              }
                            />
                          </div>
                          <button
                            type="button"
                            className="btn-ghost self-end text-rose-400"
                            onClick={() =>
                              updateSelectedStep({
                                tasks: selectedStep.tasks.filter((item) => item.id !== task.id),
                              })
                            }
                          >
                            <T es={"Quitar"} en={"Remove"} />
                          </button>
                        </div>
                        <label className="label mt-3">Kwargs JSON</label>
                        <textarea
                          className="input-mono mt-1 min-h-[70px]"
                          value={task.kwargsRaw}
                          onChange={(event) =>
                            updateSelectedStep({
                              tasks: selectedStep.tasks.map((item) =>
                                item.id === task.id ? { ...item, kwargsRaw: event.target.value } : item,
                              ),
                            })
                          }
                        />
                      </div>
                    ))}
                    {selectedStep.tasks.length === 0 && (
                      <div className="py-4 text-center text-sm text-ink-secondary">
                        <T es={"Sin tareas internas definidas."} en={"No defined internal tasks."} />
                      </div>
                    )}
                  </div>
                </section>
              </div>
            </>
          ) : (
            <div className="px-4 py-10 text-center text-sm text-ink-secondary">
              <T es={"Crea o selecciona un paso."} en={"Create or select a step."} />
            </div>
          )}
        </div>
      </div>

      <div className="rounded-2xl border border-line bg-bg-base/70 p-4">
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink-primary">
          <FileCode2 className="h-4 w-4 text-sky-400" />
          <T es={"Argumentos detectados en ejecución.py"} en={"Arguments detected in run.py"} />
        </div>
        <div className="flex flex-wrap gap-2">
          {data.arguments.map((argument) => (
            <span
              key={`${argument.dest}-${argument.flags.join("-")}`}
              className="rounded-full border border-line bg-bg-input px-2.5 py-1 font-mono text-[11px] text-ink-secondary"
              title={argument.help ?? undefined}
            >
              {argument.flags.join(" / ")} {argument.type ? `· ${argument.type}` : ""}
            </span>
          ))}
          {data.arguments.length === 0 && (
            <span className="text-sm text-ink-secondary"><T es={"No se detectaron argumentos CLI."} en={"No CLI arguments detected."} /></span>
          )}
        </div>
      </div>

      <div className="rounded-2xl border border-line bg-bg-base/70 p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="text-sm font-semibold text-ink-primary"><T es={"Parámetros globales"} en={"Global parameters"} /></div>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setGlobalParameters((current) => [
                ...current,
                { id: `global_${Date.now()}`, key: "", valueRaw: "" },
              ]);
              setDirty(true);
            }}
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-2">
          {globalParameters.map((parameter) => (
            <div key={parameter.id} className="grid grid-cols-1 gap-2 md:grid-cols-[220px_1fr_auto]">
              <input
                className="input-mono"
                value={parameter.key}
                placeholder="dsn"
                onChange={(event) => {
                  setGlobalParameters((current) =>
                    current.map((item) =>
                      item.id === parameter.id ? { ...item, key: event.target.value } : item,
                    ),
                  );
                  setDirty(true);
                }}
              />
              <input
                className="input-mono"
                value={parameter.valueRaw}
                placeholder="valor"
                onChange={(event) => {
                  setGlobalParameters((current) =>
                    current.map((item) =>
                      item.id === parameter.id ? { ...item, valueRaw: event.target.value } : item,
                    ),
                  );
                  setDirty(true);
                }}
              />
              <button
                type="button"
                className="btn-ghost text-rose-400"
                onClick={() => {
                  setGlobalParameters((current) => current.filter((item) => item.id !== parameter.id));
                  setDirty(true);
                }}
              >
                <T es={"Quitar"} en={"Remove"} />
              </button>
            </div>
          ))}
          {globalParameters.length === 0 && (
            <div className="py-3 text-sm text-ink-secondary"><T es={"Sin parámetros globales."} en={"No global parameters."} /></div>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
          {error}
        </div>
      )}

      <div className="sticky bottom-0 flex items-center justify-between gap-3 border-t border-line bg-bg-panel/95 py-3">
        <div className="text-xs text-ink-secondary">
          {dirty ? "Cambios pendientes en config.json / ejecucion.py" : tr("Sin cambios pendientes", "No pending changes")}
        </div>
        <button
          type="button"
          className="btn-primary"
          disabled={save.isPending || !dirty}
          onClick={() => save.mutate(undefined)}
        >
          <Save className="h-4 w-4" />
          {save.isPending ? "Guardando..." : tr("Guardar orquestador", "Save orchestrator")}
        </button>
      </div>
    </div>
  );
}
