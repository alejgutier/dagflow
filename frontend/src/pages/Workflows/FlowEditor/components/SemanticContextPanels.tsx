import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DEVELOPMENT_CONSOLE_KEY } from "../../../../lib/api";
import { friendlyErrorMessage } from "../../../../lib/errors";
import { useTr } from "../../../../lib/i18n";
import { addContextFeature, contextApi as api, accountKey, type ContextProposal } from "../../../../lib/semanticContext";
import type { Study } from "../../../../lib/semanticEnterprise";
import type { KnowledgeRecord } from "../../../../lib/semanticKnowledge";

export function ContextQuestions({ info, confirm }: {
  info: ContextProposal["understanding"]; confirm: (name: string) => void;
}) {
  const tr = useTr();
  return <>
    {info.questions.map(q => <p key={q}>{q}</p>)}
    {!info.objective && !!info.objectives.length && <>
      <p>{tr("Al elegir se vuelve a generar el borrador.", "Choosing an objective rebuilds the draft.")}</p>
      {info.objectives.map(o => <div key={o.name} className="space-y-1 border-t border-line py-1">
        <button type="button" className="btn-secondary" onClick={() => confirm(o.name)}>{o.name}</button>
        <p>{o.reason}</p>
      </div>)}
    </>}
  </>;
}

export function ContextHints({ proposal, plan, change, confirm }: {
  proposal: ContextProposal; plan: Study; change: (plan: Study) => void; confirm: (name: string) => void;
}) {
  const tr = useTr();
  const { understanding: info, learning } = proposal;
  function candidate(item: typeof info.matches[number] | typeof learning.ranking[number], i: number) {
    const next = addContextFeature(proposal, plan, item);
    const learned = "concept" in item;
    return <li key={i} className="space-y-1 break-words border-t border-line py-2">
      <strong className="text-ink-primary">{learned ? item.concept : item.signal}</strong> · {item.node_key} / {item.column}
      {learned && <p>{item.operation} {item.window_days ? item.window_days + "d" : ""} · {tr("Puntaje", "Score")} {item.score.toFixed(2)}</p>}
      <p>{item.reason}</p>
      {next && <button className="underline" type="button" onClick={() => change(next)}>{tr("Probar variable", "Try feature")}</button>}
    </li>;
  }
  return <div className="space-y-2">
    <div className="space-y-1 rounded-md border border-line p-2">
      <p className="font-semibold text-ink-primary">{tr("Interpretación local", "Local interpretation")} · {info.model}</p>
      <p>{[info.objective, info.entity, info.horizon_days && tr(`A ${info.horizon_days} días`, `${info.horizon_days} days ahead`)].filter(Boolean).join(" · ")}</p>
      {!!info.windows.length && <p>{tr("Ventanas históricas en días", "Historical windows in days")} · {info.windows.join(", ")}</p>}
      {!!info.exclusions.length && <p>{tr("Excluir", "Exclude")} · {info.exclusions.join(", ")}</p>}
      <ContextQuestions info={info} confirm={confirm} />
      {info.truncated && <p>{tr("Resultados parciales. Precisa la pregunta.", "Partial results. Narrow the question.")}</p>}
      {!!info.matches.length && <details>
        <summary className="cursor-pointer">{tr("Variables por contexto", "Contextual matches")} · {info.matches.length}</summary>
        <ul className="max-h-56 overflow-y-auto">{info.matches.map(candidate)}</ul>
      </details>}
    </div>
    <details className="rounded-md border border-line p-2">
      <summary className="cursor-pointer font-medium text-ink-primary">{tr("Lo aprendido", "Learned preferences")} · {learning.studies} {tr("estudios", "studies")} · {learning.decisions} {tr("decisiones", "decisions")}</summary>
      <p className="py-2">{tr("Se comparan tu objetivo, entidad y horizonte originales. El puntaje combina tus decisiones con la importancia en cortes ya observables. Cada cohorte cuenta una vez.",
        "Uses your original goal, entity and horizon. Scores combine your choices with importance on mature holdouts. Each cohort counts once.")}</p>
      {learning.truncated && <p>{tr("Se muestra una selección de la evidencia reciente.", "Showing a subset of recent evidence.")}</p>}
      {!learning.ranking.length && <p>{tr("Aún no hay evidencia comparable. Evalúa y fija un plan para empezar.", "No comparable evidence yet. Evaluate and pin a plan to start.")}</p>}
      <ul className="max-h-56 overflow-y-auto">{learning.ranking.map(candidate)}</ul>
    </details>
  </div>;
}

