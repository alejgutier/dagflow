import { useListPreference, useListScroll, useListSelection } from "../../hooks/useListContext";
import { T, useTr } from "../../lib/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate, useNavigationType, useSearchParams } from "react-router-dom";
import { Filter, RotateCcw, Search, Trash2 } from "lucide-react";

import { ExecutionsApi, WorkflowsApi } from "../../lib/api";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ListLoadError } from "../../components/ListLoadError";
import { PageLoading } from "../../components/PageLoading";
import { PageHeader } from "../../components/PageHeader";
import { StatusBadge } from "../../components/StatusBadge";
import { useToast } from "../../components/Toast";
import { friendlyErrorMessage } from "../../lib/errors";
import { formatDate, formatDuration } from "../../lib/format";
import { readWorkflowReturnState } from "../../lib/executionNavigation";
import { isTunneledAccess, pollInterval } from "../../lib/networkProfile";
import { validScheduleDay } from "../../lib/scheduleActivity";
import { positiveId } from "../../lib/workspaceNavigation";
import type { Execution, ExecutionKind, ExecutionStatus } from "../../lib/types";

type ExecutionKindFilter = "all" | ExecutionKind;

const EXECUTION_KIND_FILTERS: ExecutionKindFilter[] = [
  "all",
  "manual",
  "manual_partial",
  "single_node",
  "schedule",
  "system",
];

const EXECUTION_STATUS_FILTERS: Array<"all" | ExecutionStatus> = [
  "all",
  "running",
  "queued",
  "pending",
  "success",
  "failed",
  "cancelled",
  "paused",
  "skipped",
];
const TERMINAL_EXECUTION_STATUSES = new Set<ExecutionStatus>([
  "success",
  "failed",
  "cancelled",
  "skipped",
]);
const BULK_DELETE_LIMIT = 500;

function executionKind(execution: Execution): ExecutionKindFilter {
  const trigger = String(execution.trigger || "").toLowerCase();
  const scope = String(execution.run_config?.dagflow_scope || "").toLowerCase();
  if (scope === "run_single_node") return "single_node";
  if (execution.schedule_id || trigger === "schedule" || trigger.startsWith("schedule")) return "schedule";
  if (trigger.includes("partial") || scope === "run_until_node" || scope === "run_from_node") return "manual_partial";
  if (trigger === "manual") return "manual";
  return "system";
}

function executionKindLabel(kind: ExecutionKindFilter): string {
  const labels: Record<ExecutionKindFilter, string> = {
    all: "Todos los tipos",
    manual: "Manual completo",
    manual_partial: "Manual parcial",
    single_node: "Solo nodo",
    schedule: "Schedule",
    system: "Sistema/API",
  };
  return labels[kind];
}

function statusFilterLabel(status: "all" | ExecutionStatus): string {
  const labels: Record<"all" | ExecutionStatus, string> = {
    all: "Todos los estados",
    pending: "Pendiente",
    queued: "En cola",
    running: "Ejecutando",
    success: "Éxito",
    failed: "Falló",
    cancelled: "Cancelado",
    paused: "Pausado",
    skipped: "Saltado",
  };
  return labels[status];
}

