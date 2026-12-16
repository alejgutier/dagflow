import { T, useTr } from "../../lib/i18n";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Ban,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  CircleDot,
  Clock3,
  ExternalLink,
  Hash,
  Inbox,
  MessageSquareText,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import clsx from "clsx";

import { EmptyState } from "../../components/EmptyState";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { PageLoading } from "../../components/PageLoading";
import { PageHeader } from "../../components/PageHeader";
import { useToast } from "../../components/Toast";
import { RequestsApi } from "../../lib/api";
import { friendlyErrorMessage } from "../../lib/errors";
import { describeFrequency, formatDate } from "../../lib/format";
import { formatBogotaDate } from "../../lib/bogotaTime";
import { isTunneledAccess } from "../../lib/networkProfile";
import type { AdminRequest, AdminRequestStatus, Schedule, Workflow } from "../../lib/types";

const STATUS_LABELS: Record<AdminRequestStatus, string> = {
  pending: "Pendiente",
  in_progress: "En proceso",
  approved: "Aprobada",
  configured: "Configurada",
  rejected: "Rechazada",
  cancelled: "Cancelada",
};

const FILTERS: Array<{ value: AdminRequestStatus | ""; label: string }> = [
  { value: "", label: "Todas" },
  { value: "pending", label: "Pendientes" },
  { value: "in_progress", label: "En proceso" },
  { value: "configured", label: "Configuradas" },
  { value: "approved", label: "Aprobadas" },
  { value: "rejected", label: "Rechazadas" },
  { value: "cancelled", label: "Canceladas" },
];

function statusTone(status: AdminRequestStatus) {
  switch (status) {
    case "configured":
    case "approved":
      return "border-emerald-500/30 bg-emerald-500/10 text-emerald-300";
    case "pending":
      return "border-amber-500/35 bg-amber-500/10 text-amber-300";
    case "in_progress":
      return "border-sky-500/35 bg-sky-500/10 text-sky-300";
    case "rejected":
      return "border-rose-500/35 bg-rose-500/10 text-rose-300";
    case "cancelled":
      return "border-line bg-bg-hover text-ink-secondary";
    default:
      return "border-line bg-bg-hover text-ink-secondary";
  }
}

function statusIcon(status: AdminRequestStatus) {
  if (status === "configured" || status === "approved") return CheckCircle2;
  if (status === "rejected") return XCircle;
  if (status === "cancelled") return Ban;
  if (status === "in_progress") return RefreshCw;
  return Clock3;
}

function requestTypeLabel(request: AdminRequest) {
  if (request.request_type === "mesh_configuration") return "Calendarización en malla";
  return "Ejecución en malla";
}

function requestScheduleSummary(request: AdminRequest) {
  const payload = request.payload ?? {};
  const frequency = String(payload.frequency ?? "");
  const cron = String(payload.cron_expression ?? "");
  if (frequency === "cron" && cron) return `cron · ${cron}`;
  if (frequency) return frequency;
  return "Sin frecuencia registrada";
}

function reviewerLabel(request: AdminRequest) {
  return request.reviewer_full_name || request.reviewer_username || "Sin revisor asignado";
}

function countByStatus(requests: AdminRequest[], statuses: AdminRequestStatus[]) {
  const set = new Set(statuses);
  return requests.filter((request) => set.has(request.status)).length;
}

function StatCard({
  icon: Icon,
  label,
  value,
  tone,
}: {
  icon: typeof Clock3;
  label: string;
  value: number;
  tone: string;
}) {
  return (
    <div className="rounded-lg border border-line bg-bg-panel p-4 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
            {label}
          </div>
          <div className="mt-2 text-2xl font-semibold text-ink-primary">{value}</div>
        </div>
        <div className={clsx("flex h-10 w-10 items-center justify-center rounded-lg border", tone)}>
          <Icon className="h-4 w-4" />
        </div>
      </div>
    </div>
  );
}

function requestPublicId(request: AdminRequest) {
  return request.request_uid || `REQ-SRV-${request.id}`;
}