export function PlanActions({ plan }: { plan: KnowledgeRecord }) {
  const tr = useTr();
  const client = useQueryClient();
  const key = [...accountKey(), "feedback", plan.id];
  const feedback = useQuery({queryKey: key, queryFn: () => api.feedback(plan.id), retry: false});
  const decide = useMutation({mutationFn: api.decide, onSuccess: () => client.invalidateQueries({queryKey: key})});
  const [variant, setVariant] = useState<"full" | "compact">("full");
  const preview = useMutation({mutationFn: (choice: typeof variant) => api.workflow(plan.id, choice)});
  const generate = useMutation({mutationFn: (proposal: NonNullable<typeof preview.data>) => api.generate(plan.id, proposal),
    onSuccess: () => {
      void client.invalidateQueries({queryKey: DEVELOPMENT_CONSOLE_KEY});
      void client.invalidateQueries({queryKey: ["workflows"]});
    }});
  const graph = preview.data;
  const linked = generate.data?.workflow_id ?? graph?.workflow_id;
  const error = feedback.error || decide.error || preview.error || generate.error;
  const outputs = plan.histories.flatMap(h => h.features.map(f => f.output));
  const choices = [["useful", tr("Útil", "Useful")], ["discard", tr("Descartar", "Discard")]] as const;
  return <div className="space-y-2">
    <section className="space-y-2 rounded-md border border-line p-2">
      <h4 className="font-medium text-ink-primary">{tr("Preparar flujo de entrenamiento", "Prepare training workflow")}</h4>
      <p>{tr("Crea una copia editable y privada para preparar los datos. Se ejecuta cuando tú lo decidas.",
        "Create a private, editable workflow to prepare the data. Run it when ready.")}</p>
      {graph?.compact_available && <label className="flex items-center gap-2">
        <input type="checkbox" checked={variant === "compact"} disabled={generate.isPending} onChange={e => {
          const next = e.target.checked ? "compact" : "full";
          setVariant(next); generate.reset(); preview.mutate(next);
        }} />{tr("Usar selección compacta", "Use compact selection")}
      </label>}
      {!graph && <button type="button" disabled={preview.isPending} className="btn-secondary" onClick={() => preview.mutate(variant)}>
        {preview.isPending ? tr("Preparando…", "Preparing…") : tr("Proponer flujo", "Propose workflow")}
      </button>}
      {graph && <div className="space-y-2 break-words">
        <p className="font-medium text-ink-primary">{graph.name}</p>
        <ol className="list-decimal space-y-1 pl-5">{graph.nodes.map(n => <li key={n.node_key}>
          <strong>{n.name}</strong> · {n.description}</li>)}</ol>
        <p>{graph.reason}</p>
        <p>{tr("Columnas de entrenamiento", "Training columns")} · {graph.kept.join(", ")}</p>
        <p>{tr("Fuera de la tabla final", "Outside the final table")} · {graph.removed.join(", ")}</p>
        {linked ? <Link className="btn-primary" to={`/workflows/${linked}`} target="_blank" rel="noopener">
          {tr("Abrir flujo privado", "Open private workflow")}</Link> :
          <button type="button" className="btn-primary" disabled={generate.isPending} onClick={() => generate.mutate(graph)}>
            {generate.isPending ? tr("Creando…", "Creating…") : tr("Crear flujo privado", "Create private workflow")}
          </button>}
        {generate.isError && <button type="button" className="underline" onClick={() => {generate.reset(); preview.mutate(variant);}}>
          {tr("Volver a proponer", "Refresh proposal")}</button>}
      </div>}
    </section>
    <section className="space-y-2 rounded-md border border-line p-2">
      <h4 className="font-medium text-ink-primary">{tr("Tu evaluación de las variables", "Your feature feedback")}</h4>
      <p>{tr("Orienta futuras recomendaciones sin cambiar este plan. Pulsa de nuevo para quitar tu decisión.",
        "Guide future recommendations without changing this plan. Click again to clear a choice.")}</p>
      <div className="max-h-64 overflow-y-auto">{outputs.map(output => {
        const selected = feedback.data?.[output];
        return <div key={output} className="flex flex-wrap items-center gap-2 border-t border-line py-1">
          <span className="mr-auto break-all">{output}</span>
          {choices.map(([decision, title]) => <button key={decision} className={selected === decision ? "btn-primary" : "btn-secondary"}
            type="button" aria-pressed={selected === decision} disabled={!feedback.data || decide.isPending}
            onClick={() => decide.mutate({plan_id: plan.id, output, decision: selected === decision ? "clear" : decision})}>
            {title}
          </button>)}
        </div>;
      })}</div>
    </section>
    {error && <p role="alert">{friendlyErrorMessage(error, tr("Revisa el plan fijado.", "Check the pinned plan."))}</p>}
  </div>;
}
