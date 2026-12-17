import { T, useTr } from "../../../lib/i18n";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type SyntheticEvent,
} from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  Code2,
  Copy,
  Database,
  Download,
  FileCode2,
  FileJson2,
  FolderTree,
  GripVertical,
  ListChecks,
  Loader2,
  Maximize2,
  Minimize2,
  Package,
  RotateCcw,
  Save,
  ShieldCheck,
  TerminalSquare,
  Trash2,
} from "lucide-react";

import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { Modal } from "../../../components/Modal";
import { ProjectsApi } from "../../../lib/api";
import type { NodeOrchestratorStepSnapshot } from "../../../lib/nodeOrchestratorPlan";
import type { ProjectOrchestratorStudio } from "../../../lib/types";
import {
  ProjectPythonEditor,
  ProjectRootFileEditor,
  orchestratorErrorMessage,
} from "./ProjectOrchestratorEditors";
import { ProjectStructureExplorer } from "./ProjectStructureExplorer";
import { ProjectSqlExplorer } from "./ProjectSqlExplorer";

export type ProjectOrchestratorWorkspaceMode =
  | "structure"
  | "code"
  | "sql"
  | "config"
  | "execution"
  | "setup";

interface WorkspaceStep {
  name: string;
  order: number;
  enabled: boolean;
  source_enabled: boolean;
  file_exists: boolean;
}

interface ProjectOrchestratorWorkspaceProps {
  projectId: number;
  mode: ProjectOrchestratorWorkspaceMode;
  selectedStepName: string;
  startInSearch?: boolean;
  steps: WorkspaceStep[];
  argsOverride?: string;
  onModeChange: (mode: ProjectOrchestratorWorkspaceMode) => void;
  onStepChange: (stepName: string) => void;
  onStepToggle: (stepName: string) => void;
  onStepReorder: (sourceStepName: string, targetStepName: string) => void;
  planDirty?: boolean;
  planSaving?: boolean;
  planError?: string | null;
  onPlanSave?: () => void;
  onPlanDiscard?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onClose?: () => void;
  nodeScopedPlan?: boolean;
  onNodeExecutionStepsChange?: (steps: NodeOrchestratorStepSnapshot[]) => void;
}

type DirtyArea = "structure" | "code" | "sql" | "config" | "execution" | "setup";
type PendingArea = DirtyArea | "plan";

const EMPTY_DIRTY_AREAS: Record<DirtyArea, boolean> = {
  structure: false,
  code: false,
  sql: false,
  config: false,
  execution: false,
  setup: false,
};

const EMPTY_DISCARD_VERSIONS: Record<DirtyArea, number> = {
  structure: 0,
  code: 0,
  sql: 0,
  config: 0,
  execution: 0,
  setup: 0,
};

const EMPTY_DIRTY_DETAILS: Record<DirtyArea, string | null> = {
  structure: null,
  code: null,
  sql: null,
  config: null,
  execution: null,
  setup: null,
};

const WORKBENCH_TABS: Array<{
  id: ProjectOrchestratorWorkspaceMode;
  label: string;
  icon: typeof FolderTree;
}> = [
  { id: "structure", label: "Estructura", icon: FolderTree },
  { id: "execution", label: "ejecucion.py", icon: FileCode2 },
  { id: "config", label: "config.json", icon: FileJson2 },
  { id: "setup", label: "setup.py", icon: Package },
  { id: "code", label: "Python del paso", icon: Code2 },
  { id: "sql", label: "SQL del paso", icon: Database },
];

function stopPanelEvent(event: SyntheticEvent) {
  event.stopPropagation();
}

