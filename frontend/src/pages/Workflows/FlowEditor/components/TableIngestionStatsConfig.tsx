import { NodeConnectionCheck } from "./NodeDependencyCheck";
import { DatabaseZap, Plus, X } from "lucide-react";

import type { IntegrationConnection } from "../../../../lib/types";

type Translate = (es: string, en: string) => string;

const FILTER_COLUMNS = [
  ["table", "Tabla"],
  ["last_ingestion", "Última ingestión"],
  ["freshness_status", "Estado"],
  ["lag_value", "Rezago (según temporalidad)"],
  ["lag_unit", "Unidad del rezago"],
  ["expected_period", "Período esperado"],
  ["lag_days", "Días transcurridos (diagnóstico)"],
  ["partition_columns", "Campos de partición"],
  ["date_granularity", "Precisión de fecha"],
  ["partition_count", "Filas de partición"],
  ["stats_row_count", "Filas de stats"],
  ["error", "Error"],
] as const;

const FILTER_OPERATORS = [
  ["==", "="], ["!=", "≠"], ["contains", "contiene"], ["not_contains", "no contiene"],
  ["starts_with", "empieza por"], ["ends_with", "termina en"], [">", ">"], [">=", "≥"],
  ["<", "<"], ["<=", "≤"], ["is_empty", "está vacío"], ["is_not_empty", "no está vacío"],
] as const;

type FilterRow = { column: string; op: string; value: unknown };

