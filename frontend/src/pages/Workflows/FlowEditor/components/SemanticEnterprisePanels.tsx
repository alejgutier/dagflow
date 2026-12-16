import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChartNoAxesCombined } from "lucide-react";

import { useTr } from "../../../../lib/i18n";
import { addCandidate } from "../../../../lib/semanticKnowledge";
import { enterpriseApi, studyKey, withRecipe, type Computation, type Study, type StudyProposal, type StudyReport } from "../../../../lib/semanticEnterprise";
import { KnowledgeReview, Reasoning } from "./SemanticKnowledgePanels";

const metric = (x: number | null) => x == null ? "—" : String(Number(x.toPrecision(4)));
const signed = (x: number | null) => ((x ?? 0) > 0 ? "+" : "") + metric(x);
const alert = "text-amber-700 dark:text-amber-300";

export function StudyFields({ plan, proposal, change }: {
  plan: Study; proposal: StudyProposal; change: (draft: Study) => void;
}) {
  const tr = useTr();
  const outputs = plan.histories.flatMap(h => h.features.map(f => f.output)).filter(Boolean);
  const { engineering, domain_matches, unbound, memory } = proposal;
  const ops = { ratio: tr("Cociente", "Ratio"), mean: tr("Media", "Mean"), difference: tr("Diferencia", "Difference"),
    relative_change: tr("Cambio relativo", "Relative change") };
  function edit(index: number, patch: Partial<Computation>) {
    change({ ...plan, derived: plan.derived.map((d, i) => i === index ? { ...d, ...patch } : d) });
  }
  return <div className="space-y-2 break-words">
    <div className="grid grid-cols-2 gap-2">
      <label className="min-w-0"><span className="label">{tr("Objetivo de negocio", "Business objective")}</span>
        <input className="input w-full" maxLength={160} value={plan.objective} onChange={e => change({ ...plan, objective: e.target.value })} />
      </label>
      <label className="min-w-0"><span className="label">{tr("Entidad de análisis", "Unit of analysis")}</span>
        <input className="input w-full" maxLength={100} value={plan.entity} onChange={e => change({ ...plan, entity: e.target.value })} />
      </label>
    </div>
    {!!domain_matches.length && <p>{tr("Afinidad con el catálogo", "Catalog similarity")} · {domain_matches.map(m => m.name + " (" + m.score + ")").join(", ")}</p>}
    {!!unbound.length && <p className={alert}>{tr("Conceptos sin fuente directa utilizable", "Concepts without a usable direct source")} · {unbound.join(", ")}</p>}
    {!("learning" in proposal) && <details className="rounded-md border border-line p-2">
      <summary className="cursor-pointer font-medium text-ink-primary">{tr("Memoria de modelos", "Model memory")} · {memory.local} {tr("locales", "local")} · {memory.imported} {tr("importados", "imported")}</summary>
      <p className="my-2">{tr("Se comparan el objetivo, la entidad y el horizonte de la propuesta original. La importancia es la pérdida al permutar una variable. Los aportes externos requieren validación local.",
        "Matches use the original objective, entity and horizon. Importance is the loss after shuffling a feature. External reports require local validation.")}</p>
      {!memory.signals.length && <p>{tr("Aún no hay estudios comparables. Fija un plan evaluado o importa un resumen.", "No comparable studies yet. Pin an evaluated plan or import a summary.")}</p>}
      <div className="max-h-60 overflow-y-auto">
        {memory.signals.map((s, index) => {
          const next = s.match && addCandidate(proposal, plan, { ...s.match, signal: s.concept, reason: "", score: 0 });
          return <div key={index} className="space-y-1 border-t border-line py-2">
            <p className="font-medium text-ink-primary">{s.concept} · {s.origin === "local" ? tr("Local", "Local") : tr("Importado", "Imported")}</p>
            <p>{s.positive}/{s.studies} {tr("con aporte positivo", "positive studies")} · {tr("Mediana", "Median")} {signed(s.median_importance)} · {s.metric}</p>
            {!s.match ? <p>{tr("Falta una correspondencia directa única.", "No unique direct match.")}</p> :
              <p>{s.match.node_key} / {s.match.column}</p>}
            {next && <button type="button" className="underline" onClick={() => change({ ...plan, ...next })}>
              {tr("Probar en este dataset", "Try in this dataset")}
            </button>}
          </div>;
        })}
      </div>
    </details>}
    <details className="rounded-md border border-line p-2">
      <summary className="cursor-pointer font-medium text-ink-primary">{tr("Ingeniería de variables", "Feature engineering")} · {engineering.suggestions.length}</summary>
      <p className="my-2">{tr("Cada propuesta agrega sus entradas históricas y el cálculo indicado. Revisa las ventanas y el sentido de las unidades.",
        "Each suggestion adds its historical inputs and its formula. Check windows and units.")}</p>
      {!engineering.suggestions.length && <p>{tr("Faltan señales compatibles para proponer cálculos.", "No compatible signals for new calculations.")}</p>}
      {!!engineering.missing.length && <p className={alert}>{tr("Pendientes", "Still missing")} · {engineering.missing.join(", ")}</p>}
      <div className="max-h-72 space-y-2 overflow-y-auto">
        {engineering.suggestions.map((r, i) => {
          const applied = withRecipe(plan, proposal, r);
          return <div key={i} className="space-y-1.5 border-t border-line pt-2">
            <p className="font-medium text-ink-primary">{r.title}</p><p>{r.reason}</p>
            <code className="block break-all">{r.formula}</code>
            {r.histories.map(h => <p key={h.node_key + h.execution_id}>{h.node_key} · {h.features.map(f => f.output).join(", ")}</p>)}
            {applied ? <button type="button" className="btn-secondary" onClick={() => change(applied)}>
              {tr("Aplicar propuesta", "Apply suggestion")}
            </button> : <p>{tr("Ya incluida o incompatible con los cambios del plan.", "Already included or incompatible with this draft.")}</p>}
          </div>;
        })}
        {engineering.sql.map(s => <div key={s.database + "." + s.table} className="mt-2 space-y-1.5">
          <p>{s.database}.{s.table} · {s.reason}</p>
          <textarea className="input min-h-32 w-full font-mono text-xs" readOnly value={s.sql} aria-label={"SQL · " + s.table} onFocus={e => e.target.select()} />
        </div>)}
      </div>
    </details>
    {plan.derived.map((item, i) => <div key={i} className="space-y-2 rounded-md border border-line p-2">
      <div className="flex justify-between">
        <span className="font-medium text-ink-primary">{tr("Variable calculada", "Calculated feature")} {i + 1}</span>
        <button type="button" className="underline" onClick={() => change({ ...plan, derived: plan.derived.filter((_, j) => i !== j) })}>
          {tr("Quitar cálculo", "Remove formula")}
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {(["left", "right"] as const).map(key => <label key={key} className="min-w-0"><span className="label">{key === "left" ? tr("Entrada A", "Input A") : tr("Entrada B", "Input B")}</span>
          <select className="input w-full" value={item[key]} onChange={e => edit(i, { [key]: e.target.value })}>
            <option value="">{tr("Elige una variable", "Select a feature")}</option>
            {outputs.map((name, j) => <option key={j} value={name}>{name}</option>)}
          </select>
        </label>)}
        <label className="min-w-0"><span className="label">{tr("Operación", "Operation")}</span>
          <select className="input w-full" value={item.operation} onChange={e => edit(i, {operation: e.target.value as Computation["operation"]})}>
            {Object.entries(ops).map(([k, value]) => <option key={k} value={k}>{value}</option>)}
          </select>
        </label>
        <label className="min-w-0"><span className="label">{tr("Salida calculada", "Calculated output")}</span>
          <input className="input w-full" maxLength={255} value={item.output} onChange={e => edit(i, { output: e.target.value })} />
        </label>
      </div>
      <p>{{ratio: "A / B", difference: "A − B", relative_change: "(A − B) / |B|", mean: "(A + B) / 2"}[item.operation]}</p>
      {(!outputs.includes(item.left) || !outputs.includes(item.right) || item.left === item.right || !item.output.trim()) &&
        <p className={alert}>{tr("Elige dos salidas de historial distintas y nombra el resultado.", "Pick two different history outputs and name the result.")}</p>}
    </div>)}
    {outputs.length >= 2 && outputs.length + plan.derived.length < 64 && plan.derived.length < 32 && <button className="btn-secondary" type="button"
      onClick={() => change({ ...plan, derived: [...plan.derived, { operation: "ratio", left: outputs[0], right: outputs[1], output: "" }] })}>
      {tr("Crear cálculo", "Create formula")}
    </button>}
  </div>;
}

