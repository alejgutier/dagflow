import { useState } from "react";
import { ArrowRight, CheckCircle2, Clock, FileCode2, TriangleAlert } from "lucide-react";

import { useTr } from "../../../../lib/i18n";
import type { Edge, Plan, Repair, Repairs, Report, Review, Route, Source } from "../../../../lib/nexo";
import { accent, alert, card, heading } from "./NexoInputs";

export const pct = (n: number) => Number((n*100).toFixed(2))+"%";
const label = (i: number) => "t"+(i+1);

export function Messages({items}: {items: string[]}) {
  return items.length ? <ul className="list-disc space-y-1 pl-4">
    {items.map((text,i) => <li className="break-words" key={i}>{text}</li>)}
  </ul> : null;
}

export function Path({route}: {route: Route}) {
  return <span className="inline-flex flex-wrap items-center gap-1.5">
    <span className="rounded bg-sky-500/10 px-1.5 font-mono text-sky-700 dark:text-sky-300">t1</span>
    {route.steps.map((step,i) => <span key={i} className="inline-flex items-center gap-1.5">
      <ArrowRight size={13} aria-hidden />
      <span className="inline-flex items-center gap-1 rounded bg-sky-500/10 px-1.5 font-mono text-sky-700 dark:text-sky-300">
        {step.temporal && <Clock size={12} aria-hidden/>}{label(step.right)}
      </span>
    </span>)}
  </span>;
}

function Pair({edge, detailed=false}: {edge: Edge; detailed?: boolean}) {
  const tr = useTr();
  const columns = (idx:number, names:string[]) => names.map(k => label(idx)+"."+k).join(" + ");
  return <div className="space-y-1 break-words border-t border-line py-1.5">
    <div className="flex flex-wrap items-baseline gap-x-2">
      <code className="min-w-0 break-all">{columns(edge.left, edge.left_on)} → {columns(edge.right, edge.right_on)}</code>
      <span className={heading}>{edge.cardinality}</span>
      {edge.temporal && <span className={accent}>{tr("Por fecha","By date")}</span>}
    </div>
    {detailed && <>
      <p>{edge.potential ? tr("Cobertura potencial","Potential coverage") : tr("Cobertura","Coverage")} {pct(edge.coverage)}
        {" · "}{tr(`${edge.matched} coincidencias`,`${edge.matched} matched`)}
        {edge.expanded > 0 && <span className={alert}>{tr(` · +${edge.expanded} filas`,` · +${edge.expanded} rows`)}</span>}
      </p>
      <p>{tr("Nulos (izq. / der.)","Nulls (left / right)")} {edge.left_nulls} / {edge.right_nulls}
        {" · "}{tr("Duplicados","Duplicates")} {edge.left_duplicates} / {edge.right_duplicates}</p>
      {edge.reason && <p className={alert}>{edge.reason}</p>}
    </>}
  </div>;
}

export function Meaning({route}: {route: Route}) {
  const tr = useTr();
  const info = route.semantic;
  if (!info) return null;
  const aligned = info.status === "aligned";
  return <div className="space-y-1 rounded border border-line p-2">
    <p className={info.blocked ? alert : aligned ? accent : "text-amber-800 dark:text-amber-300"}>
      {aligned ? tr("Significado compatible","Compatible meaning") : info.status === "conflict" ?
        tr("Conflicto semántico","Semantic conflict") : tr("Significado incierto","Uncertain meaning")}
      {" · "}{tr("Afinidad","Alignment")} {pct(info.score)}
    </p>
    {info.blocked ? <p>{tr("Elige llaves que representen la misma entidad antes de continuar.",
      "Choose keys that represent the same entity before continuing.")}</p> : !aligned &&
      <p>{tr("Una coincidencia de valores no prueba el significado. Verifica las definiciones de las llaves.",
        "Matching values do not prove meaning. Verify the key definitions.")}</p>}
    <Messages items={info.evidence}/>
  </div>;
}

function Correction({option}: {option:Repair}) {
  const tr = useTr();
  return <div className="space-y-1.5 break-words">
    <p className={heading}>{label(option.table)} · {option.title}</p>
    <p>{option.description}</p>
    <p className="tabular-nums">{tr("Filas de la fuente","Source rows")} {option.before_rows} → {option.after_rows}
      {" · "}{tr("Cobertura","Coverage")} <b>{pct(option.coverage)}</b>
      {" · "}{tr(`${option.matched} coincidencias`,`${option.matched} matched`)}</p>
    {option.result_column && <p>{tr("Nueva columna","New column")} · <code>{option.result_column}</code></p>}
    {option.lost_columns.length > 0 && <p className={alert}>{tr("Columnas excluidas","Excluded columns")} ·
      {" "}<code className="break-all">{option.lost_columns.join(", ")}</code></p>}
    <div className="text-amber-800 dark:text-amber-300"><Messages items={option.warnings}/></div>
    {!!option.columns.length && <details>
      <summary className="cursor-pointer">{tr("Ver columnas","View columns")} · {option.columns.length}</summary>
      <code className="break-all">{option.columns.join(" · ")}</code>
    </details>}
  </div>;
}