export function ExecutionsList() {
  const tr = useTr();
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [deleteTargets, setDeleteTargets] = useState<number[]>([]);
  const [rememberedFilters, setRememberedFilters] = useListPreference("executions.filters", "");
  const [urlParams, setParams] = useSearchParams();
  const navigationType = useNavigationType();
  const entryKey = useRef(location.key);
  // A bare link back to the section resumes the filter. History entries keep their own URL.
  const restoreFilters = navigationType !== "POP" && entryKey.current === location.key && !location.search && rememberedFilters;
  const params = restoreFilters ? new URLSearchParams(restoreFilters) : urlParams;
  useEffect(() => {
    if (restoreFilters) {
      setParams(restoreFilters, { replace: true, state: location.state });
    } else {
      setRememberedFilters(urlParams.toString());
    }
  }, [location.state, restoreFilters, setParams, setRememberedFilters, urlParams]);
  const wfId = positiveId(params.get("workflow_id"));
  const [selectedIds, setSelectedIds] = useListSelection(wfId ? `executions.selection.${wfId}` : "executions.selection");
  const rawKindFilter = params.get("kind") as ExecutionKindFilter | null;
  const kindFilter = rawKindFilter && EXECUTION_KIND_FILTERS.includes(rawKindFilter) ? rawKindFilter : "all";
  const rawStatusFilter = params.get("status") as ExecutionStatus | "all" | null;
  const statusFilter = rawStatusFilter && EXECUTION_STATUS_FILTERS.includes(rawStatusFilter) ? rawStatusFilter : "all";
  const search = params.get("q") ?? "";
  const [stableSearch, setStableSearch] = useState(search);
  useEffect(() => {
    const timer = window.setTimeout(() => setStableSearch(search), 220);
    return () => window.clearTimeout(timer);
  }, [search]);
  const waitingForSearch = stableSearch !== search;
  const from = validScheduleDay(params.get("desde"));
  const through = validScheduleDay(params.get("hasta"));
  const invalidRange = Boolean(from && through && from > through);
  const page = Math.min(positiveId(params.get("page")) ?? 1, 1_000_000);
  const historyFilters = {
    workflow_id: wfId,
    q: stableSearch.trim() || undefined,
    kind: kindFilter === "all" ? undefined : kindFilter,
    status: statusFilter === "all" ? undefined : statusFilter,
    started_from: from ?? undefined,
    started_to: through ?? undefined,
    page,
  };
  const tunneledAccess = isTunneledAccess();

  const workflows = useQuery({
    queryKey: ["workflows"],
    queryFn: WorkflowsApi.list,
    staleTime: tunneledAccess ? 2 * 60_000 : 20_000,
  });
  const wfsById = useMemo(() => Object.fromEntries((workflows.data ?? []).map((w) => [w.id, w])), [workflows.data]);

  const executions = useQuery({
    queryKey: ["execution-history", historyFilters],
    queryFn: ({ signal }) => ExecutionsApi.history(historyFilters, signal),
    enabled: !invalidRange && !waitingForSearch,
    placeholderData: undefined,
    refetchInterval: ({ state }) => {
      if (tunneledAccess) return false;
      const active = state.data?.items.some(({ status }) => !TERMINAL_EXECUTION_STATUSES.has(status));
      if (active) return pollInterval(4_000, 30_000);
      if (page !== 1 || stableSearch.trim() || from || through) return false;
      return pollInterval(15_000, 30_000);
    },
    staleTime: tunneledAccess ? 2 * 60_000 : 5_000,
  });
  const removeExecutions = useMutation({
    mutationFn: ExecutionsApi.removeMany,
    onSuccess: (result) => {
      const deletedIds = new Set(result.deleted_ids);
      void qc.invalidateQueries({ queryKey: ["workflow-executions"] });
      void qc.invalidateQueries({ queryKey: ["workflow-sensor-outputs"] });
      void qc.invalidateQueries({ queryKey: ["execution-history"] });
      void qc.invalidateQueries({ queryKey: ["executions"] });
      qc.invalidateQueries({ queryKey: ["dashboard-bootstrap"] });
      qc.invalidateQueries({ queryKey: ["recent-executions"] });
      setSelectedIds((current) => new Set([...current].filter((id) => !deletedIds.has(id))));
      setDeleteTargets([]);
      toast.success(
        result.deleted_count === 1 ? "Ejecución eliminada" : "Ejecuciones eliminadas",
        result.deleted_count === 1
          ? `#${result.deleted_ids[0]}`
          : `${result.deleted_count} ejecuciones y su historial asociado`,
      );
    },
    onError: (error) => {
      toast.error(
        tr("No se pudo eliminar la ejecución", "Failed to delete run"),
        friendlyErrorMessage(error, "Intenta nuevamente."),
      );
    },
  });
  const history = executions.data;
  const initialLoading = !invalidRange && (waitingForSearch || executions.isLoading);
  useListScroll("executions", !initialLoading && Boolean(history));
  const visibleExecutions = history?.items ?? [];
  const selectableVisibleExecutions = visibleExecutions.filter(
    (execution) => TERMINAL_EXECUTION_STATUSES.has(execution.status) && wfsById[execution.workflow_id]?.can_edit,
  );
  const allSelectableVisibleSelected =
    selectableVisibleExecutions.length > 0 &&
    selectableVisibleExecutions.every((execution) => selectedIds.has(execution.id));
  const selectedCount = selectedIds.size;
  const selectedOutsidePage = selectedCount - selectableVisibleExecutions.filter(({ id }) => selectedIds.has(id)).length;

  useEffect(() => {
    if (!history || !workflows.data) return;
    const unavailable = history.items.filter((execution) =>
      !TERMINAL_EXECUTION_STATUSES.has(execution.status) || !wfsById[execution.workflow_id]?.can_edit,
    );
    setSelectedIds((current) => {
      if (!unavailable.some(({ id }) => current.has(id))) return current;
      const next = new Set(current);
      unavailable.forEach(({ id }) => next.delete(id));
      return next;
    });
  }, [history, setSelectedIds, wfsById, workflows.data]);

  const updateSelection = (ids: number[], select: boolean) => {
    const next = new Set(selectedIds);
    ids.forEach((id) => { if (select) next.add(id); else next.delete(id); });
    if (next.size > BULK_DELETE_LIMIT) {
      toast.info(tr(`Puedes seleccionar hasta ${BULK_DELETE_LIMIT} ejecuciones.`, `You can select up to ${BULK_DELETE_LIMIT} runs.`));
      return;
    }
    setSelectedIds(next);
  };
  const toggleVisibleSelection = () => updateSelection(selectableVisibleExecutions.map(({ id }) => id), !allSelectableVisibleSelected);

  const updateFilters = (filter: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(filter, value);
    else next.delete(filter);
    next.delete("page");
    setParams(next, { replace: filter === "q", state: location.state });
  };

  const changePage = (nextPage: number) => {
    const next = new URLSearchParams(params);
    if (nextPage === 1) next.delete("page");
    else next.set("page", String(nextPage));
    const scrollRoot = document.querySelector<HTMLElement>("[data-dagflow-scroll-root]");
    if (scrollRoot) scrollRoot.scrollTop = 0;
    setParams(next, { state: location.state });
  };

  const resetFilters = () => setParams(new URLSearchParams(), { state: location.state });
  const hasActiveFilters = Boolean(wfId || kindFilter !== "all" || statusFilter !== "all" || search.trim() || from || through);
  const totalBeforeFilters = Object.values(history?.status_counts ?? {}).reduce((sum, count) => sum + count, 0);

  return (
    <>
      <PageHeader
        title={tr("Ejecuciones", "Executions")}
        subtitle={tr("Historial de runs de tus flujos.", "Run history for your workflows.")}
      />

      <section className="mb-4 rounded-2xl border border-line bg-bg-panel p-3 shadow-card">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-2 rounded-xl border border-line bg-bg-base px-3 py-2 text-sm font-semibold text-ink-primary">
              <Filter className="h-4 w-4 text-brand-500" />
              <T es={"Filtros"} en={"Filters"} />
            </div>
            <select
              className="input h-9 min-w-[210px]"
              value={wfId ?? ""}
              onChange={(e) => updateFilters("workflow_id", e.target.value)}
            >
              <option value=""><T es={"Todos los flujos"} en={"All flows"} /></option>
              {(workflows.data ?? []).map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
            <div className="relative min-w-[260px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
              <input
                className="input h-9 pl-9"
                value={search}
                maxLength={255}
                onChange={(event) => updateFilters("q", event.target.value)}
                placeholder={tr("Buscar por flujo, run id, trigger o #", "Search by workflow, run ID, trigger, or #")}
              />
            </div>
          </div>
          <button
            type="button"
            className="btn-secondary h-9 shrink-0"
            onClick={resetFilters}
            disabled={!hasActiveFilters}
          >
            <RotateCcw className="h-4 w-4" />
            <T es={"Limpiar"} en={"Clear"} />
          </button>
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="text-xs text-ink-secondary">
            {tr("Desde (Bogotá)", "From (Bogotá)")}
            <input type="date" className="input mt-1 block" value={from ?? ""}
              onChange={(event) => updateFilters("desde", event.target.value)} />
          </label>
          <label className="text-xs text-ink-secondary">
            {tr("Hasta (Bogotá)", "To (Bogotá)")}
            <input type="date" className="input mt-1 block" value={through ?? ""}
              onChange={(event) => updateFilters("hasta", event.target.value)} />
          </label>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {EXECUTION_KIND_FILTERS.map((kind) => {
            const active = kindFilter === kind;
            const count = kind === "all" ? totalBeforeFilters : history?.kind_counts[kind] ?? 0;
            return (
              <button
                key={kind}
                type="button"
                onClick={() => updateFilters("kind", kind === "all" ? "" : kind)}
                className={
                  "inline-flex h-8 items-center gap-2 rounded-lg border px-3 text-xs font-semibold transition " +
                  (active
                    ? "border-brand-500 bg-brand-500 text-white shadow-glow"
                    : "border-line bg-bg-base text-ink-secondary hover:border-brand-400/45 hover:text-ink-primary")
                }
              >
                {executionKindLabel(kind)}
                <span className={"rounded-full px-1.5 py-0.5 font-mono text-[10px] " + (active ? "bg-white/18 text-white" : "bg-bg-hover text-ink-muted")}>
                  {history && !waitingForSearch && !invalidRange ? count : "—"}
                </span>
              </button>
            );
          })}
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          {EXECUTION_STATUS_FILTERS.map((status) => {
            const active = statusFilter === status;
            const count = status === "all" ? totalBeforeFilters : history?.status_counts[status] ?? 0;
            return (
              <button
                key={status}
                type="button"
                onClick={() => updateFilters("status", status === "all" ? "" : status)}
                className={
                  "inline-flex h-8 items-center gap-2 rounded-lg border px-3 text-xs font-semibold transition " +
                  (active
                    ? "border-ink-primary bg-ink-primary text-bg-base"
                    : "border-line bg-bg-base text-ink-secondary hover:border-brand-400/45 hover:text-ink-primary")
                }
              >
                {status !== "all" && <StatusBadge status={status} />}
                {status === "all" ? statusFilterLabel(status) : null}
                <span className={"rounded-full px-1.5 py-0.5 font-mono text-[10px] " + (active ? "bg-bg-base/18" : "bg-bg-hover text-ink-muted")}>
                  {history && !waitingForSearch && !invalidRange ? count : "—"}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {executions.isError && !invalidRange && !waitingForSearch && (
        <ListLoadError message={friendlyErrorMessage(executions.error, tr("No se pudo cargar el historial.", "The history could not be loaded."))}
          onRetry={() => void executions.refetch()} retrying={executions.isFetching} />
      )}
      {invalidRange ? (
        <p role="alert" className="text-sm text-rose-600 dark:text-rose-300">
          {tr("La fecha final debe ser igual o posterior a la inicial.", "The end date must be on or after the start date.")}
        </p>
      ) : initialLoading ? (
        <PageLoading
          variant="table"
          title={tr("Cargando ejecuciones", "Loading runs")}
          description={tr("Consultando historial de runs y estados recientes.", "Consulting run history and recent statuses.")}
        />
      ) : history && (
        <div className="card overflow-hidden">
          {selectedCount > 0 && (
            <div
              className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-brand-500/5 px-4 py-3"
              data-testid="execution-bulk-actions"
            >
              <div className="text-sm font-semibold text-ink-primary">
                {selectedCount} {selectedCount === 1 ? tr("ejecución seleccionada", "selected run") : tr("ejecuciones seleccionadas", "selected runs")}
                {selectedOutsidePage > 0 && <span className="ml-2 text-xs font-normal text-ink-secondary">
                  {tr(`${selectedOutsidePage} fuera de esta página`, `${selectedOutsidePage} outside this page`)}
                </span>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="btn-secondary h-9"
                  onClick={toggleVisibleSelection}
                >
                  {allSelectableVisibleSelected ? "Quitar visibles" : tr("Seleccionar visibles", "Select visible")}
                </button>
                <button
                  type="button"
                  className="btn-secondary h-9"
                  onClick={() => setSelectedIds(new Set())}
                >
                  <T es={"Limpiar selección"} en={"Clear selection"} />
                </button>
                <button
                  type="button"
                  className="btn-danger h-9"
                  onClick={() => setDeleteTargets([...selectedIds])}
                >
                  <Trash2 className="h-4 w-4" />
                  <T es={"Eliminar seleccionadas"} en={"Delete selected"} />
                </button>
              </div>
            </div>
          )}
          <table className="min-w-full divide-y divide-line">
            <thead className="bg-bg-hover">
              <tr>
                <th className="table-th w-12">
                  <input
                    type="checkbox"
                    aria-label={tr("Seleccionar ejecuciones visibles", "Select visible runs")}
                    checked={allSelectableVisibleSelected}
                    disabled={selectableVisibleExecutions.length === 0}
                    onChange={toggleVisibleSelection}
                  />
                </th>
                <th className="table-th">#</th>
                <th className="table-th"><T es={"Flujo"} en={"Workflow"} /></th>
                <th className="table-th"><T es={"Estado"} en={"Status"} /></th>
                <th className="table-th"><T es={"Disparo"} en={"Shot"} /></th>
                <th className="table-th"><T es={"Inicio (Bogotá)"} en={"Start (Bogotá)"} /></th>
                <th className="table-th"><T es={"Duración"} en={"Duration"} /></th>
                <th className="table-th text-right"><T es={"Acciones"} en={"Actions"} /></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line bg-bg-panel">
              {visibleExecutions.map((e) => (
                <tr
                  key={e.id}
                  className={
                    "cursor-pointer hover:bg-bg-hover " +
                    (selectedIds.has(e.id) ? "bg-brand-500/5" : "")
                  }
                  onClick={() => {
                    navigate(`/executions/${e.id}`, { state: readWorkflowReturnState(location.state, e.workflow_id) });
                  }}
                >
                <td className="table-td">
                  {TERMINAL_EXECUTION_STATUSES.has(e.status) && wfsById[e.workflow_id]?.can_edit ? (
                    <input
                      type="checkbox"
                      aria-label={tr(`Seleccionar ejecución #${e.id}`, `Select run #${e.id}`)}
                      checked={selectedIds.has(e.id)}
                      onChange={(event) => {
                        event.stopPropagation();
                        updateSelection([e.id], event.target.checked);
                      }}
                      onClick={(event) => event.stopPropagation()}
                    />
                  ) : (
                    <span className="block h-4 w-4" />
                  )}
                </td>
                <td className="table-td">
                  <div className="font-mono text-xs">#{e.id}</div>
                  <div
                    className="mt-0.5 max-w-[180px] truncate font-mono text-[10px] text-ink-muted"
                    title={e.run_id ?? `legacy__${e.id}`}
                  >
                    {e.run_id ?? `legacy__${e.id}`}
                  </div>
                </td>
                <td className="table-td">
                  <Link
                    to={`/executions/${e.id}`}
                    state={readWorkflowReturnState(location.state, e.workflow_id)}
                    className="font-medium text-ink-primary hover:text-brand-300"
                  >
                    {wfsById[e.workflow_id]?.name ?? tr(`flujo ${e.workflow_id}`, `${e.workflow_id} flow`)}
                  </Link>
                </td>
                <td className="table-td">
                  <StatusBadge status={e.status} />
                </td>
                <td className="table-td text-xs text-ink-secondary">
                  <div className="font-medium text-ink-primary">{executionKindLabel(executionKind(e))}</div>
                  <div className="font-mono text-[10px] text-ink-muted">{e.trigger}</div>
                </td>
                <td className="table-td text-ink-secondary">{formatDate(e.started_at)}</td>
                <td className="table-td text-ink-secondary">
                  {formatDuration(e.started_at, e.finished_at)}
                </td>
                <td className="table-td text-right">
                  {TERMINAL_EXECUTION_STATUSES.has(e.status) && wfsById[e.workflow_id]?.can_edit && (
                    <button
                      type="button"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-500/25 text-rose-400 transition hover:bg-rose-500/10 hover:text-rose-300"
                      title={tr(`Eliminar ejecución #${e.id}`, `Delete run #${e.id}`)}
                      aria-label={tr(`Eliminar ejecución #${e.id}`, `Delete run #${e.id}`)}
                      onClick={(event) => {
                        event.stopPropagation();
                        setDeleteTargets([e.id]);
                      }}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </td>
                </tr>
              ))}
              {visibleExecutions.length === 0 && (
                <tr>
                  <td colSpan={8} className="table-td text-center text-ink-secondary">
                    <T es={"Sin ejecuciones para estos filtros"} en={"No runs for these filters"} />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          {history.total > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3 text-sm">
              <span className="text-ink-secondary">
                {(history.page - 1) * history.page_size + 1}–{Math.min(history.page * history.page_size, history.total)}
                {" "}{tr("de", "of")}{" "}{history.total} {tr("ejecuciones", "runs")}
              </span>
              <div className="flex gap-2">
                <button type="button" className="btn-secondary" disabled={history.page <= 1}
                  onClick={() => changePage(history.page - 1)}>{tr("Anterior", "Previous")}</button>
                <button type="button" className="btn-secondary" disabled={history.page * history.page_size >= history.total}
                  onClick={() => changePage(history.page + 1)}>{tr("Siguiente", "Next")}</button>
              </div>
            </div>
          )}
        </div>
      )}
      <ConfirmDialog
        open={deleteTargets.length > 0}
        title={deleteTargets.length === 1 ? tr("Eliminar ejecución", "Delete run") : tr(`Eliminar ${deleteTargets.length} ejecuciones`, `Delete ${deleteTargets.length} executions`)}
        description={
          deleteTargets.length === 1
            ? tr(`Se eliminará permanentemente la ejecución #${deleteTargets[0]}, incluidos sus logs y valores publicados. Esta acción no se puede deshacer.`, `Run #${deleteTargets[0]}, including its logs and published values, will be permanently deleted. This action cannot be undone.`)
            : deleteTargets.length > 1
              ? tr(`Se eliminarán permanentemente ${deleteTargets.length} ejecuciones seleccionadas, incluidos sus logs y valores publicados. Si alguna no puede eliminarse, Dagflow conservará toda la selección.`, `${deleteTargets.length} selected runs will be permanently deleted, including their logs and published values. If any cannot be removed, Dagflow will retain the entire selection.`)
            : ""
        }
        confirmLabel={
          removeExecutions.isPending
            ? "Eliminando..."
            : deleteTargets.length === 1
              ? tr("Eliminar ejecución", "Delete run")
              : tr("Eliminar seleccionadas", "Delete selected")
        }
        loading={removeExecutions.isPending}
        onCancel={() => setDeleteTargets([])}
        onConfirm={() => deleteTargets.length > 0 && removeExecutions.mutate(deleteTargets)}
      />
    </>
  );
}
