import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { friendlyErrorMessage } from "../../../../lib/errors";
import { useTr } from "../../../../lib/i18n";
import { datasetApi } from "../../../../lib/semanticDataset";

export function SemanticExample() {
  const tr = useTr();
  const [days, setDays] = useState(90);
  const [selected, setSelected] = useState(0);
  const { data, error, isPending } = useQuery({
    queryKey: ["semantic-example", days], queryFn: () => datasetApi.example(days), retry: false,
  });
  const row = data?.rows[selected];
  const timeline = (data?.events ?? []).filter(event => event.cliente === row?.cliente).map(event => {
    const age = (Date.parse(row!.corte) - Date.parse(event.disponible)) / 86_400_000;
    return { ...event, age, used: age >= 0 && age < days };
  });
  const included = timeline.filter(event => event.used);
  return <section aria-label={tr("Demostración de Semantic", "Semantic demonstration")} className="space-y-3 rounded-lg border border-line bg-bg-panel p-3">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="text-sm font-semibold text-ink-primary">{tr("Semantic · Riesgo de cancelación", "Semantic · Churn risk")}</h4>
      <span className="rounded-full bg-brand-500/10 px-2 py-1 font-medium text-brand-700 dark:text-brand-300">{tr("Datos sintéticos", "Synthetic data")}</span>
    </header>
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="mr-auto font-medium text-ink-primary">{tr("Ventana de saldo", "Balance window")}</span>
      {[30, 60, 90].map(value => <button key={value} type="button" aria-pressed={days === value} onClick={() => setDays(value)}
        className={days === value ? "rounded-md bg-brand-600 px-2 py-1 text-white" : "rounded-md border border-line px-2 py-1 hover:bg-bg-base"}>
        {value} {tr("días", "days")}
      </button>)}
    </div>
    {isPending && <p role="status">{tr("Calculando…", "Calculating…")}</p>}
    {error && <p role="alert">{friendlyErrorMessage(error, tr("No se pudo calcular.", "Could not compute the example."))}</p>}
    {data && row && <>
      <p className="text-sm text-ink-primary">{data.question}</p>
      <div className="space-y-0.5">
        <p>{tr("Sin fuente", "Missing source")} · <strong>{data.missing.join(", ")}</strong></p>
        <p>{tr("Excluida por posible fuga", "Excluded for possible leakage")} · <strong>{data.excluded.join(", ")}</strong></p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full whitespace-nowrap text-right text-xs tabular-nums">
          <caption className="mb-1.5 text-left font-medium text-ink-primary">{tr("Selecciona un corte para ver el cálculo", "Select a cutoff to inspect the calculation")}</caption>
          <thead><tr>{[tr("Cliente", "Client"), tr("Corte", "Cutoff"), tr("Cancela", "Churn"), tr("Uso", "Usage"), tr("Antig.", "Tenure"), tr("Promedio", "Average")].map(key =>
            <th key={key} className="px-1 py-1 font-medium">{key}</th>)}</tr></thead>
          <tbody>{data.rows.map((item, i) => <tr key={i} className={selected === i ? "bg-brand-500/10 text-ink-primary" : "border-t border-line"}>
            <td className="px-1">{item.cliente}</td>
            <td><button type="button" className="px-1 py-1.5 underline" aria-pressed={selected === i}
              aria-label={tr("Cliente", "Client") + " " + item.cliente + " · " + item.corte} onClick={() => setSelected(i)}>{item.corte}</button></td>
            {[item.cancela, item.uso_mensual, item.antiguedad, item[`saldo_mean_${days}d`]].map((v, index) =>
              <td key={index} className="px-1">{v ?? "—"}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
      <div className="space-y-2 rounded-md bg-bg-base p-2" aria-live="polite">
        <h4 className="font-medium text-ink-primary">{tr("Saldo disponible al", "Balance available on")} {row.corte} · {tr("Cliente", "Client")} {row.cliente}</h4>
        {timeline.map(event => {
          return <div key={event.disponible} className="grid grid-cols-[6rem_3rem_auto] items-center gap-3 tabular-nums">
            <span className="whitespace-nowrap">{event.disponible}</span><span className="text-right">{event.saldo}</span>
            <span className={event.used ? "font-semibold text-emerald-700 dark:text-emerald-300" : ""}>
              {event.used ? tr("Incluido", "Included") : event.age < 0 ? tr("Posterior al corte", "After cutoff") : tr("Fuera de ventana", "Outside window")}
            </span>
          </div>;
        })}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2 text-ink-primary">
          <strong>{tr("Promedio", "Average")} · {row[`saldo_mean_${days}d`] ?? tr("Sin datos disponibles", "No available data")}</strong>
          {included.length > 1 && <span className="tabular-nums">({included.map(event => event.saldo).join(" + ")}) ÷ {included.length}</span>}
        </div>
      </div>
    </>}
  </section>;
}