export function ProjectOrchestratorWorkspace({
  projectId,
  mode,
  selectedStepName,
  startInSearch = false,
  steps,
  argsOverride,
  onModeChange,
  onStepChange,
  onStepToggle,
  onStepReorder,
  planDirty = false,
  planSaving = false,
  planError = null,
  onPlanSave,
  onPlanDiscard,
  onDirtyChange,
  onClose,
  nodeScopedPlan = false,
  onNodeExecutionStepsChange,
}: ProjectOrchestratorWorkspaceProps) {
  const tr = useTr();
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [structureSearchOpen, setStructureSearchOpen] = useState(startInSearch);
  const [exportConfirmOpen, setExportConfirmOpen] = useState(false);
  const [discardConfirmAreas, setDiscardConfirmAreas] = useState<PendingArea[]>([]);
  const [dirtyMenuOpen, setDirtyMenuOpen] = useState(false);
  const [recoveryGuideOpen, setRecoveryGuideOpen] = useState(false);
  const [recoverySnippetCopied, setRecoverySnippetCopied] = useState(false);
  const dirtyMenuRef = useRef<HTMLDivElement | null>(null);
  const [dirtyAreas, setDirtyAreas] = useState<Record<DirtyArea, boolean>>(() => ({
    ...EMPTY_DIRTY_AREAS,
  }));
  const [dirtyDetails, setDirtyDetails] = useState<Record<DirtyArea, string | null>>(() => ({
    ...EMPTY_DIRTY_DETAILS,
  }));
  const [discardVersions, setDiscardVersions] = useState<Record<DirtyArea, number>>(() => ({
    ...EMPTY_DISCARD_VERSIONS,
  }));

  const analysis = useQuery({
    queryKey: ["project-orchestrator-studio", projectId, argsOverride ?? ""],
    queryFn: () => ProjectsApi.orchestratorStudio(projectId, argsOverride),
  });

  const sortedSteps = useMemo(
    () => [...steps].sort((left, right) => left.order - right.order),
    [steps],
  );
  const planByStep = useMemo(
    () => new Map((analysis.data?.plan.steps ?? []).map((step) => [step.name, step])),
    [analysis.data?.plan.steps],
  );
  const dirtyNames = useMemo(
    () => (Object.entries(dirtyAreas) as Array<[DirtyArea, boolean]>).filter(([, value]) => value).map(([area]) => area),
    [dirtyAreas],
  );
  const pendingAreas = useMemo<PendingArea[]>(
    () => [...(planDirty ? (["plan"] as const) : []), ...dirtyNames],
    [dirtyNames, planDirty],
  );
  const dirtyCount = pendingAreas.length;
  const hasDirty = dirtyCount > 0;
  const exportProject = useMutation({
    mutationFn: () => ProjectsApi.exportOrchestratorProjectZip(projectId),
    onSuccess: ({ blob, filename }) => {
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      setExportConfirmOpen(false);
    },
  });

  const setAreaDirty = useCallback(
    (area: DirtyArea, value: boolean, detail?: string) => {
      setDirtyAreas((current) => (current[area] === value ? current : { ...current, [area]: value }));
      setDirtyDetails((current) => {
        const nextDetail = value ? detail ?? current[area] : null;
        return current[area] === nextDetail ? current : { ...current, [area]: nextDetail };
      });
    },
    [],
  );
  const setStructureDirty = useCallback((value: boolean, detail?: string) => setAreaDirty("structure", value, detail), [setAreaDirty]);
  const setCodeDirty = useCallback((value: boolean, detail?: string) => setAreaDirty("code", value, detail), [setAreaDirty]);
  const setSqlDirty = useCallback((value: boolean, detail?: string) => setAreaDirty("sql", value, detail), [setAreaDirty]);
  const setConfigDirty = useCallback((value: boolean, detail?: string) => setAreaDirty("config", value, detail), [setAreaDirty]);
  const setExecutionDirty = useCallback((value: boolean, detail?: string) => setAreaDirty("execution", value, detail), [setAreaDirty]);
  const setSetupDirty = useCallback((value: boolean, detail?: string) => setAreaDirty("setup", value, detail), [setAreaDirty]);

  useEffect(() => {
    const protectClose = (event: BeforeUnloadEvent) => {
      if (!hasDirty) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", protectClose);
    return () => window.removeEventListener("beforeunload", protectClose);
  }, [hasDirty]);

  useEffect(() => {
    if (!dirtyMenuOpen) return;
    const closeMenu = (event: PointerEvent) => {
      if (!dirtyMenuRef.current?.contains(event.target as Node)) setDirtyMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDirtyMenuOpen(false);
    };
    document.addEventListener("pointerdown", closeMenu);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeMenu);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [dirtyMenuOpen]);

  useEffect(() => {
    onDirtyChange?.(hasDirty);
  }, [hasDirty, onDirtyChange]);

  useEffect(
    () => () => {
      onDirtyChange?.(false);
    },
    [onDirtyChange],
  );

  useEffect(() => {
    const escapeFullscreen = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !isFullscreen) return;
      event.preventDefault();
      setIsFullscreen(false);
    };
    window.addEventListener("keydown", escapeFullscreen);
    return () => window.removeEventListener("keydown", escapeFullscreen);
  }, [isFullscreen]);

  const pendingAreaLabel = (area: PendingArea) => {
    if (area === "plan") return "Plan de ejecución";
    if (dirtyDetails[area]) return dirtyDetails[area]!;
    if (area === "structure") return "Estructura · archivo abierto";
    if (area === "code") return `Python del paso · ${selectedStepName}`;
    if (area === "sql") return `SQL del paso · ${selectedStepName}`;
    if (area === "config") return "config.json";
    if (area === "execution") {
      return nodeScopedPlan ? "ejecucion.py · vista del nodo" : "ejecucion.py";
    }
    return "setup.py";
  };

  const confirmDiscard = (areas: PendingArea[] = pendingAreas) => {
    if (!areas.length) return true;
    return window.confirm(
      `Se descartarán los cambios sin guardar en:\n\n${areas.map((area) => `• ${pendingAreaLabel(area)}`).join("\n")}\n\n¿Deseas continuar?`,
    );
  };

  const discardEditorAreas = (areas: DirtyArea[]) => {
    if (!areas.length) return;
    setDirtyAreas((current) => {
      const next = { ...current };
      areas.forEach((area) => { next[area] = false; });
      return next;
    });
    setDirtyDetails((current) => {
      const next = { ...current };
      areas.forEach((area) => { next[area] = null; });
      return next;
    });
    setDiscardVersions((current) => {
      const next = { ...current };
      areas.forEach((area) => { next[area] += 1; });
      return next;
    });
  };

  const goToPendingArea = (area: PendingArea) => {
    setDirtyMenuOpen(false);
    if (area === "plan") {
      setStructureSearchOpen(false);
      window.requestAnimationFrame(() => {
        const plan = document.getElementById("orchestrator-execution-plan");
        plan?.focus();
        plan?.scrollIntoView({ block: "nearest" });
      });
      return;
    }
    onModeChange(area);
  };

  const discardPendingArea = (area: PendingArea) => {
    setDiscardConfirmAreas([area]);
    setDirtyMenuOpen(false);
  };

  const discardAll = () => {
    setDiscardConfirmAreas(pendingAreas);
    setDirtyMenuOpen(false);
  };

  const confirmPendingDiscard = () => {
    const editorAreas = discardConfirmAreas.filter(
      (area): area is DirtyArea => area !== "plan",
    );
    discardEditorAreas(editorAreas);
    if (discardConfirmAreas.includes("plan")) onPlanDiscard?.();
    setDiscardConfirmAreas([]);
  };

  const close = () => {
    if (onClose && confirmDiscard()) onClose();
  };

  const changeStep = (stepName: string) => {
    if (stepName === selectedStepName) return true;
    const stepSensitiveAreas = (["structure", "code", "sql"] as DirtyArea[]).filter((area) => dirtyAreas[area]);
    if (!confirmDiscard(stepSensitiveAreas)) return false;
    discardEditorAreas(stepSensitiveAreas);
    onStepChange(stepName);
    return true;
  };

  const openPython = (stepName: string) => {
    if (stepName !== selectedStepName && !changeStep(stepName)) return;
    onModeChange("code");
  };

  const containerClass = isFullscreen
    ? "fixed inset-0 z-[160] h-screen w-screen rounded-none border-0"
    : "h-[min(80vh,860px)] min-h-[640px] rounded-lg border border-line";

  return (
    <>
      <div
      className={`${containerClass} flex min-w-0 flex-col overflow-hidden bg-bg-panel shadow-2xl`}
      onPointerDown={stopPanelEvent}
      onMouseDown={stopPanelEvent}
      onClick={stopPanelEvent}
      onDoubleClick={stopPanelEvent}
      data-testid="orchestrator-workbench"
    >
      <header className="flex min-h-16 flex-wrap items-center justify-between gap-3 border-b border-line bg-bg-base/90 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-3">
          {onClose ? (
            <button type="button" className="btn-secondary shrink-0" onClick={close} title={tr("Volver al inspector del nodo", "Return to the node inspector")}>
              <ArrowLeft className="h-4 w-4" />
            </button>
          ) : null}
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-brand-500/35 bg-brand-500/10 text-brand-400">
                <TerminalSquare className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <h3 className="truncate text-sm font-semibold text-ink-primary"><T es={"Workbench del orquestador"} en={"Orchestrator Workbench"} /></h3>
                <p className="truncate text-[10px] text-ink-muted">
                  {analysis.data?.project_name ?? tr("Proyecto Python", "Python project")}{selectedStepName && ` · ${selectedStepName}`}
                  {nodeScopedPlan ? tr(" · plan independiente del nodo", "· node independent plan") : ""}
                </p>
              </div>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {onPlanSave ? (
            <button
              type="button"
              className="btn-secondary"
              onClick={onPlanSave}
              disabled={!planDirty || planSaving}
              title={planDirty ? tr("Guardar plan de ejecución", "Save execution plan") : tr("Plan de ejecución guardado", "Saved execution plan")}
            >
              {planSaving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              {planSaving ? "Guardando..." : tr("Guardar plan", "Save plan")}
            </button>
          ) : null}
          {hasDirty ? (
            <div className="relative" ref={dirtyMenuRef}>
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-xs text-amber-300 transition-colors hover:bg-amber-500/15"
                aria-expanded={dirtyMenuOpen}
                aria-haspopup="menu"
                onClick={() => setDirtyMenuOpen((current) => !current)}
                title={tr("Ver y administrar cambios sin guardar", "View and manage changes without saving")}
              >
                <span className="h-2 w-2 rounded-full bg-amber-400" />
                {dirtyCount} <T es={"sin guardar"} en={"unsaved"} />
                <ChevronDown className={`h-3.5 w-3.5 transition-transform ${dirtyMenuOpen ? "rotate-180" : ""}`} />
              </button>
              {dirtyMenuOpen ? (
                <div
                  role="menu"
                  className="absolute right-0 top-[calc(100%+8px)] z-[230] w-[min(360px,calc(100vw-32px))] overflow-hidden rounded-lg border border-line bg-bg-panel shadow-2xl"
                >
                  <div className="border-b border-line px-3 py-2.5">
                    <div className="text-xs font-semibold text-ink-primary"><T es={"Cambios sin guardar"} en={"Unsaved changes"} /></div>
                    <div className="mt-0.5 text-[10px] text-ink-muted"><T es={"Abre el borrador o descártalo sin afectar lo ya guardado."} en={"Open the draft or discard it without affecting what has already been saved."} /></div>
                  </div>
                  <div className="max-h-72 overflow-y-auto p-1.5">
                    {pendingAreas.map((area) => {
                      const tab = area === "plan"
                        ? { icon: ListChecks }
                        : WORKBENCH_TABS.find((item) => item.id === area);
                      const Icon = tab?.icon ?? FileCode2;
                      return (
                        <div key={area} className="flex items-center gap-1 rounded-md hover:bg-bg-hover">
                          <button
                            type="button"
                            role="menuitem"
                            className="flex min-w-0 flex-1 items-center gap-2 px-2 py-2 text-left"
                            onClick={() => goToPendingArea(area)}
                          >
                            <Icon className="h-4 w-4 shrink-0 text-amber-400" />
                            <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink-primary" title={pendingAreaLabel(area)}>
                              {pendingAreaLabel(area)}
                            </span>
                            <span className="text-[10px] text-brand-400"><T es={"Abrir"} en={"Open"} /></span>
                          </button>
                          <button
                            type="button"
                            className="mr-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-rose-500/10 hover:text-rose-400 disabled:cursor-not-allowed disabled:opacity-40"
                            onClick={() => discardPendingArea(area)}
                            disabled={area === "plan" && (planSaving || !onPlanDiscard)}
                            aria-label={tr(`Descartar cambios de ${pendingAreaLabel(area)}`, `Discard changes from ${pendingAreaLabel(area)}`)}
                            title={tr("Descartar este borrador", "Discard this draft")}
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                  {pendingAreas.length > 1 ? (
                    <div className="border-t border-line p-2">
                      <button
                        type="button"
                        className="flex w-full items-center justify-center gap-2 rounded-md px-3 py-2 text-xs font-semibold text-rose-400 transition-colors hover:bg-rose-500/10 disabled:cursor-not-allowed disabled:opacity-40"
                        onClick={discardAll}
                        disabled={planDirty && (planSaving || !onPlanDiscard)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <T es={"Descartar todo"} en={"Discard all"} />
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/25 bg-emerald-500/10 px-2 py-1 text-xs text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5" /><T es={"Sin cambios"} en={"No changes"} />
            </span>
          )}
          {!nodeScopedPlan ? (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setRecoverySnippetCopied(false);
                setRecoveryGuideOpen(true);
              }}
              title={tr("Revisar adopción de recuperación dentro del proyecto", "Review recovery adoption within the project")}
            >
              <ShieldCheck className="h-4 w-4" />
              <T es={"Recuperación interna"} en={"Internal recovery"} />
            </button>
          ) : null}
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              exportProject.reset();
              setExportConfirmOpen(true);
            }}
            title={tr("Exportar el proyecto completo como ZIP", "Export the entire project as ZIP")}
          >
            <Download className="h-4 w-4" />
            <T es={"Exportar ZIP"} en={"Export ZIP"} />
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setIsFullscreen((current) => !current)}
            title={isFullscreen ? "Salir de pantalla completa" : tr("Abrir en pantalla completa", "Open in full screen")}
            aria-label={isFullscreen ? "Salir de pantalla completa" : tr("Abrir en pantalla completa", "Open in full screen")}
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
        </div>
      </header>

      {planError ? (
        <div
          role="alert"
          className="border-b border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-400"
        >
          {planError}
        </div>
      ) : null}

      {analysis.isLoading ? (
        <div className="flex min-h-0 flex-1 items-center justify-center gap-2 text-sm text-ink-secondary">
          <Loader2 className="h-5 w-5 animate-spin text-brand-400" />
          <T es={"Construyendo mapa ejecutable..."} en={"Building executable map..."} />
        </div>
      ) : analysis.isError || !analysis.data ? (
        <div className="m-4 rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-400">
          <T es={"No se pudo cargar la arquitectura del orquestador."} en={"The orchestrator architecture could not be loaded."} />
        </div>
      ) : (
        <WorkbenchContent
          projectId={projectId}
          mode={mode}
          analysis={analysis.data}
          selectedStepName={selectedStepName}
          structureSearchOpen={structureSearchOpen}
          onStructureSearchChange={setStructureSearchOpen}
          sortedSteps={sortedSteps}
          planByStep={planByStep}
          isFullscreen={isFullscreen}
          dirtyAreas={dirtyAreas}
          discardVersions={discardVersions}
          onModeChange={onModeChange}
          onStepChange={changeStep}
          onStepToggle={onStepToggle}
          onStepReorder={onStepReorder}
          planSaving={planSaving}
          planDirty={planDirty}
          nodeScopedPlan={nodeScopedPlan}
          onNodeExecutionStepsChange={onNodeExecutionStepsChange}
          onOpenPython={openPython}
          onStructureDirty={setStructureDirty}
          onCodeDirty={setCodeDirty}
          onSqlDirty={setSqlDirty}
          onConfigDirty={setConfigDirty}
          onExecutionDirty={setExecutionDirty}
          onSetupDirty={setSetupDirty}
        />
      )}
      </div>
      <ConfirmDialog
        open={discardConfirmAreas.length > 0}
        title={discardConfirmAreas.length > 1 ? tr("Descartar cambios sin guardar", "Discard changes without saving") : tr("Descartar borrador", "Discard draft")}
        description={tr(`Se restaurará la última versión guardada de ${discardConfirmAreas.map(pendingAreaLabel).join(", ")}. Esta acción no se puede deshacer.`, `The last saved version of ${discardConfirmAreas.map(pendingAreaLabel).join(", ")} will be restored. This action cannot be undone.`)}
        confirmLabel={discardConfirmAreas.length > 1 ? tr("Descartar todo", "Discard all") : tr("Descartar borrador", "Discard draft")}
        tone="danger"
        zIndexClassName="z-[240]"
        onCancel={() => setDiscardConfirmAreas([])}
        onConfirm={confirmPendingDiscard}
      />
      <ConfirmDialog
        open={exportConfirmOpen}
        title={tr("Exportar proyecto completo", "Export complete project")}
        description={tr(`${hasDirty ? tr("Hay cambios sin guardar: el ZIP incluirá únicamente la última versión guardada.\n\n", "There are unsaved changes: the ZIP will include only the last saved version.") : ""}Se descargará una copia portable del proyecto. Dagflow excluye ambientes virtuales, cachés, sample data, archivos temporales y archivos sensibles como .env.${exportProject.isError ? tr(`\n\n${orchestratorErrorMessage(exportProject.error, tr("No se pudo exportar el proyecto.", "The project could not be exported."))}`, `${orchestratorErrorMessage(exportProject.error, tr("No se pudo exportar el proyecto.", "The project could not be exported."))}`) : ""}`, `${hasDirty ? tr("Hay cambios sin guardar: el ZIP incluirá únicamente la última versión guardada.\n\n", "There are unsaved changes: the ZIP will include only the last saved version.") : ""}A portable copy of the project will be downloaded. Dagflow excludes virtual environments, caches, sample data, temporary files and sensitive files like .env.${exportProject.isError ? tr(`\n\n${orchestratorErrorMessage(exportProject.error, tr("No se pudo exportar el proyecto.", "The project could not be exported."))}`, `${orchestratorErrorMessage(exportProject.error, tr("No se pudo exportar el proyecto.", "The project could not be exported."))}`) : ""}`)}
        confirmLabel={exportProject.isPending ? "Preparando ZIP..." : tr("Exportar ZIP", "Export ZIP")}
        tone="primary"
        loading={exportProject.isPending}
        zIndexClassName="z-[220]"
        onCancel={() => {
          if (exportProject.isPending) return;
          exportProject.reset();
          setExportConfirmOpen(false);
        }}
        onConfirm={() => exportProject.mutate()}
      />
      <Modal
        open={recoveryGuideOpen}
        onClose={() => setRecoveryGuideOpen(false)}
        title={tr("Preparar recuperación interna", "Prepare internal recovery")}
        widthClassName="max-w-3xl"
        zIndexClassName="z-[250]"
        footer={(
          <>
            <button type="button" className="btn-secondary" onClick={() => setRecoveryGuideOpen(false)}>
              <T es={"Cerrar"} en={"Close"} />
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={!analysis.data?.recovery_readiness?.starter_snippet}
              onClick={async () => {
                const snippet = analysis.data?.recovery_readiness?.starter_snippet;
                if (!snippet) return;
                await navigator.clipboard.writeText(snippet);
                setRecoverySnippetCopied(true);
              }}
            >
              <Copy className="h-4 w-4" />
              {recoverySnippetCopied ? "Plantilla copiada" : "Copiar plantilla"}
            </button>
          </>
        )}
      >
        {analysis.data?.recovery_readiness ? (
          <div className="space-y-4">
            <div className={`rounded-lg border px-4 py-3 ${
              analysis.data.recovery_readiness.status === "catalogued"
                ? "border-emerald-500/35 bg-emerald-500/10"
                : analysis.data.recovery_readiness.status === "partial"
                  ? "border-amber-500/35 bg-amber-500/10"
                  : "border-sky-500/35 bg-sky-500/10"
            }`}>
              <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
                <ShieldCheck className="h-4 w-4 text-brand-400" />
                {analysis.data.recovery_readiness.status === "catalogued"
                  ? tr("Catálogo detectado", "Catalog detected")
                  : analysis.data.recovery_readiness.status === "partial"
                    ? tr("Adopción parcial", "Partial adoption")
                    : "Listo para instrumentar"}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                {analysis.data.recovery_readiness.message}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              {[
                ["Checkpoints", analysis.data.recovery_readiness.checkpoint_count],
                ["SQL detectados", analysis.data.recovery_readiness.sql_total],
                ["Lecturas", analysis.data.recovery_readiness.read_sql],
                ["Con efecto", analysis.data.recovery_readiness.effectful_sql],
                [tr("Revisión manual", "Manual review"), analysis.data.recovery_readiness.manual_review_count],
              ].map(([label, value]) => (
                <div key={String(label)} className="rounded-md border border-line bg-bg-base/60 px-3 py-2">
                  <div className="text-[10px] uppercase tracking-wide text-ink-muted">{label}</div>
                  <div className="mt-1 text-lg font-semibold text-ink-primary">{value}</div>
                </div>
              ))}
            </div>
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs leading-relaxed text-ink-secondary">
              <T es={"Dagflow nunca clasificará automáticamente una escritura desconocida como segura. Cada efecto debe tener una clave de idempotencia estable y una huella del contenido ejecutado."} en={"Dagflow will never automatically classify an unknown write as safe. Each effect must have a stable idempotence key and a fingerprint of the executed content."} />
            </div>
            <div>
              <div className="mb-2 text-xs font-semibold text-ink-primary"><T es={"Plantilla de adopción incremental"} en={"Incremental adoption template"} /></div>
              <pre className="max-h-[320px] overflow-auto rounded-lg border border-line bg-slate-950 p-3 text-[11px] leading-5 text-slate-200">
                <code>{analysis.data.recovery_readiness.starter_snippet}</code>
              </pre>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-sm text-ink-secondary">
            <Loader2 className="h-4 w-4 animate-spin" /> <T es={"Analizando el proyecto…"} en={"Analyzing the project…"} />
          </div>
        )}
      </Modal>
    </>
  );
}

function WorkbenchContent({
  projectId,
  mode,
  analysis,
  selectedStepName,
  structureSearchOpen,
  onStructureSearchChange,
  sortedSteps,
  planByStep,
  isFullscreen,
  dirtyAreas,
  discardVersions,
  onModeChange,
  onStepChange,
  onStepToggle,
  onStepReorder,
  planSaving,
  planDirty,
  nodeScopedPlan,
  onNodeExecutionStepsChange,
  onOpenPython,
  onStructureDirty,
  onCodeDirty,
  onSqlDirty,
  onConfigDirty,
  onExecutionDirty,
  onSetupDirty,
}: {
  projectId: number;
  mode: ProjectOrchestratorWorkspaceMode;
  analysis: ProjectOrchestratorStudio;
  selectedStepName: string;
  structureSearchOpen: boolean;
  onStructureSearchChange: (open: boolean) => void;
  sortedSteps: WorkspaceStep[];
  planByStep: Map<string, ProjectOrchestratorStudio["plan"]["steps"][number]>;
  isFullscreen: boolean;
  dirtyAreas: Record<DirtyArea, boolean>;
  discardVersions: Record<DirtyArea, number>;
  onModeChange: (mode: ProjectOrchestratorWorkspaceMode) => void;
  onStepChange: (stepName: string) => void;
  onStepToggle: (stepName: string) => void;
  onStepReorder: (sourceStepName: string, targetStepName: string) => void;
  planSaving: boolean;
  planDirty: boolean;
  nodeScopedPlan: boolean;
  onNodeExecutionStepsChange?: (steps: NodeOrchestratorStepSnapshot[]) => void;
  onOpenPython: (stepName: string) => void;
  onStructureDirty: (dirty: boolean, detail?: string) => void;
  onCodeDirty: (dirty: boolean, detail?: string) => void;
  onSqlDirty: (dirty: boolean, detail?: string) => void;
  onConfigDirty: (dirty: boolean, detail?: string) => void;
  onExecutionDirty: (dirty: boolean, detail?: string) => void;
  onSetupDirty: (dirty: boolean, detail?: string) => void;
}) {
  const tr = useTr();
  const [draggingStepName, setDraggingStepName] = useState<string | null>(null);
  const [dropTargetStepName, setDropTargetStepName] = useState<string | null>(null);
  const searchView = mode === "structure" && structureSearchOpen;

  return (
    <>
      <div className={`grid min-h-0 flex-1 ${searchView ? "grid-cols-1" : "grid-cols-[240px_minmax(0,1fr)]"}`}>
        <aside
          id="orchestrator-execution-plan"
          tabIndex={-1}
          className={`${searchView ? "hidden" : "flex"} min-h-0 flex-col border-r border-line bg-bg-base/55 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-400`}
        >
          <div className="border-b border-line px-3 py-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                <ListChecks className="h-4 w-4 text-brand-400" /><T es={"Plan de ejecución"} en={"Execution plan"} />
              </span>
              <span className="text-[10px] text-ink-muted">{sortedSteps.length} <T es={"pasos"} en={"steps"} /></span>
            </div>
            <p className="mt-1 text-[10px] leading-4 text-ink-secondary">
              {nodeScopedPlan
                ? tr("Configuración exclusiva de este nodo. El proyecto solo aporta la plantilla inicial.", "Exclusive configuration of this node. The project only provides the initial template.")
                : tr("Reflejo en tiempo real de ejecucion.py. Los cambios aquí actualizan ese archivo.", "Real-time mirroring of execution.py. Changes here update that file.")}
            </p>
          </div>
          <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2.5">
            {sortedSteps.map((step, index) => {
              const plan = planByStep.get(step.name);
              const selected = step.name === selectedStepName;
              return (
                <div
                  key={step.name}
                  data-testid={`execution-plan-step-${step.name}`}
                  className={`group grid grid-cols-[16px_32px_minmax(0,1fr)_auto] items-center gap-2 rounded-md border px-2 py-2 transition-all ${draggingStepName === step.name ? "opacity-55" : ""} ${dropTargetStepName === step.name && draggingStepName !== step.name ? "border-brand-400 bg-brand-500/15 ring-1 ring-brand-400/50" : selected ? "border-brand-500/55 bg-brand-500/10" : "border-line bg-bg-input hover:bg-bg-hover"}`}
                  onDragOver={(event) => {
                    if (planSaving) return;
                    event.preventDefault();
                    event.stopPropagation();
                    event.dataTransfer.dropEffect = "move";
                    if (draggingStepName !== step.name) setDropTargetStepName(step.name);
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    const sourceStepName =
                      event.dataTransfer.getData("application/x-dagflow-step") ||
                      event.dataTransfer.getData("text/plain") ||
                      draggingStepName;
                    if (sourceStepName && sourceStepName !== step.name && !planSaving) {
                      onStepReorder(sourceStepName, step.name);
                    }
                    setDraggingStepName(null);
                    setDropTargetStepName(null);
                  }}
                >
                  <span
                    role="button"
                    tabIndex={planSaving ? -1 : 0}
                    draggable={!planSaving}
                    aria-label={`Reordenar paso ${step.name}`}
                    title={tr("Arrastrar para cambiar el orden. También puedes usar ↑ y ↓.", "Drag to reorder. You can also use ↑ and ↓.")}
                    className={`flex cursor-grab text-ink-muted transition-colors group-hover:text-ink-secondary ${planSaving ? "cursor-wait opacity-50" : "active:cursor-grabbing"}`}
                    onPointerDown={(event) => event.stopPropagation()}
                    onPointerUp={(event) => event.stopPropagation()}
                    onMouseDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                    }}
                    onDoubleClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                    }}
                    onKeyDown={(event) => {
                      if (planSaving || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
                      const targetIndex = event.key === "ArrowUp" ? index - 1 : index + 1;
                      const targetStep = sortedSteps[targetIndex];
                      if (!targetStep) return;
                      event.preventDefault();
                      event.stopPropagation();
                      onStepReorder(step.name, targetStep.name);
                    }}
                    onDragStart={(event) => {
                      event.stopPropagation();
                      setDraggingStepName(step.name);
                      event.dataTransfer.setData("application/x-dagflow-step", step.name);
                      event.dataTransfer.setData("text/plain", step.name);
                      event.dataTransfer.effectAllowed = "move";
                    }}
                    onDragEnd={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      setDraggingStepName(null);
                      setDropTargetStepName(null);
                    }}
                  >
                    <GripVertical className="h-4 w-4" />
                  </span>
                  <button
                    type="button"
                    className="flex h-7 w-7 items-center justify-center rounded-md border border-brand-500/30 bg-brand-500/10 font-mono text-xs font-bold text-brand-400"
                    onClick={() => onStepChange(step.name)}
                    title={tr(`Abrir ${step.name}`, `Open ${step.name}`)}
                  >
                    {index + 1}
                  </button>
                  <button
                    type="button"
                    className="min-w-0 text-left"
                    aria-label={tr(`Abrir paso ${step.name}`, `Open passage ${step.name}`)}
                    onClick={() => onStepChange(step.name)}
                  >
                    <span className="block truncate text-xs font-semibold text-ink-primary">{step.name}</span>
                    <span className="mt-0.5 flex items-center gap-2 text-[9px] text-ink-muted">
                      {step.enabled ? "Ejecuta" : "Omitido"}
                      {!step.source_enabled ? tr(" · omitido en la plantilla", "omitted from template") : ""}
                      {plan?.sql_count ? `· ${plan.sql_count} SQL` : ""}
                      {!step.file_exists ? tr("· sin archivo", "· no file") : ""}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={step.enabled}
                    aria-label={tr(`${step.enabled ? "Omitir" : tr("Ejecutar", "Execute")} paso ${step.name}`, `${step.enabled ? "Omitir" : tr("Ejecutar", "Execute")} step ${step.name}`)}
                    title={nodeScopedPlan ? tr("Actualizar solo este nodo", "Update only this node") : tr("Actualizar ejecucion.py", "Update execution.py")}
                    className={`relative h-5 w-9 rounded-full border transition-colors ${step.enabled ? "border-emerald-500/45 bg-emerald-500/20" : "border-line-strong bg-bg-hover"}`}
                    onClick={() => onStepToggle(step.name)}
                  >
                    <span className={`absolute left-0.5 top-0.5 h-3.5 w-3.5 rounded-full transition-transform ${step.enabled ? "translate-x-4 bg-emerald-400" : "bg-ink-muted"}`} />
                  </button>
                </div>
              );
            })}
          </div>
          <div className="border-t border-line p-3 text-[10px] text-ink-muted">
            <div className="truncate font-mono" title={analysis.root_label}>{analysis.root_label}</div>
            <div className="mt-1">
              {nodeScopedPlan ? tr("Impacto del plan: solo este nodo", "Plan Impact: This node only") : tr(`Impacto: ${analysis.impact_count} nodo(s)`, `Impact: ${analysis.impact_count} node(s)`)}
            </div>
          </div>
        </aside>

        <main className="flex min-h-0 min-w-0 flex-col bg-bg-panel">
          <nav className="flex min-h-12 items-end gap-1 overflow-x-auto border-b border-line bg-bg-base/45 px-3 pt-2" aria-label={tr("Archivos del orquestador", "Orchestrator files")}>
            {WORKBENCH_TABS.map((tab) => {
              const Icon = tab.icon;
              const dirty = dirtyAreas[tab.id as DirtyArea];
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={mode === tab.id}
                  disabled={!selectedStepName && (tab.id === "code" || tab.id === "sql")}
                  className={`relative flex h-10 shrink-0 items-center gap-2 border-b-2 px-3 text-xs font-semibold transition-colors ${mode === tab.id ? "border-brand-500 bg-brand-500/10 text-brand-300" : "border-transparent text-ink-secondary hover:bg-bg-hover hover:text-ink-primary"}`}
                  onClick={() => onModeChange(tab.id)}
                >
                  <Icon className="h-4 w-4" />
                  {tab.label}
                  {dirty ? (
                    <span
                      aria-hidden="true"
                      className="h-2 w-2 rounded-full bg-amber-400"
                      title={tr("Cambios sin guardar", "Unsaved changes")}
                    />
                  ) : null}
                </button>
              );
            })}
          </nav>

          <div className="min-h-0 flex-1 overflow-hidden p-3">
            <div className={mode === "structure" ? "h-full" : "hidden"}>
              <ProjectStructureExplorer
                key={`structure-${discardVersions.structure}`}
                projectId={projectId}
                selectedStepName={selectedStepName}
                impactCount={analysis.impact_count}
                active={mode === "structure"}
                searchOpen={structureSearchOpen}
                onSearchOpenChange={onStructureSearchChange}
                hasDrafts={planDirty || planSaving || Object.values(dirtyAreas).some(Boolean)}
                onDirtyChange={onStructureDirty}
                nodeExecutionSteps={nodeScopedPlan ? sortedSteps : undefined}
                onNodeExecutionStepsChange={onNodeExecutionStepsChange}
              />
            </div>
            <div className={mode === "code" ? "h-full" : "hidden"}>
              <ProjectPythonEditor key={`code-${discardVersions.code}`} projectId={projectId} stepName={selectedStepName} impactCount={analysis.impact_count} active={mode === "code"} onDirtyChange={onCodeDirty} />
            </div>
            <div className={mode === "sql" ? "h-full" : "hidden"}>
              <ProjectSqlExplorer key={`sql-${discardVersions.sql}`} projectId={projectId} analysis={analysis} selectedStepName={selectedStepName} active={mode === "sql"} impactCount={analysis.impact_count} onStepChange={onStepChange} onOpenPython={onOpenPython} onDirtyChange={onSqlDirty} />
            </div>
            <div className={mode === "config" ? "h-full" : "hidden"}>
              <ProjectRootFileEditor key={`config-${discardVersions.config}`} projectId={projectId} fileKey="config" impactCount={analysis.impact_count} active={mode === "config"} onDirtyChange={onConfigDirty} />
            </div>
            <div className={mode === "execution" ? "h-full" : "hidden"}>
              <ProjectRootFileEditor
                key={`execution-${discardVersions.execution}`}
                projectId={projectId}
                fileKey="execution"
                impactCount={analysis.impact_count}
                active={mode === "execution"}
                onDirtyChange={onExecutionDirty}
                nodeExecutionSteps={nodeScopedPlan ? sortedSteps : undefined}
                onNodeExecutionStepsChange={onNodeExecutionStepsChange}
              />
            </div>
            <div className={mode === "setup" ? "h-full" : "hidden"}>
              <ProjectRootFileEditor key={`setup-${discardVersions.setup}`} projectId={projectId} fileKey="setup" impactCount={analysis.impact_count} active={mode === "setup"} onDirtyChange={onSetupDirty} />
            </div>
          </div>
        </main>
      </div>

      <footer className="flex min-h-9 flex-wrap items-center justify-between gap-2 border-t border-line bg-bg-base/90 px-4 py-1.5 text-[10px] text-ink-muted">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5"><Save className="h-3.5 w-3.5" /><T es={"Ctrl/Cmd + S guarda la pestaña activa"} en={"Ctrl/Cmd + S saves the active tab"} /></span>
          <span>{analysis.sql_fragments.length} <T es={"SQL detectados"} en={"SQL detected"} /></span>
          <span>{analysis.usages.length} <T es={"uso(s)"} en={"use(s)"} /></span>
        </div>
        <span>{isFullscreen ? "Pantalla completa · Esc para salir" : "Vista integrada"}</span>
      </footer>
    </>
  );
}
