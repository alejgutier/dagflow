import { T } from "../lib/i18n";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Boxes,
  Calendar,
  CalendarClock,
  CheckCircle2,
  CirclePlus,
  Clock3,
  FileWarning,
  GitBranch,
  Loader2,
  PlayCircle,
  ShieldCheck,
  XCircle,
  type LucideIcon,
} from "lucide-react";

import { ResumeWorkspace } from "../components/ResumeWorkspace";
import { StatusBadge } from "../components/StatusBadge";
import { PageLoading } from "../components/PageLoading";
import { DashboardApi } from "../lib/api";
import { describeFrequency, formatDate, formatDuration } from "../lib/format";
import { formatBogotaDate } from "../lib/bogotaTime";
import { useLanguage } from "../lib/i18n";
import { isTunneledAccess, pollInterval } from "../lib/networkProfile";
import { EXECUTION_STATUS_ORDER, visualStatusHex } from "../lib/status";
import type { DashboardSummary, Execution, ExecutionStatus, Project, Workflow } from "../lib/types";

const STATUS_ICON: Record<ExecutionStatus, LucideIcon> = {
  success: CheckCircle2,
  queued: Clock3,
  running: Loader2,
  failed: XCircle,
  pending: Clock3,
  cancelled: XCircle,
  paused: Clock3,
  skipped: Clock3,
};

function statusCount(statuses: Record<string, number> | undefined, status: ExecutionStatus) {
  return Number(statuses?.[status] ?? 0);
}

function percentage(value: number, total: number) {
  if (total <= 0) return 0;
  return Math.round((value / total) * 100);
}

function KpiCard({
  icon: Icon,
  label,
  value,
  caption,
  to,
  color,
  detailLabel,
}: {
  icon: LucideIcon;
  label: string;
  value: number | string;
  caption: string;
  to: string;
  color: string;
  detailLabel: string;
}) {
  return (
    <Link
      to={to}
      className="group relative overflow-hidden rounded-2xl border border-line p-4 shadow-card transition-colors duration-200 hover:border-line-strong hover:bg-bg-hover/35"
      style={{
        background: `linear-gradient(180deg, rgb(var(--bg-panel)) 0%, ${color}0f 100%)`,
      }}
    >
      <div
        className="absolute inset-x-0 top-0 h-0.5 opacity-80"
        style={{ backgroundColor: color }}
      />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase tracking-wide text-ink-secondary">{label}</div>
          <div className="mt-3 text-3xl font-bold leading-none text-ink-primary">
            {value}
          </div>
          <div className="mt-2 truncate text-xs text-ink-secondary">{caption}</div>
        </div>
        <div
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border"
          style={{ borderColor: `${color}33`, backgroundColor: `${color}18`, color }}
        >
          <Icon className="h-5 w-5" />
        </div>
      </div>
      <div className="mt-4 flex items-center gap-1 text-xs font-semibold text-ink-secondary transition-colors group-hover:text-ink-primary">
        {detailLabel} <ArrowRight className="h-3.5 w-3.5" />
      </div>
    </Link>
  );
}

function HealthBar({
  statuses,
  total,
}: {
  statuses: Record<string, number> | undefined;
  total: number;
}) {
  if (total <= 0) return <div className="h-2 rounded-full bg-bg-hover" />;

  return (
    <div className="flex h-2 overflow-hidden rounded-full bg-bg-hover">
      {EXECUTION_STATUS_ORDER.map((status) => {
        const count = statusCount(statuses, status);
        if (count <= 0) return null;
        return (
          <div
            key={status}
            style={{
              width: `${Math.max(4, percentage(count, total))}%`,
              backgroundColor: visualStatusHex(status),
            }}
          />
        );
      })}
    </div>
  );
}

function readinessTone(status: string | undefined) {
  if (!status) {
    return {
      label: "Calculando",
      color: "#0ea5e9",
      className: "border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300",
    };
  }
  if (status === "excellent") {
    return {
      label: "Excelente",
      color: "#10b981",
      className: "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300",
    };
  }
  if (status === "stable") {
    return {
      label: "Estable",
      color: "#0ea5e9",
      className: "border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300",
    };
  }
  if (status === "attention") {
    return {
      label: "Atención",
      color: "#f59e0b",
      className: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300",
    };
  }
  return {
    label: "Crítico",
    color: "#f43f5e",
    className: "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300",
  };
}