export function RepairComparison({result, route, select, selected}: {
  result:Repairs; route:Route; select:(id:string)=>void; selected?:string;
}) {
  const tr = useTr();
  return <section className={card}>
    <h4 className={heading}>{tr("Correcciones posibles","Possible corrections")} · <Path route={route}/></h4>
    <Messages items={result.notes}/>
    {result.options.length ? <p>{tr("Revisa cómo cambia cada fuente. Solo se guarda la corrección que fijes en una versión.",
      "Inspect how each source changes. A correction is saved only when you pin a version.")}</p> :
      <p role="status">{tr("Sin correcciones seguras para esta ruta.","No safe corrections for this path.")}</p>}
    {result.options.map((option,i) => <article key={option.id} className="space-y-2 rounded border border-line bg-bg-base p-2">
      <Correction option={option}/>
      <button type="button" className="btn-secondary" aria-pressed={option.id===selected} onClick={() => select(option.id)}>
        {tr(`Revisar corrección ${i+1}`,`Review correction ${i+1}`)}
      </button>
    </article>)}
  </section>;
}

type Actions = {review: (id:string) => void; reject:(route:Route) => void; repair?:(id:string)=>void; selected?:string; corrected?:string};
export function RelationshipReport({report, sources, actions}: {
  report: Report; sources:Source[]; actions?:Actions;
}) {
  const tr = useTr();
  const [filter, setFilter] = useState("");
  const routes = report.routes.filter(r => !filter || r.target === Number(filter));
  const viable = report.routes.filter(r => r.safe && !r.semantic?.blocked && r.memory !== "rejected");
  return <section className={card}>
    <header className="flex flex-wrap items-center justify-between gap-1">
      <h4 className={heading}>{tr("Mapa de relaciones","Relationship map")}</h4>
      <span role="status">{tr(`${viable.length} de ${report.routes.length} rutas viables`,`${viable.length} of ${report.routes.length} eligible paths`)}</span>
    </header>
    <p>{tr("Cada ruta parte de t1. Las tablas fuera de esa ruta no se incorporan al resultado.",
      "Each path starts at t1. Only tables along the path contribute to the output.")}</p>
    <details>
      <summary className="cursor-pointer">{tr("Cómo interpretar la evidencia","How to read the evidence")}</summary>
      <p className="my-1.5">{tr("La puntuación ordena las propuestas. Verifica que las llaves identifiquen la misma entidad.",
        "Scores rank suggestions. Check that the keys identify the same entity.")}</p>
      <Messages items={report.notes} />
    </details>
    <div className="grid min-w-0 grid-cols-2 gap-1">
      {sources.map((s,i) => <p key={i} className="truncate text-xs" title={s.node}>
        <span className={"font-mono "+accent}>{label(i)}</span> · {s.node}
      </p>)}
    </div>
    {sources.length > 2 && <label className="block">
      <span className="label">{tr("Destino de la ruta","Path destination")}</span>
      <select className="input w-full" value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="">{tr("Todos los destinos","All destinations")}</option>
        {sources.slice(1).map((source,i) => <option key={i+1} value={i+1}>{label(i+1)} · {source.node}</option>)}
      </select>
    </label>}
    {!routes.length && <p role="status">{tr("No se encontraron rutas. Prueba otras llaves o añade una tabla intermedia.",
      "No paths found. Try other keys or add an intermediate table.")}</p>}
    <div className="max-h-[28rem] space-y-2 overflow-y-auto overscroll-contain pr-1">
      {routes.map(route => {
        const active = actions?.selected === route.id;
        const safe = route.safe && !route.semantic?.blocked;
        return <article key={route.id} className={"space-y-1 rounded-lg border p-2 " +
          (active ? "border-sky-600 bg-sky-500/5" : "border-line bg-bg-base")}>
          <div className="flex flex-wrap items-center justify-between gap-1">
            <Path route={route} />
            <span className="font-mono text-[11px] text-ink-muted">{route.id.slice(0,8)}</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {safe ? <span className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-300">
              <CheckCircle2 size={13}/>{tr("Sin expansión","No expansion")}
            </span> : <span className={"inline-flex items-center gap-1 "+alert}>
              <TriangleAlert size={13} />{tr("Bloqueada","Blocked")}
            </span>}
            {route.memory && <span className={heading}>
              {route.memory === "confirmed" ? tr("Confirmada","Confirmed") : tr("Descartada","Rejected")}
            </span>}
            <span>{tr("Puntuación de ruta","Path score")} {Number(route.score.toFixed(3))}</span>
          </div>
          <div className="flex items-center justify-between gap-1 tabular-nums">
            <span>{tr("Cobertura","Coverage")} <b>{pct(route.coverage)}</b></span>
            <span>{route.matched} / {sources[0]?.rows} {tr("filas","rows")}</span>
          </div>
          <div className="h-1 overflow-hidden rounded-full bg-bg-hover" aria-hidden>
            <div className={`h-full ${safe ? "bg-sky-600" : "bg-amber-500"}`} style={{width:pct(route.coverage)}} />
          </div>
          {route.steps.map((edge,i) => <Pair key={i} edge={edge}/>)}
          <Meaning route={route}/>
          <div className={alert}><Messages items={route.reasons} /></div>
          {route.advice?.length > 0 && <details>
            <summary className="cursor-pointer">{tr("Recomendaciones","Guidance")}</summary>
            <Messages items={route.advice}/>
          </details>}
          {actions && <div className="flex flex-wrap gap-2">
            {!safe && !route.semantic?.blocked && route.memory !== "rejected" && actions.repair &&
              <button type="button" className="btn-secondary" onClick={() => actions.repair?.(route.id)}>
                {tr("Comparar correcciones","Compare corrections")}
              </button>}
            {safe ? <button type="button" className="btn-secondary" aria-pressed={active}
              aria-label={tr(`Revisar ruta ${route.id}`,`Review path ${route.id}`)}
              onClick={() => actions.review(route.id)}>
              {tr("Revisar ruta","Review path")}
            </button> : actions.corrected !== route.id && <button type="button" className="underline"
              aria-label={tr(`Decidir sobre ruta ${route.id}`,`Decide on path ${route.id}`)}
              onClick={() => actions.reject(route)}>
              {route.memory === "rejected" ? tr("Olvidar decisión","Forget decision") : tr("Descartar relación","Reject relationship")}
            </button>}
          </div>}
        </article>;
      })}
    </div>
    {!!report.edges.length && <details className="space-y-1">
      <summary className="cursor-pointer">{tr("Evidencia por par de tablas","Evidence by table pair")} · {report.edges.length}</summary>
      <p>{tr("Comprueba las llaves y las repeticiones de cada paso en ambas direcciones.",
        "Inspect keys and duplicates for each step in both directions.")}</p>
      <div className="max-h-64 overflow-y-auto overscroll-contain">
        {report.edges.map((edge,i) => <Pair key={i} edge={edge} detailed />)}
      </div>
    </details>}
  </section>;
}

