import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, GitBranch } from "lucide-react";
import { Link } from "react-router-dom";

import { DEVELOPMENT_CONSOLE_KEY } from "../../../../lib/api";
import { friendlyErrorMessage } from "../../../../lib/errors";
import { useTr } from "../../../../lib/i18n";
import { paradox, paradoxKey, sourceKey, type Plan, type Publication } from "../../../../lib/paradox";
import { alert, card, heading, Publications } from "./ParadoxInputs";
import { Comparison, StressReport } from "./ParadoxReport";

function RegressionCheck({plan, items, refresh, fetching}: {
  plan:Plan; items:Publication[]; refresh:() => void; fetching:boolean;
}) {
  const tr = useTr();
  const [source, setSource] = useState(plan.source);
  const [cutoff, setCutoff] = useState(plan.config.cutoff);
  const check = useMutation({gcTime:0, mutationFn:() => paradox.regression(plan.id,source,cutoff)});
  const result = check.data;
  return <fieldset className={card} disabled={check.isPending}>
    <div className="flex flex-wrap items-center justify-between gap-1">
      <h4 className={heading}>{tr("Prueba de regresión","Regression check")}</h4>
      <button type="button" className="btn-secondary" disabled={fetching} onClick={refresh}>
        {tr("Actualizar fuentes","Refresh sources")}
      </button>
    </div>
    <p>{tr("Repite la prueba con las mismas columnas y tipos. Se mantienen los límites de cada corte y se revisan los niveles de estrés antes aprobados. La versión queda intacta.",
      "Replay with matching columns and types. Checks each cutoff and previously passing stress levels. The pinned version stays unchanged.")}</p>
    <Publications label={tr("Publicación de regresión","Regression publication")} items={items} current={source}
      change={next => {
        check.reset();
        setSource(next);
        const nextCutoff = items.find(item => sourceKey(item) === sourceKey(next))?.cutoff;
        if (nextCutoff) setCutoff(nextCutoff);
      }} />
    <label className="block">
      <span className="label">{tr("Corte de regresión","Regression cutoff")}</span>
      <input type="date" className="input" min="1900-01-01" max="2200-12-31" value={cutoff}
        onChange={e => {check.reset(); setCutoff(e.target.value);}} />
    </label>
    <button type="button" className="btn-secondary" onClick={() => check.mutate()}
      disabled={!source.node_key || cutoff < "1900-01-01" || cutoff > "2200-12-31"}>
      {check.isPending ? tr("Comprobando…","Checking…") : tr("Comprobar regresión","Check regression")}
    </button>
    {check.error && <p role="alert" className={alert}>{friendlyErrorMessage(check.error,
      tr("No se pudo comprobar la regresión.","Could not check for regressions."))}</p>}
    {result && <div className="space-y-1">
      <p role="status" className={result.passed ? "font-medium text-teal-700 dark:text-teal-300" : alert}>
        {result.passed ? tr("Regresión superada","Regression passed") : tr("Regresión detectada","Regression detected")}
      </p>
      <p>{result.same_source ? tr("Mismos datos de entrada","Same input data") : tr("Datos de entrada distintos","Different input data")}
        {" · "}{result.selected} · {cutoff}</p>
      {result.reasons.map((reason, i) => <p key={i} className={alert}>{reason}</p>)}
      <details className="space-y-2">
        <summary className="cursor-pointer">{tr("Ver informe de regresión","Show regression report")}</summary>
        <Comparison report={result.report} selected={result.selected} />
        <StressReport tests={result.report.stress} selected={result.report.stress_variant} />
      </details>
    </div>}
  </fieldset>;
}