function actionTone(severity: "success" | "warning" | "error") {
  if (severity === "success") return "border-emerald-500/25 bg-emerald-500/10 text-emerald-300";
  if (severity === "warning") return "border-amber-500/25 bg-amber-500/10 text-amber-300";
  return "border-rose-500/25 bg-rose-500/10 text-rose-300";
}

function ExecutionIcon({ status }: { status: ExecutionStatus }) {
  const Icon = STATUS_ICON[status] ?? Activity;
  const color = visualStatusHex(status);
  return status === "running" ? (
    <Loader2 className="h-4 w-4 animate-spin" style={{ color }} />
  ) : (
    <Icon className="h-4 w-4" style={{ color }} />
  );
}

function WorkflowInitials({ workflow }: { workflow: Workflow }) {
  const initials =
    workflow.name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase()
      .slice(0, 2) || "WF";

  return (
    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-500/10 text-xs font-bold text-brand-300 ring-1 ring-brand-500/15">
      {initials}
    </div>
  );
}

function EmptyState({ title, action }: { title: string; action?: { label: string; to: string } }) {
  return (
    <div className="flex min-h-[150px] flex-col items-center justify-center rounded-xl border border-dashed border-line bg-bg-base/50 px-5 py-8 text-center">
      <div className="text-sm font-semibold text-ink-primary">{title}</div>
      {action && (
        <Link to={action.to} className="btn-primary mt-4">
          <CirclePlus className="h-4 w-4" />
          {action.label}
        </Link>
      )}
    </div>
  );
}

function RecentExecutionRow({
  execution,
  workflowName,
  language,
}: {
  execution: Execution;
  workflowName: string;
  language: "es" | "en";
}) {
  const color = visualStatusHex(execution.status);
  return (
    <Link
      to={`/executions/${execution.id}`}
      className="grid grid-cols-[32px_1fr_auto] items-center gap-3 rounded-xl border border-transparent px-3 py-3 transition-colors hover:border-line hover:bg-bg-hover"
    >
      <div
        className="flex h-8 w-8 items-center justify-center rounded-xl"
        style={{ backgroundColor: `${color}18` }}
      >
        <ExecutionIcon status={execution.status} />
      </div>
      <div className="min-w-0">
        <div className="truncate text-sm font-semibold text-ink-primary">
          #{execution.id} · {workflowName}
        </div>
        <div className="mt-1 truncate text-xs text-ink-secondary">
          {formatDate(execution.started_at, language)} ·{" "}
          {formatDuration(execution.started_at, execution.finished_at)}
        </div>
      </div>
      <StatusBadge status={execution.status} />
    </Link>
  );
}

function OperationalPanel({
  title,
  icon: Icon,
  action,
  children,
}: {
  title: string;
  icon: LucideIcon;
  action?: { label: string; to: string };
  children: ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-line bg-bg-panel p-4 shadow-card">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Icon className="h-4 w-4 text-brand-700 dark:text-brand-300" />
          <h2 className="text-sm font-semibold text-ink-primary">{title}</h2>
        </div>
        {action && (
          <Link className="text-xs font-semibold text-brand-700 hover:text-brand-800 dark:text-brand-300 dark:hover:text-brand-200" to={action.to}>
            {action.label}
          </Link>
        )}
      </div>
      <div className="mt-3">{children}</div>
    </section>
  );
}

