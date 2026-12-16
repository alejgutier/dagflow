import { useListDetail } from "../../hooks/useListDetail";
import { useListPreference, useListScroll } from "../../hooks/useListContext";
import { useRememberOpened } from "../../hooks/useWorkspacePreferences";
import { T, useTr } from "../../lib/i18n";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import {
  Plus,
  Pencil,
  Trash2,
  Play,
  Pause,
  CalendarDays,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  History,
  List,
  Download,
  Boxes,
  GitBranch,
} from "lucide-react";

import { SchedulesApi, WorkflowsApi } from "../../lib/api";
import { PageHeader } from "../../components/PageHeader";
import { EmptyState } from "../../components/EmptyState";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Modal } from "../../components/Modal";
import { PageLoading } from "../../components/PageLoading";
import { ScheduleActivityPanel } from "./ScheduleActivityPanel";
import { validScheduleDay } from "../../lib/scheduleActivity";
import { positiveId } from "../../lib/workspaceNavigation";
import { ScheduleForm } from "./ScheduleForm";
import { describeFrequency, formatExecutionLogicalDate } from "../../lib/format";
import { DraftModal } from "../../components/DraftModal";
import { ListLoadError } from "../../components/ListLoadError";
import {
  BOGOTA_TIME_ZONE_LABEL,
  bogotaDayKey,
  bogotaTimeLabel,
  bogotaTodayCivilDate,
  civilDateTimeFromBogotaNow,
  formatBogotaDate,
} from "../../lib/bogotaTime";
import { friendlyErrorMessage } from "../../lib/errors";
import { isTunneledAccess } from "../../lib/networkProfile";
import { useToast } from "../../components/Toast";
import type {
  Schedule,
  ScheduleBackfillResponse,
  ScheduleCalendarEvent,
} from "../../lib/types";

const MONTHS_ES = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];
const WEEKDAYS_ES = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

function startOfMonth(date: Date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

function endOfMonth(date: Date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0, 23, 59, 59, 999));
}

function addMonths(date: Date, amount: number) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + amount, 1));
}

function toApiDate(date: Date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  const ss = String(date.getUTCSeconds()).padStart(2, "0");
  return `${y}-${m}-${d}T${hh}:${mm}:${ss}`;
}

function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function downloadJson(filename: string, data: unknown) {
  downloadBlob(
    filename,
    new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json",
    }),
  );
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/(^_+|_+$)/g, "") || "schedule";
}

function defaultBackfillWindow() {
  const end = civilDateTimeFromBogotaNow();
  end.setUTCSeconds(0, 0);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - 7);
  return {
    start: toApiDate(start),
    end: toApiDate(end),
  };
}

