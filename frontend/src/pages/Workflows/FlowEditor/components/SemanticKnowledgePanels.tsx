import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { GitFork, TrendingUp } from "lucide-react";

import { useTr } from "../../../../lib/i18n";
import { sourceKey } from "../../../../lib/semanticDataset";
import {
  addCandidate, knowledgeApi, knowledgeKey, type KnowledgePlan, type KnowledgeProposal, type KnowledgeReport,
} from "../../../../lib/semanticKnowledge";
import { SemanticDatasetReport } from "./SemanticDatasetReport";

const number = (n: number | null) => n == null ? "—" : Number(n.toPrecision(4)).toString();

export function Reasoning({ proposal, draft, change }: {
  proposal: KnowledgeProposal; draft: KnowledgePlan; change?: (plan: KnowledgePlan) => void;
}) {
  const tr = useTr();
  const { neural, graph, remote, skipped_tables } = proposal;
  const byKey = new Map([...proposal.sources, ...remote].map(s => [sourceKey(s), s]));
  const states = {
    direct: tr("Clave directa", "Direct key"), event: tr("Evento", "Event"), remote: "Impala",
    population: tr("Población", "Population"), unresolved: tr("Por confirmar", "Unresolved"),
    bridge: tr("Requiere puente", "Needs a bridge"),
  };
  const links = new Map<string, typeof graph.links>();
  for (const link of graph.links) {
    const key = sourceKey(link);
    if (!links.has(key)) links.set(key, []);
    links.get(key)!.push(link);
  }
  return <div className="space-y-2 break-words">
    <details className="rounded-md border border-line p-2">
      <summary className="cursor-pointer font-medium text-ink-primary">
        {tr("Lectura neuronal", "Neural interpretation")} · {neural.objective || tr("Sin objetivo claro", "Uncertain objective")}
      </summary>
      <p className="my-2">{neural.model} · {neural.dimensions} {tr("dimensiones", "dimensions")}</p>
      {neural.abstained ? <p>{tr("Añade el resultado que quieres predecir, la población y el plazo.",
        "Specify the outcome, population and horizon.")}</p> : <p>
        {tr("Similitud coseno del objetivo", "Objective cosine similarity")} {number(neural.score)}.{" "}
        {tr("La similitud mide afinidad de significado. Valida el dataset para medir utilidad predictiva.",
          "Similarity measures meaning. Validate the dataset to assess predictive utility.")}
      </p>}
      <div className="max-h-60 overflow-y-auto">
        {neural.matches.map(m => {
          const source = byKey.get(sourceKey(m));
          const next = change && addCandidate(proposal, draft, m);
          return <div key={sourceKey(m) + "/" + m.column} className="mt-2 border-t border-line pt-2">
            <div className="flex items-start justify-between gap-1">
              <span className="min-w-0 font-medium text-ink-primary">{source?.node} / {m.column}</span>
              <span className="tabular-nums">{number(m.score)}</span>
            </div>
            <p>{m.reason}</p>
            {next && <button type="button" className="mt-1 underline" onClick={() => change?.(next)}>
              {tr("Agregar último valor", "Add latest value")}
            </button>}
          </div>;
        })}
      </div>
    </details>
    <details className="rounded-md border border-line p-2">
      <summary className="cursor-pointer font-medium text-ink-primary">
        <GitFork size={14} className="mr-1 inline" />{tr("Grafo de conocimiento", "Knowledge graph")} · {graph.routes.length} {tr("rutas", "paths")}
      </summary>
      <p className="my-2">{tr("Rutas de la propuesta original. Confirma la clave y la granularidad. Los puentes se revisan antes de construir una fuente directa.",
        "Paths in the original proposal. Check keys and grain. Review bridge paths before creating a direct source.")}</p>
      <div className="max-h-64 space-y-2 overflow-y-auto">
        {graph.routes.map(route => {
          const key = sourceKey(route);
          const source = byKey.get(key);
          return <div key={key} className="border-l-2 border-brand-500 pl-2">
            <div className="font-medium text-ink-primary">{route.chain.join(" → ") || source?.node_key}</div>
            <p>{states[route.state]} · {source?.workflow}{route.execution_id > 0 && " #" + route.execution_id}</p>
            {links.get(key)?.map(link => <p key={link.column}>
              {link.entity} ↔ {link.column} · {link.dtype} · {link.declared ? tr("Declarada", "Declared") : tr("Inferida", "Inferred")}
            </p>)}
            {!!route.variables.length && <p className="text-brand-700 dark:text-brand-300">{route.variables.join(", ")}</p>}
          </div>;
        })}
      </div>
    </details>
    {(!!remote.length || skipped_tables > 0) && <details open>
      <summary className="cursor-pointer font-medium text-ink-primary">Impala · {remote.length} {tr("tablas", "tables")}</summary>
      <p className="my-2">{tr("Solo metadatos. Revisa la plantilla en Query LZ, ajusta el filtro sin filas y publica el resultado completo antes de volver a proponer.",
        "Metadata only. Review the template in Query LZ, adjust the zero-row filter and publish the full result before proposing again.")}</p>
      {skipped_tables > 0 && <p>{tr("Tablas omitidas", "Skipped tables")} · {skipped_tables}</p>}
      {remote.map(s => <details key={sourceKey(s)} className="mb-1 rounded-md border border-line p-2">
        <summary className="cursor-pointer">{s.workflow}.{s.node} · {s.suggested.length} {tr("sugeridas", "suggested")}</summary>
        <div className="my-2 max-h-36 overflow-y-auto">
          {Object.entries(s.schema).map(([column, dtype]) => <p key={column} className={s.suggested.includes(column) ? "font-medium text-ink-primary" : ""}>
            {column} · {dtype} {s.metadata[column]?.description}
          </p>)}
        </div>
        {s.sql && <textarea className="input min-h-28 w-full font-mono text-xs" aria-label={"Query LZ · " + s.node}
          readOnly value={s.sql} onFocus={e => e.target.select()} />}
      </details>)}
    </details>}
  </div>;
}