export function Evidence({data}: {data: Review | Plan}) {
  const tr = useTr();
  const [copied, setCopied] = useState(false);
  const shown = new Set(data.repair ? [data.repair.description, ...data.repair.warnings] : []);
  return <section className={card}>
    <div className="flex flex-wrap items-center justify-between gap-1">
      <h4 className={heading}>{tr("Resultado de la integración","Integration output")}</h4>
      <Path route={data.route} />
    </div>
    <p className="tabular-nums">{tr(`${data.rows} filas · ${data.columns.length} columnas · ${data.rows - data.route.matched} sin correspondencia`,
      `${data.rows} rows · ${data.columns.length} columns · ${data.rows - data.route.matched} unmatched`)}</p>
    <Meaning route={data.route}/>
    {data.repair && <section className="space-y-1.5 rounded border border-amber-500/40 p-2">
      <h5 className={heading}>{tr("Corrección de la ruta","Path correction")}</h5>
      <Correction option={data.repair}/>
    </section>}
    {data.route.steps.map((edge,i) => <Pair key={i} edge={edge} detailed />)}
    <Messages items={data.advice.filter(text => !shown.has(text))}/>
    <details>
      <summary className="cursor-pointer">{tr("Columnas de salida","Output columns")}</summary>
      <p className="max-h-40 overflow-y-auto break-all py-1 font-mono">{data.columns.join(" · ")}</p>
    </details>
    {data.sql ? <details className="space-y-2">
      <summary className="cursor-pointer">{tr("Plantilla SQL para Impala","Impala SQL template")}</summary>
      <p>{tr("Sustituye t1, t2 y los demás alias por tus tablas autorizadas. Revisa la consulta antes de ejecutarla.",
        "Replace t1, t2 and other aliases with authorized tables. Review the query before running it.")}</p>
      <pre className="max-h-56 overflow-auto rounded border border-line bg-bg-base p-2">{data.sql}</pre>
      <button type="button" className="btn-secondary" onClick={async () => {
        try {await navigator.clipboard.writeText(data.sql ?? ""); setCopied(true);} catch {setCopied(false);}
      }}><FileCode2 size={14}/>{copied ? tr("SQL copiado","SQL copied") : tr("Copiar SQL","Copy SQL")}</button>
    </details> : null}
  </section>;
}
