import { NodeConnectionCheck } from "./NodeDependencyCheck";
import { useMutation } from "@tanstack/react-query";
import { useState, type Dispatch, type SetStateAction } from "react";
import {
  CalendarCheck2,
  Check,
  CheckCircle2,
  CircleAlert,
  Clock,
  Copy,
  Database,
  FlaskConical,
  GitBranch,
  ListOrdered,
  Loader2,
  Repeat2,
} from "lucide-react";

import type { IntegrationConnection } from "../../../../lib/types";
import { WorkflowsApi } from "../../../../lib/api";
import { friendlyErrorMessage } from "../../../../lib/errors";
import type { NodeFormState } from "../nodeConfig/types";
import { durationSummary } from "../nodeConfig/etlConfig";
import { SENSOR_INTERVAL_UNITS, SENSOR_TIMING_DEFAULTS, TABLE_CONDITION, normalizeSensorOutputMode, sensorUsesExpectedDate, type SensorOutputMode } from "../nodeConfig/sensorLoopConfig";
import { StepFlow, StepFlowStep } from "./StepFlow";

type Translate = (es: string, en: string) => string;

interface SensorConfigProps {
  state: NodeFormState;
  setState: Dispatch<SetStateAction<NodeFormState>>;
  setCfg: (key: string, value: unknown) => void;
  sensorType: string;
  sensorRecurrenceMode: string;
  sensorIngestionMode: string;
  sensorInterval: { value: number; unit: number };
  impalaConnections: IntegrationConnection[];
  workflowId?: number;
  nodeKey?: string | null;
  internalNode: boolean;
  tr: Translate;
}

const STATS_DATE_PRESETS = [
  {
    id: "ingestion",
    columns: ["ingestion_year", "ingestion_month", "ingestion_day"],
  },
  {
    id: "standard",
    columns: ["year", "month", "day"],
  },
] as const;

interface SensorOutputVariablesProps {
  nodeKey: string;
  outputMode: SensorOutputMode;
  tr: Translate;
}

function copyText(text: string) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const input = document.createElement("textarea");
  input.value = text;
  input.setAttribute("readonly", "");
  input.style.position = "fixed";
  input.style.opacity = "0";
  document.body.appendChild(input);
  input.select();
  document.execCommand("copy");
  input.remove();
  return Promise.resolve();
}

