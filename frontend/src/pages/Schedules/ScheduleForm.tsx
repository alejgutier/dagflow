import { T, useTr } from "../../lib/i18n";
import { useFormDraft } from "../../hooks/useFormDraft";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { IntegrationConnectionsApi, SchedulesApi } from "../../lib/api";
import { useToast } from "../../components/Toast";
import { friendlyErrorMessage } from "../../lib/errors";
import { BOGOTA_TIME_ZONE_LABEL, bogotaDateTimeInput } from "../../lib/bogotaTime";
import type {
  IntegrationConnection,
  Schedule,
  ScheduleFrequency,
  Workflow,
} from "../../lib/types";

const FREQUENCIES: { value: ScheduleFrequency; label: string }[] = [
  { value: "daily", label: "Diario" },
  { value: "weekly", label: "Semanal" },
  { value: "biweekly", label: "Quincenal (cada 2 semanas)" },
  { value: "monthly", label: "Mensual" },
  { value: "hourly", label: "Cada hora" },
  { value: "once", label: "Una sola vez" },
  { value: "cron", label: "Personalizada guiada" },
];

const WEEKDAYS = [
  { value: 0, label: "Lunes" },
  { value: 1, label: "Martes" },
  { value: 2, label: "Miércoles" },
  { value: 3, label: "Jueves" },
  { value: 4, label: "Viernes" },
  { value: 5, label: "Sábado" },
  { value: 6, label: "Domingo" },
];

const CRON_WEEKDAY_NAMES = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

const CRON_MODES = [
  { value: "minutes", label: "Cada X minutos" },
  { value: "hours", label: "Cada X horas" },
  { value: "daily", label: "Diario" },
  { value: "weekly", label: "Semanal" },
  { value: "monthly", label: "Mensual" },
  { value: "advanced", label: "Avanzado" },
] as const;

type CronMode = (typeof CRON_MODES)[number]["value"];

interface CronBuilderState {
  mode: CronMode;
  every_minutes: number;
  every_hours: number;
  minute: number;
  second: number;
  time: string;
  day_of_week: number;
  day_of_month: number;
  advanced_expression: string;
}

