import { useTr } from "../../../../lib/i18n";
import { bogotaYearMonth, isRelativePeriod, monthlyRangeEndMode, normalizeMonthlyStart } from "../nodeConfig/loopPeriods";

/** Both endpoints use the same controls; persisted offsets resolve at run time. */
export function MonthlyBoundaryInput({ value, onChange, label }: {
  value: unknown; onChange: (value: unknown) => void; label: string;
}) {
  const tr = useTr();
  const mode = monthlyRangeEndMode(value ?? "");
  const normalized = normalizeMonthlyStart(value);
  const relative = isRelativePeriod(value) ? value : { mode: "relative" as const, offset: 3, unit: "months" as const };
  return <div className="space-y-2">
    <select className="input" aria-label={`${label}: ${tr("tipo de fecha", "date type")}`} value={mode}
      onChange={(event) => onChange(event.target.value === "current" ? "now()"
        : event.target.value === "previous" ? "previous_month()"
          : event.target.value === "relative" ? relative : bogotaYearMonth())}>
      <option value="fixed">{tr("Período fijo", "Fixed period")}</option>
      <option value="current">{tr("Mes actual", "Current month")}</option>
      <option value="previous">{tr("Mes anterior", "Previous month")}</option>
      <option value="relative">{tr("Hoy menos…", "Today minus…")}</option>
    </select>
    {mode === "fixed" && <input type="month" className="input" aria-label={label}
      value={typeof normalized === "string" ? normalized : ""} onChange={(event) => onChange(event.target.value)} />}
    {mode === "relative" && <>
      <div className="flex min-w-0 items-center gap-2">
        <span className="shrink-0 text-xs text-ink-secondary">{tr("Hoy −", "Today −")}</span>
        <input type="number" min="0" step="1" className="input min-w-0 flex-1" aria-label={`${label}: ${tr("cantidad", "amount")}`}
          value={relative.offset} onChange={(event) => onChange({ ...relative, offset: event.target.value })} />
        <select className="input w-auto" aria-label={`${label}: ${tr("unidad", "unit")}`} value={relative.unit}
          onChange={(event) => onChange({ ...relative, unit: event.target.value })}>
          <option value="months">{tr("meses", "months")}</option><option value="days">{tr("días", "days")}</option>
        </select>
      </div>
      <p className="text-xs font-normal leading-5 text-ink-secondary">{tr("Se recalcula en cada ejecución. Se usa el año y mes de la fecha resultante.", "Recalculated on each run. Uses the resulting date's year and month.")}</p>
    </>}
  </div>;
}
