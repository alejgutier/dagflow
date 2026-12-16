import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";

import { Modal } from "../../components/Modal";
import { StatusBadge } from "../../components/StatusBadge";
import { SchedulesApi } from "../../lib/api";
import { bogotaTimeLabel, BOGOTA_TIME_ZONE_LABEL } from "../../lib/bogotaTime";
import { friendlyErrorMessage } from "../../lib/errors";
import { useLanguage, useTr } from "../../lib/i18n";
import { pollInterval } from "../../lib/networkProfile";
import { scheduleExecutionReturnState, validScheduleDay } from "../../lib/scheduleActivity";
import type { Schedule, ScheduleOccurrence } from "../../lib/types";

type Props = {
  schedules: Schedule[];
  scheduleId: number | undefined;
  day: string;
  focusExecutionId?: number;
  onChange: (scheduleId: number | undefined, day: string) => void;
  onClose: () => void;
};

const ONGOING = ["pending", "queued", "running", "paused"];

export function ScheduleActivityPanel({ schedules, scheduleId, day, focusExecutionId, onChange, onClose }: Props) {
  const { language } = useLanguage();
  const tr = useTr();
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState<string | null>(null);
  const key = ["schedule-activity", scheduleId, day] as const;
  const activity = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => SchedulesApi.activity(scheduleId!, day, signal),
    enabled: scheduleId !== undefined,
    placeholderData: undefined,
    staleTime: 0,
    retry: false,
    refetchInterval: (query) => query.state.data?.occurrences.some(
      (occurrence) => occurrence.executions.some((attempt) => ONGOING.includes(attempt.status)),
    ) ? pollInterval(5_000, 20_000) : false,
  });
  const retry = useMutation({
    mutationFn: (occurrence: ScheduleOccurrence) => SchedulesApi.retryOccurrence(
      scheduleId!, occurrence.logical_date, occurrence.executions.at(-1)?.execution_id ?? null,
    ),
    onSuccess: () => {
      setConfirming(null);
      for (const queryKey of [["schedule-activity", scheduleId], ["schedule-calendar"], ["executions"], ["dashboard-bootstrap"], ["recent-executions"], ["workflow-executions"]]) {
        void qc.invalidateQueries({ queryKey });
      }
    },
    onError: () => void qc.invalidateQueries({ queryKey: key }),
  });
  const selected = schedules.find((schedule) => schedule.id === scheduleId);
  const timezone = activity.data ? BOGOTA_TIME_ZONE_LABEL : null;
  const timeLabel = (value: string) => bogotaTimeLabel(value, language, true);
  const returnState = scheduleId ? scheduleExecutionReturnState(scheduleId, day) : undefined;

  return (
    <Modal open onClose={onClose} title={tr("Historial por fecha", "History by date")} widthClassName="max-w-3xl">
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
          <label className="min-w-0">
            <span className="label">{tr("Rutina", "Schedule")}</span>
            <select
              className="input"
              value={selected?.id ?? ""}
              onChange={(event) => onChange(event.target.value ? Number(event.target.value) : undefined, day)}
              disabled={retry.isPending}
            >
              <option value="">{tr("Seleccionar rutina", "Select schedule")}</option>
              {schedules.map((schedule) => <option key={schedule.id} value={schedule.id}>{schedule.name}</option>)}
            </select>
          </label>
          <label>
            <span className="label">{tr("Fecha", "Date")}</span>
            <input
              type="date" className="input" value={day} disabled={retry.isPending}
              onChange={(event) => {
                const next = validScheduleDay(event.target.value);
                if (next) onChange(scheduleId, next);
              }}
            />
          </label>
          <button type="button" className="btn-secondary" disabled={!scheduleId || activity.isFetching || retry.isPending}
            onClick={() => void activity.refetch()}>
            {tr("Actualizar", "Refresh")}
          </button>
        </div>

        {activity.isLoading && <p role="status" className="text-sm text-ink-secondary">{tr("Consultando actividad…", "Loading activity…")}</p>}
        {activity.isError && <p role="alert" className="text-sm text-rose-600 dark:text-rose-300">
          {friendlyErrorMessage(activity.error, tr("No se pudo consultar la actividad de la rutina.", "Schedule activity could not be loaded."))}
        </p>}
        {activity.data && (
          <div className="space-y-3">
            <p className="text-xs text-ink-secondary">
              {timezone}
              {!activity.data.schedule_active && <> · {tr("Rutina pausada actualmente", "Schedule currently paused")}</>}
              {activity.data.execution_mode === "mesh" && <> · {tr("La reejecución se gestiona en el entorno de malla.", "Reruns are managed in the mesh environment.")}</>}
            </p>
            {activity.data.occurrences.length === 0 && (
              <p className="text-sm text-ink-secondary">
                {tr("La regla actual no prevé una corrida para esta fecha y el historial está vacío.",
                    "The current rule has no run planned for this date and the history is empty.")}
              </p>
            )}
            {activity.data.occurrences.map((occurrence) => {
              const choosing = confirming === occurrence.logical_date;
              const focused = occurrence.executions.some((attempt) => attempt.execution_id === focusExecutionId);
              return (
                <article key={occurrence.logical_date} className={`space-y-3 rounded-lg border p-3 ${focused ? "border-brand-500" : "border-line"}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-semibold text-ink-primary">{timeLabel(occurrence.logical_date)}</h3>
                      <p className="text-xs text-ink-secondary">{occurrence.planned_at
                        ? tr("Hora prevista según la regla actual", "Planned time under the current rule")
                        : tr("Hora del registro histórico", "Time from the historical record")}</p>
                    </div>
                    <StatusBadge status={occurrence.status === "unrecorded" ? "warning" : occurrence.status}
                      label={occurrence.status === "unrecorded" ? tr("Sin registro", "No record") : undefined} />
                  </div>
                  {occurrence.status === "unrecorded" && (
                    <p className="text-sm text-ink-secondary">{tr(
                      "La hora ya pasó y Dagflow no tiene un intento ni una causa de omisión registrada.",
                      "The scheduled time has passed. Dagflow has no recorded attempt or reason for a skip.",
                    )}</p>
                  )}
                  {occurrence.issues.map((issue, index) => (
                    <div key={index} className="rounded-md bg-bg-hover p-2 text-sm text-ink-primary">
                      <strong>{issue.code === "condition" ? tr("Condición de la rutina", "Schedule condition")
                        : issue.code === "concurrency" ? tr("Ejecución concurrente", "Concurrent execution")
                          : issue.code === "missed" ? tr("Disparo fuera de tiempo", "Missed trigger")
                            : tr("Error de arranque", "Start failure")}</strong>
                      {issue.trigger === "catchup" && <span className="ml-2 text-xs text-ink-secondary">Catchup</span>}
                      <p className="mt-1 whitespace-pre-wrap break-words text-xs">{issue.message}</p>
                    </div>
                  ))}
                  {occurrence.executions.map((attempt) => (
                    <div key={attempt.execution_id} className="space-y-1 rounded-md bg-bg-hover p-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Link to={`/executions/${attempt.execution_id}`} state={returnState} className="text-sm font-semibold text-brand-500 hover:underline">
                          {tr("Ver ejecución", "View execution")} #{attempt.execution_id}
                        </Link>
                        <StatusBadge status={attempt.status} compact />
                      </div>
                      {attempt.message && <p className="whitespace-pre-wrap break-words text-xs text-ink-secondary">{attempt.message}</p>}
                    </div>
                  ))}
                  {choosing && retry.isError && <p role="alert" className="text-sm text-rose-600 dark:text-rose-300">
                    {friendlyErrorMessage(retry.error, tr("No se pudo reejecutar la fecha.", "The date could not be rerun."))}
                  </p>}
                  {occurrence.can_retry && (!choosing ? (
                    <button type="button" className="btn-secondary" disabled={retry.isPending}
                      onClick={() => { retry.reset(); setConfirming(occurrence.logical_date); }}>
                      {tr("Reejecutar esta fecha", "Rerun this date")}
                    </button>
                  ) : (
                    <div className="space-y-2 rounded-md border border-line bg-bg-base p-3">
                      <p className="text-sm text-ink-primary">{tr(
                        "Dagflow comprobará la condición de la rutina y ejecutará el flujo actual para esta fecha lógica.",
                        "Dagflow will check the schedule condition and run the current workflow for this logical date.",
                      )}</p>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" className="btn-primary" disabled={retry.isPending} onClick={() => retry.mutate(occurrence)}>
                          {retry.isPending ? tr("Iniciando…", "Starting…") : tr("Confirmar reejecución", "Confirm rerun")}
                        </button>
                        <button type="button" className="btn-secondary" disabled={retry.isPending} onClick={() => setConfirming(null)}>
                          {tr("Cancelar", "Cancel")}
                        </button>
                      </div>
                    </div>
                  ))}
                </article>
              );
            })}
            {retry.data && (
              <p role="status" className="text-sm text-ink-primary">
                <Link className="text-brand-500 hover:underline" to={`/executions/${retry.data.id}`} state={returnState}>
                  {tr("Reejecución iniciada", "Rerun started")} #{retry.data.id}
                </Link>
              </p>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