function SensorOutputVariables({ nodeKey, outputMode, tr }: SensorOutputVariablesProps) {
  const [copied, setCopied] = useState<string | null>(null);
  const outputs = [
    {
      route: "TRUE",
      title: tr("Fechas asignadas a TRUE", "Dates assigned to TRUE"),
      detail: tr(
        "Contiene exclusivamente las fechas que sí coincidieron.",
        "Contains only the dates that matched.",
      ),
      alias: "true",
      accent: "text-emerald-700 dark:text-emerald-300",
    },
    {
      route: "FALSE",
      title: tr("Fechas asignadas a FALSE", "Dates assigned to FALSE"),
      detail: tr(
        "Contiene exclusivamente las fechas que todavía están pendientes.",
        "Contains only the dates that are still pending.",
      ),
      alias: "false",
      accent: "text-rose-700 dark:text-rose-300",
    },
  ].filter((output) => outputMode === "both" || output.alias === outputMode);

  const copy = async (token: string) => {
    await copyText(token);
    setCopied(token);
    window.setTimeout(() => setCopied((current) => (current === token ? null : current)), 1600);
  };

  return (
    <section className="overflow-hidden rounded-xl border border-line bg-bg-panel">
      <div className="border-b border-line px-4 py-3">
        <div className="text-sm font-semibold text-ink-primary">
          {tr("Variables de salida", "Output variables")}
        </div>
        <p className="mt-1 text-xs leading-5 text-ink-secondary">
          {tr(
            "Usa dos variables simples. La key del Sensor mantiene cada resultado separado de los demás.",
            "Use two simple variables. The Sensor key keeps each result isolated from every other Sensor.",
          )}
        </p>
      </div>
      <div className="divide-y divide-line">
        {outputs.map((output) => {
          const token = `$${nodeKey}.${output.alias}`;
          return (
            <div key={output.route} className="px-4 py-3">
              <div className={`text-xs font-bold ${output.accent}`}>
                {output.route} · {output.title}
              </div>
              <p className="mt-1 text-[11px] leading-4 text-ink-secondary">{output.detail}</p>
              <div className="mt-2 flex min-w-0 items-center gap-2">
                <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded border border-line bg-bg-input px-2.5 py-2 font-mono text-[11px] font-semibold text-ink-primary">
                  {token}
                </code>
                <button
                  type="button"
                  className="btn-icon h-8 w-8 shrink-0"
                  title={copied === token ? tr("Copiado", "Copied") : tr("Copiar variable", "Copy variable")}
                  aria-label={copied === token ? tr("Variable copiada", "Variable copied") : tr("Copiar variable", "Copy variable")}
                  onClick={() => void copy(token)}
                >
                  {copied === token ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>
          );
        })}
      </div>
      <div className="border-t border-line bg-bg-input/50 px-4 py-2.5 text-[11px] leading-4 text-ink-secondary">
        {tr(
          "Sola, la variable entrega una lista. Dentro de texto, SQL, correos, argumentos o rutas, Dagflow la convierte automáticamente a CSV.",
          "On its own, the variable returns a list. Inside text, SQL, emails, arguments, or paths, Dagflow automatically converts it to CSV.",
        )}
      </div>
    </section>
  );
}

interface StatsDateExpressionFieldProps {
  className?: string;
  compact?: boolean;
  label?: string;
  value: string;
  onChange: (value: string) => void;
  tr: Translate;
}

function normalizeStatsDateExpression(value: string) {
  return value
    .split(",")
    .map((column) => column.trim())
    .filter(Boolean)
    .join(", ");
}

function StatsDateExpressionField({
  className = "",
  compact = false,
  label,
  value,
  onChange,
  tr,
}: StatsDateExpressionFieldProps) {
  const normalizedValue = normalizeStatsDateExpression(value);

  return (
    <div className={className}>
      <label className="label">{label ?? tr("Fecha en stats", "Date in stats")}</label>
      <input
        className="input-mono mt-1"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={tr(
          "Selecciona una estructura o escribe una expresión",
          "Select a structure or enter an expression",
        )}
      />
      <div className="mt-3 flex items-center gap-2 text-[11px] font-bold uppercase text-ink-muted">
        <ListOrdered className="h-3.5 w-3.5" />
        {tr("Estructuras sugeridas", "Suggested structures")}
      </div>
      <div className={`mt-2 grid grid-cols-1 gap-2 ${compact ? "" : "xl:grid-cols-2"}`}>
        {STATS_DATE_PRESETS.map((preset) => {
          const presetValue = preset.columns.join(", ");
          const selected = normalizedValue === presetValue;
          const presetLabel =
            preset.id === "ingestion"
              ? tr("Campos de ingesta", "Ingestion fields")
              : tr("Campos estándar", "Standard fields");

          return (
            <button
              key={preset.id}
              type="button"
              aria-label={`${tr("Usar", "Use")} ${presetValue}`}
              aria-pressed={selected}
              title={`${tr("Usar", "Use")} ${presetValue}`}
              onClick={() => onChange(presetValue)}
              className={`min-w-0 rounded-lg border px-3 py-2 text-left transition-colors ${
                selected
                  ? "border-brand-500 bg-brand-500/10 text-ink-primary"
                  : "border-line bg-bg-panel text-ink-secondary hover:border-brand-400/60 hover:bg-bg-hover"
              }`}
            >
              <span className="flex items-center justify-between gap-2 text-xs font-semibold">
                <span>{presetLabel}</span>
                {selected && (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-300" />
                )}
              </span>
              <span className="mt-2 flex flex-wrap items-center gap-1.5" aria-hidden="true">
                {preset.columns.map((column, index) => (
                  <span key={column} className="contents">
                    {index > 0 && <span className="text-[10px] text-ink-muted">→</span>}
                    <span className="rounded-full border border-line bg-bg-input px-2 py-0.5 font-mono text-[10px] text-ink-secondary">
                      {column}
                    </span>
                  </span>
                ))}
              </span>
            </button>
          );
        })}
      </div>
      <div className="helper">
        {tr(
          "Elige una estructura completa o escribe una propia. Dagflow interpreta las columnas exactamente en este orden: año, mes y día.",
          "Choose a complete structure or enter your own. Dagflow reads the columns in this exact order: year, month, and day.",
        )}
      </div>
    </div>
  );
}

interface SensorRouteSelectionProps {
  comparesDateSources: boolean;
  condition?: boolean;
  mode: SensorOutputMode;
  onChange: (mode: SensorOutputMode) => void;
  tr: Translate;
}

function SensorRouteSelection({
  comparesDateSources,
  condition,
  mode,
  onChange,
  tr,
}: SensorRouteSelectionProps) {
  const options = [
    {
      id: "true" as const,
      title: tr("Solo TRUE", "TRUE only"),
      icon: <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-300" />,
      activeClass: "border-emerald-500 bg-emerald-500/10",
      hoverClass: "hover:border-emerald-400/60",
      detail: condition
        ? tr("Avanza cuando una fila cumple la condición.", "Continues when a row meets the condition.")
        : comparesDateSources
        ? tr("Abre la salida verde con fechas presentes en ambas fuentes.", "Opens the green output with dates present in both sources.")
        : tr("Abre la salida verde con las fechas encontradas.", "Opens the green output with matched dates."),
    },
    {
      id: "false" as const,
      title: tr("Solo FALSE", "FALSE only"),
      icon: <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-300" />,
      activeClass: "border-rose-500 bg-rose-500/10",
      hoverClass: "hover:border-rose-400/60",
      detail: condition
        ? tr("Avanza cuando ninguna fila cumple la condición.", "Continues when no row meets the condition.")
        : comparesDateSources
        ? tr("Abre la salida roja con fechas que faltan en el resultado.", "Opens the red output with dates missing from the target.")
        : tr("Abre la salida roja con las fechas pendientes.", "Opens the red output with pending dates."),
    },
    {
      id: "both" as const,
      title: tr("TRUE y FALSE", "TRUE and FALSE"),
      icon: <GitBranch className="mt-0.5 h-4 w-4 shrink-0 text-brand-600 dark:text-brand-300" />,
      activeClass: "border-brand-500 bg-brand-500/10",
      hoverClass: "hover:border-brand-400/60",
      detail: condition
        ? tr("Cada comprobación toma una sola salida según el resultado.", "Each check takes one output based on the result.")
        : tr(
        "Muestra las dos salidas y distribuye cada grupo por su ruta en la misma evaluación.",
        "Shows both outputs and sends each group through its route in the same evaluation.",
      ),
    },
  ];
  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-1 gap-2 lg:grid-cols-3">
        {options.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={mode === option.id}
            onClick={() => onChange(option.id)}
            className={`flex min-h-[96px] items-start gap-3 rounded-lg border p-3 text-left transition-colors ${
              mode === option.id
                ? `${option.activeClass} text-ink-primary`
                : `border-line bg-bg-panel text-ink-secondary ${option.hoverClass}`
            }`}
          >
            {option.icon}
            <span className="min-w-0">
              <span className="block text-sm font-semibold">{option.title}</span>
              <span className="mt-1 block text-xs leading-5">{option.detail}</span>
            </span>
          </button>
        ))}
      </div>
      {!condition && <div className="rounded-md border border-line bg-bg-hover/40 px-3 py-2 text-xs leading-5 text-ink-secondary">
        {mode === "both"
          ? tr("Ejemplo: si 01 coincide y 02 falta, 01 viaja por TRUE y 02 por FALSE.", "Example: if 01 matches and 02 is missing, 01 travels through TRUE and 02 through FALSE.")
          : mode === "false"
            ? tr("El canvas mostrará únicamente el conector rojo FALSE.", "The canvas will show only the red FALSE connector.")
            : tr("El canvas mostrará únicamente el conector verde TRUE.", "The canvas will show only the green TRUE connector.")}
      </div>}
    </div>
  );
}

