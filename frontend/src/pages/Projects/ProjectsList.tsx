import { ResourceImpactPreview } from "../../components/ResourceImpactPreview";
import { useListDetail } from "../../hooks/useListDetail";
import { DraftModal } from "../../components/DraftModal";
import { ListLoadError } from "../../components/ListLoadError";
import { useListPreference, useListScroll, useListSelection } from "../../hooks/useListContext";
import { useRememberOpened } from "../../hooks/useWorkspacePreferences";
import { T, useTr } from "../../lib/i18n";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  AlertTriangle,
  Boxes,
  Cloud,
  CloudDownload,
  Code2,
  CheckCircle2,
  FileCode2,
  FolderOpen,
  ListTree,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  XCircle,
} from "lucide-react";

import { ProjectsApi } from "../../lib/api";
import { PageHeader } from "../../components/PageHeader";
import { EmptyState } from "../../components/EmptyState";
import { PageLoading } from "../../components/PageLoading";
import { Modal } from "../../components/Modal";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ViewModeToggle, type ViewMode } from "../../components/ViewModeToggle";
import { ProjectForm } from "./ProjectForm";
import { formatDate } from "../../lib/format";
import { isTunneledAccess } from "../../lib/networkProfile";
import { normalizeWorkspaceSearch } from "../../lib/workspaceNavigation";
import type { Project, ProjectSourceStatus } from "../../lib/types";

const loadProjectOrchestratorPanel = () =>
  import("./ProjectOrchestratorPanel").then((module) => ({
    default: module.ProjectOrchestratorPanel,
  }));
const ProjectOrchestratorPanel = lazy(loadProjectOrchestratorPanel);

function preloadProjectOrchestratorPanel() {
  void loadProjectOrchestratorPanel().catch(() => undefined);
}

function sourceMeta(project: Project) {
  const isAzure = project.source === "azure_devops";
  return isAzure
    ? {
        label: "Azure DevOps",
        icon: Cloud,
        accent: "#38bdf8",
        soft: "border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-500/25 dark:bg-sky-500/10 dark:text-sky-300",
      }
    : {
        label: "Local",
        icon: FolderOpen,
        accent: "#f59e0b",
        soft: "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-300",
      };
}

function queryErrorDetail(error: unknown): string | null {
  const anyError = error as any;
  const detail = anyError?.response?.data?.detail;
  if (typeof detail === "string") return detail;
  return anyError?.message ?? null;
}