function PrivateWorkflow({plan}: {plan:Plan}) {
  const tr = useTr();
  const client = useQueryClient();
  const [include, setInclude] = useState(false);
  const impact = useMutation({gcTime:0, mutationFn:() => paradox.impact(plan.id)});
  const report = impact.data;
  const workflow = useMutation({gcTime:0, mutationKey:[...paradoxKey,"write"],
    mutationFn:() => paradox.workflow(plan.id, plan.report.fingerprint, include ? report?.fingerprint : undefined),
    onSuccess:() => {
      void client.invalidateQueries({queryKey:DEVELOPMENT_CONSOLE_KEY});
      void client.invalidateQueries({queryKey:["workflows"]});
    },
  });
  const linked = workflow.data ?? plan.workflow;
  return <fieldset className={card} disabled={impact.isPending || workflow.isPending}>
    <h4 className={"flex items-center gap-1.5 " + heading}><GitBranch size={14} />
      {tr("Flujo alternativo","Alternative workflow")}</h4>
    {!linked && <p>{tr("Crea una copia privada sin ejecutarla. Puedes comparar las salidas de los pasos ETL compatibles posteriores a la publicación en la versión actual del flujo.",
      "Create a private copy without running it. Compare compatible ETL steps downstream of the publication in the current workflow version.")}</p>}
    <button type="button" className="btn-secondary" onClick={() => {setInclude(false); impact.mutate();}}>
      {impact.isPending ? tr("Midiendo impacto…","Measuring impact…") : tr("Medir impacto en el flujo","Measure workflow impact")}
    </button>
    {impact.error && <p role="alert" className={alert}>{friendlyErrorMessage(impact.error,
      tr("No se pudo medir el impacto.","Could not measure impact."))}</p>}
    {report && <>
      <p role="status">{tr(`${report.supported} pasos verificados · ${report.skipped} omitidos`,
        `${report.supported} steps verified · ${report.skipped} skipped`)}</p>
      <ul className="max-h-56 space-y-1 overflow-y-auto break-words">
        {report.nodes.map((node,i) => <li key={i} className="border-t border-line py-1">
          <span className={heading}>{node.name}</span>
          {node.changed !== null && <span>
            {node.changed ? tr(" · Cambia"," · Changed") : tr(" · Sin cambios"," · Unchanged")}
            {" · "}{node.original_rows ?? "—"} → {node.selected_rows ?? "—"}{tr(" filas"," rows")}
          </span>}
          {node.reason && <p>{node.reason}</p>}
        </li>)}
      </ul>
      {!!report.supported && !linked && <label className="flex items-center gap-1.5">
        <input type="checkbox" checked={include} onChange={e => setInclude(e.target.checked)} />
        {tr("Incluir pasos ETL verificados","Include verified ETL steps")}
      </label>}
    </>}
    <div>
      {linked ? <>
        <p className="mb-2 break-words" role="status">
          {linked.created ? tr("Flujo creado","Workflow created") : tr("Se conserva el flujo existente","Existing workflow preserved")}
          {" · "}{linked.name}
        </p>
        <Link className="btn-primary" to={`/workflows/${linked.workflow_id}`} target="_blank" rel="noopener">
          {tr("Abrir flujo privado","Open private workflow")} <ExternalLink size={14} />
        </Link>
      </> : <button type="button" className="btn-primary" onClick={() => workflow.mutate()}>
        {workflow.isPending ? tr("Creando…","Creating…") : tr("Crear flujo privado","Create private workflow")}
      </button>}
      {workflow.error && <p role="alert" className={alert}>{friendlyErrorMessage(workflow.error,
        tr("No se pudo crear el flujo.","Could not create workflow."))}</p>}
    </div>
  </fieldset>;
}

export function SavedPlan({plan, items, edit, refresh, fetching}: {
  plan:Plan; items:Publication[]; edit? :() => void; refresh:() => void; fetching:boolean;
}) {
  const tr = useTr();
  const {config:c, report, selected} = plan;
  const row = report.scenarios.find(s => s.variant.id === selected);
  return <>
    <section className={card}>
      <h4 className={heading}>{plan.name} · v{plan.version} · {selected}</h4>
      <p className="break-words">{tr("Publicación fija","Fixed publication")} #{plan.source.execution_id} ·
        {plan.publication ? ` ${plan.publication.table} · ${plan.publication.producer} · ${plan.publication.cutoff}` : ` ${plan.source.node_key}`}</p>
      <p>{c.cutoff} · {c.value}{tr(` · ${c.periods} cortes · ${row?.rows} filas`,` · ${c.periods} cutoffs · ${row?.rows} rows`)}</p>
      <details className="space-y-1 break-words">
        <summary className="cursor-pointer">{tr("Criterios de la versión","Version criteria")}</summary>
        <p>{tr("Evento","Event")} · {c.date}{tr(" · Disponibilidad"," · Availability")} · {c.available ?? c.date}</p>
        {c.target && <p>{tr("Etiqueta","Target")} · {c.target}</p>}
        <p>{tr(`Mínimo ${c.min_rows} filas · Máximo ${c.max_null_pct}% nulos`,
          `Minimum ${c.min_rows} rows · Maximum ${c.max_null_pct}% nulls`)}
          {c.min_auc !== null && <span> · AUC ≥ {c.min_auc}</span>}
          {c.max_bytes !== null && <span> · ≤ {c.max_bytes} B</span>}
        </p>
        {plan.instruction && <p>«{plan.instruction}»</p>}
      </details>
      {edit ? <button type="button" className="btn-secondary" onClick={edit}>
        {tr("Preparar otra versión","Prepare another version")}
      </button> : <p>{tr("Este paso usa una versión fija. Edita los pasos ETL posteriores en el canvas.",
        "This step uses a pinned version. Edit the downstream ETL steps on the canvas.")}</p>}
    </section>
    {edit && <>
      <PrivateWorkflow plan={plan} />
      <RegressionCheck plan={plan} items={items} refresh={refresh} fetching={fetching} />
    </>}
    <Comparison report={report} selected={selected} />
    <StressReport tests={report.stress} selected={report.stress_variant} />
  </>;
}