export function ExperimentPanel({ report }: { report: StudyReport }) {
  const tr = useTr();
  const x = report.experiment;
  const names = { all: tr("Completo", "All"), compact: tr("Compacto", "Compact"), single: tr("Una variable", "One feature") };
  const title = tr("Experimento temporal", "Temporal experiment");
  return <section className="space-y-2 break-words rounded-lg border border-line bg-bg-panel p-3 text-xs" aria-label={title}>
    <div className="flex items-center justify-between gap-2">
      <h4 className="flex items-center gap-1.5 text-sm font-semibold text-ink-primary"><ChartNoAxesCombined size={16} />{title}</h4>
      <span className="rounded-md bg-brand-500/10 px-2 py-1">{x.valid_folds} / {x.folds.length} {tr("cortes", "folds")}</span>
    </div>
    {x.reason && <p className={alert}>{x.reason}</p>}
    {!!x.combinations.length && <>
      <p>{x.metric === "mae" ? tr("Error absoluto medio · menor es mejor", "Mean absolute error · lower is better") :
        tr("Exactitud balanceada · mayor es mejor", "Balanced accuracy · higher is better")}</p>
      <p>{tr("Una mejora positiva supera la referencia. Menor dispersión indica mayor estabilidad entre cortes.",
        "Positive gain beats the baseline. Lower spread means greater stability across folds.")}</p>
      <div className="grid grid-cols-[1fr_4rem_4rem_4.5rem] gap-1 font-medium text-ink-primary">
        <span>{tr("Grupo", "Group")}</span><span className="text-right">{tr("Métrica", "Score")}</span>
        <span className="text-right">{tr("Mejora", "Gain")}</span><span className="text-right">{tr("Dispersión", "Spread")}</span>
      </div>
      {x.combinations.map(c => <details key={c.name} className="border-t border-line pt-1.5">
        <summary className="grid cursor-pointer grid-cols-[1fr_4rem_4rem_4.5rem] gap-1 text-right tabular-nums">
          <span className="text-left font-medium text-ink-primary">▸ {names[c.name]}</span>
          <span>{metric(c.score)}</span><span className="font-medium">{signed(c.gain)}</span><span>{metric(c.stability)}</span>
        </summary>
        <p className="mt-1">{tr("Variables del último corte", "Last fold features")} · {c.outputs.join(", ")}</p>
        <p>{tr("Caída de la mejora entre el primer y último corte", "Drop in gain from first to last fold")} · {signed(c.deterioration)}</p>
      </details>)}
    </>}
    <details>
      <summary className="cursor-pointer font-medium text-ink-primary">{tr("Cortes de Bogotá y costo", "Bogotá folds and cost")}</summary>
      {x.folds.map(f => <div key={f.holdout_date} className="my-1 border-b border-line pb-1">
        <p>{f.holdout_date} · {f.train_rows} {tr("entrenamiento", "training")} · {f.test_rows} {tr("prueba", "test")} · {f.gap_rows} {tr("apartadas", "purged")}</p>
        <p>{f.reason || (tr("Completo frente a referencia", "All features versus baseline") + " · " + metric(f.score) + " / " + metric(f.baseline))}</p>
      </div>)}
      <p>{x.cost.fits} {tr("ajustes", "fits")} · {x.cost.permutations} {tr("permutaciones", "permutations")} · {Math.ceil(x.cost.peak_matrix_bytes / 1024)} KiB {tr("de matrices", "of matrices")}</p>
      {x.sampled && <p>{tr("Se usaron muestras reproducibles.", "Reproducible samples were used.")}</p>}
    </details>
    <details>
      <summary className="cursor-pointer font-medium text-ink-primary">{tr("Importancia por permutación", "Permutation importance")} · {x.features.length}</summary>
      <p>{tr("Caída de rendimiento al mezclar cada variable del conjunto completo.", "Performance drop after shuffling each feature in the full set.")}</p>
      {[...x.features].sort((a,b) => (b.importance ?? -Infinity) - (a.importance ?? -Infinity)).map(f =>
        <div className="mt-1 border-t border-line pt-1" key={f.output}>
          <p>{f.output} · {signed(f.importance)} · {f.folds} {tr("cortes", "folds")}</p>
          {f.warning && <p className={alert}>{f.warning}</p>}
        </div>)}
    </details>
    {!!x.redundancy.length && <details open>
      <summary className="cursor-pointer font-medium text-ink-primary">{tr("Posible redundancia", "Potential redundancy")} · {x.redundancy.length}</summary>
      {x.redundancy.map((r,i) => <p key={i}>{r.left} ↔ {r.right} · r = {metric(r.correlation)}</p>)}
    </details>}
    {report.derived_stats.map(d => <div className="space-y-1 rounded-md bg-brand-500/5 p-2" key={d.output}>
      <p className="font-medium text-ink-primary">{d.output} · {d.non_null}/{report.validation.rows}</p>
      <code className="block break-all">{d.formula}</code>
      {d.warnings.map(w => <p key={w} className={alert}>{w}</p>)}
    </div>)}
    {x.warnings.map(w => <p className={alert} key={w}>{w}</p>)}
    {report.contribution && <details>
      <summary className="cursor-pointer font-medium text-ink-primary">{tr("Revisar resumen para el equipo", "Review team summary")}</summary>
      <p>{tr("Contiene conceptos de negocio y métricas. Revisa los nombres antes de copiarlo. No se envía automáticamente.",
        "Contains business concepts and metrics. Check names before copying. Nothing is sent automatically.")}</p>
      <textarea aria-label={tr("Resumen para el equipo", "Team summary")} className="input min-h-36 w-full font-mono text-xs" readOnly
        onFocus={e => e.target.select()} value={JSON.stringify(report.contribution, null, 2)} />
    </details>}
  </section>;
}