export function KnowledgeReview({ plan, report }: { plan: KnowledgePlan; report: KnowledgeReport }) {
  const tr = useTr();
  const { utility: u, labels, lineage } = report;
  const events = plan.events;
  const eventSource = events && lineage[lineage.length - 1];
  const title = tr("Utilidad predictiva", "Predictive utility");
  const ranking = [...u.features].sort((a, b) => (b.gain ?? -Infinity) - (a.gain ?? -Infinity));
  return <div className="space-y-2">
    <section aria-label={title} className="space-y-2 rounded-lg border border-line bg-bg-panel p-3 text-xs">
      <h4 className="flex items-center gap-1.5 text-sm font-semibold text-ink-primary"><TrendingUp size={16} />{title}</h4>
      {labels && events && eventSource && <div className="break-words rounded-md bg-brand-500/10 p-2">
        <p className="font-semibold text-ink-primary">{labels.positives} {tr("positivos", "positives")} · {labels.negatives} {tr("negativos", "negatives")}</p>
        <p>{plan.observations.target_column} · {tr("Evento posterior al corte hasta el día", "Event after cutoff through day")} {plan.horizon_days}</p>
        <details className="mt-1">
          <summary className="cursor-pointer">{eventSource.workflow} / {events.node_key} · #{events.execution_id}</summary>
          <p>{events.entity_column} · {events.event_at_column}{events.filter_column && " · " + events.filter_column + " = " + events.filter_value}</p>
          <code className="block break-all text-[10px]">{eventSource.sha256}</code>
        </details>
      </div>}
      <p>{tr("Prueba en Bogotá", "Bogotá holdout")} · {u.holdout_date}</p>
      <p>{u.train_rows} {tr("de entrenamiento", "training rows")} · {u.test_rows} {tr("de prueba", "test rows")} · {u.gap_rows} {tr("por solapamiento", "overlapping")}</p>
      {u.sampled && <p>{tr("Evaluación sobre una muestra reproducible.", "Evaluation uses a reproducible sample.")}</p>}
      {u.reason && <p className="text-amber-700 dark:text-amber-300">{u.reason}</p>}
      {u.metric && <p>{u.metric === "mae"
        ? tr("Error absoluto medio · referencia de mediana", "Mean absolute error · median baseline")
        : tr("Exactitud balanceada · referencia de clase mayoritaria", "Balanced accuracy · majority baseline")} {number(u.baseline)}</p>}
      {(u.metric || ranking.some(f => f.warning)) && <>
        <div className="grid grid-cols-[1fr_4rem_4rem] gap-1 font-medium text-ink-primary">
          <span>{tr("Variable", "Feature")}</span><span className="text-right">{tr("Métrica", "Score")}</span>
          <span className="text-right">{tr("Mejora", "Gain")}</span>
        </div>
        {ranking.map(f => <div key={f.output} className="border-t border-line pt-1.5">
          <div className="grid grid-cols-[1fr_4rem_4rem] gap-1 tabular-nums">
            <span className="min-w-0 break-words">{f.output}</span><span className="text-right">{number(f.score)}</span>
            <span className="text-right font-medium text-ink-primary">{(f.gain ?? 0) > 0 && "+"}{number(f.gain)}</span>
          </div>
          {f.warning && <p className="mt-1 text-amber-700 dark:text-amber-300">{f.warning}</p>}
        </div>)}
        <p>{tr("Cada árbol usa una sola variable. Una mejora positiva supera la referencia en este corte. Comprueba otros periodos antes de elegir variables.",
          "Each tree uses a single feature. Positive gain beats the baseline on this cutoff. Check other periods before selecting features.")}</p>
      </>}
    </section>
    <SemanticDatasetReport plan={plan} report={{ ...report, lineage: lineage.slice(0, 1 + plan.histories.length) }} />
  </div>;
}

export function KnowledgeDemo() {
  const tr = useTr();
  const [days, setDays] = useState(30);
  const { data, isPending, isError } = useQuery({ queryKey: [...knowledgeKey, "example", days],
    queryFn: () => knowledgeApi.example(days), retry: false });
  return <section className="space-y-2 rounded-md bg-brand-500/5 p-2">
    <p>{tr("Ejemplo sintético aislado. Cambia el horizonte y compara etiquetas y utilidad. No se guardan planes ni datos.",
      "Isolated synthetic example. Change the horizon to compare labels and utility. No plans or data are saved.")}</p>
    <div className="flex flex-wrap gap-1">
      {[15, 30, 60].map(n => <button type="button" className={days === n ? "btn-primary" : "btn-secondary"}
        aria-pressed={days === n} key={n} onClick={() => setDays(n)}>{n} {tr("días", "days")}</button>)}
    </div>
    {isPending && <p role="status">{tr("Evaluando…", "Evaluating…")}</p>}
    {isError && <p role="alert">{tr("No se pudo ejecutar el ejemplo.", "Could not run this example.")}</p>}
    {data && <>
      <p>{data.plan.question}</p>
      <Reasoning proposal={data.proposal} draft={data.plan} />
      <KnowledgeReview plan={data.plan} report={data.report} />
    </>}
  </section>;
}