export function TableIngestionStatsConfig({
  config,
  setCfg,
  impalaConnections,
  tr,
}: {
  config: Record<string, unknown>;
  setCfg: (key: string, value: unknown) => void;
  impalaConnections: IntegrationConnection[];
  tr: Translate;
}) {
  const tables = Array.isArray(config.tables) ? config.tables.map(String).join("\n") : String(config.tables ?? "");
  const filters: FilterRow[] = Array.isArray(config.filters)
    ? config.filters
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)))
        .map((item) => ({ column: String(item.column ?? "table"), op: String(item.op ?? "=="), value: item.value ?? "" }))
    : [];
  const patchFilter = (index: number, patch: Partial<FilterRow>) =>
    setCfg("filters", filters.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item));

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-violet-400/25 bg-violet-500/5 p-4">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-violet-500/10 p-2 text-violet-600 dark:text-violet-200"><DatabaseZap className="h-5 w-5" /></div>
          <div>
            <div className="text-sm font-semibold text-ink-primary">{tr("Última ingestión por tabla", "Latest ingestion by table")}</div>
            <p className="mt-1 text-xs leading-5 text-ink-secondary">
              {tr(
                "Revisa qué tan actualizada está cada tabla y comparte un resumen claro por correo.",
                "Check how up to date each table is and share a clear summary by email.",
              )}
            </p>
          </div>
        </div>
      </div>

      <div>
        <label className="label">{tr("Conexión Impala ODBC", "Impala ODBC connection")}</label>
        <select data-config-field="connection_id" className="input mt-1" value={String(config.connection_id ?? "")} onChange={(event) => setCfg("connection_id", Number(event.target.value) || null)}>
          <option value="">{tr("Selecciona una conexión", "Select a connection")}</option>
          {impalaConnections.map((connection) => <option key={connection.id} value={connection.id}>{connection.name}</option>)}
        </select>
        <NodeConnectionCheck id={config.connection_id} />
      </div>

      <div>
        <label className="label">{tr("Tablas (una por línea)", "Tables (one per line)")}</label>
        <textarea
          className="input-mono mt-1 min-h-[150px]"
          value={tables}
          onChange={(event) => setCfg("tables", event.target.value)}
          placeholder={"proceso.tabla_clientes\nproceso.tabla_productos"}
        />
        <div className="helper">{tr("Máximo 500 identificadores seguros schema.tabla.", "Maximum 500 safe schema.table identifiers.")}</div>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <label className="label">{tr("Fecha de referencia", "Reference date")}</label>
          <input className="input-mono mt-1" value={String(config.reference_date ?? "$fechahoy")} onChange={(event) => setCfg("reference_date", event.target.value)} placeholder="$fechahoy" />
          <div className="helper">
            {tr("El rezago se expresa en días, meses o años según la temporalidad detectada.", "Lag is expressed in days, months or years according to detected granularity.")}
          </div>
        </div>
        <div>
          <label className="label">{tr("Timeout por tabla (segundos)", "Per-table timeout (seconds)")}</label>
          <input type="number" min={1} max={3600} className="input mt-1" value={Number(config.query_timeout_seconds ?? 60)} onChange={(event) => setCfg("query_timeout_seconds", Number(event.target.value) || 60)} />
        </div>
      </div>

      <div>
        <label className="label" htmlFor="ingestion-period-reference">{tr("Para tablas mensuales o anuales, esperar", "For monthly or annual tables, expect")}</label>
        <select id="ingestion-period-reference" className="input mt-1" value={String(config.period_reference ?? "closed")} onChange={(event) => setCfg("period_reference", event.target.value)}>
          <option value="closed">{tr("Último período cerrado (recomendado)", "Last closed period (recommended)")}</option>
          <option value="current">{tr("Período en curso", "Current period")}</option>
        </select>
        <div className="helper">{tr("Ejemplo: en septiembre, agosto está actualizado si esperas el último mes cerrado. Las tablas diarias se comparan con la fecha de referencia.", "Example: in September, August is current when expecting the last closed month. Daily tables use the reference date.")}</div>
      </div>

      <div className="rounded-xl border border-line bg-bg-hover/20 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-ink-muted">{tr("Filtros del consolidado", "Consolidated filters")}</div>
            <div className="mt-1 text-xs text-ink-secondary">{tr("Se aplican después de consultar todas las tablas.", "Applied after every table has been queried.")}</div>
          </div>
          <div className="flex items-center gap-2">
            <select className="input h-9 w-auto py-1 text-xs" value={String(config.filter_combine ?? "and")} onChange={(event) => setCfg("filter_combine", event.target.value)}>
              <option value="and">AND</option><option value="or">OR</option>
            </select>
            <button type="button" className="btn-secondary" onClick={() => setCfg("filters", [...filters, { column: "freshness_status", op: "==", value: "stale" }])}>
              <Plus className="h-4 w-4" />{tr("Filtro", "Filter")}
            </button>
          </div>
        </div>
        <div className="mt-3 space-y-2">
          {filters.map((filter, index) => {
            const needsValue = !["is_empty", "is_not_empty"].includes(filter.op);
            return (
              <div key={index} className="grid gap-2 rounded-lg border border-line bg-bg-panel p-2 md:grid-cols-[1fr_150px_1fr_auto]">
                <select className="input" value={filter.column} onChange={(event) => patchFilter(index, { column: event.target.value, value: event.target.value === "lag_unit" ? "months" : event.target.value === "date_granularity" ? "month" : event.target.value === "freshness_status" ? "stale" : "" })}>
                  {FILTER_COLUMNS.map(([value, label]) => <option key={value} value={value}>{tr(label, value)}</option>)}
                </select>
                <select className="input" value={filter.op} onChange={(event) => patchFilter(index, { op: event.target.value })}>
                  {FILTER_OPERATORS.map(([value, label]) => <option key={value} value={value}>{tr(label, value)}</option>)}
                </select>
                {needsValue && filter.column === "freshness_status" ? (
                  <select className="input" value={String(filter.value ?? "stale")} onChange={(event) => patchFilter(index, { value: event.target.value })}>
                    <option value="current">{tr("Actualizada", "Current")}</option>
                    <option value="stale">{tr("Rezagada", "Stale")}</option>
                    <option value="ahead">{tr("Fecha futura", "Future date")}</option>
                    <option value="unknown">{tr("Sin fecha detectada", "No detected date")}</option>
                    <option value="error">{tr("Error de consulta", "Query error")}</option>
                  </select>
                ) : needsValue && filter.column === "lag_unit" ? (
                  <select className="input" value={String(filter.value ?? "months")} onChange={(event) => patchFilter(index, { value: event.target.value })}>
                    <option value="days">{tr("Días", "Days")}</option><option value="months">{tr("Meses", "Months")}</option><option value="years">{tr("Años", "Years")}</option>
                  </select>
                ) : needsValue && filter.column === "date_granularity" ? (
                  <select className="input" value={String(filter.value ?? "day")} onChange={(event) => patchFilter(index, { value: event.target.value })}>
                    <option value="day">{tr("Día (yyyyMMdd)", "Day (yyyyMMdd)")}</option>
                    <option value="month">{tr("Mes (yyyyMM)", "Month (yyyyMM)")}</option>
                    <option value="year">{tr("Año (yyyy)", "Year (yyyy)")}</option>
                    <option value="unknown">{tr("No detectada", "Not detected")}</option>
                  </select>
                ) : (
                  <input className="input-mono" disabled={!needsValue} value={String(filter.value ?? "")} onChange={(event) => patchFilter(index, { value: event.target.value })} />
                )}
                <button type="button" className="rounded-md p-2 text-ink-muted hover:bg-rose-500/10 hover:text-rose-500" onClick={() => setCfg("filters", filters.filter((_, itemIndex) => itemIndex !== index))} aria-label={tr("Quitar filtro", "Remove filter")}><X className="h-4 w-4" /></button>
              </div>
            );
          })}
          {!filters.length && <div className="rounded-lg border border-dashed border-line px-3 py-4 text-center text-xs text-ink-muted">{tr("Sin filtros: se publican todas las tablas.", "No filters: all tables are published.")}</div>}
        </div>
      </div>

      <label className="flex items-start gap-2 rounded-lg border border-line bg-bg-input p-3 text-sm text-ink-secondary">
        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-500" checked={config.fail_on_table_error === true} onChange={(event) => setCfg("fail_on_table_error", event.target.checked)} />
        <span>{tr("Fallar el nodo si no se puede consultar alguna tabla.", "Fail the node if any table cannot be queried.")}</span>
      </label>

      <div className="rounded-xl border border-sky-400/25 bg-sky-500/5 p-3">
        <div className="text-xs font-bold uppercase tracking-wider text-sky-700 dark:text-sky-200">{tr("Compartir por correo", "Share by email")}</div>
        <p className="mt-1 text-xs leading-5 text-ink-secondary">
          {tr(
            "Conecta este nodo antes de Send Email. En el correo aparecerán acciones para incluir la tabla en el mensaje o adjuntar el reporte; no necesitas copiar expresiones técnicas.",
            "Connect this node before Send Email. The email node will show actions to include the table in the message or attach the report; no technical expressions are needed.",
          )}
        </p>
      </div>
    </div>
  );
}