function SensorTableConditionFields({
  state, setState, setCfg, workflowId, tr,
}: Pick<SensorConfigProps, "state" | "setState" | "setCfg" | "workflowId" | "tr">) {
  const withDate = sensorUsesExpectedDate(state.config);
  const payload = {
    workflow_id: workflowId || undefined,
    connection_id: Number(state.config.connection_id ?? 0),
    condition_table: String(state.config.condition_table ?? ""),
    condition_column: String(state.config.condition_column ?? ""),
    condition_value: String(state.config.condition_value ?? ""),
    condition_date_column: String(state.config.condition_date_column ?? ""),
    condition_date: String(state.config.condition_date ?? ""),
    query_timeout_seconds: Math.max(1, Math.trunc(Number(state.config.query_timeout_seconds)) || SENSOR_TIMING_DEFAULTS.query_timeout_seconds),
  };
  const ready = payload.connection_id > 0 &&
    [payload.condition_table, payload.condition_column, payload.condition_value].every((value) => value.trim()) &&
    (!withDate || (payload.condition_date_column.trim() && payload.condition_date.trim()));
  const conditionTest = useMutation({ mutationFn: WorkflowsApi.testSensorCondition });
  const testIsCurrent = JSON.stringify(conditionTest.variables) === JSON.stringify(payload);
  const result = testIsCurrent ? conditionTest.data : undefined;
  const fields = [
    { key: "condition_table", label: tr("Tabla", "Table"), placeholder: "esquema.tabla" },
    { key: "condition_column", label: tr("Columna del campo", "Field column"), placeholder: "estado" },
    { key: "condition_value", label: tr("Valor esperado", "Expected value"), placeholder: "LISTO" },
  ];
  const dateFields = [
    { key: "condition_date_column", label: tr("Columna de fecha", "Date column"), placeholder: "fecha_corte" },
    { key: "condition_date", label: tr("Fecha esperada", "Expected date"), placeholder: "$fechahoy" },
  ];
  const input = ({ key, label, placeholder }: (typeof fields)[number]) => (
    <label key={key} className="label">
      {label}
      <input
        data-config-field={key}
        className="input mt-1"
        value={String(state.config[key] ?? "")}
        placeholder={placeholder}
        onChange={(e) => setCfg(key, e.target.value)}
      />
    </label>
  );

  return (
    <section className="space-y-3 rounded-xl border border-line bg-bg-panel p-4">
      {input(fields[0])}
      <div className="grid gap-3 sm:grid-cols-2">{fields.slice(1).map(input)}</div>
      <p className="helper">{tr("Dagflow busca una fila cuyo campo sea exactamente igual al valor esperado.", "Dagflow looks for a row whose field exactly equals the expected value.")}</p>
      <label className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
        <input
          type="checkbox"
          checked={withDate}
          onChange={(e) => {
            const checked = e.target.checked;
            setState((current) => ({
              ...current,
              config: {
                ...current.config,
                condition_date_column: "",
                condition_date: checked ? "$fechahoy" : "",
              },
            }));
          }}
        />
        {tr("Exigir también una fecha", "Also require a date")}
      </label>
      {withDate && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">{dateFields.map(input)}</div>
          <p className="helper">
            {tr(
              "La fecha y el valor deben coincidir en la misma fila. Usa AAAA-MM-DD o un parámetro como $fechahoy.",
              "The date and value must match in the same row. Use YYYY-MM-DD or a parameter such as $fechahoy.",
            )}
          </p>
        </>
      )}
      <div className="space-y-2 border-t border-line pt-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <button
            type="button"
            className="btn-secondary"
            disabled={!ready || conditionTest.isPending}
            onClick={() => conditionTest.mutate(payload)}
          >
            {conditionTest.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <FlaskConical className="h-4 w-4" />}
            {conditionTest.isPending ? tr("Comprobando…", "Checking…") : tr("Probar condición", "Test condition")}
          </button>
          <p className="text-xs text-ink-secondary">
            {ready
              ? tr("Comprueba los valores del inspector sin iniciar el flujo.", "Checks the inspector values without starting the workflow.")
              : tr("Completa la conexión y los campos de la condición.", "Complete the connection and the condition fields.")}
          </p>
        </div>
        {result && (
          <div
            role="status"
            aria-label={tr("Resultado de la condición", "Condition result")}
            className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-bg-input px-3 py-2 text-sm"
          >
            <span className={result.matched
              ? "font-bold text-emerald-700 dark:text-emerald-300"
              : "font-bold text-rose-700 dark:text-rose-300"}
            >
              {result.matched ? "TRUE" : "FALSE"}
            </span>
            <span className="text-ink-secondary">
              {result.evaluated_date
                ? <>{tr("Fecha evaluada", "Evaluated date")} <span className="font-semibold text-ink-primary">{result.evaluated_date}</span></>
                : tr("Sin filtro de fecha", "No date filter")}
            </span>
          </div>
        )}
        {testIsCurrent && conditionTest.isError && (
          <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-ink-primary">
            {friendlyErrorMessage(conditionTest.error, tr("No se pudo comprobar la condición.", "Could not check the condition."))}
          </p>
        )}
      </div>
    </section>
  );
}

