import { useState } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, ChevronDown, Table2 } from "lucide-react";
import { useTr } from "../../../../lib/i18n";
import type { PreviewColumnFilters } from "../previewTable";

const states = {
  ok: { label: "Cumple", color: "bg-emerald-500" },
  warning: { label: "Advertencia", color: "bg-amber-500" },
  failed: { label: "Incumple", color: "bg-rose-500" },
  unavailable: { label: "Sin comparación", color: "bg-slate-400" },
  error: { label: "Error de consulta", color: "bg-red-700" },
  observed: { label: "Informativo", color: "bg-sky-500" },
};
type Status = keyof typeof states;
type Counts = Record<Status, number>;
type TableSummary = {
  table: string;
  status: Status;
  counts: Counts;
  current_period: string | null;
  reference_period: string | null;
  current_rows: number | null;
  reference_rows: number | null;
};
type ControlSummary = { control: string; total: number; issues: number };
type Finding = {
  table: string;
  column: string;
  control: string;
  status: Status;
  explanation: string;
  current_value: number | null;
  reference_value: number | null;
  current_period?: string;
  reference_period?: string;
};
type Hotspot = {
  table: string;
  control: string;
  status: Status;
  count: number;
  column_count: number;
  examples: Pick<Finding, "column" | "current_value" | "reference_value" | "current_period" | "reference_period" | "explanation">[];
};
type PeriodPoint = { table: string; period: string; rows: number | null; counts: Counts };
export type QualityLzReport = {
  kind: "data_quality_lz";
  generated_at: string;
  summary: {
    total: number;
    counts: Counts;
    table_count: number;
    tables_with_issues: number;
    assessed: number;
    pass_rate: number | null;
    issue_count: number;
  };
  tables: TableSummary[];
  controls?: ControlSummary[];
  findings: Finding[];
  findings_total: number;
  findings_limit: number;
  hotspots?: Hotspot[];
  hotspots_total?: number;
  range_mode?: boolean;
  periods?: PeriodPoint[];
};

const statusOrder: Status[] = ["ok", "warning", "failed", "unavailable", "error", "observed"];
const issueStatuses: Status[] = ["error", "failed", "unavailable", "warning"];
const formatNumber = (value: number | null | undefined) =>
  value == null ? "—" : value.toLocaleString("es-CO", { maximumFractionDigits: 2 });
const issueCount = (counts: Counts) =>
  counts.failed + counts.warning + counts.unavailable + counts.error;
const percentage = (value: number, total: number) =>
  total > 0 ? Math.min(100, Math.max(0, (100 * value) / total)) : 0;

export function qualityResultFilters(hotspot: Pick<Hotspot, "table" | "control" | "status">, example?: Hotspot["examples"][number]): PreviewColumnFilters {
  const filters: PreviewColumnFilters = {
    Tabla: hotspot.table,
    Control: hotspot.control,
    Resultado: states[hotspot.status].label,
  };
  if (example?.column && example.column !== "—") filters.Variable = example.column;
  if (example?.current_period) filters["Período actual"] = example.current_period;
  return filters;
}

function priorityGuidance(status: Status, tr: ReturnType<typeof useTr>): string {
  if (status === "error") return tr("Revisa conexión, permisos o consulta de origen y vuelve a ejecutar; este control no se pudo evaluar.", "Check the connection, permissions or source query and rerun; this check could not be assessed.");
  if (status === "failed") return tr("Revisa el valor y el umbral; corrige el dato de origen o valida la regla antes de repetir la ejecución.", "Review the value and threshold; fix the source data or validate the rule before rerunning.");
  if (status === "unavailable") return tr("Completa el corte de referencia y vuelve a ejecutar para poder comparar.", "Provide the reference period and rerun to enable comparison.");
  return tr("Revisa la variación con el responsable de la tabla y corrige el origen o la regla si corresponde.", "Review the change with the table owner and fix the source or rule if appropriate.");
}

function period(value: string | null) {
  if (value && /^\d{6}$/.test(value) && Number(value.slice(4)) >= 1 && Number(value.slice(4)) <= 12) {
    return new Intl.DateTimeFormat("es-CO", { month: "short", year: "numeric", timeZone: "UTC" })
      .format(new Date(`${value.slice(0, 4)}-${value.slice(4)}-01T12:00:00Z`));
  }
  return value || "—";
}