export function Dashboard() {
  const { language, t } = useLanguage();
  const qc = useQueryClient();
  const isAdmin = false;
  const tr = (es: string, en: string) => (language === "en" ? en : es);
  const tunneledAccess = isTunneledAccess();

  const dashboard = useQuery({
    queryKey: ["dashboard-bootstrap"],
    queryFn: DashboardApi.bootstrap,
    refetchInterval: tunneledAccess ? false : pollInterval(10_000, 60_000),
    staleTime: tunneledAccess ? 5 * 60_000 : 10_000,
    gcTime: tunneledAccess ? 10 * 60_000 : 5 * 60_000,
  });

  const bootstrap = dashboard.data;
  const s = bootstrap?.summary;
  const stableWorkflowListRef = useRef<Workflow[]>([]);
  const stableProjectListRef = useRef<Project[]>([]);
  const queriedWorkflows = bootstrap?.workflows;
  const queriedProjects = bootstrap?.projects;
  const workflowList =
    dashboard.isFetching && (queriedWorkflows?.length ?? 0) === 0 && stableWorkflowListRef.current.length > 0
      ? stableWorkflowListRef.current
      : queriedWorkflows ?? stableWorkflowListRef.current;
  const projectList =
    dashboard.isFetching && (queriedProjects?.length ?? 0) === 0 && stableProjectListRef.current.length > 0
      ? stableProjectListRef.current
      : queriedProjects ?? stableProjectListRef.current;

  useEffect(() => {
    if (!bootstrap) return;
    // The dashboard already fetched these canonical lists. Seed their normal
    // query keys once so Projects, Schedules and Executions can paint
    // immediately when the user opens them next.
    if (qc.getQueryData(["workflows"]) === undefined) {
      qc.setQueryData(["workflows"], bootstrap.workflows);
    }
    if (qc.getQueryData(["projects"]) === undefined) {
      qc.setQueryData(["projects"], bootstrap.projects);
    }
  }, [bootstrap, qc]);

  useEffect(() => {
    if (!queriedWorkflows) return;
    if (queriedWorkflows.length > 0 || !dashboard.isFetching || stableWorkflowListRef.current.length === 0) {
      stableWorkflowListRef.current = queriedWorkflows;
    }
  }, [queriedWorkflows, dashboard.isFetching]);

  useEffect(() => {
    if (!queriedProjects) return;
    if (queriedProjects.length > 0 || !dashboard.isFetching || stableProjectListRef.current.length === 0) {
      stableProjectListRef.current = queriedProjects;
    }
  }, [queriedProjects, dashboard.isFetching]);

  const recentExecutions = bootstrap?.recent_executions ?? [];
  const workflowsById = useMemo(
    () => Object.fromEntries(workflowList.map((workflow) => [workflow.id, workflow])),
    [workflowList],
  );

  const totalExecutions = Object.values(s?.executions_by_status ?? {}).reduce(
    (total, count) => total + Number(count),
    0,
  );
  const successful = statusCount(s?.executions_by_status, "success");
  const failed = statusCount(s?.executions_by_status, "failed");
  const running = statusCount(s?.executions_by_status, "running");
  const latest = recentExecutions[0] ?? null;
  const workflowCount = Math.max(s?.workflows ?? 0, workflowList.length);
  const projectCount = Math.max(s?.projects ?? 0, projectList.length);
  const readiness = readinessTone(s?.readiness_status);
  const readinessScore = s?.readiness_score ?? 100;
  const operationalActions = s?.operational_actions ?? [];

  if (dashboard.isLoading && !bootstrap) {
    return (
      <PageLoading
        title={tr("Cargando dashboard", "Loading dashboard")}
        description={tr("Consolidando flujos, ejecuciones y señales operativas.", "Preparing workflows, executions, and operational signals.")}
      />
    );
  }

  const healthLabel =
    failed > 0
      ? tr("Revisar fallas", "Review failures")
      : running > 0
        ? tr("En ejecución", "Running")
        : tr("Todo estable", "All stable");
  const healthClass =
    failed > 0
      ? "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-400/45 dark:bg-rose-500/15 dark:text-rose-100"
      : running > 0
        ? "status-badge-running"
        : "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300";
  const healthColor =
    failed > 0
      ? "rgb(var(--color-error))"
      : running > 0
        ? "rgb(var(--color-node-running))"
        : "rgb(var(--color-success))";

  return (
    <div className="space-y-5">
      <div className="relative overflow-hidden rounded-2xl border border-line bg-bg-panel p-5 shadow-card">
        <div className="absolute inset-y-0 left-0 w-1 bg-brand-500" />
        <div className="absolute right-0 top-0 h-28 w-80 bg-gradient-to-bl from-brand-500/14 via-sky-500/8 to-transparent" />
        <div className="relative flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
              Dagflow
            </div>
            <h1 className="mt-2 text-3xl font-bold text-ink-primary"><T es={"Panel"} en={"Panel"} /></h1>
            <p className="mt-2 max-w-2xl text-sm text-ink-secondary">
              {tr(
                "Resumen claro de tus flujos, ejecuciones y señales operativas.",
                "A clear overview of workflows, executions, and operational signals.",
              )}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to="/workflows/new" className="new-entity-btn">
              <CirclePlus aria-hidden="true" />
              {tr("Nuevo flujo", "New workflow")}
            </Link>
            <Link to="/executions" className="btn-secondary">
              <PlayCircle className="h-4 w-4" />
              {tr("Ver ejecuciones", "View executions")}
            </Link>
          </div>
        </div>
      </div>

      <ResumeWorkspace />

      <section
        className="relative overflow-hidden rounded-2xl border border-line p-5 shadow-card"
        style={{
          background: `linear-gradient(180deg, rgb(var(--bg-panel)) 0%, ${healthColor}0d 100%)`,
        }}
      >
        <div className="absolute inset-x-0 top-0 h-0.5" style={{ backgroundColor: healthColor }} />
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold ${healthClass}`}
              >
                <span className="h-2 w-2 rounded-full bg-current" />
                {healthLabel}
              </span>
              <span className="text-xs text-ink-secondary">
                {tr(
                  `${totalExecutions} ejecuciones registradas`,
                  `${totalExecutions} registered executions`,
                )}
              </span>
            </div>
            <h2 className="mt-3 text-lg font-semibold text-ink-primary">
              {tr("Estado general", "Overall status")}
            </h2>
            <div className="mt-3 max-w-3xl">
              <HealthBar statuses={s?.executions_by_status} total={totalExecutions} />
            </div>
            <div className="mt-3 text-sm text-ink-secondary">
              {latest ? (
                <>
                  {tr("Última ejecución", "Latest execution")} #{latest.id} ·{" "}
                  {workflowsById[latest.workflow_id]?.name ?? tr("flujo", "workflow")} ·{" "}
                  {formatDate(latest.started_at, language)}
                </>
              ) : (
                tr("Aún no hay ejecuciones. Cuando corra un flujo, aparecerá aquí.", "No executions yet. Once a workflow runs, it will appear here.")
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 lg:w-[360px]">
            <div className="rounded-xl border border-line bg-bg-base/60 px-3 py-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-ink-secondary">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                OK
              </div>
              <div className="mt-1 text-2xl font-bold text-emerald-700 dark:text-emerald-300">{successful}</div>
            </div>
            <div className="rounded-xl border border-line bg-bg-base/60 px-3 py-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-ink-secondary">
                <span className="status-dot-running h-2 w-2 rounded-full" />
                {tr("En vivo", "Live")}
              </div>
              <div className="status-text-running mt-1 text-2xl font-bold">{running}</div>
            </div>
            <div className="rounded-xl border border-line bg-bg-base/60 px-3 py-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-ink-secondary">
                <span className="h-2 w-2 rounded-full bg-rose-400" />
                {tr("Fallas", "Failures")}
              </div>
              <div className="mt-1 text-2xl font-bold text-rose-700 dark:text-rose-300">{failed}</div>
            </div>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          icon={GitBranch}
          label={t("dashboard.workflows")}
          value={workflowCount}
          caption={tr("Flujos disponibles", "Available workflows")}
          to="/workflows"
          color="#6366f1"
          detailLabel={tr("Ver detalle", "View details")}
        />
        <KpiCard
          icon={Boxes}
          label={t("dashboard.projects")}
          value={projectCount}
          caption={tr("Proyectos conectados", "Connected projects")}
          to="/projects"
          color="#0ea5e9"
          detailLabel={tr("Ver detalle", "View details")}
        />
        <KpiCard
          icon={Calendar}
          label={t("dashboard.activeSchedules")}
          value={s?.active_schedules ?? 0}
          caption={tr("Calendarizaciones activas", "Active schedules")}
          to="/schedules"
          color="#f59e0b"
          detailLabel={tr("Ver detalle", "View details")}
        />
        <KpiCard
          icon={Activity}
          label={t("dashboard.executions")}
          value={totalExecutions}
          caption={`${successful} ok · ${failed} fail`}
          to="/executions"
          color="#0ea5e9"
          detailLabel={tr("Ver detalle", "View details")}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <OperationalPanel
          title={tr("Próximas rutinas", "Upcoming schedules")}
          icon={CalendarClock}
          action={{ label: tr("Calendario", "Calendar"), to: "/schedules" }}
        >
          {(s?.upcoming_schedules ?? []).length > 0 ? (
            <div className="space-y-2">
              {(s?.upcoming_schedules ?? []).map((schedule) => (
                <Link
                  key={schedule.id}
                  to="/schedules"
                  className="block rounded-xl border border-line bg-bg-input/45 px-3 py-3 transition-colors hover:border-line-strong hover:bg-bg-hover"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-ink-primary">{schedule.name}</div>
                      <div className="mt-1 truncate text-xs text-ink-secondary">
                        {schedule.workflow_name} · {describeFrequency(schedule)}
                      </div>
                    </div>
                    <span className="rounded-full border border-line bg-bg-base px-2 py-0.5 text-[10px] font-semibold uppercase text-ink-secondary">
                      {schedule.execution_mode}
                    </span>
                  </div>
                  <div className="mt-2 text-xs text-ink-secondary">
                    {tr("Próxima", "Next")}: <span className="font-medium text-ink-primary">{formatBogotaDate(schedule.next_run_at, language)}</span>
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-line bg-bg-input/40 p-4 text-sm text-ink-secondary">
              {tr("No hay rutinas activas próximas.", "No upcoming active schedules.")}
            </div>
          )}
        </OperationalPanel>

        <OperationalPanel
          title={tr("Fallas recientes", "Recent failures")}
          icon={FileWarning}
          action={{ label: tr("Ejecuciones", "Executions"), to: "/executions" }}
        >
          {(s?.recent_failures ?? []).length > 0 ? (
            <div className="space-y-2">
              {(s?.recent_failures ?? []).map((failure) => (
                <Link
                  key={failure.id}
                  to={`/executions/${failure.id}`}
                  className="block rounded-xl border border-rose-300 bg-rose-50 px-3 py-3 text-rose-950 shadow-sm transition-colors hover:border-rose-400 hover:bg-rose-100/80 dark:border-rose-400/45 dark:bg-rose-500/15 dark:text-rose-50 dark:hover:border-rose-300/70 dark:hover:bg-rose-500/20"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-rose-950 dark:text-rose-50">
                        #{failure.id} · {failure.workflow_name}
                      </div>
                      <div className="mt-1 truncate text-xs font-medium text-rose-800 dark:text-rose-200">
                        {formatDate(failure.started_at ?? failure.created_at, language)}
                      </div>
                    </div>
                    <XCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-300" />
                  </div>
                  {failure.error_message && (
                    <div className="mt-2 line-clamp-2 text-xs font-medium leading-5 text-rose-800 dark:text-rose-200">{failure.error_message}</div>
                  )}
                </Link>
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-4 text-sm text-emerald-700 dark:text-emerald-300">
              {tr("Sin fallas recientes registradas.", "No recent failures recorded.")}
            </div>
          )}
        </OperationalPanel>

        <OperationalPanel
          title={tr("Entorno local", "Local environment")}
          icon={ShieldCheck}
        >
          <div className="space-y-2">
            <Link
              to="/projects"
              className="flex items-center justify-between rounded-xl border border-line bg-bg-input/45 px-3 py-3 transition-colors hover:border-line-strong hover:bg-bg-hover"
            >
              <div>
                <div className="text-sm font-semibold text-ink-primary">
                  {tr("Rutas y proyectos", "Paths and projects")}
                </div>
                <div className="mt-1 text-xs text-ink-secondary">
                  {tr("Dagflow trabaja directamente con rutas de este equipo.", "Dagflow works directly with this computer's paths.")}
                </div>
              </div>
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-300">
                local
              </span>
            </Link>
            <Link
              to="/schedules"
              className="flex items-center justify-between rounded-xl border border-line bg-bg-input/45 px-3 py-3 transition-colors hover:border-line-strong hover:bg-bg-hover"
            >
              <div>
                <div className="text-sm font-semibold text-ink-primary">
                  {tr("Exportaciones de malla", "Mesh exports")}
                </div>
                <div className="mt-1 text-xs text-ink-secondary">
                  {tr("Comparte un JSON para que otra persona importe y ajuste el flujo.", "Share JSON so another person can import and adjust the flow.")}
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-ink-muted" />
            </Link>
          </div>
        </OperationalPanel>
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_430px]">
        <section className="relative overflow-hidden rounded-2xl border border-line bg-bg-panel shadow-card">
          <div className="absolute inset-x-0 top-0 h-0.5 bg-brand-500/80" />
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <h2 className="text-sm font-semibold text-ink-primary">
              {tr("Flujos", "Workflows")}
            </h2>
            <Link to="/workflows" className="text-xs font-semibold text-brand-300 hover:text-brand-200">
              {t("dashboard.viewAll")}
            </Link>
          </div>
          <div className="p-2">
            {workflowList.length === 0 ? (
              <EmptyState
                title={tr("Todavía no hay flujos", "No workflows yet")}
                action={{ label: tr("Crear flujo", "Create workflow"), to: "/workflows" }}
              />
            ) : (
              <div className="grid gap-1">
                {workflowList.slice(0, 8).map((workflow) => {
                  const last = s?.last_execution_per_workflow?.[String(workflow.id)];
                  const count = s?.executions_per_workflow?.[String(workflow.id)] ?? 0;
                  const statusColor = last ? visualStatusHex(last.status) : visualStatusHex("running");
                  return (
                    <Link
                      key={workflow.id}
                      to={`/workflows/${workflow.id}`}
                      className="relative grid grid-cols-[auto_1fr_auto] items-center gap-3 overflow-hidden rounded-xl border border-transparent px-3 py-3 transition-colors hover:border-line hover:bg-bg-hover"
                    >
                      <span
                        className="absolute bottom-2 left-0 top-2 w-1 rounded-r-full"
                        style={{ backgroundColor: statusColor }}
                      />
                      <WorkflowInitials workflow={workflow} />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-ink-primary">
                          {workflow.name}
                        </div>
                        <div className="mt-1 truncate text-xs text-ink-secondary">
                          {tr(`${count} ejecuciones`, `${count} executions`)} ·{" "}
                          {last
                            ? formatDate(last.started_at, language)
                            : tr("sin ejecuciones", "no executions")}
                        </div>
                      </div>
                      {last ? (
                        <StatusBadge status={last.status} />
                      ) : (
                        <span className="text-xs text-ink-muted">{tr("Nuevo", "New")}</span>
                      )}
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        <section className="relative overflow-hidden rounded-2xl border border-line bg-bg-panel shadow-card">
          <div className="absolute inset-x-0 top-0 h-0.5 bg-sky-400/80" />
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <h2 className="text-sm font-semibold text-ink-primary">
              {t("dashboard.latestExecutions")}
            </h2>
            <Link to="/executions" className="text-xs font-semibold text-brand-300 hover:text-brand-200">
              {t("dashboard.viewAllExecutions")}
            </Link>
          </div>
          <div className="p-2">
            {recentExecutions.length === 0 ? (
              <EmptyState title={t("dashboard.noRecentExecutions")} />
            ) : (
              <div className="grid gap-1">
                {recentExecutions.map((execution) => (
                  <RecentExecutionRow
                    key={execution.id}
                    execution={execution}
                    workflowName={
                      workflowsById[execution.workflow_id]?.name ??
                      t("dashboard.workflowFallback").replace("{id}", String(execution.workflow_id))
                    }
                    language={language}
                  />
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