export function SensorConfig({
  state,
  setState,
  setCfg,
  sensorType,
  sensorRecurrenceMode: configuredRecurrenceMode,
  sensorIngestionMode,
  sensorInterval,
  impalaConnections,
  workflowId,
  nodeKey,
  internalNode,
  tr,
}: SensorConfigProps) {
  const recurrenceOnlyInternal = internalNode && sensorType === "recurrence";
  const sensorRecurrenceMode = recurrenceOnlyInternal ? "once" : configuredRecurrenceMode;
  const sensorOutputMode = normalizeSensorOutputMode(state.config);
  const isTableCondition = sensorType === TABLE_CONDITION;
  const [selectedIntervalUnit, setSelectedIntervalUnit] = useState<number | null>(null);
  const intervalUnit = selectedIntervalUnit ?? sensorInterval.unit;
  const intervalSeconds = Math.max(1, Number(state.config.poke_interval_seconds) || SENSOR_TIMING_DEFAULTS.poke_interval_seconds);
  const intervalValue = state.config.poke_interval_seconds === ""
    ? ""
    : selectedIntervalUnit === null ? sensorInterval.value : intervalSeconds / intervalUnit;
  const effectiveIntervalSeconds = !internalNode && sensorType !== "recurrence"
    ? Math.max(30, intervalSeconds)
    : intervalSeconds;
  const setSensorOutputMode = (mode: SensorOutputMode) => {
    setState((current) => ({
      ...current,
      config: {
        ...current.config,
        sensor_output_mode: mode,
        date_selection_mode: mode === "true" ? "matched" : mode === "false" ? "missing" : "both",
      },
    }));
  };
  const comparesDateSources = ["reference_table", "compare_tables"].includes(sensorIngestionMode);

  return (

          <div className="space-y-4">
            <label className="flex items-start gap-3 rounded-xl border border-line bg-bg-panel p-3">
              <input
                type="checkbox"
                className="mt-1"
                checked={state.config.enabled !== false}
                onChange={(e) => setCfg("enabled", e.target.checked)}
              />
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-ink-primary">
                  {tr("Sensor activo", "Sensor active")}
                </span>
                <span className="mt-1 block text-xs leading-5 text-ink-secondary">
                  {internalNode
                    ? state.config.enabled === false
                      ? tr("Pausado. Se omitirá cuando se ejecute el supernodo.", "Paused. It will be skipped when the super node runs.")
                      : tr("Activo. Se evalúa cuando la ejecución del supernodo llega a este nodo.", "Active. It is checked when the super node reaches it.")
                    : state.config.enabled === false
                    ? tr(
                        "Pausado: este Sensor no crea nuevas ejecuciones por watcher. Guarda para detenerlo.",
                        "Paused: this Sensor will not create new watcher executions. Save to stop it.",
                      )
                    : tr(
                        sensorRecurrenceMode === "once"
                          ? "Activo: se evalúa solo cuando lo ejecutes; no crea reintentos por watcher."
                          : "Activo: Dagflow reintenta por background según la recurrencia configurada.",
                        sensorRecurrenceMode === "once"
                          ? "Active: it is checked only when executed; it does not create watcher retries."
                          : "Active: Dagflow retries in the background using the configured recurrence.",
                      )}
                </span>
              </span>
            </label>
            <div>
              <label htmlFor="sensor-type" className="label">{tr("Tipo de sensor", "Sensor type")}</label>
              <select
                id="sensor-type"
                className="input mt-1"
                value={sensorType}
                onChange={(e) => {
                  const type = e.target.value;
                  if (type === TABLE_CONDITION) {
                    setState((current) => ({
                      ...current,
                      config: { ...current.config, sensor_type: type, recurrence_mode: "once", sensor_output_mode: "both" },
                    }));
                  } else {
                    setCfg("sensor_type", type);
                  }
                }}
              >
                <option value="query_lz_ingestion">
                  {tr("Última ingestión", "Latest ingestion")}
                </option>
                <option value={TABLE_CONDITION}>
                  {tr("Condición de tabla", "Table condition")}
                </option>
                <option value="recurrence">
                  {tr("Recurrencia", "Recurrence")}
                </option>
              </select>
            </div>
            {!recurrenceOnlyInternal && <section className="rounded-xl border border-brand-400/40 bg-bg-panel p-4">
              <div className="mb-3 flex items-start gap-3">
                <div className="rounded-lg border border-brand-400/40 bg-brand-500/10 p-2 text-brand-700 dark:text-brand-200">
                  <Clock className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-ink-primary">{tr("Recurrencia del Sensor", "Sensor recurrence")}</h3>
                  <div className="mt-1 text-xs leading-5 text-ink-secondary">
                    {sensorRecurrenceMode === "once"
                      ? tr(
                          "Evalúa una sola vez cuando se ejecuta. No agenda reintentos por tiempo.",
                          "Runs one check when executed. It does not schedule timed retries.",
                        )
                      : internalNode
                        ? tr(
                            "Si ninguna salida habilitada tiene datos, vuelve a comprobar dentro de la misma ejecución.",
                            "If no enabled output has data, it checks again within the same run.",
                          )
                        : sensorType === "recurrence"
                          ? tr("Dagflow inicia el flujo con esta frecuencia.", "Dagflow starts the workflow at this interval.")
                          : tr(
                              "Si el Sensor inicia el flujo, Dagflow comprueba la condición en segundo plano.",
                              "If this Sensor is the workflow's first node, Dagflow checks the condition in the background.",
                            )}
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {[
                  {
                    id: "once",
                    title: tr("Una vez", "Once"),
                    description: tr("Sin tiempo.", "No interval."),
                  },
                  {
                    id: "interval",
                    title: tr("Por intervalo", "By interval"),
                    description: internalNode ? tr("En la misma ejecución.", "Within the same run.") : tr("En segundo plano.", "In the background."),
                  },
                ].map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={sensorRecurrenceMode === option.id}
                    className={
                      "rounded-lg border px-3 py-2 text-left transition " +
                      (sensorRecurrenceMode === option.id
                        ? "border-brand-400/60 bg-brand-500/10 text-ink-primary"
                        : "border-line bg-bg-input text-ink-secondary hover:bg-bg-hover")
                    }
                    onClick={() => setCfg("recurrence_mode", option.id)}
                  >
                    <span className="block text-xs font-bold">{option.title}</span>
                    <span className="mt-0.5 block text-[11px] text-ink-muted">{option.description}</span>
                  </button>
                ))}
              </div>
              {sensorRecurrenceMode === "interval" && (
                <div className="mt-3 space-y-3 border-t border-line pt-3">
                  <div className="grid gap-3">
                    <div>
                      <label className="label" htmlFor="sensor-recurrence-value">{tr("Recurrencia del sensor", "Sensor recurrence")}</label>
                      <div className="mt-1 grid grid-cols-[minmax(0,1fr)_minmax(112px,1fr)] gap-2">
                        <input
                          id="sensor-recurrence-value"
                          type="number"
                          min={1 / intervalUnit}
                          step="any"
                          className="input"
                          value={intervalValue}
                          onChange={(e) => {
                            setSelectedIntervalUnit(intervalUnit);
                            const value = e.target.valueAsNumber;
                            setCfg("poke_interval_seconds", Number.isNaN(value) ? "" : Math.max(1, Math.round(value * intervalUnit)));
                          }}
                        />
                        <select
                          aria-label={tr("Unidad de recurrencia", "Recurrence unit")}
                          className="input"
                          value={intervalUnit}
                          onChange={(e) => {
                            const unit = Number(e.target.value);
                            setSelectedIntervalUnit(unit);
                            if (intervalValue !== "") {
                              setCfg("poke_interval_seconds", Math.max(1, Math.round(intervalValue * unit)));
                            }
                          }}
                        >
                          {SENSOR_INTERVAL_UNITS.map((option) => (
                            <option key={option.value} value={option.value}>{tr(option.labelEs, option.labelEn)}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                    {internalNode && (
                      <label className="label">
                        {tr("Espera máxima para reintentar (minutos)", "Maximum retry wait (minutes)")}
                        <input
                          type="number"
                          min={1}
                          className="input mt-1"
                          value={String(state.config.sensor_timeout_minutes ?? SENSOR_TIMING_DEFAULTS.sensor_timeout_minutes)}
                          onChange={(e) => {
                            const value = e.target.valueAsNumber;
                            setCfg("sensor_timeout_minutes", Number.isNaN(value) ? "" : Math.max(1, value));
                          }}
                        />
                      </label>
                    )}
                  </div>
                  <p className="text-xs font-semibold text-ink-secondary">
                    {tr("Intervalo efectivo", "Effective interval")} · {durationSummary(effectiveIntervalSeconds)}
                    {effectiveIntervalSeconds > intervalSeconds && (
                      <span className="ml-2 font-normal">
                        {tr("Mínimo para comprobaciones en segundo plano.", "Minimum for background checks.")}
                      </span>
                    )}
                  </p>
                </div>
              )}
            </section>}

            {sensorType === "recurrence" ? (
              <div className="rounded-xl border border-brand-400/30 bg-brand-500/5 p-4">
                <div className="flex items-start gap-3">
                  <div className="rounded-lg border border-brand-400/40 bg-brand-500/10 p-2 text-brand-700 dark:text-brand-200">
                    <Repeat2 className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-ink-primary">
                      {tr("Sensor de solo recurrencia", "Recurrence-only sensor")}
                    </div>
                    <div className="mt-1 text-xs leading-5 text-ink-secondary">
                      {internalNode ? tr(
                        "Libera la ejecución cuando se alcanza este nodo.",
                        "Releases execution when this node is reached.",
                      ) : tr(
                        "No consulta tablas, archivos ni servicios. Puede liberar una ejecución manual una sola vez o disparar el flujo por intervalo si lo activas.",
                        "It does not query tables, files, or services. It can release one manual execution once or trigger the workflow by interval when enabled.",
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <label className="label">{tr("Conexión Impala ODBC", "Impala ODBC connection")}</label>
                  <select data-config-field="connection_id"
                    className="input mt-1"
                    value={(state.config.connection_id as number | null) ?? ""}
                    onChange={(e) =>
                      setCfg("connection_id", e.target.value ? Number(e.target.value) : null)
                    }
                  >
                    <option value="">{tr("Selecciona conexión", "Select connection")}</option>
                    {impalaConnections.map((connection) => (
                      <option key={connection.id} value={connection.id}>
                        {connection.name} · DSN {String(connection.config?.dsn ?? "")}
                      </option>
                    ))}
                  </select>
                  <NodeConnectionCheck id={state.config.connection_id} />
                  {impalaConnections.length === 0 && (
                    <div className="helper">
                      {tr(
                        "Crea primero una conexión Impala ODBC en la sección Conexiones.",
                        "Create an Impala ODBC connection in Connections first.",
                      )}
                    </div>
                  )}
                </div>
                {isTableCondition ? (
                  <>
                    <SensorTableConditionFields key={nodeKey} state={state} setState={setState} setCfg={setCfg} workflowId={workflowId} tr={tr} />
                    <SensorRouteSelection
                      condition
                      comparesDateSources={false}
                      mode={sensorOutputMode}
                      onChange={setSensorOutputMode}
                      tr={tr}
                    />
                  </>
                ) : (
                <>
                <div>
                  <label className="label">{tr("Modo de validación", "Validation mode")}</label>
                  <select
                    className="input mt-1"
                    value={sensorIngestionMode}
                    onChange={(e) => {
                      const mode = e.target.value;
                      setState((current) => ({
                        ...current,
                        config: {
                          ...current.config,
                          ingestion_mode: mode,
                          expected_dates:
                            mode === "parameters" && !current.config.expected_dates
                              ? "$fechahoy"
                              : current.config.expected_dates,
                          date_expression: current.config.date_expression,
                          target_date:
                            mode === "table_has_date" && !current.config.target_date
                              ? "$fechahoy"
                              : current.config.target_date,
                          source_date_expression: current.config.source_date_expression,
                          target_date_expression: current.config.target_date_expression,
                        },
                      }));
                    }}
                  >
                    <option value="parameters">
                      {tr("SQL: parámetros del flujo", "SQL: workflow parameters")}
                    </option>
                    <option value="reference_table">
                      {tr("SQL: tabla de referencia", "SQL: reference table")}
                    </option>
                    <option value="table_has_date">
                      {tr("SHOW TABLE STATS: tabla contiene fecha", "SHOW TABLE STATS: table has date")}
                    </option>
                    <option value="compare_tables">
                      {tr("SHOW TABLE STATS: comparar tablas", "SHOW TABLE STATS: compare tables")}
                    </option>
                  </select>
                  <div className="helper">
                    {sensorIngestionMode === "parameters"
                      ? tr(
                          "Usa una sola tabla: cada chequeo verifica si el SQL ya retorna las fechas esperadas por parámetros.",
                          "Use one table: each check verifies whether the SQL already returns the dates expected from parameters.",
                        )
                      : sensorIngestionMode === "table_has_date"
                        ? tr(
                            "Dagflow ejecuta SHOW TABLE STATS sobre una tabla y busca la fecha esperada en la columna o expresión configurada.",
                            "Dagflow runs SHOW TABLE STATS on one table and looks for the expected date in the configured column or expression.",
                          )
                        : sensorIngestionMode === "compare_tables"
                          ? tr(
                              "Compara fechas detectadas en SHOW TABLE STATS entre una tabla fuente y una tabla resultado. Abajo eliges cuál grupo continúa el flujo.",
                              "Compares dates detected in SHOW TABLE STATS between a source table and a target table. Below you choose which group continues the workflow.",
                            )
                      : tr(
                          "Compara las fechas devueltas por dos consultas. Abajo eliges cuál grupo continúa el flujo.",
                          "Compares the dates returned by two queries. Below you choose which group continues the workflow.",
                        )}
                  </div>
                </div>
                {sensorIngestionMode === "table_has_date" ? (
                  <StepFlow>
                    <StepFlowStep
                      step={1}
                      icon={<Database className="h-4 w-4" />}
                      title={tr("Tabla a observar", "Table to observe")}
                      stepLabel={tr("Paso", "Step")}
                      description={tr(
                        "Dagflow consultará SHOW TABLE STATS sobre esta tabla.",
                        "Dagflow will run SHOW TABLE STATS on this table.",
                      )}
                    >
                      <label className="label">{tr("Nombre de la tabla", "Table name")}</label>
                      <input
                        className="input-mono mt-1"
                        value={(state.config.table as string) ?? ""}
                        onChange={(e) => setCfg("table", e.target.value)}
                        placeholder="zona.tabla_fuente"
                      />
                    </StepFlowStep>
                    <StepFlowStep
                      step={2}
                      icon={<ListOrdered className="h-4 w-4" />}
                      title={tr("Cómo leer la fecha", "How to read the date")}
                      stepLabel={tr("Paso", "Step")}
                      description={tr(
                        "Define qué columnas o expresión de SHOW TABLE STATS forman la fecha.",
                        "Define which SHOW TABLE STATS columns or expression form the date.",
                      )}
                    >
                      <StatsDateExpressionField
                        label={tr("Columnas o expresión en stats", "Stats columns or expression")}
                        value={(state.config.date_expression as string) ?? ""}
                        onChange={(value) => setCfg("date_expression", value)}
                        tr={tr}
                      />
                    </StepFlowStep>
                    <StepFlowStep
                      step={3}
                      icon={<CalendarCheck2 className="h-4 w-4" />}
                      title={tr("Qué fechas esperar", "Which dates to expect")}
                      stepLabel={tr("Paso", "Step")}
                      description={tr(
                        "Indica las fechas o parámetros que se compararán con la fecha construida en el paso anterior.",
                        "Enter the dates or parameters to compare with the date built in the previous step.",
                      )}
                    >
                      <label className="label">
                        {tr("Fechas o parámetros esperados", "Expected dates or parameters")}
                      </label>
                      <input
                        className="input-mono mt-1"
                        value={(state.config.target_date as string) ?? "$fechahoy"}
                        onChange={(e) => setCfg("target_date", e.target.value)}
                        placeholder="$fechahoy"
                      />
                      <div className="helper">
                        {tr(
                          "Acepta uno o varios parámetros/fechas separados por coma o por línea. Puede quedar vacío si la expresión devuelve verdadero/falso.",
                          "Accepts one or more parameters/dates separated by comma or line. It may be empty if the expression returns true/false.",
                        )}
                      </div>
                    </StepFlowStep>
                    <StepFlowStep
                      step={4}
                      icon={<CheckCircle2 className="h-4 w-4" />}
                      title={tr("Rutas del sensor", "Sensor routes")}
                      stepLabel={tr("Paso", "Step")}
                      description={tr(
                        "Elige si el nodo tendrá salida TRUE, FALSE o ambas rutas.",
                        "Choose whether the node exposes TRUE, FALSE, or both routes.",
                      )}
                    >
                      <SensorRouteSelection
                        comparesDateSources={false}
                        mode={sensorOutputMode}
                        onChange={setSensorOutputMode}
                        tr={tr}
                      />
                    </StepFlowStep>
                  </StepFlow>
                ) : sensorIngestionMode === "compare_tables" ? (
                  <StepFlow>
                    <StepFlowStep
                      step={1}
                      icon={<Database className="h-4 w-4" />}
                      title={tr("Leer la tabla fuente", "Read the source table")}
                      stepLabel={tr("Paso", "Step")}
                      description={tr(
                        "Configura la tabla de origen y cómo construir su fecha desde SHOW TABLE STATS.",
                        "Configure the source table and how to build its date from SHOW TABLE STATS.",
                      )}
                    >
                      <label className="label">{tr("Tabla fuente", "Source table")}</label>
                      <input
                        className="input-mono mt-1"
                        value={(state.config.source_table as string) ?? ""}
                        onChange={(e) => setCfg("source_table", e.target.value)}
                        placeholder="zona.tabla_fuente"
                      />
                      <StatsDateExpressionField
                        className="mt-3"
                        compact
                        value={(state.config.source_date_expression as string) ?? ""}
                        onChange={(value) => setCfg("source_date_expression", value)}
                        tr={tr}
                      />
                    </StepFlowStep>
                    <StepFlowStep
                      step={2}
                      icon={<Database className="h-4 w-4" />}
                      title={tr("Leer la tabla resultado", "Read the target table")}
                      stepLabel={tr("Paso", "Step")}
                      description={tr(
                        "Configura la tabla destino y cómo construir su fecha para compararla con la fuente.",
                        "Configure the target table and how to build its date for comparison with the source.",
                      )}
                    >
                      <label className="label">{tr("Tabla resultado", "Target table")}</label>
                      <input
                        className="input-mono mt-1"
                        value={(state.config.target_table as string) ?? ""}
                        onChange={(e) => setCfg("target_table", e.target.value)}
                        placeholder="zona.tabla_resultado"
                      />
                      <StatsDateExpressionField
                        className="mt-3"
                        compact
                        value={(state.config.target_date_expression as string) ?? ""}
                        onChange={(value) => setCfg("target_date_expression", value)}
                        tr={tr}
                      />
                    </StepFlowStep>
                    <StepFlowStep
                      step={3}
                      icon={<CheckCircle2 className="h-4 w-4" />}
                      title={tr("Rutas del sensor", "Sensor routes")}
                      stepLabel={tr("Paso", "Step")}
                      description={tr(
                        "Elige si el nodo tendrá salida TRUE, FALSE o ambas rutas.",
                        "Choose whether the node exposes TRUE, FALSE, or both routes.",
                      )}
                    >
                      <SensorRouteSelection
                        comparesDateSources
                        mode={sensorOutputMode}
                        onChange={setSensorOutputMode}
                        tr={tr}
                      />
                    </StepFlowStep>
                  </StepFlow>
                ) : (
                  <StepFlow>
                    <StepFlowStep
                      step={1}
                      icon={<Database className="h-4 w-4" />}
                      title={
                        sensorIngestionMode === "parameters"
                          ? tr("Consultar fechas disponibles", "Query available dates")
                          : tr("Consultar la tabla de referencia", "Query the reference table")
                      }
                      stepLabel={tr("Paso", "Step")}
                      description={
                        sensorIngestionMode === "parameters"
                          ? tr(
                              "Escribe el SQL que devuelve las fechas existentes en la tabla observada.",
                              "Enter the SQL that returns dates present in the observed table.",
                            )
                          : tr(
                              "Escribe el SQL que devuelve las fechas de origen usadas como referencia.",
                              "Enter the SQL that returns source dates used as the reference.",
                            )
                      }
                    >
                      <label className="label">
                        {sensorIngestionMode === "parameters"
                          ? tr("SQL fechas disponibles en tabla", "Available table dates SQL")
                          : tr("SQL fechas de tabla referencia", "Source table dates SQL")}
                      </label>
                      <textarea
                        className="input-mono mt-1 min-h-[92px]"
                        value={(state.config.source_sql as string) ?? ""}
                        onChange={(e) => setCfg("source_sql", e.target.value)}
                        placeholder="select distinct columna_fecha from zona.tabla_fuente"
                      />
                    </StepFlowStep>
                    {sensorIngestionMode === "parameters" ? (
                      <StepFlowStep
                        step={2}
                        icon={<CalendarCheck2 className="h-4 w-4" />}
                        title={tr("Definir las fechas esperadas", "Define the expected dates")}
                        stepLabel={tr("Paso", "Step")}
                        description={tr(
                          "Indica los valores o parámetros que se buscarán en el resultado del SQL anterior.",
                          "Enter the values or parameters to look for in the previous SQL result.",
                        )}
                      >
                        <label className="label">
                          {tr("Parámetros o fechas esperadas", "Expected parameters or dates")}
                        </label>
                        <textarea
                          className="input-mono mt-1 min-h-[78px]"
                          value={(state.config.expected_dates as string) ?? "$fechahoy"}
                          onChange={(e) => setCfg("expected_dates", e.target.value)}
                          placeholder="$fechahoy"
                        />
                        <div className="helper">
                          {tr(
                            "Puedes usar uno o varios valores separados por coma o por línea: $fechahoy, $añomes, $año-$mes-$dia.",
                            "Use one or more values separated by comma or line: $fechahoy, $añomes, $año-$mes-$dia.",
                          )}
                        </div>
                      </StepFlowStep>
                    ) : (
                      <StepFlowStep
                        step={2}
                        icon={<Database className="h-4 w-4" />}
                        title={tr("Consultar la tabla resultado", "Query the target table")}
                        stepLabel={tr("Paso", "Step")}
                        description={tr(
                          "Escribe el SQL que devuelve las fechas ya presentes en el resultado.",
                          "Enter the SQL that returns dates already present in the target.",
                        )}
                      >
                        <label className="label">
                          {tr("SQL fechas de tabla destino", "Target table dates SQL")}
                        </label>
                        <textarea
                          className="input-mono mt-1 min-h-[92px]"
                          value={(state.config.target_sql as string) ?? ""}
                          onChange={(e) => setCfg("target_sql", e.target.value)}
                          placeholder="select distinct columna_fecha from zona.tabla_destino"
                        />
                      </StepFlowStep>
                    )}
                    <StepFlowStep
                      step={3}
                      icon={<CheckCircle2 className="h-4 w-4" />}
                      title={tr("Rutas del sensor", "Sensor routes")}
                      stepLabel={tr("Paso", "Step")}
                      description={
                        sensorIngestionMode === "parameters"
                          ? tr(
                              "Decide si avanzan las fechas esperadas encontradas o las que todavía no aparecen.",
                              "Choose whether found expected dates or dates still missing continue.",
                            )
                          : tr(
                              "Decide si avanzan las fechas compartidas por ambas consultas o las pendientes en el resultado.",
                              "Choose whether dates shared by both queries or dates missing from the target continue.",
                            )
                      }
                    >
                      <SensorRouteSelection
                        comparesDateSources={comparesDateSources}
                        mode={sensorOutputMode}
                        onChange={setSensorOutputMode}
                        tr={tr}
                      />
                    </StepFlowStep>
                  </StepFlow>
                )}
                {nodeKey && (
                  <SensorOutputVariables nodeKey={nodeKey} outputMode={sensorOutputMode} tr={tr} />
                )}
                </>
                )}
                <div>
                  <label className="label" htmlFor="sensor-query-timeout">{tr("Timeout consulta Impala (segundos)", "Impala query timeout (seconds)")}</label>
                  <input
                    id="sensor-query-timeout"
                    type="number"
                    min={1}
                    className="input mt-1"
                    value={String(state.config.query_timeout_seconds ?? SENSOR_TIMING_DEFAULTS.query_timeout_seconds)}
                    onChange={(e) => {
                      const value = e.target.valueAsNumber;
                      setCfg("query_timeout_seconds", Number.isNaN(value) ? "" : Math.max(1, value));
                    }}
                  />
                </div>
                {!isTableCondition && <div className="rounded-md border border-line bg-bg-hover/40 px-3 py-2 text-xs text-ink-secondary">
	                  {sensorIngestionMode === "table_has_date" || sensorIngestionMode === "compare_tables"
	                    ? tr(
	                        "SHOW TABLE STATS conserva por separado las fechas disponibles y pendientes para seguimiento.",
	                        "SHOW TABLE STATS keeps available and pending dates separate for tracking.",
	                      )
	                    : tr(
	                        "Dagflow conserva por separado las fechas disponibles y pendientes para seguimiento.",
	                        "Dagflow keeps available and pending dates separate for tracking.",
	                      )}
                </div>}
              </div>
            )}

          </div>
  );
}