function ResultBar({ counts, keys, total, height = "h-2" }: {
  counts: Counts;
  keys: Status[];
  total: number;
  height?: string;
}) {
  return <div className={`flex overflow-hidden rounded-full bg-bg-hover ${height}`} aria-hidden="true">
    {total > 0 && keys.map((key) => counts[key] > 0 &&
      <span key={key} className={states[key].color} style={{ width: `${percentage(counts[key], total)}%` }} />)}
  </div>;
}

export function QualityLzReportPreview({ report, onInspect }: { report: QualityLzReport; onInspect?: (filters: PreviewColumnFilters) => void }) {
  const tr = useTr();
  const [selectedTable, setSelectedTable] = useState("");
  const [selectedStatus, setSelectedStatus] = useState("");
  const [showAllTables, setShowAllTables] = useState(false);
  const [showAllControls, setShowAllControls] = useState(false);
  const [showAllGroups, setShowAllGroups] = useState(false);
  const { summary } = report;
  const rate = summary.pass_rate == null ? null : Math.max(0, Math.min(100, summary.pass_rate));
  const tables = [...report.tables]
    .filter((table) => !selectedTable || table.table === selectedTable)
    .sort((a, b) => issueCount(b.counts) - issueCount(a.counts));
  const controls = [...(report.controls ?? [])]
    .filter((item) => item.issues > 0)
    .sort((a, b) => b.issues - a.issues || a.control.localeCompare(b.control));
  const groups = new Map<string, Hotspot>();
  report.findings.forEach((item) => {
    const key = `${item.status}\u0000${item.control}\u0000${item.table}`;
    if (!groups.has(key)) groups.set(key, { status: item.status, control: item.control, table: item.table, count: 0, column_count: 0, examples: [] });
    const group = groups.get(key)!;
    group.count += 1;
    group.examples.push(item);
    group.column_count = new Set(group.examples.map((example) => example.column)).size;
  });
  const allHotspots = report.hotspots ?? [...groups.values()];
  const hasFullHotspots = Array.isArray(report.hotspots);
  const hotspots = allHotspots.filter((item) => (!selectedTable || item.table === selectedTable) && (!selectedStatus || item.status === selectedStatus));
  const evolutionTable = selectedTable || report.tables[0]?.table;
  const points = (report.periods ?? [])
    .filter((point) => point.table === evolutionTable)
    .sort((a, b) => a.period.localeCompare(b.period));
  const hasIssues = summary.issue_count > 0;
  const leadingIssue = issueStatuses.find((key) => summary.counts[key] > 0);
  const focusTitle = summary.table_count === 0
    ? tr("Sin tablas evaluadas", "No tables assessed")
    : summary.assessed === 0 && summary.issue_count === 0
      ? tr("Sin controles con umbral evaluables", "No assessable threshold checks")
    : summary.tables_with_issues === 0
      ? tr("Sin incidencias en las tablas evaluadas", "No issues in assessed tables")
      : `${formatNumber(summary.tables_with_issues)} ${summary.tables_with_issues === 1 ? tr("tabla requiere revisión", "table needs review") : tr("tablas requieren revisión", "tables need review")}`;

  return <section className="mx-auto max-w-[1220px] space-y-3" aria-label={tr("Informe de calidad de datos", "Data quality report")}>
    <header className={`rounded-xl border px-4 py-3 ${hasIssues ? "border-amber-500/35 bg-amber-500/5" : "border-emerald-500/30 bg-emerald-500/5"}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          {hasIssues ? <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" /> : <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-500" />}
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-ink-muted">{tr("Resultado de calidad", "Quality result")}</p>
            <h2 className="mt-0.5 text-lg font-bold text-ink-primary">{focusTitle}</h2>
            <p className="text-xs text-ink-secondary">{formatNumber(summary.issue_count)} {tr("hallazgos de", "findings out of")} {formatNumber(summary.total)} {tr("controles ejecutados", "checks run")}</p>
          </div>
        </div>
        <time className="text-[11px] text-ink-muted" dateTime={report.generated_at}>
          {new Date(report.generated_at).toLocaleString("es-CO", { timeZone: "America/Bogota", dateStyle: "short", timeStyle: "short" })}{tr(" · Bogotá", " · Bogota")}
        </time>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5 pl-8">
        {issueStatuses.filter((key) => summary.counts[key] > 0).map((key) =>
          <button key={key} type="button" aria-pressed={selectedStatus === key} onClick={() => { setSelectedStatus(selectedStatus === key ? "" : key); setShowAllGroups(false); }} className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-[11px] text-ink-secondary hover:border-brand-500/50 ${selectedStatus === key ? "border-brand-500/60 bg-brand-500/10" : "border-line bg-bg-panel"}`}>
            <span className={`h-2 w-2 rounded-full ${states[key].color}`} />
            <strong className="tabular-nums text-ink-primary">{formatNumber(summary.counts[key])}</strong> {states[key].label}
          </button>)}
      </div>
    </header>

    <section className="rounded-xl border border-line bg-bg-panel p-3" aria-label={tr("Prioridades de gestión", "Management priorities")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink-primary">{tr("Qué atender primero", "What to address first")}</h3>
          <p className="mt-0.5 text-xs text-ink-secondary">
            {leadingIssue ? priorityGuidance(leadingIssue, tr) : tr("Los controles evaluados no requieren corrección. Revisa la cobertura antes de cerrar el análisis.", "Assessed checks need no correction. Review coverage before closing the analysis.")}
          </p>
        </div>
        {onInspect && <button type="button" className="btn-secondary h-8 shrink-0 px-2.5 text-xs" onClick={() => onInspect({})}>{tr("Ver todos los resultados", "View all results")}<ArrowRight className="h-3.5 w-3.5" /></button>}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-[180px] flex-1 text-[11px] text-ink-muted">{hasFullHotspots ? tr("Agrupado por tabla, control y resultado; cifras de toda la ejecución.", "Grouped by table, check and result; full-run counts.") : tr("Agrupado por tabla, control y resultado; cifras de la muestra. Actualiza el informe para ver el total.", "Grouped by table, check and result; sample counts. Refresh the report for full counts.")}</p>
        <div className="flex shrink-0 flex-wrap gap-2 sm:flex-nowrap">
          <select className="input h-8 max-w-[220px] text-xs" aria-label={tr("Filtrar tabla prioritaria", "Filter priority table")} value={selectedTable} onChange={(event) => { setSelectedTable(event.target.value); setShowAllGroups(false); }}>
            <option value="">{tr("Todas las tablas", "All tables")}</option>
            {report.tables.map((table) => <option key={table.table} value={table.table}>{table.table}</option>)}
          </select>
          <select className="input h-8 max-w-[180px] text-xs" aria-label={tr("Filtrar resultado prioritario", "Filter priority result")} value={selectedStatus} onChange={(event) => { setSelectedStatus(event.target.value); setShowAllGroups(false); }}>
            <option value="">{tr("Todas las prioridades", "All priorities")}</option>
            {issueStatuses.map((key) => <option key={key} value={key}>{states[key].label}</option>)}
          </select>
        </div>
      </div>
      <div className={`mt-2 space-y-2 ${showAllGroups ? "max-h-[540px] overflow-y-auto pr-1" : ""}`}>
        {(showAllGroups ? hotspots : hotspots.slice(0, 4)).map((item) => <article key={`${item.status}-${item.control}-${item.table}`} className="rounded-lg border border-line bg-bg-hover/35 px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${states[item.status].color}`} />
            <span className="min-w-0 flex-1 text-xs font-semibold text-ink-primary"><span className="break-all">{item.control}</span><span className="ml-2 font-normal text-ink-muted">{item.table}</span></span>
            <span className="rounded-full bg-bg-panel px-2 py-0.5 text-[11px] font-semibold tabular-nums text-ink-secondary">{formatNumber(item.count)} {item.count === 1 ? tr("evaluación", "assessment") : tr("evaluaciones", "assessments")}</span>
            <span className="text-[11px] font-semibold text-ink-secondary">{states[item.status].label}</span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-3 pl-5">
            <span className="text-[11px] text-ink-muted">{formatNumber(item.column_count)} {item.column_count === 1 ? tr("variable con hallazgo", "variable with a finding") : tr("variables con hallazgos", "variables with findings")}</span>
            {onInspect && <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline dark:text-brand-300" onClick={() => onInspect(qualityResultFilters(item))}>{tr("Investigar resultados", "Investigate results")}<ArrowRight className="h-3 w-3" /></button>}
            {item.examples.length > 0 && <details className="group w-full text-xs text-ink-secondary"><summary className="inline-flex cursor-pointer items-center gap-1 font-medium text-ink-primary">{tr("Ver evidencia", "View evidence")}<ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" /></summary>
              <p className="mt-1 text-[11px]">{priorityGuidance(item.status, tr)}</p>
              <div className="mt-2 space-y-1 border-t border-line pt-2">{item.examples.map((example, index) => <div key={`${example.column}-${example.current_period}-${index}`} className="rounded-md bg-bg-panel/70 px-2 py-1.5">
                <div className="flex flex-wrap justify-between gap-x-3"><strong className="break-all text-ink-primary">{example.column && example.column !== "—" ? example.column : tr("Toda la tabla", "Whole table")}</strong><span className="tabular-nums">{formatNumber(example.reference_value)} → {formatNumber(example.current_value)}{report.range_mode ? ` · ${period(example.current_period ?? null)}` : ""}</span></div>
                <p className="mt-0.5">{example.explanation}</p>
                {onInspect && <button type="button" className="mt-1 text-[11px] font-semibold text-brand-600 hover:underline dark:text-brand-300" onClick={() => onInspect(qualityResultFilters(item, example))}>{tr("Ver este caso en Resultados", "View this case in Results")}</button>}
              </div>)}</div>
              {item.count > item.examples.length && <p className="mt-1 text-[11px] text-ink-muted">{tr(`Se muestran ${item.examples.length} ejemplos; investiga las ${formatNumber(item.count)} evaluaciones en Resultados.`, `${item.examples.length} examples shown; inspect all ${formatNumber(item.count)} assessments in Results.`)}</p>}
            </details>}
          </div>
        </article>)}
        {!hotspots.length && <p className="rounded-lg border border-dashed border-line p-3 text-xs text-ink-secondary">{hasIssues ? tr("No hay casos con estos filtros.", "No cases match these filters.") : tr("No se detectaron incidencias.", "No issues detected.")}</p>}
      </div>
      {hotspots.length > 4 && <button type="button" className="mt-2 text-xs font-semibold text-brand-600 dark:text-brand-300" onClick={() => setShowAllGroups(!showAllGroups)}>{showAllGroups ? tr("Mostrar menos", "Show less") : `${tr("Ver", "View")} ${hotspots.length} ${tr("grupos prioritarios", "priority groups")}`}</button>}
      {(report.hotspots_total ?? 0) > allHotspots.length && <p className="mt-2 text-[11px] text-ink-muted">{tr(`Se muestran ${allHotspots.length} de ${report.hotspots_total} grupos priorizados. «Resultados» permite investigar todos los controles.`, `Showing ${allHotspots.length} of ${report.hotspots_total} prioritized groups. Results contains all checks.`)}</p>}
    </section>

    <div className="grid gap-3 lg:grid-cols-[minmax(0,1.5fr)_minmax(280px,1fr)]">
      <section className="rounded-xl border border-line bg-bg-panel p-4" aria-label={tr("Controles con umbral", "Threshold checks")}>
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div><h3 className="text-sm font-semibold text-ink-primary">{tr("Controles con umbral", "Threshold checks")}</h3><p className="text-xs text-ink-muted">{formatNumber(summary.assessed)} {tr("evaluables", "assessable")}</p></div>
          <div className="text-right"><strong className="text-xl tabular-nums text-ink-primary">{rate == null ? tr("No evaluable", "Not assessable") : `${formatNumber(rate)} %`}</strong><p className="text-[11px] text-ink-muted">{tr("cumplen", "pass")}</p></div>
        </div>
        <div className="mt-3"><ResultBar counts={summary.counts} keys={["ok", "warning", "failed"]} total={summary.assessed} height="h-3" /></div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-secondary">
          {(["ok", "warning", "failed"] as Status[]).map((key) => <span key={key} className="inline-flex items-center gap-1.5"><span className={`h-2 w-2 rounded-full ${states[key].color}`} />{formatNumber(summary.counts[key])} {states[key].label}</span>)}
        </div>
        <p className="mt-2 text-[11px] text-ink-muted">{formatNumber(summary.counts.ok)} {tr("de", "of")} {formatNumber(summary.assessed)} {tr("controles con umbral cumplen", "threshold checks pass")}</p>
      </section>
      <section className="rounded-xl border border-line bg-bg-panel p-4" aria-label={tr("Cobertura", "Coverage")}>
        <h3 className="text-sm font-semibold text-ink-primary">{tr("Cobertura", "Coverage")}</h3>
        <p className="text-xs text-ink-muted">{tr("Resultados fuera del porcentaje de cumplimiento", "Results outside the compliance percentage")}</p>
        <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
          <div><strong className="block text-lg tabular-nums text-ink-primary">{formatNumber(summary.total)}</strong><span className="text-ink-secondary">{tr("Controles totales", "Total checks")}</span></div>
          <div><strong className="block text-lg tabular-nums text-sky-500">{formatNumber(summary.counts.observed)}</strong><span className="text-ink-secondary">{tr("Informativos", "Informational")}</span></div>
          <div><strong className="block text-lg tabular-nums text-slate-400">{formatNumber(summary.counts.unavailable)}</strong><span className="text-ink-secondary">{tr("Sin comparación", "Unavailable")}</span></div>
          <div><strong className="block text-lg tabular-nums text-red-500">{formatNumber(summary.counts.error)}</strong><span className="text-ink-secondary">{tr("Errores de consulta", "Query errors")}</span></div>
        </div>
      </section>
    </div>

    <details className="rounded-xl border border-line bg-bg-panel p-3" aria-label={tr("Focos de revisión", "Review focus")}>
      <summary className="cursor-pointer text-sm font-semibold text-ink-primary">{tr("Dónde se concentran los hallazgos", "Where findings are concentrated")} <span className="ml-1 text-xs font-normal text-ink-muted">{tr("· ver desglose por tabla y control", "· view breakdown by table and check")}</span></summary>
      <div className="mt-3">
      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h4 className="flex items-center gap-2 text-xs font-semibold text-ink-secondary"><Table2 className="h-3.5 w-3.5" />{tr("Tablas", "Tables")}</h4>
          <select className="input h-8 max-w-full text-xs sm:max-w-[220px]" aria-label={tr("Tabla del informe", "Report table")} value={selectedTable} onChange={(event) => { setSelectedTable(event.target.value); setShowAllTables(false); setShowAllGroups(false); }}>
            <option value="">{tr("Todas las tablas", "All tables")}</option>
            {report.tables.map((table) => <option key={table.table} value={table.table}>{table.table}</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          {(showAllTables ? tables : tables.slice(0, 3)).map((table) => {
            const total = statusOrder.reduce((sum, key) => sum + table.counts[key], 0);
            return <button key={table.table} type="button" className="w-full rounded-lg border border-line bg-bg-hover/40 px-3 py-2 text-left hover:bg-bg-hover" onClick={() => { setSelectedTable(selectedTable === table.table ? "" : table.table); setShowAllGroups(false); }}>
              <div className="flex items-center justify-between gap-2"><strong className="min-w-0 truncate text-xs text-ink-primary" title={table.table}>{table.table}</strong><span className="shrink-0 text-xs font-bold tabular-nums text-amber-500">{formatNumber(issueCount(table.counts))} {tr("por revisar", "to review")}</span></div>
              <div className="mt-1.5"><ResultBar counts={table.counts} keys={statusOrder} total={total} /></div>
              <div className="mt-1.5 flex flex-wrap justify-between gap-x-3 text-[11px] text-ink-muted"><span>{period(table.reference_period)} → {period(table.current_period)}</span><span>{tr("Registros: referencia → actual", "Records: reference → current")} · {formatNumber(table.reference_rows)} → {formatNumber(table.current_rows)}</span></div>
            </button>;
          })}
          {!tables.length && <p className="rounded-lg border border-dashed border-line p-3 text-xs text-ink-muted">{tr("No hay tablas para mostrar", "No tables to show")}</p>}
        </div>
        {tables.length > 3 && <button type="button" className="mt-2 text-xs font-semibold text-brand-600 dark:text-brand-300" onClick={() => setShowAllTables(!showAllTables)}>{showAllTables ? tr("Mostrar menos", "Show less") : `${tr("Ver las", "View all")} ${tables.length} ${tr("tablas", "tables")}`}</button>}
      </div>
      <div className="mt-3 border-t border-line pt-3">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-1"><h4 className="text-xs font-semibold text-ink-secondary">{tr("Controles", "Checks")}</h4><p className="text-[11px] text-ink-muted">{tr("Conteos de toda la ejecución, no solo de la muestra", "Counts from the full run, not only the sample")}</p></div>
        {controls.length ? <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{(showAllControls ? controls : controls.slice(0, 4)).map((item) =>
          <div key={item.control} className="rounded-lg border border-line bg-bg-hover/40 px-3 py-2">
            <div className="flex justify-between gap-2 text-xs"><span className="min-w-0 truncate font-medium text-ink-primary" title={item.control}>{item.control}</span><span className="shrink-0 tabular-nums text-ink-secondary">{formatNumber(item.issues)} / {formatNumber(item.total)}</span></div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-bg-hover"><div className="h-full rounded-full bg-amber-500" style={{ width: `${percentage(item.issues, item.total)}%` }} /></div>
          </div>)}</div> : <p className="rounded-lg border border-dashed border-line p-3 text-xs text-ink-muted">{hasIssues ? tr("El resumen por control no está disponible; revisa los casos prioritarios.", "Check summary unavailable; review priority cases.") : tr("Ningún control requiere revisión.", "No checks need review.")}</p>}
        {controls.length > 4 && <button type="button" className="mt-2 text-xs font-semibold text-brand-600 dark:text-brand-300" onClick={() => setShowAllControls(!showAllControls)}>{showAllControls ? tr("Mostrar menos", "Show less") : `${tr("Ver", "View")} ${controls.length} ${tr("controles", "checks")}`}</button>}
      </div>
      </div>
    </details>

    {report.range_mode && <section className="rounded-xl border border-line bg-bg-panel p-3" aria-label={tr("Evolución por período", "Evolution over time")}>
      <div className="mb-2 flex items-center justify-between gap-2"><h3 className="text-sm font-semibold text-ink-primary">{tr("Evolución por período", "Evolution over time")}</h3><span className="max-w-[50%] truncate text-[11px] text-ink-muted" title={evolutionTable}>{evolutionTable}</span></div>
      <div className="flex gap-2 overflow-x-auto pb-1">{points.map((point) => {
        const total = statusOrder.reduce((sum, key) => sum + point.counts[key], 0);
        return <div key={point.period} className="min-w-[125px] flex-1 rounded-lg border border-line bg-bg-hover/40 p-2">
          <p className="text-xs font-semibold text-ink-primary">{period(point.period)}</p>
          <p className="text-[11px] text-ink-muted">{point.rows == null ? tr("Sin datos evaluados", "No assessed data") : `${formatNumber(point.rows)} ${tr("registros", "records")}`}</p>
          <div className="mt-2"><ResultBar counts={point.counts} keys={statusOrder} total={total} height="h-2.5" /></div>
          <p className="mt-1 text-[11px] tabular-nums text-ink-secondary">{formatNumber(issueCount(point.counts))} {tr("por revisar", "to review")}</p>
        </div>;
      })}</div>
      <details className="mt-1 text-[11px] text-ink-muted"><summary className="cursor-pointer">{tr("Cómo leer la evolución", "How to read the trend")}</summary><p className="mt-1">{tr("Cada barra resume el resultado de los controles de un corte; no representa el volumen de registros. El primero es línea base. Si falta un período, el siguiente no se compara con un corte más antiguo.", "Each bar summarizes check results for one period, not row volume. The first is a baseline. After a missing period, comparison does not use an older period.")}</p></details>
    </section>}

    <details className="rounded-lg border border-line px-3 py-2 text-xs text-ink-secondary"><summary className="cursor-pointer font-semibold">{tr("Cómo interpretar este informe", "How to read this report")}</summary><p className="mt-2 leading-5">{tr("El porcentaje usa solo controles con umbral evaluables: cumplen, advertencia e incumple. Informativos, errores y controles sin comparación se muestran aparte y no equivalen a datos correctos. Los registros se cuentan una vez por tabla. Nulidad usa todos los registros; otros porcentajes usan valores no nulos. Este nodo resume controles agregados: para identificar filas individuales del origen hay que consultar la tabla fuente.", "The percentage uses only assessable threshold checks: pass, warning and failed. Informational, error and unavailable results appear separately and do not mean correct data. Records are counted once per table. Null rate uses all records; other rates use non-null values. This node summarizes aggregate checks: inspect the source table to identify individual source rows.")}</p></details>
  </section>;
}
