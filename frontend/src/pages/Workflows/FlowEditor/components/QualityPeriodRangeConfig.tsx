import { isQualityRange, qualityRange, qualityRangePreview } from "../qualityPeriodRange";

export function QualityPeriodRangeConfig({ config, setCfg, tr }: {
  config: Record<string, unknown>; setCfg: (key: string, value: unknown) => void; tr: (es: string, en: string) => string;
}) {
  const range = isQualityRange(config), spec = qualityRange(config), preview = qualityRangePreview(config);
  const patch = (values: Partial<typeof spec>) => setCfg("period_range", { ...spec, ...values });
  const modes = [["pair", "Comparar dos cortes", "Compare two periods"], ["range", "Evolución por período", "Evolution over time"]] as const;
  return <fieldset className="space-y-3 rounded-xl border border-line bg-bg-panel p-4">
    <legend className="px-1 text-sm font-semibold">{tr("¿Qué períodos quieres revisar?", "Which periods do you want to review?")}</legend>
    <div className="grid grid-cols-2 gap-2">{modes.map(([mode, es, en]) => <button key={mode} type="button" aria-pressed={(range ? "range" : "pair") === mode} className={`${(range ? "range" : "pair") === mode ? "btn-primary" : "btn-secondary"} justify-center whitespace-normal text-xs`} onClick={() => setCfg("period_mode", mode)}>{tr(es, en)}</button>)}</div>
    {range && <>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs">{tr("Frecuencia del análisis", "Analysis frequency")}<select className="input mt-1" value={spec.grain} onChange={(e) => patch({ grain: e.target.value as typeof spec.grain, start: "", end: "" })}><option value="month">{tr("Mensual", "Monthly")}</option><option value="day">{tr("Diaria", "Daily")}</option><option value="year">{tr("Anual", "Yearly")}</option></select></label>
        <label className="text-xs">{tr("Rango a revisar", "Range to review")}<select className="input mt-1" value={spec.selection} onChange={(e) => patch({ selection: e.target.value as typeof spec.selection })}><option value="recent">{tr("Últimos períodos cerrados", "Last closed periods")}</option><option value="fixed">{tr("Elegir Desde y Hasta", "Choose From and To")}</option></select></label>
      </div>
      {spec.selection === "recent" ? <label className="block text-xs">{tr("Cantidad de períodos", "Number of periods")}<input className="input mt-1" type="number" min="1" max="60" value={spec.count} onChange={(e) => patch({ count: e.target.value })} /><span className="mt-1 block text-ink-muted">{tr("Se recalcula en cada ejecución con la fecha de Bogotá. No incluye el período en curso.", "Recalculated at each execution using Bogota time. Excludes the current period.")}</span></label> : <div className="grid gap-3 sm:grid-cols-2">{(["start", "end"] as const).map((key) => <label key={key} className="text-xs">{key === "start" ? tr("Desde", "From") : tr("Hasta (incluido)", "To (inclusive)")}<input className="input mt-1" type={spec.grain === "month" ? "month" : spec.grain === "day" ? "date" : "number"} placeholder={spec.grain === "year" ? "2026" : undefined} value={spec[key]} onChange={(e) => patch({ [key]: e.target.value })} /></label>)}</div>}
      {preview.error ? <p role="status" className="text-xs text-amber-700 dark:text-amber-300">{preview.error}</p> : <p className="rounded-lg bg-brand-500/10 p-3 text-sm font-semibold" data-testid="quality-range-preview">{preview.labels[0]} → {preview.labels[preview.labels.length - 1]} · {preview.labels.length} {tr("períodos", "periods")}</p>}
      <p className="text-xs leading-5 text-ink-secondary">{tr("Aplica a todas las tablas. Revisa cada período y compara los cambios contra el anterior; el primero es línea base. Los períodos sin datos quedan visibles. Se conservan las reglas y columnas elegidas.", "Applies to all tables. Checks each period and compares changes with the previous one; the first is the baseline. Missing periods remain visible. Selected rules and columns are preserved.")}</p>
      <p className="text-xs leading-5 text-ink-muted">{tr("Se filtran las particiones de cada corte y se leen solo agregados. Más períodos y columnas implican más consultas. Si cada día es una fotografía completa, usa frecuencia Diaria para no sumar fotografías del mes.", "Every period uses partition filters and aggregate reads only. More periods and columns mean more queries. For daily full snapshots, use Daily to avoid combining monthly snapshots.")}</p>
    </>}
  </fieldset>;
}