function RequestRow({
  request,
  workflowName,
  expanded,
  onToggle,
  onCancel,
}: {
  request: AdminRequest;
  workflowName: string;
  expanded: boolean;
  onToggle: () => void;
  onCancel: (request: AdminRequest) => void;
}) {
  const tr = useTr();
  const Icon = statusIcon(request.status);
  const canCancel = request.status === "pending" || request.status === "in_progress";
  const publicId = requestPublicId(request);
  return (
    <article className="rounded-lg border border-line bg-bg-panel shadow-sm transition-colors hover:border-line-strong hover:bg-bg-hover/45">
      <div className="flex flex-col gap-3 p-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex min-w-0 gap-3">
          <button
            type="button"
            className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-line bg-bg-input text-ink-secondary transition hover:border-line-strong hover:bg-bg-hover hover:text-ink-primary"
            onClick={onToggle}
            aria-expanded={expanded}
            aria-label={expanded ? tr("Contraer solicitud", "Collapse request") : tr("Expandir solicitud", "Expand request")}
            title={expanded ? tr("Contraer solicitud", "Collapse request") : tr("Expandir solicitud", "Expand request")}
          >
            {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className={clsx("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold", statusTone(request.status))}>
                <Icon className={clsx("h-3.5 w-3.5", request.status === "in_progress" && "animate-spin")} />
                {STATUS_LABELS[request.status]}
              </span>
              <span className="rounded-full border border-line bg-bg-hover px-2.5 py-1 text-[11px] font-semibold text-ink-secondary">
                {requestTypeLabel(request)}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-500/25 bg-brand-500/10 px-2.5 py-1 font-mono text-[10px] font-semibold text-brand-300">
                <Hash className="h-3 w-3" />
                {publicId}
              </span>
            </div>
            <h3 className="mt-3 text-sm font-semibold text-ink-primary">{request.title}</h3>
            <div className="mt-1 text-xs text-ink-secondary">
              {workflowName} · {requestScheduleSummary(request)}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button className="btn-secondary" type="button" onClick={onToggle}>
            {expanded ? tr("Ocultar detalle", "Hide detail") : tr("Ver detalle", "See detail")}
          </button>
          {request.workflow_id && (
            <Link className="btn-secondary" to={`/workflows/${request.workflow_id}`}>
              <T es={"Abrir flujo"} en={"Open flow"} /> <ExternalLink className="h-3.5 w-3.5" />
            </Link>
          )}
          {canCancel && (
            <button className="btn-ghost text-rose-300 hover:bg-rose-500/10" onClick={() => onCancel(request)}>
              <T es={"Cancelar"} en={"Cancel"} />
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="border-t border-line px-4 pb-4 pt-3">
          {request.message && (
            <p className="rounded-md border border-line bg-bg-input px-3 py-2 text-sm text-ink-secondary">
              {request.message}
            </p>
          )}

          <div className="mt-3 grid gap-3 md:grid-cols-3">
            <div className="rounded-md border border-line bg-bg-input/55 p-3">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
                <T es={"Creada"} en={"Created"} />
              </div>
              <div className="mt-1 text-xs text-ink-secondary">{formatDate(request.created_at)}</div>
            </div>
            <div className="rounded-md border border-line bg-bg-input/55 p-3">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
                <T es={"Revisada"} en={"Revised"} />
              </div>
              <div className="mt-1 text-xs text-ink-secondary">{formatDate(request.reviewed_at)}</div>
              {request.reviewer_id && (
                <div className="mt-1 truncate text-[11px] font-medium text-ink-primary">
                  {reviewerLabel(request)}
                </div>
              )}
            </div>
            <div className="rounded-md border border-line bg-bg-input/55 p-3">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
                <T es={"Cronograma"} en={"Schedule"} />
              </div>
              <div className="mt-1 text-xs text-ink-secondary">
                {request.schedule_id ? `#${request.schedule_id}` : tr("No creado todavía", "Not created yet")}
              </div>
            </div>
          </div>

          <div className="mt-3 rounded-md border border-line bg-bg-input/45 p-3">
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
              <MessageSquareText className="h-3.5 w-3.5" />
              <T es={"Comentario del admin"} en={"admin comment"} />
            </div>
            <p className="mt-1 text-sm text-ink-secondary">
              {request.review_comment || tr("Todavía no hay respuesta del administrador.", "Still no response from the administrator.")}
            </p>
          </div>
        </div>
      )}
    </article>
  );
}

function ScheduleCard({
  schedule,
  workflowName,
}: {
  schedule: Schedule;
  workflowName: string;
}) {
  const tr = useTr();
  return (
    <div className="rounded-lg border border-line bg-bg-panel p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className={clsx(
              "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold",
              schedule.is_active
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-line bg-bg-hover text-ink-secondary",
            )}>
              <CircleDot className="h-3.5 w-3.5" />
              {schedule.is_active ? "Activa" : "Pausada"}
            </span>
            {schedule.execution_mode === "mesh" && (
              <span className="rounded-full border border-brand-500/30 bg-brand-500/10 px-2.5 py-1 text-[11px] font-semibold text-brand-300">
                <T es={"malla"} en={"mesh"} />
              </span>
            )}
          </div>
          <h3 className="mt-3 truncate text-sm font-semibold text-ink-primary">{schedule.name}</h3>
          <div className="mt-1 text-xs text-ink-secondary">{workflowName}</div>
        </div>
        <Link className="btn-ghost" to={`/workflows/${schedule.workflow_id}`} title={tr("Abrir flujo", "Open flow")}>
          <ExternalLink className="h-4 w-4" />
        </Link>
      </div>
      <div className="mt-4 space-y-2 text-xs text-ink-secondary">
        <div className="flex items-center justify-between gap-3">
          <span><T es={"Frecuencia"} en={"Frequency"} /></span>
          <span className="font-medium text-ink-primary">{describeFrequency(schedule)}</span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span><T es={"Próxima ejecución"} en={"Next execution"} /></span>
          <span className="font-medium text-ink-primary">{formatBogotaDate(schedule.next_run_at)}</span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span><T es={"Última ejecución"} en={"Last run"} /></span>
          <span className="font-medium text-ink-primary">{formatBogotaDate(schedule.last_run_at)}</span>
        </div>
      </div>
    </div>
  );
}