function clampNumber(value: number, min: number, max: number, fallback: number) {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function emptyCronBuilder(): CronBuilderState {
  return {
    mode: "minutes",
    every_minutes: 15,
    every_hours: 2,
    minute: 0,
    second: 0,
    time: "08:00:00",
    day_of_week: 0,
    day_of_month: 1,
    advanced_expression: "",
  };
}

function timeFromParts(hour: string, minute: string, second: string) {
  const h = clampNumber(Number(hour), 0, 23, 8);
  const m = clampNumber(Number(minute), 0, 59, 0);
  const s = clampNumber(Number(second), 0, 59, 0);
  return [h, m, s].map(value => String(value).padStart(2, "0")).join(":");
}

function parseCronExpression(expression?: string | null): CronBuilderState {
  const base = emptyCronBuilder();
  const value = (expression ?? "").trim();
  if (!value) return base;
  const parts = value.split(/\s+/);
  const [minute, hour, dayOfMonth, month, dayOfWeek, second = "0"] = parts;
  if ((parts.length !== 5 && parts.length !== 6) || !/^\d{1,2}$/.test(second) || Number(second) > 59) {
    return { ...base, mode: "advanced", advanced_expression: value };
  }
  base.second = Number(second);
  const everyMinute = minute.match(/^\*\/(\d+)$/);
  if (everyMinute && hour === "*" && dayOfMonth === "*" && month === "*" && dayOfWeek === "*") {
    return {
      ...base,
      mode: "minutes",
      every_minutes: clampNumber(Number(everyMinute[1]), 1, 59, 15),
      advanced_expression: value,
    };
  }
  const everyHour = hour.match(/^\*\/(\d+)$/);
  if (/^\d+$/.test(minute) && everyHour && dayOfMonth === "*" && month === "*" && dayOfWeek === "*") {
    return {
      ...base,
      mode: "hours",
      every_hours: clampNumber(Number(everyHour[1]), 1, 23, 2),
      minute: clampNumber(Number(minute), 0, 59, 0),
      advanced_expression: value,
    };
  }
  if (/^\d+$/.test(minute) && /^\d+$/.test(hour) && dayOfMonth === "*" && month === "*" && dayOfWeek === "*") {
    return { ...base, mode: "daily", time: timeFromParts(hour, minute, second), advanced_expression: value };
  }
  const weekdayIndex = CRON_WEEKDAY_NAMES.indexOf(dayOfWeek.toLowerCase());
  if (/^\d+$/.test(minute) && /^\d+$/.test(hour) && dayOfMonth === "*" && month === "*" && weekdayIndex >= 0) {
    return {
      ...base,
      mode: "weekly",
      time: timeFromParts(hour, minute, second),
      day_of_week: weekdayIndex,
      advanced_expression: value,
    };
  }
  if (/^\d+$/.test(minute) && /^\d+$/.test(hour) && /^\d+$/.test(dayOfMonth) && month === "*" && dayOfWeek === "*") {
    return {
      ...base,
      mode: "monthly",
      time: timeFromParts(hour, minute, second),
      day_of_month: clampNumber(Number(dayOfMonth), 1, 31, 1),
      advanced_expression: value,
    };
  }
  return { ...base, mode: "advanced", advanced_expression: value };
}

function splitTime(value: string) {
  const [hour = "08", minute = "00", second = "00"] = value.split(":");
  return {
    hour: clampNumber(Number(hour), 0, 23, 8),
    minute: clampNumber(Number(minute), 0, 59, 0),
    second: clampNumber(Number(second), 0, 59, 0),
  };
}

function buildCronExpression(cron: CronBuilderState) {
  const time = splitTime(cron.time);
  const second = clampNumber(cron.second, 0, 59, 0);
  const repeatSecond = second ? ` ${second}` : "";
  const timeSecond = time.second ? ` ${time.second}` : "";
  if (cron.mode === "minutes") {
    return `*/${clampNumber(cron.every_minutes, 1, 59, 15)} * * * *${repeatSecond}`;
  }
  if (cron.mode === "hours") {
    return `${clampNumber(cron.minute, 0, 59, 0)} */${clampNumber(cron.every_hours, 1, 23, 2)} * * *${repeatSecond}`;
  }
  if (cron.mode === "daily") {
    return `${time.minute} ${time.hour} * * *${timeSecond}`;
  }
  if (cron.mode === "weekly") {
    return `${time.minute} ${time.hour} * * ${CRON_WEEKDAY_NAMES[cron.day_of_week] ?? "mon"}${timeSecond}`;
  }
  if (cron.mode === "monthly") {
    return `${time.minute} ${time.hour} ${clampNumber(cron.day_of_month, 1, 31, 1)} * *${timeSecond}`;
  }
  return cron.advanced_expression.trim();
}

function cronSummary(cron: CronBuilderState) {
  const second = clampNumber(cron.second, 0, 59, 0);
  if (cron.mode === "minutes") return `Se ejecutará cada ${clampNumber(cron.every_minutes, 1, 59, 15)} minutos, en el segundo ${second}.`;
  if (cron.mode === "hours") {
    return `Se ejecutará cada ${clampNumber(cron.every_hours, 1, 23, 2)} horas, en el minuto ${clampNumber(cron.minute, 0, 59, 0)} y segundo ${second}.`;
  }
  if (cron.mode === "daily") return `Se ejecutará todos los días a las ${cron.time}.`;
  if (cron.mode === "weekly") {
    return `Se ejecutará cada ${WEEKDAYS[cron.day_of_week]?.label.toLowerCase() ?? "lunes"} a las ${cron.time}.`;
  }
  if (cron.mode === "monthly") return `Se ejecutará el día ${clampNumber(cron.day_of_month, 1, 31, 1)} de cada mes a las ${cron.time}.`;
  return "Modo avanzado para casos muy específicos.";
}

interface FormState {
  workflow_id: number | "";
  name: string;
  frequency: ScheduleFrequency;
  run_at_time: string;
  day_of_week: number;
  day_of_month: number;
  cron_expression: string;
  run_once_at: string;
  is_active: boolean;
  catchup_enabled: boolean;
  catchup_window_days: number;
  catchup_max_runs: number;
  execution_mode: "local" | "mesh";
  condition_enabled: boolean;
  condition_mode: "table_has_date" | "compare_tables";
  condition_connection_id: number | "";
  condition_table: string;
  condition_date_column: string;
  condition_target_date: string;
  condition_source_table: string;
  condition_source_date_column: string;
  condition_target_table: string;
  condition_target_date_column: string;
  condition_timeout_seconds: number;
  condition_notify_on_skip: boolean;
  condition_notify_recipients: string;
  condition_notify_subject: string;
  condition_notify_body: string;
  condition_run_alternate_on_skip: boolean;
  condition_alternate_workflow_id: number | "";
}

function emptyForm(workflows: Workflow[]): FormState {
  return {
    workflow_id: workflows[0]?.id ?? "",
    name: "",
    frequency: "daily",
    run_at_time: "08:00:00",
    day_of_week: 0,
    day_of_month: 1,
    cron_expression: "",
    run_once_at: "",
    is_active: true,
    catchup_enabled: false,
    catchup_window_days: 7,
    catchup_max_runs: 25,
    execution_mode: "local",
    condition_enabled: false,
    condition_mode: "table_has_date",
    condition_connection_id: "",
    condition_table: "",
    condition_date_column: "fecha_ingestion",
    condition_target_date: "$fechahoy",
    condition_source_table: "",
    condition_source_date_column: "fecha_ingestion",
    condition_target_table: "",
    condition_target_date_column: "fecha_ingestion",
    condition_timeout_seconds: 30,
    condition_notify_on_skip: false,
    condition_notify_recipients: "",
    condition_notify_subject: "",
    condition_notify_body: "",
    condition_run_alternate_on_skip: false,
    condition_alternate_workflow_id: "",
  };
}

function fromSchedule(s: Schedule): FormState {
  const condition = (s.condition_config ?? {}) as Record<string, any>;
  return {
    workflow_id: s.workflow_id,
    name: s.name,
    frequency: s.frequency,
    run_at_time: s.run_at_time ?? "08:00:00",
    day_of_week: s.day_of_week ?? 0,
    day_of_month: s.day_of_month ?? 1,
    cron_expression: s.cron_expression ?? "",
    run_once_at: bogotaDateTimeInput(s.run_once_at),
    is_active: s.is_active,
    catchup_enabled: s.catchup_enabled,
    catchup_window_days: s.catchup_window_days,
    catchup_max_runs: s.catchup_max_runs,
    execution_mode: s.execution_mode ?? "local",
    condition_enabled: s.condition_type === "impala_show_table_stats",
    condition_mode: condition.mode === "compare_tables" ? "compare_tables" : "table_has_date",
    condition_connection_id:
      typeof condition.connection_id === "number"
        ? condition.connection_id
        : condition.connection_id
          ? Number(condition.connection_id)
          : "",
    condition_table: String(condition.table ?? ""),
    condition_date_column: String(condition.date_expression ?? condition.date_column ?? "fecha_ingestion"),
    condition_target_date: String(condition.target_date ?? "$fechahoy"),
    condition_source_table: String(condition.source_table ?? ""),
    condition_source_date_column: String(condition.source_date_expression ?? condition.source_date_column ?? "fecha_ingestion"),
    condition_target_table: String(condition.target_table ?? ""),
    condition_target_date_column: String(condition.target_date_expression ?? condition.target_date_column ?? "fecha_ingestion"),
    condition_timeout_seconds: Number(condition.timeout_seconds ?? 30),
    condition_notify_on_skip: Boolean(condition.notify_on_skip),
    condition_notify_recipients: String(condition.notify_recipients ?? ""),
    condition_notify_subject: String(condition.notify_subject ?? ""),
    condition_notify_body: String(condition.notify_body ?? ""),
    condition_run_alternate_on_skip: Boolean(condition.run_alternate_on_skip),
    condition_alternate_workflow_id:
      typeof condition.alternate_workflow_id === "number"
        ? condition.alternate_workflow_id
        : condition.alternate_workflow_id
          ? Number(condition.alternate_workflow_id)
          : "",
  };
}

export function ScheduleForm({
  initial,
  onClose,
  workflows,
}: {
  initial: Schedule | null;
  onClose: () => void;
  workflows: Workflow[];
}) {
  const tr = useTr();
  const qc = useQueryClient();
  const toast = useToast();
  const connectionsQuery = useQuery({
    queryKey: ["integration-connections"],
    queryFn: IntegrationConnectionsApi.list,
  });
  const { values: { form, cron }, setValues, accept, requestClose } = useFormDraft(
    `schedule:${initial?.id ?? "new"}`,
    () => ({ form: initial ? fromSchedule(initial) : emptyForm(workflows), cron: parseCronExpression(initial?.cron_expression) }),
  );
  const [error, setError] = useState<string | null>(null);
  const impalaConnections = useMemo(
    () =>
      ((connectionsQuery.data ?? []) as IntegrationConnection[]).filter(
        (connection) => connection.provider === "impala_odbc" && connection.is_active,
      ),
    [connectionsQuery.data],
  );

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) =>
    setValues((draft) => ({ ...draft, form: { ...draft.form, [k]: v } }));
  const setCron = <K extends keyof CronBuilderState>(k: K, v: CronBuilderState[K]) =>
    setValues((draft) => ({ ...draft, cron: { ...draft.cron, [k]: v } }));

  const submit = useMutation({
    mutationFn: () => {
      const selectedWorkflow = workflows.find((workflow) => workflow.id === Number(form.workflow_id));
      const resolvedName = form.name.trim() || selectedWorkflow?.name || "Schedule";
      const body: any = {
        workflow_id: form.workflow_id,
        name: resolvedName,
        frequency: form.frequency,
        is_active: form.is_active,
        catchup_enabled: form.catchup_enabled,
        catchup_window_days: form.catchup_window_days,
        catchup_max_runs: form.catchup_max_runs,
        execution_mode: form.execution_mode,
      };
      if (form.condition_enabled) {
        body.condition_type = "impala_show_table_stats";
        body.condition_config = {
          mode: form.condition_mode,
          connection_id: form.condition_connection_id
            ? Number(form.condition_connection_id)
            : null,
          timeout_seconds: Math.max(1, Number(form.condition_timeout_seconds) || 30),
          notify_on_skip: form.condition_notify_on_skip,
          notify_recipients: form.condition_notify_recipients.trim(),
          notify_subject: form.condition_notify_subject.trim(),
          notify_body: form.condition_notify_body.trim(),
          run_alternate_on_skip: form.condition_run_alternate_on_skip,
          alternate_workflow_id: form.condition_run_alternate_on_skip && form.condition_alternate_workflow_id
            ? Number(form.condition_alternate_workflow_id)
            : null,
          ...(form.condition_mode === "compare_tables"
            ? {
                source_table: form.condition_source_table.trim(),
                source_date_expression: form.condition_source_date_column.trim(),
                target_table: form.condition_target_table.trim(),
                target_date_expression: form.condition_target_date_column.trim(),
              }
            : {
                table: form.condition_table.trim(),
                date_expression: form.condition_date_column.trim(),
                target_date: form.condition_target_date.trim(),
              }),
        };
      } else {
        body.condition_type = null;
        body.condition_config = null;
      }
      if (form.frequency === "once") {
        body.run_once_at = form.run_once_at || null;
      } else if (form.frequency === "cron") {
        body.cron_expression = buildCronExpression(cron);
      } else {
        body.run_at_time = form.run_at_time;
        if (form.frequency === "weekly" || form.frequency === "biweekly") {
          body.day_of_week = form.day_of_week;
        }
        if (form.frequency === "monthly") {
          body.day_of_month = form.day_of_month;
        }
      }
      return initial ? SchedulesApi.update(initial.id, body) : SchedulesApi.create(body);
    },
    onSuccess: () => {
      accept();
      qc.invalidateQueries({ queryKey: ["schedules"] });
      qc.invalidateQueries({ queryKey: ["schedule-calendar"] });
      onClose();
    },
    onError: (err: any) => {
      setError(friendlyErrorMessage(err, "No se pudo guardar la calendarización."));
    },
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        if (form.frequency === "cron" && !buildCronExpression(cron)) {
          setError("Configura una recurrencia personalizada válida antes de guardar.");
          return;
        }
        if (form.condition_enabled) {
          if (!form.condition_connection_id) {
            setError("Selecciona una conexión Impala ODBC para evaluar la condición.");
            return;
          }
          if (
            form.condition_mode === "table_has_date" &&
            (!form.condition_table.trim() ||
              !form.condition_date_column.trim() ||
              (!form.condition_target_date.trim() && !/[=<>]|\bAND\b|\bOR\b/i.test(form.condition_date_column)))
          ) {
            setError("Configura tabla, expresión de fecha y fecha esperada para la condición.");
            return;
          }
          if (
            form.condition_mode === "compare_tables" &&
            (!form.condition_source_table.trim() ||
              !form.condition_source_date_column.trim() ||
              !form.condition_target_table.trim() ||
              !form.condition_target_date_column.trim())
          ) {
            setError("Configura tabla fuente, tabla resultado y sus expresiones fecha.");
            return;
          }
          if (form.condition_run_alternate_on_skip && !form.condition_alternate_workflow_id) {
            setError("Selecciona el flujo alternativo que se ejecutará si Impala no está listo.");
            return;
          }
        }
        submit.mutate();
      }}
      className="space-y-4"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div>
          <label className="label"><T es={"Flujo"} en={"Workflow"} /></label>
          <select
            className="input mt-1"
            aria-label={tr("Flujo", "Workflow")}
            value={form.workflow_id}
            onChange={(e) => set("workflow_id", Number(e.target.value))}
            required
            disabled={initial !== null}
          >
            {workflows.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label"><T es={"Nombre opcional"} en={"Optional name"} /></label>
          <input
            className="input mt-1"
            value={form.name}
            onChange={(e) => set("name", e.target.value)}
            placeholder={tr("Vacío = nombre del flujo", "Empty = workflow name")}
          />
        </div>
      </div>

      <div>
        <label className="label"><T es={"Frecuencia"} en={"Frequency"} /></label>
        <select
          className="input mt-1"
          aria-label={tr("Frecuencia", "Frequency")}
          value={form.frequency}
          onChange={(e) => set("frequency", e.target.value as ScheduleFrequency)}
        >
          {FREQUENCIES.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>
      </div>

      {form.frequency !== "once" && form.frequency !== "cron" && (
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="label">
              <T es={"Hora del día"} en={"Time of day"} /> · {BOGOTA_TIME_ZONE_LABEL}
            </label>
            <input
              type="time"
              step={1}
              aria-label={tr("Hora del día", "Time of day")}
              className="input mt-1"
              value={form.run_at_time}
              onChange={(e) => set("run_at_time", e.target.value)}
              required
            />
            {form.frequency === "hourly" && (
              <p className="mt-1 text-xs text-ink-secondary">
                <T es={"Se ejecuta cada hora en el minuto y segundo indicados."} en={"Runs every hour at the selected minute and second."} />
              </p>
            )}
          </div>
          {(form.frequency === "weekly" || form.frequency === "biweekly") && (
            <div>
              <label className="label"><T es={"Día de la semana"} en={"Day of the week"} /></label>
              <select
                className="input mt-1"
                value={form.day_of_week}
                onChange={(e) => set("day_of_week", Number(e.target.value))}
              >
                {WEEKDAYS.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
          )}
          {form.frequency === "monthly" && (
            <div>
              <label className="label"><T es={"Día del mes"} en={"Day of the month"} /></label>
              <input
                type="number"
                min={1}
                max={31}
                className="input mt-1"
                value={form.day_of_month}
                onChange={(e) => set("day_of_month", Number(e.target.value))}
              />
            </div>
          )}
        </div>
      )}

      {form.frequency === "once" && (
        <div>
          <label className="label">
            <T es={"Fecha y hora"} en={"Date and time"} /> · {BOGOTA_TIME_ZONE_LABEL}
          </label>
          <input
            type="datetime-local"
            step={1}
            aria-label={tr("Fecha y hora", "Date and time")}
            className="input mt-1"
            value={form.run_once_at}
            onChange={(e) => set("run_once_at", e.target.value)}
            required
          />
        </div>
      )}

      {form.frequency === "cron" && (
        <div className="space-y-3 rounded-xl border border-line bg-bg-hover/30 p-3">
          <div>
            <label className="label">
              <T es={"Recurrencia personalizada"} en={"Custom recurrence"} /> · {BOGOTA_TIME_ZONE_LABEL}
            </label>
            <select
              className="input mt-1"
              aria-label={tr("Recurrencia personalizada", "Custom recurrence")}
              value={cron.mode}
              onChange={(e) => setCron("mode", e.target.value as CronMode)}
            >
              {CRON_MODES.map((mode) => (
                <option key={mode.value} value={mode.value}>
                  {mode.label}
                </option>
              ))}
            </select>
          </div>

          {cron.mode === "minutes" && (
            <div>
              <label className="label"><T es={"Repetir cada"} en={"Repeat each"} /></label>
              <div className="mt-1 flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  max={59}
                  className="input w-28"
                  value={cron.every_minutes}
                  onChange={(e) =>
                    setCron(
                      "every_minutes",
                      clampNumber(Number(e.target.value), 1, 59, 15),
                    )
                  }
                  required
                />
                <span className="text-sm text-ink-secondary"><T es={"minutos"} en={"minutes"} /></span>
              </div>
            </div>
          )}

          {cron.mode === "hours" && (
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className="label"><T es={"Repetir cada"} en={"Repeat each"} /></label>
                <div className="mt-1 flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={23}
                    className="input w-28"
                    value={cron.every_hours}
                    onChange={(e) =>
                      setCron(
                        "every_hours",
                        clampNumber(Number(e.target.value), 1, 23, 2),
                      )
                    }
                    required
                  />
                  <span className="text-sm text-ink-secondary"><T es={"horas"} en={"hours"} /></span>
                </div>
              </div>
              <div>
                <label className="label"><T es={"Minuto de la hora"} en={"Minute of the hour"} /></label>
                <input
                  type="number"
                  min={0}
                  max={59}
                  className="input mt-1"
                  value={cron.minute}
                  onChange={(e) =>
                    setCron("minute", clampNumber(Number(e.target.value), 0, 59, 0))
                  }
                  required
                />
              </div>
            </div>
          )}

          {(cron.mode === "minutes" || cron.mode === "hours") && (
            <label className="block">
              <span className="label"><T es={"Segundo del minuto"} en={"Second of the minute"} /></span>
              <input type="number" min={0} max={59} step={1} className="input mt-1 w-28"
                value={cron.second ?? 0} onChange={(e) => setCron("second", clampNumber(Number(e.target.value), 0, 59, 0))}
                required />
            </label>
          )}

          {cron.mode === "daily" && (
            <div>
              <label className="label"><T es={"Hora de ejecución"} en={"Execution time"} /></label>
              <input
                type="time"
                step={1}
                className="input mt-1"
                value={cron.time}
                onChange={(e) => setCron("time", e.target.value)}
                required
              />
            </div>
          )}

          {cron.mode === "weekly" && (
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className="label"><T es={"Día de la semana"} en={"Day of the week"} /></label>
                <select
                  className="input mt-1"
                  value={cron.day_of_week}
                  onChange={(e) => setCron("day_of_week", Number(e.target.value))}
                >
                  {WEEKDAYS.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label"><T es={"Hora de ejecución"} en={"Execution time"} /></label>
                <input
                  type="time"
                  step={1}
                  className="input mt-1"
                  value={cron.time}
                  onChange={(e) => setCron("time", e.target.value)}
                  required
                />
              </div>
            </div>
          )}

          {cron.mode === "monthly" && (
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className="label"><T es={"Día del mes"} en={"Day of the month"} /></label>
                <input
                  type="number"
                  min={1}
                  max={31}
                  className="input mt-1"
                  value={cron.day_of_month}
                  onChange={(e) =>
                    setCron(
                      "day_of_month",
                      clampNumber(Number(e.target.value), 1, 31, 1),
                    )
                  }
                  required
                />
              </div>
              <div>
                <label className="label"><T es={"Hora de ejecución"} en={"Execution time"} /></label>
                <input
                  type="time"
                  step={1}
                  className="input mt-1"
                  value={cron.time}
                  onChange={(e) => setCron("time", e.target.value)}
                  required
                />
              </div>
            </div>
          )}

          {cron.mode === "advanced" && (
            <div>
              <label className="label"><T es={"Cron avanzado"} en={"Advanced Cron"} /></label>
              <input
                className="input-mono mt-1"
                value={cron.advanced_expression}
                onChange={(e) => setCron("advanced_expression", e.target.value)}
                placeholder="*/15 * * * *"
                required
              />
              <p className="mt-1 text-xs text-ink-secondary">
                <T es={"Cinco campos cron y un segundo fijo opcional al final (*/15 * * * * 30)."}
                   en={"Five cron fields with an optional fixed second at the end (*/15 * * * * 30)."} />
              </p>
            </div>
          )}

          <div className="rounded-lg border border-line bg-bg-panel px-3 py-2 text-sm text-ink-secondary">
            <div className="font-medium text-ink-primary">{cronSummary(cron)}</div>
            <div className="mt-1 text-xs">
              <T es={"Dagflow lo guardará como:"} en={"Dagflow will save it as:"} />{" "}
              <code className="rounded bg-bg-base px-1.5 py-0.5 text-ink-primary">
                {buildCronExpression(cron) || tr("pendiente", "pending")}
              </code>
            </div>
          </div>
        </div>
      )}

      <label className="flex items-center gap-2 text-sm text-ink-primary">
        <input
          type="checkbox"
          checked={form.is_active}
          onChange={(e) => set("is_active", e.target.checked)}
        />
        <T es={"activa"} en={"active"} />
      </label>

      <div className="rounded-xl border border-line bg-bg-hover/30 p-3">
        <div className="text-sm font-semibold text-ink-primary"><T es={"Modo de calendarización"} en={"Scheduling mode"} /></div>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <button
            type="button"
            className={`rounded-lg border px-3 py-2 text-left ${
              form.execution_mode === "local"
                ? "border-brand-500 bg-brand-500/10"
                : "border-line bg-bg-panel"
            }`}
            onClick={() => set("execution_mode", "local")}
          >
            <div className="text-sm font-semibold text-ink-primary">Local</div>
            <div className="mt-1 text-xs text-ink-secondary">
              <T es={"Ejecuta usando el entorno configurado para el usuario en este equipo."} en={"Run using the environment configured for the user on this computer."} />
            </div>
          </button>
          <button
            type="button"
            className={`rounded-lg border px-3 py-2 text-left ${
              form.execution_mode === "mesh"
                ? "border-brand-500 bg-brand-500/10"
                : "border-line bg-bg-panel"
            }`}
            onClick={() => set("execution_mode", "mesh")}
          >
            <div className="text-sm font-semibold text-ink-primary"><T es={"malla"} en={"mesh"} /></div>
            <div className="mt-1 text-xs text-ink-secondary">
              <T es={"Exporta un handoff del flujo para que el importador lo ajuste y lo active."} en={"Exports a handoff of the flow for the importer to adjust and activate."} />
            </div>
          </button>
        </div>
      </div>

      <div className="space-y-3 rounded-xl border border-line bg-bg-hover/30 p-3">
        <label className="flex items-start gap-2 text-sm text-ink-primary">
          <input
            type="checkbox"
            className="mt-1"
            checked={form.catchup_enabled}
            onChange={(e) => set("catchup_enabled", e.target.checked)}
          />
          <span>
            <span className="font-semibold"><T es={"Catchup automático"} en={"Automatic catchup"} /></span>
            <span className="mt-0.5 block text-xs text-ink-secondary">
              <T es={"Recupera ejecuciones perdidas al arrancar, reactivar o actualizar esta calendarización."} en={"Recovers missed runs when starting, reactivating or updating this schedule."} />
            </span>
          </span>
        </label>

        {form.catchup_enabled && (
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="label"><T es={"Ventana máxima (días)"} en={"Maximum window (days)"} /></label>
              <input
                type="number"
                min={1}
                max={365}
                className="input mt-1"
                value={form.catchup_window_days}
                onChange={(e) =>
                  set(
                    "catchup_window_days",
                    Math.max(1, Math.min(365, Number(e.target.value) || 1)),
                  )
                }
              />
            </div>
            <div>
              <label className="label"><T es={"Máx. runs por catchup"} en={"Max. runs by catchup"} /></label>
              <input
                type="number"
                min={1}
                max={200}
                className="input mt-1"
                value={form.catchup_max_runs}
                onChange={(e) =>
                  set(
                    "catchup_max_runs",
                    Math.max(1, Math.min(200, Number(e.target.value) || 1)),
                  )
                }
              />
            </div>
          </div>
        )}
      </div>

      <div className="space-y-3 rounded-xl border border-line bg-bg-hover/30 p-3">
        <label className="flex items-start gap-2 text-sm text-ink-primary">
          <input
            type="checkbox"
            className="mt-1"
            checked={form.condition_enabled}
            onChange={(e) => set("condition_enabled", e.target.checked)}
          />
          <span>
            <span className="font-semibold"><T es={"Ejecutar sólo si Impala está listo"} en={"Run only if Impala is ready"} /></span>
            <span className="mt-0.5 block text-xs text-ink-secondary">
              <T es={"Dagflow valida con SHOW TABLE STATS, usando una conexión ODBC configurada. No se permite SQL libre."} en={"Dagflow validates with SHOW TABLE STATS, using a configured ODBC connection. Free SQL is not allowed."} />
            </span>
          </span>
        </label>

        {form.condition_enabled && (
          <div className="space-y-3 rounded-lg border border-line bg-bg-panel p-3">
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className="label"><T es={"Conexión Impala ODBC"} en={"Impala ODBC Connection"} /></label>
                <select
                  className="input mt-1"
                  value={form.condition_connection_id}
                  onChange={(e) =>
                    set(
                      "condition_connection_id",
                      e.target.value ? Number(e.target.value) : "",
                    )
                  }
                  required={form.condition_enabled}
                >
                  <option value=""><T es={"Selecciona conexión"} en={"Select connection"} /></option>
                  {impalaConnections.map((connection) => (
                    <option key={connection.id} value={connection.id}>
                      {connection.name}
                    </option>
                  ))}
                </select>
                {impalaConnections.length === 0 && (
                  <p className="mt-1 text-xs text-amber-400">
                    <T es={"Crea primero una conexión Impala ODBC en Conexiones."} en={"First create an Impala ODBC connection in Connections."} />
                  </p>
                )}
              </div>
              <div>
                <label className="label"><T es={"Condición"} en={"Condition"} /></label>
                <select
                  className="input mt-1"
                  value={form.condition_mode}
                  onChange={(e) =>
                    set(
                      "condition_mode",
                      e.target.value as FormState["condition_mode"],
                    )
                  }
                >
                  <option value="table_has_date"><T es={"Una tabla contiene una fecha"} en={"A table contains a date"} /></option>
                  <option value="compare_tables"><T es={"Comparar fechas entre dos tablas"} en={"Compare dates between two tables"} /></option>
                </select>
              </div>
            </div>

            {form.condition_mode === "table_has_date" ? (
              <div className="grid gap-4 md:grid-cols-3">
                <div>
                  <label className="label"><T es={"tablas"} en={"tables"} /></label>
                  <input
                    className="input-mono mt-1"
                    value={form.condition_table}
                    onChange={(e) => set("condition_table", e.target.value)}
                    placeholder="zona.tabla_fuente"
                  />
                </div>
                <div>
                  <label className="label"><T es={"Fecha en stats"} en={"Date in stats"} /></label>
                  <input
                    className="input-mono mt-1"
                    value={form.condition_date_column}
                    onChange={(e) => set("condition_date_column", e.target.value)}
                    placeholder="fecha_ingestion o ingestion_year * 100 + ingestion_month"
                  />
                  <p className="mt-1 text-xs text-ink-secondary">
                    <T es={"Acepta columna, columnas separadas por coma o expresión segura."} en={"Accepts column, comma-separated columns, or safe expression."} />
                  </p>
                </div>
                <div>
                  <label className="label"><T es={"Fecha esperada"} en={"Expected date"} /></label>
                  <input
                    className="input-mono mt-1"
                    value={form.condition_target_date}
                    onChange={(e) => set("condition_target_date", e.target.value)}
                    placeholder="$fechahoy"
                  />
                  <p className="mt-1 text-xs text-ink-secondary">
                    <T
                      es="Acepta parámetros como $fechahoy o $añomes. Si la expresión ya es booleana, puede quedar vacío."
                      en="Accepts parameters such as $fechahoy or $añomes. If the expression is already boolean, it may be left empty."
                    />
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-3 rounded-lg border border-line bg-bg-hover/30 p-3">
                  <div className="text-xs font-semibold uppercase tracking-[0.12em] text-ink-secondary">
                    <T es={"Tabla fuente"} en={"Source table"} />
                  </div>
                  <div>
                    <label className="label"><T es={"tablas"} en={"tables"} /></label>
                    <input
                      className="input-mono mt-1"
                      value={form.condition_source_table}
                      onChange={(e) => set("condition_source_table", e.target.value)}
                      placeholder="zona.tabla_fuente"
                    />
                  </div>
                  <div>
                    <label className="label"><T es={"Fecha en stats"} en={"Date in stats"} /></label>
                    <input
                      className="input-mono mt-1"
                      value={form.condition_source_date_column}
                      onChange={(e) => set("condition_source_date_column", e.target.value)}
                      placeholder="ingestion_year, ingestion_month"
                    />
                  </div>
                </div>
                <div className="space-y-3 rounded-lg border border-line bg-bg-hover/30 p-3">
                  <div className="text-xs font-semibold uppercase tracking-[0.12em] text-ink-secondary">
                    <T es={"Tabla resultado"} en={"Result table"} />
                  </div>
                  <div>
                    <label className="label"><T es={"tablas"} en={"tables"} /></label>
                    <input
                      className="input-mono mt-1"
                      value={form.condition_target_table}
                      onChange={(e) => set("condition_target_table", e.target.value)}
                      placeholder="zona.tabla_resultado"
                    />
                  </div>
                  <div>
                    <label className="label"><T es={"Fecha en stats"} en={"Date in stats"} /></label>
                    <input
                      className="input-mono mt-1"
                      value={form.condition_target_date_column}
                      onChange={(e) => set("condition_target_date_column", e.target.value)}
                      placeholder="ingestion_year * 100 + ingestion_month"
                    />
                  </div>
                </div>
              </div>
            )}

            <div className="max-w-xs">
              <label className="label"><T es={"Timeout de validación (segundos)"} en={"Validation timeout (seconds)"} /></label>
              <input
                type="number"
                min={1}
                max={300}
                className="input mt-1"
                value={form.condition_timeout_seconds}
                onChange={(e) =>
                  set(
                    "condition_timeout_seconds",
                    Math.max(1, Math.min(300, Number(e.target.value) || 30)),
                  )
                }
              />
            </div>

            <div className="grid gap-4 rounded-lg border border-line bg-bg-hover/30 p-3 md:grid-cols-2">
              <label className="flex items-start gap-2 text-sm text-ink-primary">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={form.condition_notify_on_skip}
                  onChange={(e) => set("condition_notify_on_skip", e.target.checked)}
                />
                <span>
                  <span className="font-semibold"><T es={"Notificar por Tulki si no se ejecuta"} en={"Notify by Tulki if not executed"} /></span>
                  <span className="mt-0.5 block text-xs text-ink-secondary">
                    <T es={"Envía un correo cuando la condición Impala no se cumple en la hora programada."} en={"Sends a mail when the Impala condition is not met at the scheduled time."} />
                  </span>
                </span>
              </label>
              {form.condition_notify_on_skip && (
                <div className="space-y-3">
                  <div>
                    <label className="label"><T es={"Destinatarios"} en={"Recipients"} /></label>
                    <input
                      className="input-mono mt-1"
                      value={form.condition_notify_recipients}
                      onChange={(e) => set("condition_notify_recipients", e.target.value)}
                      placeholder="equipo@empresa.com, usuario@empresa.com"
                    />
                    <p className="mt-1 text-xs text-ink-secondary">
                      <T es={"Si queda vacío, se intenta usar el correo del dueño del schedule."} en={"If it is empty, an attempt is made to use the schedule owner's email address."} />
                    </p>
                  </div>
                  <div>
                    <label className="label"><T es={"Asunto opcional"} en={"Optional subject"} /></label>
                    <input
                      className="input mt-1"
                      value={form.condition_notify_subject}
                      onChange={(e) => set("condition_notify_subject", e.target.value)}
                      placeholder={tr("Dagflow: $workflow_name no se ejecutó", "Dagflow: $workflow_name did not run")}
                    />
                  </div>
                  <div>
                    <label className="label"><T es={"Mensaje opcional"} en={"Optional message"} /></label>
                    <textarea
                      className="input-mono mt-1 min-h-[82px]"
                      value={form.condition_notify_body}
                      onChange={(e) => set("condition_notify_body", e.target.value)}
                      placeholder={tr("Flujo $workflow_name omitido en $logical_date. Motivo: $reason", "Workflow $workflow_name skipped at $logical_date. Reason: $reason")}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="rounded-lg border border-line bg-bg-hover/30 p-3">
              <label className="flex items-start gap-2 text-sm text-ink-primary">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={form.condition_run_alternate_on_skip}
                  onChange={(e) => set("condition_run_alternate_on_skip", e.target.checked)}
                />
                <span>
                  <span className="font-semibold"><T es={"Ejecutar flujo alternativo si Impala no está listo"} en={"Run alternative flow if Impala is not ready"} /></span>
                  <span className="mt-0.5 block text-xs text-ink-secondary">
                    <T es={"Útil para rutas de contingencia, avisos operativos o limpieza liviana."} en={"Useful for contingency routes, operational notices or light cleaning."} />
                  </span>
                </span>
              </label>
              {form.condition_run_alternate_on_skip && (
                <div className="mt-3 max-w-md">
                  <label className="label"><T es={"Flujo alternativo"} en={"Alternative flow"} /></label>
                  <select
                    className="input mt-1"
                    value={form.condition_alternate_workflow_id}
                    onChange={(e) =>
                      set("condition_alternate_workflow_id", e.target.value ? Number(e.target.value) : "")
                    }
                  >
                    <option value=""><T es={"Selecciona flujo"} en={"Select flow"} /></option>
                    {workflows
                      .filter((workflow) => workflow.id !== form.workflow_id)
                      .map((workflow) => (
                        <option key={workflow.id} value={workflow.id}>
                          {workflow.name}
                        </option>
                      ))}
                  </select>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
          {error}
        </div>
      )}

      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={requestClose ?? onClose}>
          <T es={"Cancelar"} en={"Cancel"} />
        </button>
        <button type="submit" className="btn-primary" disabled={submit.isPending}>
          {initial ? tr("Guardar", "Keep") : tr("Crear", "Create")}
        </button>
      </div>
    </form>
  );
}
