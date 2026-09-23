import { useState } from "react";
import { AlertTriangle, CheckCircle2, Table2 } from "lucide-react";
import { useTr } from "../../../../lib/i18n";

const states = {
  ok: { label: "Cumple", color: "bg-emerald-500" }, warning: { label: "Advertencia", color: "bg-amber-500" },
  failed: { label: "Incumple", color: "bg-rose-500" }, unavailable: { label: "Sin comparación", color: "bg-slate-400" },
  error: { label: "Error de consulta", color: "bg-red-700" }, observed: { label: "Informativo", color: "bg-sky-500" },
};
type Status = keyof typeof states;
type Counts = Record<Status, number>;
type TableSummary = { table: string; status: Status; counts: Counts; current_period: string | null; reference_period: string | null; current_rows: number | null; reference_rows: number | null };
type Finding = { table: string; column: string; control: string; status: Status; explanation: string; current_value: number | null; reference_value: number | null; current_period?: string; reference_period?: string };
type PeriodPoint = { table: string; period: string; rows: number | null; counts: Counts };
export type QualityLzReport = {
  kind: "data_quality_lz"; generated_at: string;
  summary: { total: number; counts: Counts; table_count: number; tables_with_issues: number; assessed: number; pass_rate: number | null; issue_count: number };
  tables: TableSummary[]; findings: Finding[]; findings_total: number; findings_limit: number;
  range_mode?: boolean; periods?: PeriodPoint[];
};
const formatNumber = (value: number | null | undefined) => value == null ? "—" : value.toLocaleString("es-CO", { maximumFractionDigits: 2 });
const issueCount = (counts: Counts) => counts.failed + counts.warning + counts.unavailable + counts.error;
function period(value: string | null) {
  if (value && /^\d{6}$/.test(value) && Number(value.slice(4)) >= 1 && Number(value.slice(4)) <= 12) {
    return new Intl.DateTimeFormat("es-CO", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value.slice(0, 4)}-${value.slice(4)}-01T12:00:00Z`));
  }
  return value || "—";
}

export function QualityLzReportPreview({ report }: { report: QualityLzReport }) {
  const tr = useTr();
  const [selectedTable, setSelectedTable] = useState("");
  const [selectedStatus, setSelectedStatus] = useState("");
  const [selectedPeriod, setSelectedPeriod] = useState("");
  const { summary } = report;
  const incomplete = summary.counts.error + summary.counts.unavailable;
  const tables = report.tables.filter((table) => !selectedTable || table.table === selectedTable);
  const findings = report.findings.filter((item) => (!selectedTable || item.table === selectedTable) && (!selectedStatus || item.status === selectedStatus) && (!selectedPeriod || item.current_period === selectedPeriod));
  const evolutionTable = selectedTable || report.tables[0]?.table;
  const points = (report.periods ?? []).filter((point) => point.table === evolutionTable);
  const maxRows = Math.max(1, ...points.map((point) => point.rows ?? 0));
  const needsAttention = summary.issue_count > 0;
  const verdict = needsAttention ? "Hay resultados que requieren revisión" : summary.assessed ? "Sin incumplimientos en los controles evaluados" : "No hay controles calificados para afirmar cumplimiento";
  return <section className="space-y-5" aria-label="Informe de calidad de datos">
    <header className="rounded-xl border border-line bg-bg-panel p-5">
      <div className="flex items-start gap-3">
        {needsAttention ? <AlertTriangle className="mt-1 h-6 w-6 shrink-0 text-amber-500" /> : <CheckCircle2 className="mt-1 h-6 w-6 shrink-0 text-brand-500" />}
        <div><h2 className="text-xl font-bold text-ink-primary">Calidad de datos</h2><p className="mt-1 text-sm text-ink-secondary">{verdict}.</p>
          <p className="mt-2 text-xs text-ink-muted">{tr("Cortes evaluados en esta ejecución", "Periods assessed in this execution")} · {new Date(report.generated_at).toLocaleString("es-CO", { timeZone: "America/Bogota" })} {tr("(Bogotá)", "(Bogota)")}</p></div>
      </div>
    </header>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {[
        ["Tablas revisadas", `${summary.table_count}`, `${summary.tables_with_issues} con incidencias`],
        ["Controles ejecutados", formatNumber(summary.total), `${summary.counts.observed} solo informativos`],
        ["Cumplimiento evaluado", summary.pass_rate == null ? "No evaluable" : `${formatNumber(summary.pass_rate)} %`, `${summary.counts.ok} de ${summary.assessed} controles con umbral`],
        [tr("Sin evaluación concluyente", "Inconclusive assessments"), formatNumber(incomplete), tr("Errores o falta de datos comparables", "Errors or missing comparable data")],
      ].map(([label, value, hint]) => <div key={label} className="rounded-xl border border-line bg-bg-panel p-4"><p className="text-xs font-semibold text-ink-secondary">{label}</p><p className="my-2 text-2xl font-bold tabular-nums text-ink-primary">{value}</p><p className="text-xs text-ink-muted">{hint}</p></div>)}
    </div>
    <div className="rounded-xl border border-line bg-bg-panel p-4">
      <h3 className="mb-3 text-sm font-semibold text-ink-primary">{tr("Distribución de resultados", "Result distribution")}</h3>
      <div className="flex h-4 overflow-hidden rounded-full bg-bg-hover" aria-hidden="true">
        {Object.entries(states).map(([key, state]) => <div key={key} className={state.color} style={{ width: `${summary.total ? 100 * summary.counts[key as Status] / summary.total : 0}%` }} />)}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-ink-secondary">{Object.entries(states).map(([key, state]) => <li key={key} className="flex items-center gap-2"><span className={`h-2 w-2 rounded-full ${state.color}`} />{state.label}: <strong>{formatNumber(summary.counts[key as Status])}</strong></li>)}</ul>
      <p className="mt-3 text-xs leading-5 text-ink-muted">{tr("El porcentaje de cumplimiento excluye errores, controles sin comparación e informativos. Revísalos por separado: un resultado no evaluable no equivale a datos correctos.", "The compliance rate excludes errors, unavailable comparisons and informational checks. Review them separately: an inconclusive result does not mean correct data.")}</p>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="flex items-center gap-2 text-base font-semibold text-ink-primary"><Table2 className="h-4 w-4" />Resumen por tabla</h3>
      <select className="input max-w-full sm:max-w-md" aria-label="Tabla del informe" value={selectedTable} onChange={(event) => setSelectedTable(event.target.value)}>
        <option value="">Todas las tablas</option>{report.tables.map((table) => <option key={table.table} value={table.table}>{table.table}</option>)}
      </select>
    </div>
    <div className="overflow-x-auto rounded-xl border border-line">
      <table className="w-full text-left text-sm"><thead className="bg-bg-hover text-xs text-ink-secondary"><tr>{[tr("Tabla", "Table"), tr("Períodos: referencia → actual", "Periods: reference → current"), tr("Registros: referencia → actual", "Records: reference → current"), tr("Cumplen", "Pass"), tr("Por revisar", "Needs review")].map((label) => <th key={label} className="px-4 py-3 font-semibold">{label}</th>)}</tr></thead>
        <tbody>{tables.map((table) => <tr key={table.table} className="border-t border-line bg-bg-panel text-ink-primary"><td className="max-w-sm break-words px-4 py-3 font-medium">{table.table}</td><td className="px-4 py-3 text-xs">{period(table.reference_period)} → {period(table.current_period)}</td><td className="px-4 py-3 tabular-nums">{formatNumber(table.reference_rows)} → {formatNumber(table.current_rows)}</td><td className="px-4 py-3">{table.counts.ok}</td><td className="px-4 py-3 font-semibold">{issueCount(table.counts)}</td></tr>)}</tbody>
      </table>
    </div>
    {report.range_mode && <section aria-label={tr("Evolución por período", "Evolution over time")} className="space-y-3 rounded-xl border border-line bg-bg-panel p-4">
      <h3 className="text-base font-semibold text-ink-primary">{tr("Evolución por período", "Evolution over time")}</h3>
      <p className="break-all text-xs text-ink-secondary">{evolutionTable}</p>
      <p className="text-xs leading-5 text-ink-muted">{tr("Elige una tabla arriba para explorarla. Los registros son el volumen de cada corte, no se suman entre períodos. En el resumen superior, los volúmenes corresponden al último corte y su referencia; los controles e incidencias abarcan todo el rango.", "Select a table above to explore it. Records are each period's volume, not summed across periods. In the summary above, volumes refer to the latest period and its reference; checks and findings cover the entire range.")}</p>
      <div className="max-h-96 overflow-auto"><table className="w-full text-left text-sm"><thead className="sticky top-0 bg-bg-hover text-xs text-ink-secondary"><tr>{[tr("Período", "Period"), tr("Registros", "Records"), tr("Cumplen", "Pass"), tr("Por revisar", "Needs review"), tr("Informativos", "Informational")].map((label) => <th className="px-3 py-2" key={label}>{label}</th>)}</tr></thead>
        <tbody>{points.map((point) => <tr key={point.period} className="border-t border-line text-ink-primary"><td className="whitespace-nowrap px-3 py-3">{period(point.period)}</td><td className="min-w-32 px-3 py-3"><span className="tabular-nums">{point.rows == null ? tr("Sin datos evaluados", "No assessed data") : formatNumber(point.rows)}</span>{point.rows != null && <div aria-hidden="true" className="mt-1 h-1.5 rounded bg-bg-hover"><div className="h-full rounded bg-brand-500" style={{ width: `${100 * point.rows / maxRows}%` }} /></div>}</td><td className="px-3 py-3">{point.counts.ok}</td><td className="px-3 py-3 font-semibold">{issueCount(point.counts)}</td><td className="px-3 py-3">{point.counts.observed}</td></tr>)}</tbody>
      </table></div>
      <p className="text-xs leading-5 text-ink-muted">{tr("El primer corte es línea base para controles de cambio. Si falta un período, queda señalado y el siguiente no se compara con un corte más antiguo. Una barra de volumen no indica cumplimiento.", "The first period is the baseline for change checks. Missing periods stay visible; the next period is not compared with an older one. A volume bar does not imply compliance.")}</p>
    </section>}
    <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="text-base font-semibold text-ink-primary">{tr("Qué requiere atención", "What needs attention")}</h3>
      {report.range_mode && <select className="input w-auto" aria-label={tr("Período del informe", "Report period")} value={selectedPeriod} onChange={(event) => setSelectedPeriod(event.target.value)}><option value="">{tr("Todos los períodos", "All periods")}</option>{[...new Set((report.periods ?? []).map((point) => point.period))].sort().map((value) => <option key={value} value={value}>{period(value)}</option>)}</select>}
      <select className="input w-auto" aria-label="Resultado del informe" value={selectedStatus} onChange={(event) => setSelectedStatus(event.target.value)}><option value="">Todas las incidencias</option>{(["error", "failed", "unavailable", "warning"] as Status[]).map((key) => <option key={key} value={key}>{states[key].label}</option>)}</select>
    </div>
    {report.findings_total > report.findings.length && <p className="rounded-lg border border-line bg-bg-hover p-3 text-xs text-ink-secondary">{tr(`Vista resumida: ${report.findings.length} de ${report.findings_total} incidencias, priorizadas por gravedad. En «Resultados» puedes filtrar todas las variables, incluidas las que no aparecen aquí.`, `Summary: ${report.findings.length} of ${report.findings_total} issues, prioritized by severity. In Results you can filter all variables, including those not shown here.`)}</p>}
    <div className="space-y-2">
      {findings.map((item, index) => <article key={`${item.table}-${item.column}-${item.control}-${index}`} className="rounded-xl border border-line bg-bg-panel p-4">
        {report.range_mode && <p className="mb-2 text-xs font-semibold text-brand-600 dark:text-brand-300">{period(item.current_period ?? null)}</p>}
        <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><h4 className="break-words text-sm font-semibold text-ink-primary">{item.control} · {item.column === "—" ? tr("Toda la tabla", "Whole table") : item.column}</h4><p className="mt-1 break-all text-xs text-ink-muted">{item.table}</p></div><span className="flex items-center gap-2 text-xs font-semibold text-ink-primary"><span className={`h-2 w-2 rounded-full ${states[item.status]?.color ?? "bg-slate-400"}`} />{states[item.status]?.label ?? tr("Sin comparación", "Unavailable comparison")}</span></div>
        <p className="mt-3 text-sm leading-6 text-ink-secondary">{item.explanation}</p>
        <p className="mt-2 text-xs text-ink-muted">{tr("Valor de referencia:", "Reference value:")} {formatNumber(item.reference_value)} · {tr("Valor actual:", "Current value:")} {formatNumber(item.current_value)}</p>
      </article>)}
      {!findings.length && <p className="rounded-xl border border-dashed border-line p-6 text-sm text-ink-secondary">{summary.issue_count ? tr("No hay incidencias en la muestra con estos filtros. Consulta «Resultados» para revisar el detalle completo.", "No issues in this filtered sample. See Results for full details.") : tr("No se detectaron incidencias. Los controles informativos no califican cumplimiento.", "No issues detected. Informational checks do not assess compliance.")}</p>}
    </div>
<details className="rounded-xl border border-line p-4 text-xs text-ink-secondary"><summary className="cursor-pointer font-semibold">{tr("Cómo interpretar este informe", "How to interpret this report")}</summary><p className="mt-3 leading-6">{tr("Nulidad se calcula sobre todos los registros. Ceros, negativos, rangos y categorías se calculan sobre valores no nulos. «Valores distintos» es una aproximación. Los volúmenes se muestran una vez por tabla, sin sumarlos repetidamente por cada control. En evolución se muestra cada período del rango; en comparación se muestran dos cortes. No es un historial de ejecuciones.", "Null rates use all records. Zero, negative, range and category checks use non-null values. Distinct values is an estimate. Volumes are shown once per table, not added repeatedly for every check. Evolution shows each period in the range; comparison shows two periods. This is not an execution history.")}</p></details>
  </section>;
}