export function MyRequestsPage() {
  const tr = useTr();
  const qc = useQueryClient();
  const toast = useToast();
  const tunneledAccess = isTunneledAccess();
  const [status, setStatus] = useState<AdminRequestStatus | "">("");
  const [cancelTarget, setCancelTarget] = useState<AdminRequest | null>(null);
  const [expandedRequestIds, setExpandedRequestIds] = useState<Set<number>>(() => new Set());
  const cachedRequests = qc.getQueryData<AdminRequest[]>(["my-requests", "all"]);
  const cachedSchedules = qc.getQueryData<Schedule[]>(["schedules"]);
  const cachedWorkflows = qc.getQueryData<Workflow[]>(["workflows"]);
  const summary = useQuery({
    queryKey: ["my-requests-summary"],
    queryFn: RequestsApi.summary,
    staleTime: tunneledAccess ? 10 * 60_000 : 30_000,
    placeholderData:
      cachedRequests || cachedSchedules || cachedWorkflows
        ? {
            requests: cachedRequests ?? [],
            schedules: cachedSchedules ?? [],
            workflows: cachedWorkflows ?? [],
          }
        : undefined,
    refetchOnWindowFocus: !tunneledAccess,
  });

  useEffect(() => {
    if (!summary.data) return;
    qc.setQueryData(["my-requests", "all"], summary.data.requests);
    qc.setQueryData(["schedules"], summary.data.schedules);
    qc.setQueryData(["workflows"], summary.data.workflows);
  }, [qc, summary.data]);

  const initialRequestsLoading = summary.isLoading && !summary.data;
  const initialSchedulesLoading = summary.isLoading && !summary.data;

  const workflowsById = useMemo(
    () => Object.fromEntries((summary.data?.workflows ?? []).map((workflow) => [workflow.id, workflow])),
    [summary.data?.workflows],
  );

  const activeSchedules = (summary.data?.schedules ?? []).filter((schedule) => schedule.is_active);
  const requestStats = summary.data?.requests ?? [];
  const requestRows = useMemo(
    () => (status ? requestStats.filter((request) => request.status === status) : requestStats),
    [requestStats, status],
  );
  const allVisibleExpanded =
    requestRows.length > 0 && requestRows.every((request) => expandedRequestIds.has(request.id));
  const toggleAllVisible = () => {
    if (allVisibleExpanded) {
      setExpandedRequestIds(new Set());
      return;
    }
    setExpandedRequestIds(new Set(requestRows.map((request) => request.id)));
  };
  const toggleRequest = (requestId: number) => {
    setExpandedRequestIds((current) => {
      const next = new Set(current);
      if (next.has(requestId)) {
        next.delete(requestId);
      } else {
        next.add(requestId);
      }
      return next;
    });
  };

  const cancelMutation = useMutation({
    mutationFn: (request: AdminRequest) =>
      RequestsApi.cancel(request.id, "Cancelada por el solicitante desde Mis solicitudes."),
    onSuccess: () => {
      toast.success(tr("Solicitud cancelada", "Request cancelled"));
      setCancelTarget(null);
      qc.invalidateQueries({ queryKey: ["my-requests-summary"] });
      qc.invalidateQueries({ queryKey: ["my-requests"] });
      qc.invalidateQueries({ queryKey: ["schedules"] });
      qc.invalidateQueries({ queryKey: ["schedule-calendar"] });
    },
    onError: (error) => {
      toast.error(tr("No se pudo cancelar", "Could not cancel"), friendlyErrorMessage(error, "Intenta nuevamente."));
    },
  });

  return (
    <>
      <PageHeader
        title={tr("Mis solicitudes", "My requests")}
        subtitle={tr("Consulta aprobaciones de malla, comentarios del admin y rutinas calendarizadas que quedaron bajo control operativo.", "Consult mesh approvals, admin comments and scheduled routines that remained under operational control.")}
        actions={
          <Link className="btn-secondary" to="/schedules">
            <CalendarClock className="h-4 w-4" /> <T es={"Ver calendario"} en={"See calendar"} />
          </Link>
        }
      />

      <div className="mb-5 grid gap-3 md:grid-cols-4">
        <StatCard
          icon={Clock3}
          label={tr("Pendientes", "Pending")}
          value={countByStatus(requestStats, ["pending", "in_progress"])}
          tone="border-amber-500/30 bg-amber-500/10 text-amber-300"
        />
        <StatCard
          icon={CheckCircle2}
          label={tr("Aprobadas", "Approved")}
          value={countByStatus(requestStats, ["approved", "configured"])}
          tone="border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
        />
        <StatCard
          icon={XCircle}
          label={tr("Cerradas", "Closed")}
          value={countByStatus(requestStats, ["rejected", "cancelled"])}
          tone="border-rose-500/30 bg-rose-500/10 text-rose-300"
        />
        <StatCard
          icon={CalendarClock}
          label={tr("Rutinas activas", "Active schedules")}
          value={activeSchedules.length}
          tone="border-brand-500/30 bg-brand-500/10 text-brand-300"
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(340px,0.65fr)]">
        <section className="card p-0">
          <div className="flex flex-col gap-3 border-b border-line p-4 md:flex-row md:items-center md:justify-between">
            <div>
              <h2 className="text-sm font-semibold text-ink-primary"><T es={"Trazabilidad de solicitudes"} en={"Request traceability"} /></h2>
              <p className="mt-1 text-xs text-ink-secondary">
                <T es={"Una solicitud se envía una sola vez; la frecuencia solo aplica cuando el admin la configura."} en={"A request is submitted only once; The frequency only applies when the admin configures it."} />
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {requestRows.length > 0 && (
                <button className="btn-secondary" type="button" onClick={toggleAllVisible}>
                  {allVisibleExpanded ? tr("Contraer todo", "Collapse all") : "Expandir todo"}
                </button>
              )}
              <select
                value={status}
                onChange={(event) => setStatus(event.target.value as AdminRequestStatus | "")}
                className="input max-w-[220px]"
              >
                {FILTERS.map((filter) => (
                  <option key={filter.value || "all"} value={filter.value}>
                    {filter.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-3 p-4">
            {summary.isError && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-200">
                <T es={"No se pudieron cargar tus solicitudes:"} en={"Your requests could not be loaded:"} /> {friendlyErrorMessage(summary.error, "Error desconocido.")}
              </div>
            )}
            {initialRequestsLoading ? (
              <PageLoading
                variant="panel"
                title={tr("Cargando solicitudes", "Loading requests")}
                description={tr("Consultando trazabilidad, estados y comentarios del admin.", "Consulting traceability, status and admin comments.")}
              />
            ) : requestRows.length > 0 ? (
              requestRows.map((request) => (
                <RequestRow
                  key={request.request_uid || request.id}
                  request={request}
                  workflowName={
                    request.workflow_id
                      ? workflowsById[request.workflow_id]?.name ?? `flujo ${request.workflow_id}`
                      : "Flujo no disponible"
                  }
                  expanded={expandedRequestIds.has(request.id)}
                  onToggle={() => toggleRequest(request.id)}
                  onCancel={setCancelTarget}
                />
              ))
            ) : (
              <EmptyState
                title={tr("Sin solicitudes para este filtro", "No requests for this filter")}
                description={tr("Cuando pidas calendarizaciones en malla o aprobaciones, aparecerán aquí con su estado y respuesta.", "When you request mesh schedules or approvals, they will appear here with their status and response.")}
                illustration={<Inbox className="h-12 w-12 text-brand-300" />}
              />
            )}
          </div>
        </section>

        <aside className="space-y-4">
          <section className="card p-4">
            <div className="flex items-center gap-2">
              <Clock3 className="h-4 w-4 text-amber-300" />
              <h2 className="text-sm font-semibold text-ink-primary"><T es={"Estados de aprobación"} en={"Approval statuses"} /></h2>
            </div>
            <div className="mt-4 space-y-3">
              {[
                ["pending", tr("Pendiente", "Pending"), tr("El admin aún no la ha tomado.", "The admin hasn't taken it yet.")],
                ["in_progress", tr("En proceso", "In progress"), tr("El admin está validando recursos y entorno.", "The admin is validating resources and environment.")],
                ["configured", tr("Configurada", "Configured"), tr("La rutina ya quedó activa en malla/admin.", "The routine is already active in mesh/admin.")],
                ["rejected", tr("Rechazada", "Rejected"), tr("El admin dejó una razón o comentario.", "The admin left a reason or comment.")],
              ].map(([key, label, description]) => {
                const Icon = statusIcon(key as AdminRequestStatus);
                return (
                  <div key={key} className="flex gap-3 rounded-lg border border-line bg-bg-input/45 p-3">
                    <span className={clsx("mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border", statusTone(key as AdminRequestStatus))}>
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <div>
                      <div className="text-xs font-semibold text-ink-primary">{label}</div>
                      <div className="mt-1 text-xs leading-5 text-ink-secondary">{description}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="card p-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-brand-300" />
              <h2 className="text-sm font-semibold text-ink-primary"><T es={"Rutinas calendarizadas"} en={"Scheduled routines"} /></h2>
            </div>
            <p className="mt-1 text-xs leading-5 text-ink-secondary">
              <T es={"Incluye schedules locales y de malla asociados a flujos donde conservas acceso."} en={"Includes local and mesh schedules associated with flows where you retain access."} />
            </p>
            <div className="mt-4 space-y-3">
              {initialSchedulesLoading ? (
                <PageLoading
                  variant="panel"
                  title={tr("Cargando rutinas", "Loading routines")}
                  description={tr("Consultando calendarizaciones activas y próximas ejecuciones.", "Consulting active schedules and upcoming executions.")}
                />
              ) : activeSchedules.length > 0 ? (
                activeSchedules.map((schedule) => (
                  <ScheduleCard
                    key={schedule.id}
                    schedule={schedule}
                    workflowName={workflowsById[schedule.workflow_id]?.name ?? `flujo ${schedule.workflow_id}`}
                  />
                ))
              ) : (
                <div className="rounded-lg border border-dashed border-line bg-bg-input/45 p-4 text-sm text-ink-secondary">
                  <T es={"No tienes rutinas activas en este momento."} en={"You have no active routines at this time."} />
                </div>
              )}
            </div>
          </section>
        </aside>
      </div>

      <ConfirmDialog
        open={cancelTarget !== null}
        title={tr("Cancelar solicitud", "Cancel request")}
        description={
          cancelTarget
            ? tr(`Se cancelará "${cancelTarget.title}". Si era una calendarización de malla, no se activará hasta que vuelvas a solicitarla.`, `"${cancelTarget.title}" will be cancelled. If it was a mesh schedule, it won't activate until you request it again.`)
            : ""
        }
        tone="warning"
        confirmLabel={cancelMutation.isPending ? "Cancelando..." : tr("Cancelar solicitud", "Cancel request")}
        loading={cancelMutation.isPending}
        onCancel={() => setCancelTarget(null)}
        onConfirm={() => {
          if (cancelTarget) cancelMutation.mutate(cancelTarget);
        }}
      />
    </>
  );
}
