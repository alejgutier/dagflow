import { T, useTr } from "../../../../lib/i18n";
import type { Dispatch, SetStateAction } from "react";
import { ArrowRight, CalendarDays, Hash, ListChecks, Repeat2, Route, Table2 } from "lucide-react";

import type { EtlDatasetOption, NodeFormState } from "../nodeConfig/types";
import { normalizeLoopIterationMode } from "../nodeConfig/sensorLoopConfig";
import {
  bogotaYearMonth,
  fixedMonthlyEnd,
  formatMonthlyPeriod,
  monthlyLoopPreview,
  monthlyRangeEndMode,
  normalizeMonthlyStart,
  usesMonthlyRange,
  type MonthlyRangeEndMode,
} from "../nodeConfig/loopPeriods";

type Translate = (es: string, en: string) => string;

interface LoopStartConfigProps {
  state: NodeFormState;
  setState: Dispatch<SetStateAction<NodeFormState>>;
  setCfg: (key: string, value: unknown) => void;
  loopMode: string;
  selectedLoopInputOption: EtlDatasetOption | null;
  etlInputOptions: EtlDatasetOption[];
  loopAvailableColumns: string[];
  loopInputColumnsFetching: boolean;
  tr: Translate;
}

export function LoopStartConfig({
  state,
  setState,
  setCfg,
  loopMode,
  selectedLoopInputOption,
  etlInputOptions,
  loopAvailableColumns,
  loopInputColumnsFetching,
  tr,
}: LoopStartConfigProps) {
  const mode = normalizeLoopIterationMode(loopMode || (state.config.iteration_mode ?? "range"));
  const itemParameter = String(state.config.item_parameter ?? "loop.item").trim() || "loop.item";
  const indexParameter = String(state.config.index_parameter ?? "loop.index").trim() || "loop.index";
  const totalParameter = String(state.config.total_parameter ?? "loop.total").trim() || "loop.total";
  const datePartsEnabled = state.config.date_parts_enabled !== false;
  const yearParameter = String(state.config.year_parameter ?? "loop.year").trim() || "loop.year";
  const monthParameter = String(state.config.month_parameter ?? "loop.month").trim() || "loop.month";
  const dayParameter = String(state.config.day_parameter ?? "loop.day").trim() || "loop.day";
  const selectedLoopColumn = String(state.config.iteration_column ?? "").trim();
  const datasetUniqueValues = state.config.dataset_unique_values !== false;
  const datasetDropNulls = state.config.dataset_drop_nulls !== false;
  const rangeStart = Number(state.config.range_start ?? 1);
  const rangeCount = Math.max(0, Number(state.config.range_count ?? 3) || 0);
  const rangeStep = Number(state.config.range_step ?? 1) || 1;
  const rangeEndRaw = state.config.range_end;
  const rangeEnd = rangeEndRaw === "" || rangeEndRaw === null || rangeEndRaw === undefined
    ? null
    : Number(rangeEndRaw);
  const parseItems = (value: unknown) =>
    String(value ?? "")
      .split(/[\n,;]+/)
      .map((item) => item.trim())
      .filter(Boolean);
  const listValues = parseItems(state.config.items);
  const monthlyRange = usesMonthlyRange(state.config);
  const monthlyPreview = monthlyRange ? monthlyLoopPreview(state.config) : null;
  const monthlyStart = normalizeMonthlyStart(state.config.date_start);
  const monthlyEndMode = monthlyRangeEndMode(state.config.date_end);
  const monthlyFixedEnd = fixedMonthlyEnd(state.config.date_end);
  const dateValues = monthlyPreview?.values ?? parseItems(state.config.dates);
  const monthlyFirstLabel = monthlyPreview?.values[0] ? formatMonthlyPeriod(monthlyPreview.values[0]) : "—";
  const monthlyLastLabel = monthlyPreview?.values.at(-1) ? formatMonthlyPeriod(monthlyPreview.values.at(-1)!) : "—";
  const firstDateValue = dateValues[0] ?? "202501";
  const dateDigits = String(firstDateValue).replace(/\D/g, "");
  const datePartExamples = {
    year: dateDigits.slice(0, 4) || "2025",
    month: dateDigits.length >= 6 ? dateDigits.slice(4, 6) : "01",
    day: dateDigits.length >= 8 ? dateDigits.slice(6, 8) : "01",
  };
  const rangeTotal = rangeEnd !== null && Number.isFinite(rangeEnd)
    ? Math.max(0, Math.floor((rangeEnd - rangeStart) / rangeStep) + 1)
    : rangeCount;
  const iterationValues =
    mode === "range"
      ? Array.from({ length: Math.min(rangeTotal, 6) }, (_, index) => String(rangeStart + index * rangeStep))
      : mode === "dates"
        ? dateValues.slice(0, 6)
        : mode === "dataset_column"
          ? (selectedLoopColumn ? [`${selectedLoopColumn}: ${tr("valores del dataset", "dataset values")}`] : [])
          : listValues.slice(0, 6);
  const totalIterations =
    mode === "range"
      ? rangeTotal
      : mode === "dates"
        ? dateValues.length
        : mode === "dataset_column"
          ? null
          : listValues.length;
  const loopVariableRows = [
    {
      label: tr("Valor actual", "Current value"),
      description: tr("El valor que está procesando esta vuelta.", "The value being processed on this pass."),
      keyName: "item_parameter",
      value: itemParameter,
      example: iterationValues[0] ?? (mode === "dates" ? "202501" : mode === "list" ? "segmento_a" : "1"),
    },
    {
      label: tr("Número de vuelta", "Pass number"),
      description: tr("Empieza en 1 y avanza en cada repetición.", "Starts at 1 and advances on each repeat."),
      keyName: "index_parameter",
      value: indexParameter,
      example: "1",
    },
    {
      label: tr("Total de vueltas", "Total passes"),
      description: tr("Cantidad total que ejecutará este ciclo.", "Total amount this loop will run."),
      keyName: "total_parameter",
      value: totalParameter,
      example: mode === "dataset_column" ? tr("según dataset", "from dataset") : String(totalIterations || 0),
    },
    ...(mode === "dates" && datePartsEnabled
      ? [
          {
            label: tr("Año", "Year"),
            description: tr("Año derivado del periodo o fecha actual.", "Year derived from the current period or date."),
            keyName: "year_parameter",
            value: yearParameter,
            example: datePartExamples.year,
          },
          {
            label: tr("Mes", "Month"),
            description: tr("Mes derivado del periodo o fecha actual.", "Month derived from the current period or date."),
            keyName: "month_parameter",
            value: monthParameter,
            example: datePartExamples.month,
          },
          {
            label: tr("Día", "Day"),
            description: tr("Día derivado de la fecha; en periodos mensuales se usa 01.", "Day derived from the date; monthly periods use 01."),
            keyName: "day_parameter",
            value: dayParameter,
            example: datePartExamples.day,
          },
        ]
      : []),
  ];
  const modeCards = [
    {
      id: "range",
      icon: Hash,
      title: tr("Rango numérico", "Numeric range"),
      text: tr("Repite el bloque con 1, 2, 3... o con el rango que definas.", "Repeat the block with 1, 2, 3... or the range you define."),
    },
    {
      id: "list",
      icon: ListChecks,
      title: tr("Lista de valores", "Value list"),
      text: tr("Usa segmentos, buckets, países, rutas o cualquier lista manual.", "Use segments, buckets, countries, paths, or any manual list."),
    },
    {
      id: "dates",
      icon: CalendarDays,
      title: tr("Fechas o periodos", "Dates or periods"),
      text: tr("Ideal para correr por mes, día o ventana de análisis.", "Ideal for running by month, day, or analysis window."),
    },
    {
      id: "dataset_column",
      icon: Table2,
      title: tr("Columna de dataset", "Dataset column"),
      text: tr("Conecta un dataset anterior e itera por los valores de una columna.", "Connect a previous dataset and iterate over values from one column."),
    },
  ];
  const selectMode = (nextMode: string) => {
    setState((s) => ({
      ...s,
      config: {
        ...s.config,
        iteration_mode: nextMode,
        ...(nextMode === "list" && !s.config.items ? { items: "segmento_a\nsegmento_b\nsegmento_c" } : {}),
        ...(nextMode === "dates" && !s.config.dates ? { dates: "202501\n202502\n202503" } : {}),
        ...(nextMode === "dataset_column"
          ? {
              input_node_key: s.config.input_node_key || selectedLoopInputOption?.nodeId || "",
              dataset_node_key: s.config.dataset_node_key || selectedLoopInputOption?.nodeId || "",
              iteration_column:
                s.config.iteration_column || loopAvailableColumns[0] || "",
              dataset_unique_values: s.config.dataset_unique_values ?? true,
              dataset_drop_nulls: s.config.dataset_drop_nulls ?? true,
            }
          : {}),
      },
    }));
  };
  const selectMonthlyEndMode = (nextMode: MonthlyRangeEndMode) => {
    setCfg(
      "date_end",
      nextMode === "current"
        ? "now()"
        : nextMode === "previous"
          ? "previous_month()"
          : monthlyFixedEnd,
    );
  };

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-brand-300/60 bg-brand-500/10 p-3">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-brand-300/50 bg-bg-panel text-brand-700 shadow-sm dark:text-brand-200">
            <Repeat2 className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="text-sm font-bold text-ink-primary">
              {tr("Loop Start abre una zona repetible", "Loop Start opens a repeatable section")}
            </div>
            <p className="mt-1 text-xs leading-5 text-ink-secondary">
              {tr(
                "Conecta Loop Start al primer nodo del bloque y el último nodo a Loop End. Dagflow ejecutará ese bloque una vez por cada valor configurado.",
                "Connect Loop Start to the first node in the block and the last node to Loop End. Dagflow will run that block once for each configured value.",
              )}
            </p>
          </div>
        </div>
        <div className="mt-3 flex items-center gap-2 overflow-hidden text-[11px] font-bold text-ink-secondary">
          <div className="min-w-0 flex-1 rounded-md border border-line bg-bg-panel px-2 py-1.5 text-center text-ink-primary"><T es={"Inicio de bucle"} en={"Loop Start"} /></div>
          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-brand-600" />
          <div className="min-w-0 flex-1 rounded-md border border-line bg-bg-panel px-2 py-1.5 text-center">
            {tr("Nodos del bloque", "Block nodes")}
          </div>
          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-brand-600" />
          <div className="min-w-0 flex-1 rounded-md border border-line bg-bg-panel px-2 py-1.5 text-center text-ink-primary"><T es={"Fin del bucle"} en={"End of loop"} /></div>
        </div>
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-bold uppercase tracking-[0.14em] text-ink-muted">
              {tr("Qué cambia en cada vuelta", "What changes on each pass")}
            </div>
            <div className="mt-1 text-xs text-ink-secondary">
              {tr("Elige si el ciclo avanza por números, valores escritos o periodos.", "Choose whether the loop advances by numbers, written values, or periods.")}
            </div>
          </div>
          <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-xs font-bold text-ink-secondary">
            {mode === "dataset_column"
              ? tr("según dataset", "from dataset")
              : `${totalIterations || 0} ${tr("vueltas", "passes")}`}
          </span>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 2xl:grid-cols-4">
          {modeCards.map((card) => {
            const Icon = card.icon;
            const active = mode === card.id;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => selectMode(card.id)}
                className={
                  "flex min-h-[72px] items-start gap-2 rounded-lg border p-2.5 text-left transition " +
                  (active
                    ? "border-brand-400 bg-brand-500/10 shadow-sm"
                    : "border-line bg-bg-panel hover:border-brand-300/70 hover:bg-bg-subtle")
                }
              >
                <span
                  className={
                    "flex h-7 w-7 shrink-0 items-center justify-center rounded-md border " +
                    (active
                      ? "border-brand-300 bg-brand-500/15 text-brand-700 dark:text-brand-200"
                      : "border-line bg-bg-input text-ink-secondary")
                  }
                >
                  <Icon className="h-4 w-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-bold leading-tight text-ink-primary">{card.title}</span>
                  <span className="mt-1 block text-[11px] leading-4 text-ink-secondary">{card.text}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {mode === "range" ? (
        <div className="rounded-lg border border-line bg-bg-panel p-3">
          <div className="mb-3 flex items-center gap-2">
            <Hash className="h-4 w-4 text-brand-600" />
            <div className="text-sm font-bold text-ink-primary">{tr("Rango del ciclo", "Loop range")}</div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-4">
            <div>
              <label className="label">{tr("Primer valor", "First value")}</label>
              <input
                type="number"
                className="input mt-1"
                value={(state.config.range_start as number) ?? 1}
                onChange={(e) => setCfg("range_start", Number(e.target.value) || 0)}
              />
              <div className="helper">{tr("Valor de la primera vuelta.", "Value for the first pass.")}</div>
            </div>
            <div>
              <label className="label">{tr("Número de vueltas", "Number of passes")}</label>
              <input
                type="number"
                min={0}
                className="input mt-1"
                value={(state.config.range_count as number) ?? 1}
                onChange={(e) => setCfg("range_count", Math.max(0, Number(e.target.value) || 0))}
              />
              <div className="helper">{tr("Cuántas veces se ejecuta el bloque.", "How many times the block runs.")}</div>
            </div>
            <div>
              <label className="label">{tr("Saltar de", "Step by")}</label>
              <input
                type="number"
                className="input mt-1"
                value={(state.config.range_step as number) ?? 1}
                onChange={(e) => setCfg("range_step", Number(e.target.value) || 1)}
              />
              <div className="helper">{tr("Ejemplo: 2 produce 1, 3, 5...", "Example: 2 produces 1, 3, 5...")}</div>
            </div>
            <div>
              <label className="label">{tr("Hasta", "Until")}</label>
              <input
                type="number"
                className="input mt-1"
                value={(state.config.range_end as number | string | undefined) ?? ""}
                onChange={(e) => setCfg("range_end", e.target.value === "" ? "" : Number(e.target.value))}
                placeholder={tr("opcional", "optional")}
              />
              <div className="helper">{tr("Si lo llenas, reemplaza la cantidad.", "When filled, it replaces pass count.")}</div>
            </div>
          </div>
        </div>
      ) : mode === "dataset_column" ? (
        <div className="rounded-lg border border-line bg-bg-panel p-4">
          <div className="mb-3 flex items-start justify-between gap-3">
            <div className="flex items-start gap-2">
              <Table2 className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
              <div>
                <div className="text-sm font-bold text-ink-primary">
                  {tr("Iterar desde un dataset conectado", "Iterate from a connected dataset")}
                </div>
                <div className="mt-1 text-xs leading-5 text-ink-secondary">
                  {tr(
                    "Conecta un nodo ETL antes de Loop Start y elige la columna que define cada vuelta. El valor quedará disponible como ***loop.item dentro del bloque.",
                    "Connect an ETL node before Loop Start and choose the column that defines each pass. The value becomes available as ***loop.item inside the block.",
                  )}
                </div>
              </div>
            </div>
            <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-xs font-bold text-ink-secondary">
              {loopAvailableColumns.length
                ? tr(`${loopAvailableColumns.length} ${tr("columna(s)", "column(s)")}`, `${loopAvailableColumns.length} ${tr("columna(s)", "column(s)")}`)
                : tr("sin columnas", "no columns")}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(220px,320px)]">
            <div>
              <label className="label">{tr("Dataset conectado", "Connected dataset")}</label>
              <select
                className="input mt-1"
                value={selectedLoopInputOption?.nodeId ?? ""}
                disabled={etlInputOptions.length === 0}
                onChange={(e) => {
                  const nextOption = etlInputOptions.find((option) => option.nodeId === e.target.value) ?? null;
                  const firstColumn = nextOption?.schema?.columns?.[0] ?? "";
                  setState((s) => ({
                    ...s,
                    config: {
                      ...s.config,
                      input_node_key: e.target.value,
                      dataset_node_key: e.target.value,
                      iteration_column: firstColumn,
                    },
                  }));
                }}
              >
                {etlInputOptions.length === 0 ? (
                  <option value="">{tr("Conecta un nodo ETL antes de este Loop Start", "Connect an ETL node before this Loop Start")}</option>
                ) : (
                  etlInputOptions.map((option) => (
                    <option key={option.nodeId} value={option.nodeId}>
                      {option.label}
                    </option>
                  ))
                )}
              </select>
              <div className="helper">
                {tr(
                  "Dagflow usará el cache de ese nodo como fuente de valores.",
                  "Dagflow uses that node cache as the value source.",
                )}
              </div>
            </div>
            <div>
              <label className="label">{tr("Columna para iterar", "Column to iterate")}</label>
              <select
                className="input mt-1"
                value={selectedLoopColumn}
                disabled={!loopAvailableColumns.length}
                onChange={(e) => setCfg("iteration_column", e.target.value)}
              >
                <option value="">{tr("Selecciona una columna", "Select a column")}</option>
                {loopAvailableColumns.map((column) => (
                  <option key={column} value={column}>
                    {column}
                  </option>
                ))}
              </select>
              <div className="helper">
                {loopInputColumnsFetching
                  ? tr("Leyendo columnas del dataset...", "Reading dataset columns...")
                  : tr("Cada valor de esta columna será una vuelta del ciclo.", "Each value from this column becomes one loop pass.")}
              </div>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
            <label className="flex items-start gap-3 rounded-lg border border-line bg-bg-subtle p-3 text-sm font-semibold text-ink-primary">
              <input
                type="checkbox"
                className="mt-1"
                checked={datasetUniqueValues}
                onChange={(e) => setCfg("dataset_unique_values", e.target.checked)}
              />
              <span>
                {tr("Usar valores únicos", "Use unique values")}
                <span className="mt-1 block text-xs font-normal leading-5 text-ink-secondary">
                  {tr(
                    "Recomendado para columnas como bucket, segmento, periodo o país.",
                    "Recommended for columns such as bucket, segment, period, or country.",
                  )}
                </span>
              </span>
            </label>
            <label className="flex items-start gap-3 rounded-lg border border-line bg-bg-subtle p-3 text-sm font-semibold text-ink-primary">
              <input
                type="checkbox"
                className="mt-1"
                checked={datasetDropNulls}
                onChange={(e) => setCfg("dataset_drop_nulls", e.target.checked)}
              />
              <span>
                {tr("Saltar nulos", "Skip nulls")}
                <span className="mt-1 block text-xs font-normal leading-5 text-ink-secondary">
                  {tr(
                    "Evita vueltas vacías cuando la columna trae valores incompletos.",
                    "Avoids empty passes when the column contains incomplete values.",
                  )}
                </span>
              </span>
            </label>
          </div>
          {etlInputOptions.length === 0 && (
            <div className="mt-3 rounded-lg border border-amber-300/50 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-800 dark:text-amber-100">
              {tr(
                "Conecta un Read CSV, Query LZ u otro nodo ETL al Loop Start para habilitar esta opción.",
                "Connect a Read CSV, Query LZ, or another ETL node to Loop Start to enable this option.",
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-lg border border-line bg-bg-panel p-4">
          <div className="mb-3 flex items-center gap-2">
            {mode === "dates" ? <CalendarDays className="h-4 w-4 text-brand-600" /> : <ListChecks className="h-4 w-4 text-brand-600" />}
            <div className="text-sm font-bold text-ink-primary">
              {mode === "dates" ? tr("Periodos del ciclo", "Loop periods") : tr("Valores del ciclo", "Loop values")}
            </div>
          </div>
          {mode === "dates" && <label className="mb-3 block text-xs font-semibold">{tr("Origen de periodos", "Period source")}
            <select className="input mt-1" value={monthlyRange ? "monthly_range" : "list"} onChange={(event) => {
              const dateMode = event.target.value;
              setState((current) => ({
                ...current,
                config: {
                  ...current.config,
                  date_mode: dateMode,
                  ...(dateMode === "monthly_range" && !String(current.config.date_start ?? "").trim()
                    ? { date_start: bogotaYearMonth() }
                    : {}),
                  ...(dateMode === "monthly_range" && !String(current.config.date_end ?? "").trim()
                    ? { date_end: "now()" }
                    : {}),
                },
              }));
            }}>
              <option value="monthly_range">{tr("Rango mensual dinámico", "Dynamic monthly range")}</option>
              <option value="list">{tr("Lista manual", "Manual list")}</option>
            </select>
          </label>}
          {monthlyRange ? <div className="space-y-4">
            <div className="grid gap-3 lg:grid-cols-2">
              <label className="rounded-lg border border-line bg-bg-input/40 p-3 text-xs font-semibold">
                <span className="block text-[11px] font-bold uppercase tracking-[0.12em] text-ink-muted">{tr("Desde", "From")}</span>
                <span className="mt-1 block text-xs font-normal leading-5 text-ink-secondary">{tr("Primer período que se procesará.", "First period to process.")}</span>
                <input
                  type="month"
                  className="input mt-2"
                  aria-label={tr("Período inicial", "Start period")}
                  value={monthlyStart}
                  onChange={(event) => setCfg("date_start", event.target.value)}
                />
              </label>
              <div className="rounded-lg border border-line bg-bg-input/40 p-3">
                <span className="block text-[11px] font-bold uppercase tracking-[0.12em] text-ink-muted">{tr("Hasta (incluido)", "Through (inclusive)")}</span>
                <span className="mt-1 block text-xs leading-5 text-ink-secondary">{tr("Elige si el cierre avanza solo o queda fijo.", "Choose whether the ending advances automatically or stays fixed.")}</span>
                <div className="mt-2 grid grid-cols-3 gap-1 rounded-lg border border-line bg-bg-panel p-1" role="group" aria-label={tr("Final del rango", "Range end")}> 
                  {([
                    ["current", tr("Mes actual", "Current month")],
                    ["previous", tr("Mes anterior", "Previous month")],
                    ["fixed", tr("Período fijo", "Fixed period")],
                  ] as Array<[MonthlyRangeEndMode, string]>).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={monthlyEndMode === value}
                      className={`rounded-md px-2 py-2 text-[11px] font-bold transition-colors ${monthlyEndMode === value ? "bg-brand-500 text-white shadow-sm" : "text-ink-secondary hover:bg-bg-hover hover:text-ink-primary"}`}
                      onClick={() => selectMonthlyEndMode(value)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {monthlyEndMode === "fixed" && (
                  <input
                    type="month"
                    className="input mt-2"
                    aria-label={tr("Período final", "End period")}
                    value={monthlyFixedEnd}
                    onChange={(event) => setCfg("date_end", event.target.value)}
                  />
                )}
              </div>
            </div>
            {monthlyPreview?.error ? (
              <div role="alert" className="rounded-lg border border-red-300/60 bg-red-500/10 px-3 py-3 text-xs font-semibold leading-5 text-red-700 dark:text-red-200">
                {monthlyPreview.error} {tr("El rango no se ejecutará hasta corregirlo.", "The range will not run until it is corrected.")}
              </div>
            ) : <div className="rounded-lg border border-brand-300/50 bg-brand-500/10 px-3 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-brand-700 dark:text-brand-200">{tr("Rango que se ejecutará", "Range to execute")}</div>
                  <div className="mt-1 text-sm font-bold text-ink-primary">{monthlyFirstLabel} <span className="px-1 text-ink-muted">→</span> {monthlyLastLabel}</div>
                </div>
                <span
                  className="rounded-full border border-brand-300/60 bg-bg-panel px-2.5 py-1 text-xs font-bold text-brand-700 dark:text-brand-200"
                  aria-label={`${tr("Cantidad de ejecuciones", "Run count")}: ${monthlyPreview?.values.length ?? 0}`}
                >
                  {monthlyPreview?.values.length ?? 0} {(monthlyPreview?.values.length ?? 0) === 1
                    ? tr("ejecución", "run")
                    : tr("ejecuciones", "runs")}
                </span>
              </div>
              <p className="mt-2 text-xs leading-5 text-ink-secondary">
                {monthlyEndMode === "current"
                  ? tr("El final se actualizará automáticamente al mes vigente en Bogotá.", "The ending updates automatically to the current month in Bogota.")
                  : monthlyEndMode === "previous"
                    ? tr("El final se actualizará al último mes completamente cerrado en Bogotá.", "The ending updates to the last fully completed month in Bogota.")
                    : tr("El inicio y el final permanecerán fijos en las próximas ejecuciones.", "The start and end remain fixed in future runs.")}
              </p>
            </div>}
            {!monthlyPreview?.error && !dateValues.length && <p className="helper">{tr("El mes inicial aún no ha llegado: esta ejecución no tendrá vueltas.", "The starting month has not arrived: this run has no iterations.")}</p>}
          </div> : <><textarea
            className="input-mono min-h-[122px]"
            value={mode === "dates" ? ((state.config.dates as string) ?? "") : ((state.config.items as string) ?? "")}
            onChange={(e) => setCfg(mode === "dates" ? "dates" : "items", e.target.value)}
            placeholder={mode === "dates" ? "202501\n202502\n202503" : "segmento_a\nsegmento_b\nsegmento_c"}
          />
          <div className="helper">
            {tr(
              "Escribe un valor por línea. También puedes separar por coma o punto y coma.",
              "Write one value per line. You can also separate values with commas or semicolons.",
            )}
          </div>
          </>}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 2xl:grid-cols-[minmax(0,1fr)_260px]">
        <div className="rounded-lg border border-line bg-bg-panel p-3">
          <div className="mb-3 flex items-start gap-2">
            <Route className="h-4 w-4 text-brand-600" />
            <div>
              <div className="text-sm font-bold text-ink-primary">
                {tr("Variables dentro del bloque", "Variables inside the block")}
              </div>
              <div className="text-xs leading-5 text-ink-secondary">
                {tr(
                  "Dagflow las crea automáticamente en cada vuelta. Puedes cambiar el nombre, pero normalmente no hace falta.",
                  "Dagflow creates them automatically on each pass. You can rename them, but usually you do not need to.",
                )}
              </div>
            </div>
          </div>
          <div className="space-y-2">
            {mode === "dates" && (
              <label className="flex items-start gap-3 rounded-lg border border-brand-300/50 bg-brand-500/10 p-3 text-sm font-semibold text-ink-primary">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={datePartsEnabled}
                  onChange={(e) => setCfg("date_parts_enabled", e.target.checked)}
                />
                <span>
                  {tr("Separar fecha en año, mes y día", "Split date into year, month, and day")}
                  <span className="mt-1 block text-xs font-normal leading-5 text-ink-secondary">
                    {tr(
                      "Crea variables independientes para usar ***loop.year, ***loop.month y ***loop.day. Si el periodo viene como 202501, el día será 01.",
                      "Creates independent variables for ***loop.year, ***loop.month, and ***loop.day. If the period is 202501, the day is 01.",
                    )}
                  </span>
                </span>
              </label>
            )}
            {loopVariableRows.map((variable) => (
              <div
                key={variable.keyName}
                className="rounded-lg border border-line bg-bg-subtle p-3"
              >
                <div className="flex flex-col gap-3 2xl:grid 2xl:grid-cols-[minmax(0,1fr)_minmax(240px,300px)]">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-ink-primary">
                      {variable.label}
                    </div>
                    <div className="mt-1 text-xs leading-5 text-ink-secondary">{variable.description}</div>
                    <div className="mt-1 text-[11px] text-ink-muted">
                      {tr("Ejemplo:", "Example:")} <span className="font-mono">{variable.example}</span>
                    </div>
                  </div>
                  <div className="min-w-0">
                    <input
                      className="input-mono h-9"
                      value={variable.value}
                      onChange={(e) => setCfg(variable.keyName, e.target.value)}
                    />
                    <div
                      className="mt-2 max-w-full rounded-md border border-brand-300/40 bg-brand-500/10 px-2 py-1.5"
                      title={tr(`***${variable.value}`, `***${variable.value}`)}
                    >
                      <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-brand-700/70 dark:text-brand-200/70">
                        {tr("Referencia en nodos", "Node reference")}
                      </div>
                      <div className="mt-0.5 overflow-x-auto whitespace-nowrap font-mono text-[11px] font-bold leading-5 text-brand-700 dark:text-brand-200">
                        ***{variable.value}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="rounded-lg border border-line bg-bg-panel p-3">
          <div className="text-xs font-bold uppercase tracking-[0.14em] text-ink-muted">
            {tr("Vista previa", "Preview")}
          </div>
          <div className="mt-1 text-sm font-bold text-ink-primary">
            {mode === "dataset_column"
              ? tr("según dataset", "from dataset")
              : `${totalIterations || 0} ${tr("ejecuciones", "runs")}`}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {iterationValues.length > 0 ? iterationValues.map((value, index) => (
              <span
                key={`${value}-${index}`}
                className="rounded-md border border-line bg-bg-input px-2 py-1 font-mono text-xs font-bold text-ink-secondary"
              >
                {value}
              </span>
            )) : (
              <span className="text-xs leading-5 text-ink-muted">
                {tr("Configura valores para ver las primeras vueltas.", "Configure values to see the first passes.")}
              </span>
            )}
            {typeof totalIterations === "number" && totalIterations > iterationValues.length && (
              <span className="rounded-md border border-line bg-bg-subtle px-2 py-1 text-xs font-bold text-ink-muted">
                +{totalIterations - iterationValues.length}
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-[1fr_180px]">
        <label className="flex items-start gap-3 rounded-lg border border-line bg-bg-panel p-3 text-sm font-semibold text-ink-primary">
          <input
            type="checkbox"
            className="mt-1"
            checked={state.config.fail_fast !== false}
            onChange={(e) => setCfg("fail_fast", e.target.checked)}
          />
          <span>
            {tr("Detener si una vuelta falla", "Stop if one pass fails")}
            <span className="mt-1 block text-xs font-normal leading-5 text-ink-secondary">
              {tr(
                "Activo: el ciclo se corta en el primer error. Inactivo: continúa y Loop End resume cuáles vueltas fallaron.",
                "On: the loop stops at the first error. Off: it continues and Loop End summarizes which passes failed.",
              )}
            </span>
          </span>
        </label>
        <div>
          <label className="label">{tr("Límite de seguridad", "Safety limit")}</label>
          <input
            type="number"
            min={1}
            className="input mt-1"
            value={(state.config.max_iterations as number) ?? 500}
            onChange={(e) => setCfg("max_iterations", Math.max(1, Number(e.target.value) || 500))}
          />
          <div className="helper">{tr("Evita ciclos enormes por error.", "Prevents accidental huge loops.")}</div>
        </div>
      </div>
    </div>
  );
}
