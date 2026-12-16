import { useTr } from "../../../../lib/i18n";
import { type Dataset, type DatasetReport, type Feature } from "../../../../lib/semanticDataset";

export function useOperations() {
  const tr = useTr();
  return {
    latest: tr("Último valor", "Latest value"), mean: tr("Promedio", "Mean"), sum: tr("Suma", "Sum"),
    min: tr("Mínimo", "Minimum"), max: tr("Máximo", "Maximum"), count: tr("Conteo no nulo", "Non-null count"),
  };
}

export function SemanticDatasetReport({ plan, report }: { plan: Dataset; report: DatasetReport }) {
  const tr = useTr();
  const operations = useOperations();
  const { validation: v, lineage } = report;
  const temporal = v.temporal;
  const definitions = new Map<string, { feature: Feature; index: number }>();
  plan.histories.forEach((h, index) => h.features.forEach(feature => definitions.set(feature.output, { feature, index })));
  return <div className="space-y-3 rounded-lg border border-line bg-bg-panel p-3 text-xs text-ink-secondary">
    <div role="status">
      <h4 className="text-sm font-semibold text-ink-primary">{v.rows.toLocaleString()} {tr("observaciones", "observations")} · {v.features.length} {tr("variables", "features")}</h4>
      <p className="mt-1">{tr("Con historial", "With history")} {v.matched.toLocaleString()} / {v.rows.toLocaleString()} · {tr("Etiqueta", "Target")} <code>{plan.observations.target_column}</code> · {plan.horizon_days} {tr("días", "days")}</p>
    </div>
    <div className="space-y-2">
      {v.features.map(item => {
        const { feature, index } = definitions.get(item.output)!;
        const coverage = 100 * item.non_null / v.rows;
        const source = lineage[index + 1];
        return <div key={item.output} className="space-y-1">
          <div className="flex items-start justify-between gap-2">
            <span className="break-all font-medium text-ink-primary">{item.output}</span>
            <span className="shrink-0 tabular-nums">{item.non_null.toLocaleString()} / {v.rows.toLocaleString()} · {Number(coverage.toFixed(1))}%</span>
          </div>
          <div className="h-1 overflow-hidden rounded-full bg-bg-base">
            <div className="h-full rounded-full bg-brand-500" style={{ width: coverage + "%" }} />
          </div>
          <p className="break-words">#{source.execution_id} / {source.node_key} · {operations[feature.operation]} ({feature.column}) {feature.window_days && "· " + feature.window_days + " d"} · {item.distinct.toLocaleString()} {tr("distintos", "distinct")}</p>
          {item.warnings.map(w => <p className="text-amber-700 dark:text-amber-300" key={w}>{w}</p>)}
        </div>;
      })}
    </div>
    <div className="space-y-1 border-t border-line pt-2">
      <h4 className="font-medium text-ink-primary">{tr("Prueba temporal simulada", "Simulated temporal holdout")} · {temporal.holdout_date}</h4>
      <p>{tr("Entrenamiento", "Training")} {temporal.train_rows.toLocaleString()} · {tr("Prueba", "Test")} {temporal.test_rows.toLocaleString()} · {tr("Por solapamiento", "Overlapping")} {temporal.gap_rows.toLocaleString()}</p>
      {temporal.train_targets < 2 && <p className="text-amber-700 dark:text-amber-300">{tr("Falta historial con etiquetas maduras y variadas antes del último día.", "Insufficient mature, varied labels before the final day.")}</p>}
      {temporal.test_targets < 2 && <p>{tr("El último día solo tiene un valor de etiqueta.", "The last day has a single target value.")}</p>}
      <p>{tr("Reserva el último día en Bogotá y aparta cortes cuyo horizonte llega a esa fecha. El archivo conserva todas las filas.",
        "Holds out the last Bogotá day and skips cutoffs whose horizon reaches that date. The file keeps every row.")}</p>
    </div>
    <details>
      <summary className="cursor-pointer font-medium text-ink-primary">{tr("Fuentes y huellas SHA-256", "Sources and SHA-256 fingerprints")}</summary>
      {lineage.map((item, index) => {
        const history = plan.histories[index - 1];
        return <div key={index} className="mt-2 space-y-1 break-words">
          <p>{item.workflow} / {item.node_key} · #{item.execution_id}</p>
          {history ? <p>{history.entity_column} · {history.available_at_column} ≤ {plan.observations.cutoff_column} · {v.sources[index - 1].matched}/{v.rows}</p>
            : <p>{plan.observations.entity_column} · {plan.observations.cutoff_column} → {plan.observations.observed_through_column}</p>}
          <code className="block break-all text-[10px]">{item.sha256}</code>
        </div>;
      })}
    </details>
  </div>;
}