function dayKey(date: Date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function monthGridDays(month: Date) {
  const first = startOfMonth(month);
  const last = endOfMonth(month);
  const startOffset = (first.getUTCDay() + 6) % 7;
  const gridStart = new Date(first);
  gridStart.setUTCDate(first.getUTCDate() - startOffset);
  const endOffset = 6 - ((last.getUTCDay() + 6) % 7);
  const gridEnd = new Date(last);
  gridEnd.setUTCDate(last.getUTCDate() + endOffset);

  const days: Date[] = [];
  const cursor = new Date(gridStart);
  while (cursor <= gridEnd) {
    days.push(new Date(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

interface CalendarWorkflowGroup {
  id: string;
  workflow_id: number;
  workflow_name: string;
  starts_at: string;
  events: ScheduleCalendarEvent[];
  execution_id: number | null;
  hasPlanned: boolean;
  hasExecution: boolean;
  hasRunning: boolean;
  hasFailed: boolean;
  hasSuccess: boolean;
}

function groupTone(group: CalendarWorkflowGroup) {
  if (group.hasPlanned && group.hasExecution) return "border-line bg-bg-hover text-ink-primary";
  if (group.hasExecution) return "border-teal-500/35 bg-teal-500/10 text-teal-300";
  if (group.hasPlanned) return "border-brand-500/35 bg-brand-500/10 text-brand-300";
  return "border-line bg-bg-hover text-ink-secondary";
}

function eventKindTone(kind: ScheduleCalendarEvent["kind"]) {
  if (kind === "execution") return "border-teal-500/35 bg-teal-500/10 text-teal-300";
  return "border-brand-500/35 bg-brand-500/10 text-brand-300";
}

function eventKindLabel(kind: ScheduleCalendarEvent["kind"]) {
  return kind === "execution" ? "Ejecución" : "Calendarización";
}

function eventTime(value: string) {
  return bogotaTimeLabel(value, "es", true);
}

function groupDayEvents(events: ScheduleCalendarEvent[]) {
  const byWorkflow = new Map<number, ScheduleCalendarEvent[]>();
  for (const event of events) {
    byWorkflow.set(event.workflow_id, [...(byWorkflow.get(event.workflow_id) ?? []), event]);
  }
  return [...byWorkflow.entries()]
    .map(([workflowId, groupEvents]) => {
      const sorted = [...groupEvents].sort((a, b) => a.starts_at.localeCompare(b.starts_at));
      const latestExecution = [...sorted]
        .reverse()
        .find((event) => event.execution_id !== null);
      return {
        id: `${bogotaDayKey(sorted[0].starts_at)}-${workflowId}`,
        workflow_id: workflowId,
        workflow_name: sorted[0].workflow_name,
        starts_at: sorted[0].starts_at,
        events: sorted,
        execution_id: latestExecution?.execution_id ?? null,
        hasPlanned: sorted.some((event) => event.kind === "planned"),
        hasExecution: sorted.some((event) => event.kind === "execution"),
        hasRunning: sorted.some((event) => event.status === "running" || event.status === "queued" || event.status === "paused"),
        hasFailed: sorted.some((event) => event.status === "failed"),
        hasSuccess: sorted.some((event) => event.status === "success"),
      } satisfies CalendarWorkflowGroup;
    })
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
}

function CalendarWorkflowPill({
  group,
  onSelect,
}: {
  group: CalendarWorkflowGroup;
  onSelect: (group: CalendarWorkflowGroup) => void;
}) {

  return (
    <button
      type="button"
      onClick={() => onSelect(group)}
      className={`block w-full min-w-0 rounded border px-2 py-1.5 text-left text-[12px] font-semibold ${groupTone(group)}`}
      title={`${group.workflow_name} · ${group.events.length} evento(s)`}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        {group.hasPlanned && (
          <span className="h-2 w-2 shrink-0 rounded-full bg-brand-400" aria-hidden="true" />
        )}
        {group.hasExecution && (
          <span className="h-2 w-2 shrink-0 rounded-full bg-teal-400" aria-hidden="true" />
        )}
        <span className="block truncate">{group.workflow_name}</span>
      </span>
    </button>
  );
}

function CalendarLegend() {
  return (
    <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-ink-secondary">
      <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-500/30 bg-brand-500/10 px-2.5 py-1 text-brand-300">
        <span className="h-2 w-2 rounded-full bg-brand-400" aria-hidden="true" />
        <T es={"Calendarizaciones"} en={"Schedules"} />
      </span>
      <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-500/30 bg-teal-500/10 px-2.5 py-1 text-teal-300">
        <span className="h-2 w-2 rounded-full bg-teal-400" aria-hidden="true" />
        <T es={"Ejecuciones"} en={"Executions"} />
      </span>
    </div>
  );
}

function BackfillModal({
  schedule,
  workflowName,
  onClose,
}: {
  schedule: Schedule;
  workflowName: string;
  onClose: () => void;
}) {
  const tr = useTr();
  const qc = useQueryClient();
  const defaults = defaultBackfillWindow();
  const [start, setStart] = useState(defaults.start);
  const [end, setEnd] = useState(defaults.end);
  const [skipExisting, setSkipExisting] = useState(true);
  const [maxRuns, setMaxRuns] = useState(25);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ScheduleBackfillResponse | null>(null);

  const backfill = useMutation({
    mutationFn: () =>
      SchedulesApi.backfill(schedule.id, {
        start,
        end,
        skip_existing: skipExisting,
        max_runs: maxRuns,
      }),
    onSuccess: (data) => {
      setResult(data);
      setError(null);
      qc.invalidateQueries({ queryKey: ["executions"] });
      qc.invalidateQueries({ queryKey: ["recent-executions"] });
      qc.invalidateQueries({ queryKey: ["dashboard-bootstrap"] });
      qc.invalidateQueries({ queryKey: ["schedule-calendar"] });
    },
    onError: (err: any) => {
      setResult(null);
      setError(friendlyErrorMessage(err, "No se pudo ejecutar el backfill."));
    },
  });

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        setResult(null);
        backfill.mutate();
      }}
    >
      <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
        <T es={"El backfill creará ejecuciones históricas para"} en={"The backfill will create historical runs for"} /> <strong>{workflowName}</strong> <T es={"usando la frecuencia de"} en={"using the frequency of"} />{" "}
        <strong>{schedule.name}</strong><T es={". Cada ejecución queda con fecha lógica propia."} en={". Each execution has its own logical date."} />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <label className="label"><T es={"Desde"} en={"From"} /></label>
          <input
            type="datetime-local"
            step={1}
            className="input mt-1"
            value={start}
            onChange={(event) => setStart(event.target.value)}
            required
          />
        </div>
        <div>
          <label className="label"><T es={"Hasta"} en={"Until"} /></label>
          <input
            type="datetime-local"
            step={1}
            className="input mt-1"
            value={end}
            onChange={(event) => setEnd(event.target.value)}
            required
          />
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_160px]">
        <label className="flex items-center gap-2 rounded-lg border border-line bg-bg-hover/40 px-3 py-2 text-sm text-ink-secondary">
          <input
            type="checkbox"
            checked={skipExisting}
            onChange={(event) => setSkipExisting(event.target.checked)}
          />
          <T es={"Saltar fechas lógicas que ya tengan ejecución"} en={"Skip logical dates that already have execution"} />
        </label>
        <div>
          <label className="label"><T es={"Máx. runs"} en={"Max. runs"} /></label>
          <input
            type="number"
            min={1}
            max={200}
            className="input mt-1"
            value={maxRuns}
            onChange={(event) => setMaxRuns(Math.max(1, Number(event.target.value) || 1))}
          />
        </div>
      </div>

      {error && (
        <div className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
          {error}
        </div>
      )}

      {result && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3">
          <div className="text-sm font-semibold text-emerald-300">
            <T es={"Backfill creado:"} en={"Backfill created:"} /> {result.created_count} <T es={"carrera(s),"} en={"racing),"} /> {result.skipped_count} <T es={"omitido(s)"} en={"omitted(s)"} />
          </div>
          <div className="mt-1 text-xs text-ink-secondary">
            {result.requested_count} <T es={"fecha(s) lógica(s) encontradas en el rango."} en={"logical date(s) found in the range."} />
          </div>
          {result.executions.length > 0 && (
            <div className="mt-3 max-h-40 space-y-1 overflow-y-auto">
              {result.executions.slice(0, 20).map((execution) => (
                <Link
                  key={execution.id}
                  to={`/executions/${execution.id}`}
                  className="flex items-center justify-between rounded border border-line bg-bg-panel px-2 py-1 text-xs hover:bg-bg-hover"
                >
                  <span className="font-mono">#{execution.id}</span>
                  <span className="truncate text-ink-secondary">{formatExecutionLogicalDate(execution)}</span>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="flex justify-end gap-2 border-t border-line pt-4">
        <button type="button" className="btn-secondary" onClick={onClose}>
          <T es={"Cerrar"} en={"Close"} />
        </button>
        <button type="submit" className="btn-primary" disabled={backfill.isPending}>
          <History className="h-4 w-4" />
          {backfill.isPending ? "Creando..." : tr("Crear backfill", "Create backfill")}
        </button>
      </div>
    </form>
  );
}

function VisualCalendar({
  month,
  events,
  onPrev,
  onNext,
  onToday,
  onSelectDay,
  onSelectGroup,
}: {
  month: Date;
  events: ScheduleCalendarEvent[];
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
  onSelectDay: (day: string) => void;
  onSelectGroup: (group: CalendarWorkflowGroup) => void;
}) {
  const tr = useTr();
  const days = monthGridDays(month);
  const currentMonth = month.getUTCMonth();
  const todayKey = dayKey(bogotaTodayCivilDate());
  const eventsByDay = new Map<string, ScheduleCalendarEvent[]>();
  for (const event of events) {
    const key = bogotaDayKey(event.starts_at);
    eventsByDay.set(key, [...(eventsByDay.get(key) ?? []), event]);
  }

  return (
    <div className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-brand-400" />
            <h2 className="text-sm font-semibold text-ink-primary">
              {MONTHS_ES[month.getUTCMonth()]} {month.getUTCFullYear()}
            </h2>
          </div>
          <CalendarLegend />
          <span className="rounded-full border border-line bg-bg-hover px-2.5 py-1 text-[11px] font-semibold text-ink-muted">
            {BOGOTA_TIME_ZONE_LABEL}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button className="btn-ghost" onClick={onPrev} title={tr("Mes anterior", "Previous month")}>
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button className="btn-secondary" onClick={onToday}>
            <T es={"hoy"} en={"today"} />
          </button>
          <button className="btn-ghost" onClick={onNext} title={tr("Mes siguiente", "Next month")}>
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div className="grid grid-cols-7 border-b border-line bg-bg-hover/70">
        {WEEKDAYS_ES.map((weekday) => (
          <div key={weekday} className="px-2 py-2 text-center text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
            {weekday}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {days.map((day) => {
          const key = dayKey(day);
          const dayEvents = (eventsByDay.get(key) ?? []).sort((a, b) =>
            a.starts_at.localeCompare(b.starts_at),
          );
          const workflowGroups = groupDayEvents(dayEvents);
          const isMuted = day.getUTCMonth() !== currentMonth;
          const isToday = key === todayKey;
          return (
            <div
              key={key}
              className={
                "min-h-[128px] border-b border-r border-line p-2 " +
                (isMuted ? "bg-bg-hover/35" : "bg-bg-panel")
              }
            >
              <div className="mb-2 flex items-center justify-between">
                <button
                  type="button"
                  aria-label={tr(`Historial del día ${key}`, `History for ${key}`)}
                  onClick={() => onSelectDay(key)}
                  className={
                    "flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold hover:ring-1 hover:ring-brand-500 " +
                    (isToday
                      ? "bg-brand-500 text-white"
                      : isMuted
                        ? "text-ink-muted"
                        : "text-ink-secondary")
                  }
                >
                  {day.getUTCDate()}
                </button>
                {workflowGroups.length > 3 && (
                  <span className="text-[10px] text-ink-muted">
                    +{workflowGroups.length - 3}
                  </span>
                )}
              </div>
              <div className="space-y-1">
                {workflowGroups.slice(0, 3).map((group) => (
                  <CalendarWorkflowPill
                    key={group.id}
                    group={group}
                    onSelect={onSelectGroup}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SchedulesList() {
  const tr = useTr();
  const qc = useQueryClient();
  const toast = useToast();
  const tunneledAccess = isTunneledAccess();
  const [params, setParams] = useSearchParams();
  const activityParam = params.get("activity");
  const activityDay = validScheduleDay(params.get("day")) ?? bogotaDayKey(new Date());
  const activityScheduleId = positiveId(activityParam);
  const focusedExecutionId = positiveId(params.get("run"));
  const showActivity = (scheduleId?: number, day = bogotaDayKey(new Date()), replace = false) => {
    const next = new URLSearchParams(params);
    next.set("activity", scheduleId ? String(scheduleId) : "select");
    next.set("day", day);
    next.delete("run");
    setParams(next, { replace });
  };
  const closeActivity = () => {
    const next = new URLSearchParams(params);
    next.delete("activity");
    next.delete("day");
    next.delete("run");
    setParams(next, { replace: true });
  };
  const [monthTime, setMonthTime] = useListPreference("schedules.month", startOfMonth(bogotaTodayCivilDate()).getTime());
  const month = new Date(monthTime);
  const [view, setView] = useListPreference<"calendar" | "list">("schedules.view", tunneledAccess ? "list" : "calendar");
  const [selectedGroup, setSelectedGroup] = useState<CalendarWorkflowGroup | null>(null);
  const calendarStart = startOfMonth(month);
  const calendarEnd = endOfMonth(month);
  const schedules = useQuery({
    queryKey: ["schedules"],
    queryFn: () => SchedulesApi.list(),
    staleTime: tunneledAccess ? 5 * 60_000 : 30_000,
  });
  const calendarEvents = useQuery({
    queryKey: ["schedule-calendar", toApiDate(calendarStart), toApiDate(calendarEnd)],
    queryFn: () =>
      SchedulesApi.calendar({
        start: toApiDate(calendarStart),
        end: toApiDate(calendarEnd),
      }),
    enabled: view === "calendar",
    staleTime: tunneledAccess ? 5 * 60_000 : 30_000,
  });
  const workflows = useQuery({
    queryKey: ["workflows"],
    queryFn: WorkflowsApi.list,
    staleTime: tunneledAccess ? 5 * 60_000 : 20_000,
  });
  const wfsById = Object.fromEntries((workflows.data ?? []).map((w) => [w.id, w]));
  const initialLoading =
    (schedules.isLoading && !schedules.data) ||
    (view === "calendar" && calendarEvents.isLoading && !calendarEvents.data);
  useListScroll("schedules", !initialLoading);


  const { item: editing, open: openDetail, close: closeDetail } = useListDetail(
    "schedule", schedules.data, schedules.isSuccess && !schedules.isFetching,
  );
  const [creating, setCreating] = useState(false);
  const closeForm = () => {
    setCreating(false);
    closeDetail();
  };
  useRememberOpened("schedule", editing?.id);
  const [backfillTarget, setBackfillTarget] = useState<Schedule | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Schedule | null>(null);
  const [meshExportMenuId, setMeshExportMenuId] = useState<number | null>(null);
  const meshExportMenuRef = useRef<HTMLDivElement>(null);
  const [azureExportTarget, setAzureExportTarget] = useState<Schedule | null>(null);
  const [azureDraft, setAzureDraft] = useState({
    repo_url: "",
    branch: "master",
    project_path: "",
    azure_pat: "",
    create_branch: true,
  });
  useEffect(() => {
    if (meshExportMenuId === null) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as globalThis.Node | null;
      if (target && meshExportMenuRef.current?.contains(target)) return;
      setMeshExportMenuId(null);
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [meshExportMenuId]);

  const remove = useMutation({
    mutationFn: SchedulesApi.remove,
    onSuccess: () => {
      setDeleteTarget(null);
      qc.invalidateQueries({ queryKey: ["schedules"] });
      qc.invalidateQueries({ queryKey: ["schedule-calendar"] });
    },
  });
  const toggle = useMutation({
    mutationFn: ({ id, is_active }: { id: number; is_active: boolean }) =>
      SchedulesApi.update(id, { is_active }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["schedules"] });
      qc.invalidateQueries({ queryKey: ["dashboard-bootstrap"] });
    },
  });
  const runNow = useMutation({
    mutationFn: (id: number) => SchedulesApi.runNow(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["recent-executions"] });
      qc.invalidateQueries({ queryKey: ["dashboard-bootstrap"] });
    },
  });
  const exportMesh = useMutation({
    mutationFn: (schedule: Schedule) =>
      WorkflowsApi.exportMeshJson(schedule.workflow_id, schedule.id).then((data) => ({ data, schedule })),
    onSuccess: ({ data, schedule }) => {
      downloadJson(`${slugify(schedule.name)}.dagflow-mesh.json`, data);
      toast.success(tr("Exportación de malla creada", "Mesh export created"), schedule.name);
    },
    onError: (error) => {
      toast.error(tr("No se pudo exportar malla", "Could not export mesh"), friendlyErrorMessage(error, "Intenta de nuevo."));
    },
  });
  const exportMeshProject = useMutation({
    mutationFn: (schedule: Schedule) =>
      WorkflowsApi.exportProjectZip(schedule.workflow_id).then((data) => ({ data, schedule })),
    onSuccess: ({ data, schedule }) => {
      downloadBlob(`${slugify(schedule.name)}.zip`, data);
      toast.success(tr("Proyecto Dagflow exportado", "Dagflow project exported"), schedule.name);
    },
    onError: (error) => {
      toast.error(
        tr("No se pudo exportar el Proyecto Dagflow", "The Dagflow project could not be exported"),
        friendlyErrorMessage(error, "Intenta de nuevo."),
      );
    },
  });
  const publishMeshAzure = useMutation({
    mutationFn: (schedule: Schedule) =>
      WorkflowsApi.publishProjectAzure(schedule.workflow_id, {
        repo_url: azureDraft.repo_url.trim(),
        branch: azureDraft.branch.trim() || "master",
        project_path: azureDraft.project_path.trim() || slugify(schedule.name),
        commit_message: `Export Dagflow mesh ${schedule.name}`,
        create_branch: azureDraft.create_branch,
        azure_pat: azureDraft.azure_pat.trim(),
      }),
    onSuccess: (result) => {
      toast.success(
        tr("Malla exportada a Azure", "Mesh exported to Azure"),
        result.commit ? `${result.branch} · ${result.commit.slice(0, 8)}` : result.message,
      );
      setAzureExportTarget(null);
    },
    onError: (error) => {
      toast.error(
        tr("No se pudo exportar a Azure", "Could not export to Azure"),
        friendlyErrorMessage(error, "Revisa repo, rama y AZURE_DEVOPS_PAT."),
      );
    },
  });

  const openMeshAzureModal = (schedule: Schedule) => {
    setAzureDraft((current) => ({
      ...current,
      branch: current.branch || "master",
      project_path: slugify(schedule.name),
      azure_pat: "",
    }));
    setAzureExportTarget(schedule);
    setMeshExportMenuId(null);
  };

  const renderMeshExportMenu = (schedule: Schedule) => {
    const open = meshExportMenuId === schedule.id;
    return (
      <div className="relative inline-flex" ref={open ? meshExportMenuRef : undefined}>
        <button
          type="button"
          className="btn-ghost text-amber-500 hover:bg-amber-500/10"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setMeshExportMenuId((current) => (current === schedule.id ? null : schedule.id));
          }}
          title={tr("Exportar malla", "Export mesh")}
          aria-haspopup="menu"
          aria-expanded={open}
        >
          <Download className="h-4 w-4" />
          <ChevronDown className="h-3.5 w-3.5" />
        </button>
        {open ? (
          <div
            className="absolute bottom-full right-0 z-50 mb-2 w-72 overflow-hidden rounded-xl border border-line bg-bg-panel p-1.5 text-left shadow-modal"
            role="menu"
          >
            <button
              type="button"
              className="flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left transition hover:bg-bg-base disabled:cursor-not-allowed disabled:opacity-60"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setMeshExportMenuId(null);
                exportMesh.mutate(schedule);
              }}
              disabled={exportMesh.isPending}
              role="menuitem"
            >
              <Download className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
              <span className="min-w-0">
                <span className="block text-sm font-bold text-ink-primary"><T es={"JSON de malla"} en={"Mesh JSON"} /></span>
                <span className="block text-xs leading-5 text-ink-muted">
                  <T es={"Handoff liviano con la calendarización seleccionada."} en={"Light handoff with the selected schedule."} />
                </span>
              </span>
            </button>
            <button
              type="button"
              className="flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left transition hover:bg-bg-base disabled:cursor-not-allowed disabled:opacity-60"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setMeshExportMenuId(null);
                exportMeshProject.mutate(schedule);
              }}
              disabled={exportMeshProject.isPending}
              role="menuitem"
            >
              <Boxes className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
              <span className="min-w-0">
                <span className="block text-sm font-bold text-ink-primary"><T es={"Proyecto Dagflow ZIP"} en={"Dagflow ZIP Project"} /></span>
                <span className="block text-xs leading-5 text-ink-muted">
                  <T es={"Estructura versionable del flujo asociado."} en={"Versionable structure of the associated flow."} />
                </span>
              </span>
            </button>
            <button
              type="button"
              className="flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left transition hover:bg-bg-base disabled:cursor-not-allowed disabled:opacity-60"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                openMeshAzureModal(schedule);
              }}
              disabled={publishMeshAzure.isPending}
              role="menuitem"
            >
              <GitBranch className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
              <span className="min-w-0">
                <span className="block text-sm font-bold text-ink-primary">Azure DevOps</span>
                <span className="block text-xs leading-5 text-ink-muted">
                  <T es={"Publica la estructura del proyecto en un repo."} en={"Publish the project structure to a repo."} />
                </span>
              </span>
            </button>
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <>
      <PageHeader
        title={tr("Calendarización", "Scheduling")}
        subtitle={tr("Programa cuándo correr cada flujo: diario, semanal, quincenal, mensual o cron.", "Schedule when each workflow runs: daily, weekly, biweekly, monthly, or cron.")}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-md border border-line bg-bg-input p-1">
              <button
                className={view === "calendar" ? "btn-primary" : "btn-ghost"}
                onClick={() => setView("calendar")}
              >
                <CalendarDays className="h-4 w-4" /> <T es={"Calendario"} en={"Calendar"} />
              </button>
              <button
                className={view === "list" ? "btn-primary" : "btn-ghost"}
                onClick={() => setView("list")}
              >
                <List className="h-4 w-4" /> <T es={"Lista"} en={"List"} />
              </button>
            </div>
            <button type="button" className="btn-secondary" disabled={!schedules.data?.length}
              onClick={() => showActivity(schedules.data?.length === 1 ? schedules.data[0].id : undefined)}>
              <CalendarClock className="h-4 w-4" />
              {tr("Historial por fecha", "History by date")}
            </button>
            <button
              className="new-entity-btn"
              onClick={() => setCreating(true)}
              disabled={(workflows.data ?? []).length === 0}
            >
              <Plus aria-hidden="true" /> <T es={"Nueva calendarización"} en={"New scheduling"} />
            </button>
          </div>
        }
      />

      {schedules.isError && (
        <ListLoadError message={tr("No se pudieron cargar las calendarizaciones.", "Schedules could not be loaded.")}
          onRetry={() => void schedules.refetch()} retrying={schedules.isFetching} />
      )}
      {view === "calendar" && calendarEvents.isError && (
        <ListLoadError message={tr("No se pudo cargar este mes del calendario.", "This calendar month could not be loaded.")}
          onRetry={() => void calendarEvents.refetch()} retrying={calendarEvents.isFetching} />
      )}
      {initialLoading ? (
        <PageLoading
          variant="panel"
          title={tr("Cargando calendarización", "Loading schedule")}
          description={tr("Preparando calendario, rutinas y próximas ejecuciones.", "Preparing calendar, routines and next executions.")}
        />
      ) : (
        <>
      {view === "calendar" && (!calendarEvents.isError || calendarEvents.data) && (
        <div className="mb-6">
          <VisualCalendar
            month={month}
            events={calendarEvents.data ?? []}
            onPrev={() => setMonthTime(addMonths(month, -1).getTime())}
            onNext={() => setMonthTime(addMonths(month, 1).getTime())}
            onToday={() => setMonthTime(startOfMonth(bogotaTodayCivilDate()).getTime())}
            onSelectDay={(day) => showActivity(schedules.data?.length === 1 ? schedules.data[0].id : undefined, day)}
            onSelectGroup={setSelectedGroup}
          />
        </div>
      )}

      {schedules.isError && !schedules.data?.length ? null : (schedules.data ?? []).length === 0 ? (
        <EmptyState
          title={tr("Sin calendarizaciones", "Without schedules")}
          description={
            (workflows.data ?? []).length === 0
              ? tr("Necesitas un flujo creado antes de poder calendarizarlo.", "You need a flow created before you can schedule it.")
              : tr("Crea tu primera calendarización para que tu flujo corra automáticamente.", "Create your first schedule so that your flow runs automatically.")
          }
          action={
            (workflows.data ?? []).length > 0 ? (
              <button className="new-entity-btn" onClick={() => setCreating(true)}>
                <Plus aria-hidden="true" /> <T es={"Crear"} en={"Create"} />
              </button>
            ) : null
          }
        />
      ) : view === "list" ? (
        <div className="card overflow-hidden">
          <table className="min-w-full divide-y divide-line">
            <thead className="bg-bg-hover">
              <tr>
                <th className="table-th"><T es={"Nombre"} en={"Name"} /></th>
                <th className="table-th"><T es={"Flujo"} en={"Workflow"} /></th>
                <th className="table-th"><T es={"Frecuencia"} en={"Frequency"} /></th>
                <th className="table-th"><T es={"Última ejecución"} en={"Last run"} /></th>
                <th className="table-th"><T es={"Próxima"} en={"Next"} /></th>
                <th className="table-th text-right"><T es={"Acciones"} en={"Actions"} /></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line bg-bg-panel">
              {schedules.data!.map((s) => (
                <tr key={s.id} className="hover:bg-bg-hover">
                  <td className="table-td">
                    <div className="font-medium text-ink-primary">{s.name}</div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {!s.is_active && (
                        <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                          <T es={"pausado"} en={"slow"} />
                        </span>
                      )}
                      {s.catchup_enabled && (
                        <span
                          className="rounded-full bg-sky-500/10 px-2 py-0.5 text-[10px] font-semibold text-sky-300"
                          title={tr(`Catchup: ${s.catchup_window_days} días, máx ${s.catchup_max_runs} runs`, `Catchup: ${s.catchup_window_days} days, max ${s.catchup_max_runs} runs`)}
                        >
                          <T es={"catchup"} en={"catchup"} />
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="table-td">{wfsById[s.workflow_id]?.name ?? tr(`flujo ${s.workflow_id}`, `${s.workflow_id} flow`)}</td>
                  <td className="table-td text-ink-secondary">{describeFrequency(s)}</td>
                  <td className="table-td text-ink-secondary">{formatBogotaDate(s.last_run_at, "es", true)}</td>
                  <td className="table-td text-ink-secondary">{formatBogotaDate(s.next_run_at, "es", true)}</td>
                  <td className="table-td text-right">
                    <button
                      className="btn-ghost text-emerald-600 hover:bg-emerald-500/10"
                      onClick={() => runNow.mutate(s.id)}
                      disabled={s.execution_mode === "mesh"}
                      title={tr("Ejecutar ahora", "Run now")}
                    >
                      <Play className="h-4 w-4" />
                    </button>
                    {s.execution_mode === "mesh" && renderMeshExportMenu(s)}
                    <button type="button" className="btn-ghost text-sky-500 hover:bg-sky-500/10"
                      onClick={() => showActivity(s.id)}
                      title={tr("Historial por fecha", "History by date")}
                      aria-label={tr(`Historial por fecha de ${s.name}`, `History by date for ${s.name}`)}>
                      <CalendarClock className="h-4 w-4" />
                    </button>
                    <button
                      className="btn-ghost text-sky-500 hover:bg-sky-500/10"
                      onClick={() => setBackfillTarget(s)}
                      title="Backfill"
                    >
                      <History className="h-4 w-4" />
                    </button>
                    <button
                      className="btn-ghost"
                      onClick={() =>
                        toggle.mutate({ id: s.id, is_active: !s.is_active })
                      }
                      title={s.is_active ? "Pausar" : "Reanudar"}
                    >
                      <Pause className="h-4 w-4" />
                    </button>
                    <button className="btn-ghost" onClick={() => openDetail(s)}>
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      className="btn-ghost text-rose-600 hover:bg-rose-500/10"
                      onClick={() => setDeleteTarget(s)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
        </>
      )}

      {activityParam !== null && (
        <ScheduleActivityPanel
          key={`${activityScheduleId ?? ""}-${activityDay}`}
          schedules={schedules.data ?? []}
          scheduleId={activityScheduleId}
          day={activityDay}
          focusExecutionId={focusedExecutionId}
          onChange={(id, day) => showActivity(id, day, true)}
          onClose={closeActivity}
        />
      )}

      <DraftModal
        open={creating || editing !== null}
        onClose={closeForm}
        title={editing ? tr(`Editar calendarización: ${editing.name}`, `Edit schedule: ${editing.name}`) : tr("Nueva calendarización", "New scheduling")}
      >
        <ScheduleForm
          key={editing?.id ?? "new"}
          initial={editing}
          onClose={closeForm}
          workflows={workflows.data ?? []}
        />
      </DraftModal>

      <Modal
        open={backfillTarget !== null}
        onClose={() => setBackfillTarget(null)}
        title={backfillTarget ? `Backfill: ${backfillTarget.name}` : "Backfill"}
        widthClassName="max-w-2xl"
      >
        {backfillTarget && (
          <BackfillModal
            schedule={backfillTarget}
            workflowName={
              wfsById[backfillTarget.workflow_id]?.name ?? `flujo ${backfillTarget.workflow_id}`
            }
            onClose={() => setBackfillTarget(null)}
          />
        )}
      </Modal>

      <Modal
        open={selectedGroup !== null}
        onClose={() => setSelectedGroup(null)}
        title={selectedGroup?.workflow_name ?? tr("Detalle", "Detail")}
        widthClassName="max-w-xl"
      >
        {selectedGroup && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-md border border-line bg-bg-hover/40 p-3">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                  <T es={"Ejecuciones"} en={"Executions"} />
                </div>
                <div className="mt-1 text-lg font-semibold text-ink-primary">
                  {selectedGroup.events.filter((event) => event.kind === "execution").length}
                </div>
              </div>
              <div className="rounded-md border border-line bg-bg-hover/40 p-3">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                  <T es={"Programadas"} en={"Scheduled"} />
                </div>
                <div className="mt-1 text-lg font-semibold text-ink-primary">
                  {selectedGroup.events.filter((event) => event.kind === "planned").length}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              {selectedGroup.events.map((event) => (
                <div
                  key={event.id}
                  className={`flex items-center justify-between gap-3 rounded-md border px-3 py-2 ${eventKindTone(event.kind)}`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 font-mono text-xs opacity-80">
                      <span>{eventKindLabel(event.kind)}</span>
                      <span>·</span>
                      <span>{eventTime(event.starts_at)}</span>
                    </div>
                    <div className="truncate text-sm font-medium text-ink-primary dark:text-white">
                      {event.kind === "planned"
                        ? event.schedule_name ?? "Programado"
                        : tr(`Ejecución ${event.status ?? ""}`, `Execution ${event.status ?? ""}`)}
                    </div>
                  </div>
                  <div className="flex flex-wrap justify-end gap-1">
                    {event.schedule_id && (
                      <button type="button" className="btn-secondary" onClick={() => {
                        setSelectedGroup(null);
                        showActivity(event.schedule_id!, bogotaDayKey(event.starts_at));
                      }}>
                        {tr("Ver rutina del día", "View schedule day")}
                      </button>
                    )}
                    {event.execution_id ? (
                      <Link className="btn-secondary" to={`/executions/${event.execution_id}`}>
                        <T es={"Ver ejecución"} en={"View execution"} />
                      </Link>
                    ) : !event.schedule_id && (
                      <Link className="btn-secondary" to={`/workflows/${event.workflow_id}`}>
                        <T es={"Ver flujo"} en={"View flow"} />
                      </Link>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end">
              <Link className="btn-primary" to={`/workflows/${selectedGroup.workflow_id}`}>
                <T es={"Abrir flujo"} en={"Open flow"} />
              </Link>
            </div>
          </div>
        )}
      </Modal>
      <Modal
        open={azureExportTarget !== null}
        onClose={() => setAzureExportTarget(null)}
        title={tr("Exportar malla a Azure DevOps", "Export mesh to Azure DevOps")}
        widthClassName="max-w-xl"
        footer={
          <>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setAzureExportTarget(null)}
            >
              <T es={"Cancelar"} en={"Cancel"} />
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={
                publishMeshAzure.isPending ||
                !azureDraft.repo_url.trim() ||
                azureExportTarget === null
              }
              onClick={() => azureExportTarget && publishMeshAzure.mutate(azureExportTarget)}
            >
              <GitBranch className="h-4 w-4" />
              {publishMeshAzure.isPending ? "Exportando..." : tr("Exportar", "Export")}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="rounded-lg border border-line bg-bg-base px-3 py-2 text-sm font-semibold text-ink-primary">
            {azureExportTarget?.name}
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
              placeholder={tr("Opcional: vacío usa AZURE_DEVOPS_PAT", "Optional: empty use AZURE_DEVOPS_PAT")}
              autoComplete="off"
            />
            <p className="mt-1 text-xs text-ink-muted">
              <T es={"Se usa solo para esta exportación; Dagflow no lo guarda."} en={"It is used only for this export; Dagflow doesn't save it."} />
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-[160px_minmax(0,1fr)]">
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
              <label className="form-label"><T es={"Ruta destino"} en={"Destination route"} /></label>
              <input
                className="input"
                value={azureDraft.project_path}
                onChange={(event) => setAzureDraft((current) => ({ ...current, project_path: event.target.value }))}
                placeholder="riesgos/malla-originacion"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 rounded-lg border border-line bg-bg-base px-3 py-2 text-sm font-semibold text-ink-secondary">
            <input
              type="checkbox"
              checked={azureDraft.create_branch}
              onChange={(event) => setAzureDraft((current) => ({ ...current, create_branch: event.target.checked }))}
            />
            <T es={"Crear branch dagflow/* antes de hacer push"} en={"Create branch dagflow/* before pushing"} />
          </label>
        </div>
      </Modal>
      <ConfirmDialog
        open={deleteTarget !== null}
        title={tr("Eliminar calendarización", "Delete scheduling")}
        description={
          deleteTarget
            ? tr(`Se eliminará "${deleteTarget.name}". El flujo dejará de ejecutarse automáticamente con esta programación.`, `"${deleteTarget.name}" will be removed. The flow will stop running automatically with this schedule.`)
            : ""
        }
        confirmLabel={remove.isPending ? "Eliminando..." : tr("Eliminar", "Eliminate")}
        loading={remove.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) remove.mutate(deleteTarget.id);
        }}
      />
    </>
  );
}