export function ProjectsList() {
  const tr = useTr();
  const qc = useQueryClient();
  const tunneledAccess = isTunneledAccess();
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: ProjectsApi.list,
    staleTime: tunneledAccess ? 5 * 60_000 : 30_000,
  });

  const { item: editing, open: openDetail, close: closeDetail } = useListDetail(
    "project", projects.data, projects.isSuccess && !projects.isFetching,
  );
  const [creating, setCreating] = useState(false);
  const closeForm = () => {
    setCreating(false);
    closeDetail();
  };
  const [orchestratorProject, setOrchestratorProject] = useState<Project | null>(null);
  const [orchestratorHasChanges, setOrchestratorHasChanges] = useState(false);
  useRememberOpened("project", (orchestratorProject ?? editing)?.id);
  const [viewMode, setViewMode] = useListPreference<ViewMode>("projects.view", "cards");
  const [projectSearch, setProjectSearch] = useListPreference("projects.search", "");
  const [sourceMessages, setSourceMessages] = useState<Record<number, { type: "success" | "error"; text: string }>>({});
  const [refreshTarget, setRefreshTarget] = useState<Project | null>(null);
  const [deletingProject, setDeletingProject] = useState<Project | null>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [selectedProjectIds, setSelectedProjectIds] = useListSelection("projects.selection");
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const stableProjectListRef = useRef<Project[]>([]);
  const queriedProjects = projects.data;
  const projectList =
    projects.isFetching && (queriedProjects?.length ?? 0) === 0 && stableProjectListRef.current.length > 0
      ? stableProjectListRef.current
      : queriedProjects ?? stableProjectListRef.current;

  useEffect(() => {
    if (!queriedProjects) return;
    if (queriedProjects.length > 0 || !projects.isFetching || stableProjectListRef.current.length === 0) {
      stableProjectListRef.current = queriedProjects;
    }
  }, [queriedProjects, projects.isFetching]);

  const overview = useQuery({
    queryKey: ["projects", "overview"],
    queryFn: ProjectsApi.overview,
    enabled: !tunneledAccess,
    staleTime: 30_000,
    retry: 1,
  });
  const term = normalizeWorkspaceSearch(projectSearch);
  const visibleProjects = term ? projectList.filter((project) =>
    [project.name, project.description, project.local_path, project.repo_url, project.entry_point]
      .some((value) => value && normalizeWorkspaceSearch(value).includes(term))) : projectList;
  const localCount = projectList.filter((project) => project.source === "local").length;
  const azureCount = projectList.filter((project) => project.source === "azure_devops").length;
  const selectedProjectList = useMemo(
    () => projectList.filter((project) => selectedProjectIds.has(project.id)),
    [projectList, selectedProjectIds],
  );
  const selectedProjectCount = selectedProjectList.length;
  const allProjectsSelected =
    visibleProjects.length > 0 && visibleProjects.every((project) => selectedProjectIds.has(project.id));
  const initialLoading =
    projects.isLoading && !projects.data && stableProjectListRef.current.length === 0;
  useListScroll("projects", !initialLoading);

  const openOrchestrator = useCallback((project: Project) => {
    setOrchestratorHasChanges(false);
    setOrchestratorProject(project);
  }, []);

  const closeOrchestrator = useCallback(() => {
    if (
      orchestratorHasChanges &&
      !window.confirm("Hay cambios sin guardar. ¿Deseas cerrar y descartarlos?")
    ) {
      return;
    }
    setOrchestratorHasChanges(false);
    setOrchestratorProject(null);
  }, [orchestratorHasChanges]);

  const toggleProjectSelection = (project: Project) => {
    setSelectedProjectIds((previous) => {
      const next = new Set(previous);
      if (next.has(project.id)) {
        next.delete(project.id);
      } else {
        next.add(project.id);
      }
      return next;
    });
  };

  const toggleAllProjects = () => {
    setSelectedProjectIds((previous) => {
      const next = new Set(previous);
      visibleProjects.forEach(({ id }) => {
        if (allProjectsSelected) next.delete(id);
        else next.add(id);
      });
      return next;
    });
  };
  const selectAllProjects = () => {
    setSelectedProjectIds((previous) => new Set([...previous, ...visibleProjects.map(({ id }) => id)]));
  };

  const remove = useMutation({
    mutationFn: (id: number) => ProjectsApi.remove(id, "eliminar"),
    onSuccess: () => {
      setDeletingProject(null);
      setDeleteConfirmation("");
      qc.invalidateQueries({ queryKey: ["projects"] });
    },
  });

  const bulkRemove = useMutation({
    mutationFn: async (projectIds: number[]) => {
      await Promise.all(projectIds.map((projectId) => ProjectsApi.remove(projectId, "eliminar")));
      return projectIds;
    },
    onSuccess: () => {
      setSelectedProjectIds(new Set());
      setBulkDeleteOpen(false);
      qc.invalidateQueries({ queryKey: ["projects"] });
    },
  });

  useEffect(() => {
    if (!projects.data) return;
    const validIds = new Set(projectList.map((project) => project.id));
    setSelectedProjectIds((previous) => {
      const next = new Set([...previous].filter((projectId) => validIds.has(projectId)));
      return next.size === previous.size ? previous : next;
    });
  }, [projectList, projects.data, setSelectedProjectIds]);

  const prepareSource = useMutation({
    mutationFn: (id: number) => ProjectsApi.prepareSource(id),
    onMutate: (id) => {
      setSourceMessages((messages) => {
        const next = { ...messages };
        delete next[id];
        return next;
      });
    },
    onSuccess: (result, id) => {
      setRefreshTarget(null);
      setSourceMessages((messages) => ({
        ...messages,
        [id]: { type: "success", text: `Repo listo en ${result.path}` },
      }));
      qc.setQueryData<ProjectSourceStatus>(["project-source-status", id], (current) => ({
        source: result.source,
        prepared: true,
        path: result.path,
        repo_url: current?.repo_url,
        branch: current?.branch,
        has_credentials: current?.has_credentials,
        preserve_local_source: result.preserve_local_source,
        error: null,
      }));
      void qc.invalidateQueries({ queryKey: ["projects", "overview"] });
      void qc.invalidateQueries({ queryKey: ["project-source-status", id] });
      void qc.invalidateQueries({ queryKey: ["project-orchestrator", id] });
      void qc.invalidateQueries({ queryKey: ["project-orchestrator-tree", id] });
      void qc.invalidateQueries({ queryKey: ["project-orchestrator-tree-file", id] });
      void qc.invalidateQueries({ queryKey: ["project-orchestrator-studio", id] });
    },
    onError: (err: unknown, id) => {
      setSourceMessages((messages) => ({
        ...messages,
        [id]: {
          type: "error",
          text: queryErrorDetail(err) ?? "No se pudo preparar el repositorio.",
        },
      }));
    },
  });
  const requestSourceUpdate = (project: Project, prepared: boolean) => {
    prepareSource.reset();
    if (prepared) setRefreshTarget(project);
    else prepareSource.mutate(project.id);
  };

  return (
    <>
      <PageHeader
        title={tr("Proyectos", "Projects")}
        subtitle={tr("Cada proyecto es una base de código Python que tus flujos pueden ejecutar.", "Each project is a Python codebase that your workflows can run.")}
        actions={
          <>
            <ViewModeToggle value={viewMode} onChange={setViewMode} />
            <button className="new-entity-btn" onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" />
              <T es={"Nuevo proyecto"} en={"New project"} />
            </button>
          </>
        }
      />

      {projects.isError && (
        <ListLoadError message={tr("No se pudieron cargar los proyectos.", "Projects could not be loaded.")}
          onRetry={() => void projects.refetch()} retrying={projects.isFetching} />
      )}
      {overview.isError && (
        <ListLoadError message={tr("No se pudo comprobar el estado de los proyectos.", "Project status could not be checked.")}
          onRetry={() => void overview.refetch()} retrying={overview.isFetching} />
      )}
      {initialLoading ? (
        <PageLoading
          variant="panel"
          title={tr("Cargando proyectos", "Loading projects")}
          description={tr("Preparando repositorios, fuentes y estado del orquestador.", "Preparing repositories, sources and orchestrator status.")}
        />
      ) : projects.isError && !projectList.length ? null : projectList.length === 0 ? (
        <EmptyState
          title={tr("Sin proyectos todavía", "No projects yet")}
          description={tr("Registra un proyecto local o un repo de Azure DevOps para empezar.", "Register a local project or Azure DevOps repo to get started.")}
          action={
            <button className="new-entity-btn" onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" /> <T es={"Crear el primero"} en={"Create the first"} />
            </button>
          }
        />
      ) : (
        <div className="space-y-5">
          <label className="relative block max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
            <input type="search" className="input w-full pl-9" aria-label={tr("Buscar proyectos", "Search projects")}
              placeholder={tr("Buscar por nombre, ruta o repositorio", "Search by name, path or repository")}
              value={projectSearch} onChange={(event) => setProjectSearch(event.target.value)} />
          </label>
          {term && <p className="text-xs text-ink-muted" role="status">
            {tr(`${visibleProjects.length} de ${projectList.length} proyectos`, `${visibleProjects.length} of ${projectList.length} projects`)}
          </p>}
          {selectedProjectCount > 0 && (
            <section className="flex flex-col gap-3 rounded-2xl border border-rose-200/70 bg-rose-50/90 p-3 shadow-card dark:border-brand-400/35 dark:bg-slate-950 dark:shadow-[0_18px_50px_-32px_rgba(0,0,0,0.92)] sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/10 text-rose-500 dark:bg-brand-400/15 dark:text-brand-200">
                  <CheckCircle2 className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 dark:text-slate-50">
                    {selectedProjectCount} <T es={"proyecto(s) seleccionado(s)"} en={"selected project(s)"} />
                  </div>
                  <div className="truncate text-xs text-slate-600 dark:text-slate-300">
                    {selectedProjectList.map((project) => project.name).slice(0, 3).join(", ")}
                    {selectedProjectCount > 3 ? ` +${selectedProjectCount - 3}` : ""}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  className="btn-secondary"
                  onClick={selectAllProjects}
                  disabled={allProjectsSelected || visibleProjects.length === 0 || bulkRemove.isPending}
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {term ? tr("Seleccionar resultados", "Select results") : tr("Seleccionar todos", "Select all")}
                </button>
                <button
                  className="btn-secondary"
                  onClick={() => setSelectedProjectIds(new Set())}
                  disabled={bulkRemove.isPending}
                >
                  <XCircle className="h-4 w-4" />
                  <T es={"Limpiar"} en={"Clear"} />
                </button>
                <button
                  className="btn-danger"
                  onClick={() => setBulkDeleteOpen(true)}
                  disabled={bulkRemove.isPending}
                >
                  <Trash2 className="h-4 w-4" />
                  <T es={"Eliminar seleccionados"} en={"Delete selected"} />
                </button>
              </div>
            </section>
          )}
          <section className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="rounded-2xl border border-line bg-bg-panel p-4 shadow-card">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-500/10 text-brand-300">
                  <Boxes className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-2xl font-bold text-ink-primary">{projectList.length}</div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                    <T es={"Proyectos"} en={"Projects"} />
                  </div>
                </div>
              </div>
            </div>
            <div className="rounded-2xl border border-line bg-bg-panel p-4 shadow-card">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
                  <FolderOpen className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-2xl font-bold text-ink-primary">{localCount}</div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                    <T es={"Locales"} en={"Local"} />
                  </div>
                </div>
              </div>
            </div>
            <div className="rounded-2xl border border-line bg-bg-panel p-4 shadow-card">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300">
                  <Cloud className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-2xl font-bold text-ink-primary">{azureCount}</div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                    Azure DevOps
                  </div>
                </div>
              </div>
            </div>
          </section>

          {viewMode === "cards" ? (
          <section
            className="grid justify-start gap-4"
            style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 320px), 390px))" }}
          >
            {visibleProjects.map((p) => {
              const summary = overview.data?.[p.id];
              const sourceStatus = summary?.source;
              const checkingSource = overview.isLoading;
              const sourcePrepared = Boolean(sourceStatus?.prepared);
              const sourceMessage = sourceMessages[p.id];
              const isPreparing = prepareSource.isPending && prepareSource.variables === p.id;
              const orchestrator = summary?.orchestrator;
              const checkingOrchestrator = overview.isLoading;
              const orchestratorError = summary?.error;
              const canOpenOrchestrator = Boolean(sourcePrepared && orchestrator?.available);
              const entrypoint = p.entry_point
                ? p.run_as_module
                  ? `python -m ${p.entry_point}`
                  : p.entry_point
                : "Sin entrypoint";
              const meta = sourceMeta(p);
              const SourceIcon = meta.icon;
              const projectSelected = selectedProjectIds.has(p.id);
              return (
                <article
                  key={p.id}
                  className={
                    "group relative flex min-h-[360px] flex-col overflow-hidden rounded-2xl border bg-bg-panel shadow-card transition-all duration-200 " +
                    (projectSelected ? "border-rose-300 ring-2 ring-rose-200/60 " : "") +
                    (canOpenOrchestrator
                      ? "hover:-translate-y-0.5 hover:shadow-glow"
                      : "opacity-95")
                  }
                  style={{ borderColor: projectSelected ? undefined : canOpenOrchestrator ? `${meta.accent}55` : undefined }}
                >
                  <div className="h-0.5" style={{ backgroundColor: meta.accent }} />
                  <div className="flex flex-1 flex-col p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-start gap-3">
                        <label
                          className="mt-1 flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-line bg-bg-panel/95 shadow-sm transition-colors hover:border-brand-500/50"
                          title={tr("Seleccionar proyecto", "Select project")}
                          onClick={(event) => event.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            className="h-4 w-4 rounded border-line text-brand-500 focus:ring-brand-500"
                            checked={projectSelected}
                            onChange={() => toggleProjectSelection(p)}
                            aria-label={tr(`Seleccionar ${p.name}`, `Select ${p.name}`)}
                          />
                        </label>
                        <div
                          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border"
                          style={{
                            borderColor: `${meta.accent}44`,
                            backgroundColor: `${meta.accent}18`,
                            color: meta.accent,
                          }}
                        >
                          <SourceIcon className="h-5 w-5" />
                        </div>
                        <div className="min-w-0">
                          <h2 className="line-clamp-1 text-lg font-semibold text-ink-primary transition-colors group-hover:text-brand-300">
                            {p.name}
                          </h2>
                          <p className="mt-1 line-clamp-2 text-sm leading-5 text-ink-secondary">
                            {p.description || tr("Proyecto Python listo para conectarse a nodos.", "Python project ready to connect to nodes.")}
                          </p>
                        </div>
                      </div>
                      {canOpenOrchestrator && (
                        <span className="shrink-0 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-xs font-semibold text-emerald-300">
                          {orchestrator?.step_count ?? 0} <T es={"pasos"} en={"steps"} />
                        </span>
                      )}
                    </div>

                    <div className="mt-4 flex flex-wrap items-center gap-2">
                      <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${meta.soft}`}>
                        <SourceIcon className="h-3.5 w-3.5" />
                        {meta.label}
                      </span>
                      <span className="inline-flex items-center rounded-full border border-line bg-bg-base px-2.5 py-1 text-xs font-semibold text-ink-secondary">
                        {p.run_as_module ? "Module" : "Script"}
                      </span>
                      {p.source === "azure_devops" && (
                        <span
                          className={
                            "inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold " +
                            (checkingSource || isPreparing
                              ? "border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-500/25 dark:bg-sky-500/10 dark:text-sky-300"
                              : sourcePrepared
                                ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-300"
                                : "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-300")
                          }
                          title={sourceStatus?.error ?? undefined}
                        >
                          {checkingSource || isPreparing
                            ? "Preparando repo"
                            : sourcePrepared
                              ? "Repo clonado"
                              : tr("Repo sin clonar", "Repo not cloned")}
                        </span>
                      )}
                      {checkingOrchestrator ? (
                        <span className="inline-flex items-center rounded-full border border-line bg-bg-base px-2.5 py-1 text-xs font-semibold text-ink-secondary">
                          <T es={"Validando orquestador"} en={"Validating orchestrator"} />
                        </span>
                      ) : orchestratorError ? (
                        <span
                          className="inline-flex items-center rounded-full border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 dark:border-rose-500/25 dark:bg-rose-500/10 dark:text-rose-300"
                          title={orchestratorError}
                        >
                          <T es={"No se pudo leer"} en={"Could not read"} />
                        </span>
                      ) : canOpenOrchestrator ? (
                        <span className="inline-flex items-center rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-300">
                          <T es={"Orquestador disponible"} en={"Orchestrator available"} />
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-300">
                          <T es="Sin estructura orquestable" en="No orchestratable structure" />
                        </span>
                      )}
                    </div>

                    <div className="mt-4 rounded-xl border border-line bg-bg-base/60 p-3">
                      <div className="flex items-center gap-2 text-xs font-semibold text-brand-300">
                        <Code2 className="h-3.5 w-3.5" />
                        <span className="truncate font-mono">{entrypoint}</span>
                      </div>
                      <div className="mt-2 flex items-center gap-2 text-xs text-ink-secondary">
                        <FileCode2 className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
                        <span className="truncate font-mono">{p.default_args || tr("sin argumentos por defecto", "no default arguments")}</span>
                      </div>
                    </div>

                    {p.source === "azure_devops" && (
                      <div className="mt-4 rounded-xl border border-sky-300/70 bg-sky-50/80 p-3 dark:border-sky-500/25 dark:bg-sky-500/10">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-sm font-semibold text-sky-800 dark:text-sky-200">
                              <Cloud className="h-4 w-4 shrink-0" />
                              <span>Repositorio Azure DevOps</span>
                            </div>
                            <div className="mt-1 truncate text-xs text-sky-700/80 dark:text-sky-200/70">
                              {sourcePrepared
                                ? p.preserve_local_source
                                  ? tr("Las ejecuciones usan la copia local protegida.", "Runs use the protected local copy.")
                                  : tr("Repo clonado localmente. Puedes actualizarlo cuando haya cambios.", "Locally cloned repo. You can update it when there are changes.")
                                : tr("Clona el repo para validar estructura y usarlo en ejecuciones.", "Clone the repo to validate structure and use it in executions.")}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-sky-600 px-3 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-sky-500 dark:hover:bg-sky-400"
                            onClick={() => requestSourceUpdate(p, sourcePrepared)}
                            disabled={isPreparing || checkingSource || (sourcePrepared && p.preserve_local_source)}
                            title={sourcePrepared && p.preserve_local_source
                              ? tr("Activa la actualización desde Azure al editar el proyecto", "Enable updates from Azure in project settings")
                              : sourceStatus?.error ?? tr("Clonar o actualizar repositorio Azure DevOps", "Clone or update Azure DevOps repository")}
                          >
                            {isPreparing || checkingSource ? (
                              <RefreshCw className="h-4 w-4 animate-spin" />
                            ) : sourcePrepared && p.preserve_local_source ? (
                              <Lock className="h-4 w-4" />
                            ) : (
                              <CloudDownload className="h-4 w-4" />
                            )}
                            {isPreparing || checkingSource
                              ? "Preparando..."
                              : sourcePrepared
                                ? p.preserve_local_source
                                  ? tr("Copia protegida", "Protected copy")
                                  : tr("Actualizar desde Azure", "Update from Azure")
                                : "Clonar repo"}
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="mt-auto flex items-center justify-between gap-3 border-t border-line pt-4">
                      <div className="min-w-0 flex-1 text-xs leading-4">
                        <span className="block text-ink-muted"><T es={"Actualizado"} en={"Updated"} /></span>
                        <time className="mt-1 block break-words text-ink-secondary" dateTime={p.updated_at}>
                          {formatDate(p.updated_at)}
                        </time>
                      </div>
                      {canOpenOrchestrator ? (
                        <button
                          type="button"
                          className="inline-flex items-center gap-1.5 rounded-lg bg-brand-500 px-3 py-2 text-sm font-semibold text-white shadow-glow transition-transform group-hover:translate-x-0.5"
                          onClick={() => openOrchestrator(p)}
                          onPointerEnter={preloadProjectOrchestratorPanel}
                          onFocus={preloadProjectOrchestratorPanel}
                        >
                          <T es={"Abrir orquestador"} en={"Open orchestrator"} />
                          <ArrowRight className="h-4 w-4" />
                        </button>
                      ) : (
                        <span className="rounded-lg border border-line bg-bg-base px-3 py-2 text-xs font-semibold text-ink-muted">
                          {p.source === "azure_devops" && !sourcePrepared
                            ? tr("Repo pendiente", "Repo pending")
                            : checkingOrchestrator
                              ? "Validando..."
                              : orchestratorError
                                ? tr("Revisar ruta", "Check route")
                                : tr("Configura el proyecto", "Set up the project")}
                        </span>
                      )}
                    </div>
                    {sourceMessage && (
                      <div
                        className={
                          "mt-3 rounded-xl border px-3 py-2 text-xs " +
                          (sourceMessage.type === "success"
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            : "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300")
                        }
                      >
                        {sourceMessage.text}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-line bg-bg-base/45 px-4 py-3">
                    {canOpenOrchestrator ? (
                      <button
                        className="btn-ghost text-brand-400 hover:bg-brand-500/10"
                        onClick={() => openOrchestrator(p)}
                        onPointerEnter={preloadProjectOrchestratorPanel}
                        onFocus={preloadProjectOrchestratorPanel}
                        title={tr("Administrar orquestador", "Manage orchestrator")}
                      >
                        <ListTree className="h-4 w-4" />
                        <T es={"Orquestador"} en={"Orchestrator"} />
                      </button>
                    ) : (
                      <span className="text-xs font-medium text-ink-muted">
                        {p.source === "azure_devops" && !sourcePrepared
                          ? tr("Clona el repo para leer estructura", "Clone the repo to read structure")
                          : checkingOrchestrator
                          ? "Detectando orquestador..."
                          : orchestratorError
                            ? "Ruta no accesible"
                            : "Orquestador no disponible"}
                      </span>
                    )}
                    <div className="flex items-center gap-1">
                      <button
                        className="btn-ghost"
                        onClick={() => openDetail(p)}
                        title={tr("Editar", "Edit")}
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        className="btn-ghost text-rose-600 hover:bg-rose-500/10"
                        onClick={() => setDeletingProject(p)}
                        title={tr("Eliminar", "Eliminate")}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </section>
          ) : (
          <section className="overflow-hidden rounded-2xl border border-line bg-bg-panel shadow-card">
            <div className="grid grid-cols-[44px_1.4fr_0.8fr_0.9fr_1.3fr_1fr_auto] gap-3 border-b border-line bg-bg-base/55 px-4 py-3 text-[11px] font-bold uppercase tracking-wide text-ink-muted">
              <div className="flex items-center justify-center">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-line text-brand-500 focus:ring-brand-500"
                  checked={allProjectsSelected}
                  onChange={toggleAllProjects}
                  aria-label={term ? tr("Seleccionar los resultados de proyectos", "Select project results")
                    : tr("Seleccionar todos los proyectos", "Select all projects")}
                />
              </div>
              <div><T es={"Proyecto"} en={"Project"} /></div>
              <div><T es={"Origen"} en={"Source"} /></div>
              <div><T es={"Orquestador"} en={"Orchestrator"} /></div>
              <div><T es={"Punto de entrada"} en={"Entry point"} /></div>
              <div><T es={"Actualizado"} en={"Updated"} /></div>
              <div className="text-right"><T es={"Acciones"} en={"Actions"} /></div>
            </div>
            <div className="divide-y divide-line">
              {visibleProjects.map((p) => {
                const summary = overview.data?.[p.id];
                const sourceStatus = summary?.source;
                const checkingSource = overview.isLoading;
                const sourcePrepared = Boolean(sourceStatus?.prepared);
                const sourceMessage = sourceMessages[p.id];
                const isPreparing = prepareSource.isPending && prepareSource.variables === p.id;
                const orchestrator = summary?.orchestrator;
                const checkingOrchestrator = overview.isLoading;
                const orchestratorError = summary?.error;
                const canOpenOrchestrator = Boolean(sourcePrepared && orchestrator?.available);
                const entrypoint = p.entry_point
                  ? p.run_as_module
                    ? `python -m ${p.entry_point}`
                    : p.entry_point
                  : "Sin entrypoint";
                const meta = sourceMeta(p);
                const SourceIcon = meta.icon;
                const projectSelected = selectedProjectIds.has(p.id);
                return (
                  <div
                    key={p.id}
                    className={`grid grid-cols-[44px_1.4fr_0.8fr_0.9fr_1.3fr_1fr_auto] items-center gap-3 px-4 py-3 transition-colors hover:bg-bg-hover/70 ${
                      projectSelected ? "bg-rose-50/70" : ""
                    }`}
                  >
                    <div className="flex items-center justify-center">
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded border-line text-brand-500 focus:ring-brand-500"
                        checked={projectSelected}
                        onChange={() => toggleProjectSelection(p)}
                        aria-label={tr(`Seleccionar ${p.name}`, `Select ${p.name}`)}
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-ink-primary">
                        {p.name}
                      </div>
                      <div className="mt-0.5 truncate text-xs text-ink-secondary">
                        {p.description || tr("Proyecto Python", "Python project")}
                      </div>
                    </div>
                    <div>
                      <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-semibold ${meta.soft}`}>
                        <SourceIcon className="h-3.5 w-3.5" />
                        {meta.label}
                      </span>
                    </div>
                    <div>
                      {p.source === "azure_devops" && (
                        <div className="mb-1">
                          <span
                            className={
                              "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold " +
                              (checkingSource || isPreparing
                                ? "border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-500/25 dark:bg-sky-500/10 dark:text-sky-300"
                                : sourcePrepared
                                  ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-300"
                                  : "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-300")
                            }
                            title={sourceStatus?.error ?? sourceMessage?.text ?? undefined}
                          >
                            {checkingSource || isPreparing
                              ? "Preparando"
                              : sourcePrepared
                                ? "Clonado"
                                : tr("Sin clonar", "Not cloned")}
                          </span>
                        </div>
                      )}
                      {checkingOrchestrator ? (
                        <span className="text-xs font-medium text-ink-muted"><T es={"Validando..."} en={"Validating..."} /></span>
                      ) : orchestratorError ? (
                        <span
                          className="text-xs font-medium text-rose-700 dark:text-rose-300"
                          title={orchestratorError}
                        >
                          <T es={"Error lectura"} en={"Reading error"} />
                        </span>
                      ) : canOpenOrchestrator ? (
                        <button
                          type="button"
                          className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-300 dark:hover:bg-emerald-500/15"
                          onClick={() => openOrchestrator(p)}
                          onPointerEnter={preloadProjectOrchestratorPanel}
                          onFocus={preloadProjectOrchestratorPanel}
                        >
                          {orchestrator?.step_count ?? 0} <T es={"pasos"} en={"steps"} />
                        </button>
                      ) : (
                        <span className="text-xs font-medium text-ink-muted"><T es={"No disponible"} en={"Not available"} /></span>
                      )}
                    </div>
                    <div className="truncate font-mono text-xs text-ink-secondary">
                      {entrypoint}
                    </div>
                    <div className="truncate text-xs text-ink-secondary">
                      {formatDate(p.updated_at)}
                    </div>
                    <div className="flex justify-end gap-1">
                      {canOpenOrchestrator && (
                        <button
                          className="btn-ghost text-brand-400 hover:bg-brand-500/10"
                          onClick={() => openOrchestrator(p)}
                          onPointerEnter={preloadProjectOrchestratorPanel}
                          onFocus={preloadProjectOrchestratorPanel}
                          title={tr("Administrar orquestador", "Manage orchestrator")}
                        >
                          <ListTree className="h-4 w-4" />
                        </button>
                      )}
                      {p.source === "azure_devops" && (
                        <button
                          className="inline-flex items-center gap-1.5 rounded-lg border border-sky-300 bg-sky-50 px-2.5 py-1.5 text-xs font-semibold text-sky-700 hover:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-sky-500/25 dark:bg-sky-500/10 dark:text-sky-300 dark:hover:bg-sky-500/15"
                          onClick={() => requestSourceUpdate(p, sourcePrepared)}
                          title={sourcePrepared && p.preserve_local_source
                            ? tr("Activa la actualización desde Azure al editar el proyecto", "Enable updates from Azure in project settings")
                            : sourcePrepared ? tr("Actualizar desde Azure", "Update from Azure") : (sourceStatus?.error ?? "Clonar repo Azure DevOps")}
                          disabled={isPreparing || (sourcePrepared && p.preserve_local_source)}
                        >
                          {isPreparing ? (
                            <RefreshCw className="h-4 w-4 animate-spin" />
                          ) : sourcePrepared && p.preserve_local_source ? (
                            <Lock className="h-4 w-4" />
                          ) : (
                            <CloudDownload className="h-4 w-4" />
                          )}
                          <span>{sourcePrepared ? p.preserve_local_source
                            ? tr("Copia protegida", "Protected copy") : tr("Actualizar", "Update") : "Clonar"}</span>
                        </button>
                      )}
                      <button className="btn-ghost" onClick={() => openDetail(p)} title={tr("Editar", "Edit")}>
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        className="btn-ghost text-rose-600 hover:bg-rose-500/10"
                        onClick={() => setDeletingProject(p)}
                        title={tr("Eliminar", "Eliminate")}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
          )}
        </div>
      )}

      <DraftModal
        open={creating || editing !== null}
        onClose={closeForm}
        title={editing ? tr(`Editar proyecto: ${editing.name}`, `Edit project: ${editing.name}`) : tr("Nuevo proyecto", "New project")}
        widthClassName="max-w-3xl"
      >
        <ProjectForm
          key={editing?.id ?? "new"}
          initial={editing}
          onClose={closeForm}
        />
      </DraftModal>

      <Modal
        open={orchestratorProject !== null}
        onClose={closeOrchestrator}
        title={
          orchestratorProject
            ? `Orquestador: ${orchestratorProject.name}`
            : "Orquestador"
        }
        widthClassName="max-w-[calc(100vw-2rem)] 2xl:max-w-[1680px]"
        overlayClassName="p-3 sm:p-5"
        panelOffsetClassName="mt-2 sm:mt-4"
        bodyClassName="p-3"
      >
        <Suspense
          fallback={
            <PageLoading
              variant="panel"
              title={tr("Abriendo orquestador", "Opening orchestrator")}
              description={tr("Preparando los archivos y editores del proyecto...", "Preparing project files and editors...")}
            />
          }
        >
          <ProjectOrchestratorPanel
            projectId={orchestratorProject?.id ?? null}
            workbenchOnly
            onDirtyChange={setOrchestratorHasChanges}
          />
        </Suspense>
      </Modal>

      <ConfirmDialog
        open={refreshTarget !== null}
        title={tr("Actualizar desde Azure", "Update from Azure")}
        description={tr(
          `Se restaurarán los archivos versionados de «${refreshTarget?.name ?? ""}» a los valores de la rama en Azure. Los reemplazos locales en esos archivos se perderán.`,
          `Tracked files in “${refreshTarget?.name ?? ""}” will be restored to the Azure branch. Local replacements in those files will be lost.`,
        )}
        details={prepareSource.isError ? <p role="alert" className="text-sm text-rose-500">{queryErrorDetail(prepareSource.error)}</p> : undefined}
        confirmLabel={tr("Actualizar desde Azure", "Update from Azure")}
        tone="warning"
        loading={prepareSource.isPending}
        onCancel={() => setRefreshTarget(null)}
        onConfirm={() => refreshTarget && prepareSource.mutate(refreshTarget.id)}
      />

      <Modal
        open={deletingProject !== null}
        onClose={() => {
          if (remove.isPending) return;
          setDeletingProject(null);
          setDeleteConfirmation("");
        }}
        title={tr("Eliminar proyecto", "Delete project")}
        widthClassName="max-w-xl"
        footer={
          <>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setDeletingProject(null);
                setDeleteConfirmation("");
              }}
              disabled={remove.isPending}
            >
              <T es={"Cancelar"} en={"Cancel"} />
            </button>
            <button
              type="button"
              className="btn-danger"
              disabled={deleteConfirmation.trim().toLowerCase() !== "eliminar" || remove.isPending || !deletingProject}
              onClick={() => deletingProject && remove.mutate(deletingProject.id)}
            >
              <Trash2 className="h-4 w-4" />
              {remove.isPending ? "Eliminando..." : tr("Eliminar definitivamente", "Permanently delete")}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-100">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <p className="font-semibold">
                <T es={"Esta acción eliminará"} en={"This action will remove"} /> {deletingProject ? `"${deletingProject.name}"` : tr("este proyecto", "this project")}.
              </p>
              <p className="mt-1 text-rose-800/80 dark:text-rose-100/75">
                <T es={"Si el proyecto fue clonado desde Azure DevOps, Dagflow también borrará la copia administrada en su carpeta de trabajo. Las carpetas locales originales no se tocan."} en={"If the project was cloned from Azure DevOps, Dagflow will also delete the managed copy in your working folder. The original local folders are not touched."} />
              </p>
            </div>
          </div>
          <label className="block">
            <span className="label"><T es={"Escribe eliminar para confirmar"} en={"Type delete to confirm"} /></span>
            <input
              className="input mt-1"
              value={deleteConfirmation}
              onChange={(event) => setDeleteConfirmation(event.target.value)}
              placeholder={tr("eliminar", "eliminate")}
              autoFocus
            />
          </label>
          {remove.isError && (
            <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
              {queryErrorDetail(remove.error) ?? tr("No se pudo eliminar el proyecto.", "The project could not be deleted.")}
            </div>
          )}
        </div>
        {deletingProject && <ResourceImpactPreview kind="project" id={deletingProject.id} />}
      </Modal>
      <ConfirmDialog
        open={bulkDeleteOpen}
        title={tr("Eliminar proyectos seleccionados", "Delete selected projects")}
        description={tr(`Se eliminarán ${selectedProjectCount} proyecto(s). Las carpetas locales originales no se tocan, pero las copias administradas por Dagflow sí pueden borrarse.`, `${selectedProjectCount} project(s) will be deleted. The original local folders are not touched, but copies managed by Dagflow can be deleted.`)}
        confirmLabel={bulkRemove.isPending ? "Eliminando..." : tr("Eliminar seleccionados", "Delete selected")}
        loading={bulkRemove.isPending}
        onCancel={() => setBulkDeleteOpen(false)}
        onConfirm={() => {
          const ids = selectedProjectList.map((project) => project.id);
          if (ids.length > 0) bulkRemove.mutate(ids);
        }}
      />
    </>
  );
}