export function EnterpriseDemo({ api = enterpriseApi, queryRoot = studyKey }: { api?: Pick<typeof enterpriseApi, "example">; queryRoot?: readonly string[] }) {
  const tr = useTr();
  const [days, setDays] = useState(30);
  const { data, isPending, isError } = useQuery({queryKey: [...queryRoot, "demo", days], queryFn: () => api.example(days), retry: false});
  return <div className="space-y-2">
    <p>{tr("240 observaciones sintéticas. Compara una señal con la combinación completa y revisa el cambio del uso mensual. La prueba es temporal y privada.",
      "240 synthetic observations. Compare one feature with the full set and check monthly usage changes. The demo is temporary and private.")}</p>
    <div className="flex gap-2">{[15,30,60].map(n => <button type="button" key={n} aria-pressed={days === n} className={days === n ? "btn-primary" : "btn-secondary"}
      onClick={() => setDays(n)}>{n} {tr("días", "days")}</button>)}</div>
    {isPending && <p role="status">{tr("Evaluando cortes…", "Evaluating folds…")}</p>}
    {isError && <p role="alert">{tr("No se pudo ejecutar la demostración.", "Could not run the demo.")}</p>}
    {data && <>
      <p>{data.plan.question}</p>
      <ExperimentPanel report={data.report} />
      <Reasoning proposal={data.proposal} draft={data.plan} />
      <KnowledgeReview plan={data.plan} report={data.report} />
    </>}
  </div>;
}
