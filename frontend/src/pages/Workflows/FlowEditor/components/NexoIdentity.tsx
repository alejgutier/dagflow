import {useEffect, useRef, useState} from "react";
import {useMutation} from "@tanstack/react-query";
import {Plus, X} from "lucide-react";

import {friendlyErrorMessage} from "../../../../lib/errors";
import {useTr} from "../../../../lib/i18n";
import {comparisonKinds, nexo, nexoKey, sourceKey, type Comparison, type Identity, type Plan,
  type RequestScope, type Source, type Tables} from "../../../../lib/nexo";
import {blankIdentity, identityError, identityTables, suggestComparisons} from "../../../../lib/nexoIdentity";
import {accent, alert, card, heading, SourceFields} from "./NexoInputs";
import {IdentityEvidence, kindLabel} from "./NexoIdentityEvidence";

type Change = (patch:Partial<Identity>)=>void;

export function IdentityFields({identity,columns,change,dates}: {identity:Identity; columns:string[][]; dates:Tables["dates"]; change:Change}) {
  const tr = useTr();
  const {comparisons, output_columns:outputs} = identity;
  const [search,setSearch] = useState("");
  const signals = columns.map((names,i) => names.filter(k => k !== dates[i]));
  const suggestions = suggestComparisons(signals[0],signals[1]);
  const patch = (i:number, next:Partial<Comparison>) =>
    change({comparisons:comparisons.map((pair,j) => i === j ? {...pair,...next} : pair)});
  const visible = columns[1].filter(k => k.toLowerCase().includes(search.toLowerCase().trim()));
  return <>
    <section className={card}>
      <h4 className={heading}>{tr("Señales de identidad","Identity signals")}</h4>
      <p>{tr("Compara de dos a seis señales. Escoge al menos dos tipos y evita contar la misma información dos veces.",
        "Compare two to six signals. Choose at least two types and avoid counting the same information twice.")}</p>
      {suggestions.length >= 2 && comparisons.every(c => !c.left && !c.right) &&
        <button type="button" className="btn-secondary" onClick={() => change({comparisons:suggestions})}>
          {tr("Proponer campos por nombre","Suggest fields by name")}
        </button>}
      {comparisons.map((pair,i) => <div key={i} className="space-y-1 border-t border-line pt-2">
        <div className="flex items-center gap-2">
          <b className={accent}>{i+1}</b>
          <select className="input min-w-0 flex-1" aria-label={tr(`Tipo de comparación ${i+1}`,`Comparison type ${i+1}`)}
            value={pair.kind} onChange={e => patch(i,{kind:e.target.value as Comparison["kind"]})}>
            {comparisonKinds.map(kind => <option key={kind} value={kind}>{kindLabel(kind,tr)}</option>)}
          </select>
          {comparisons.length > 2 && <button type="button" className="rounded p-1 hover:bg-bg-hover"
            aria-label={tr(`Quitar comparación ${i+1}`,`Remove comparison ${i+1}`)}
            onClick={() => change({comparisons:comparisons.filter((_,j) => j !== i)})}><X size={14}/></button>}
        </div>
        <div className="grid min-w-0 grid-cols-2 gap-2">
          {(["left","right"] as const).map((side,index) => <label key={side}>
            <span>{index ? tr("Segunda fuente","Second source") : tr("Base","Base")}</span>
            <select className="input w-full" aria-label={index ? tr(`Campo derecho ${i+1}`,`Right field ${i+1}`) :
              tr(`Campo base ${i+1}`,`Base field ${i+1}`)} value={pair[side]} onChange={e => patch(i,{[side]:e.target.value})}>
              <option value="">{tr("Elige campo","Choose field")}</option>
              {pair[side] && !columns[index].includes(pair[side]) && <option disabled value={pair[side]}>
                {pair[side]} · {tr("Ausente","Missing")}
              </option>}
              {columns[index].map(k => <option key={k} disabled={k === dates[index]} value={k}>{k}</option>)}
            </select>
          </label>)}
        </div>
      </div>)}
      {comparisons.length < 6 && <button type="button" className="btn-secondary"
        onClick={() => change({comparisons:[...comparisons,{kind:"exact",left:"",right:""}]})}>
        <Plus size={14}/>{tr("Agregar comparación","Add comparison")}
      </button>}
    </section>
    <section className={card}>
      <h4 className={heading}>{tr("Columnas a incorporar","Columns to add")} · {outputs.length}/32</h4>
      <p>{tr("La salida conserva la base completa. Incluye solo columnas autorizadas de la segunda fuente. Los campos de comparación también requieren selección explícita.",
        "Output retains the full base. Include only authorized columns from the second source. Comparison fields also need explicit selection.")}</p>
      {columns[1].length > 12 && <input className="input w-full" type="search" value={search}
        aria-label={tr("Buscar columna de salida","Find an output column")} placeholder={tr("Buscar columna","Find column")}
        onChange={e => setSearch(e.target.value)}/>}
      <div className="max-h-44 space-y-1 overflow-auto overscroll-contain">
        {visible.map(k => <label className="flex items-center gap-2 break-all" key={k}>
          <input type="checkbox" aria-label={tr(`Incluir ${k}`,`Include ${k}`)} checked={outputs.includes(k)}
            disabled={outputs.length >= 32 && !outputs.includes(k)}
            onChange={e => change({output_columns:e.target.checked ? [...outputs,k] : outputs.filter(c => c !== k)})}/>
          {k}
        </label>)}
      </div>
      {!visible.length && <p>{tr("No hay columnas con ese nombre.","No columns match this name.")}</p>}
      {!!outputs.length && <p className="break-all">{outputs.join(" · ")}{" "}
        <button className="underline" type="button" onClick={() => change({output_columns:[]})}>
          {tr("Limpiar selección","Clear selection")}
        </button>
      </p>}
    </section>
  </>;
}

function Parameters({identity,change}:{identity:Identity;change:Change}) {
  const tr = useTr();
  const control = (field:"threshold"|"prior"|"margin",label:string,min:number,max:number) =>
    <label className="flex flex-wrap items-center justify-between gap-1">
      <span>{label} · {min}–{max}</span>
      <input type="number" min={min} max={max} step="any" className="input w-24" aria-label={label}
        value={Number.isFinite(identity[field]) ? identity[field] : ""}
        onChange={e => change({[field]:e.target.valueAsNumber})}/>
    </label>;
  return <section className={card}>
    {control("threshold",tr("Umbral de probabilidad","Probability threshold"),0.95,0.9999)}
    <p>{tr("Un umbral mayor exige más evidencia y puede dejar más filas sin vincular.",
      "Higher thresholds require more evidence and may leave more rows unmatched.")}</p>
    <details className="space-y-2">
      <summary className="cursor-pointer">{tr("Parámetros avanzados","Advanced parameters")}</summary>
      {control("prior",tr("Probabilidad previa","Prior probability"),0.05,0.95)}
      <p>{tr("Probabilidad supuesta antes de comparar las señales. Si la sobreestimas, aumentan los falsos positivos.",
        "Assumed probability before comparing signals. Overestimating it increases false positives.")}</p>
      {control("margin",tr("Margen mínimo","Minimum margin"),0.05,0.5)}
      <p>{tr("Brecha mínima de apoyo entre los dos mejores candidatos antes de normalizar sus probabilidades frente a las demás alternativas.",
        "Minimum gap in support between the top two candidates before normalizing their probabilities across all alternatives.")}</p>
    </details>
  </section>;
}

type Props = {
  scope:RequestScope; seed:Tables; items:Source[]; fetching:boolean; initial?:Identity|null; name?:string; intent:string;
  refresh:()=>void; pin:(plan:Plan)=>void; exit:()=>void; cancel?:()=>void;
};

export function IdentityEditor({scope,seed,items,fetching,initial,name:initialName,intent:goal,refresh,pin,exit,cancel}:Props) {
  const tr = useTr();
  const [draft,setDraft] = useState(() => identityTables(seed));
  const [identity,setIdentity] = useState(() => initial ?? blankIdentity());
  const [intent,setIntent] = useState(goal);
  const [name,setName] = useState(initialName ?? "");
  const demo = useMutation({gcTime:0,mutationFn:nexo.identityExample});
  const review = useMutation({gcTime:0,mutationFn:nexo.identityReview});
  const save = useMutation({gcTime:0,mutationKey:[...nexoKey,"write"],mutationFn:nexo.identityPin});
  const pane = useRef<HTMLDivElement>(null);
  const source = draft.sources.map(r => items.find(s => sourceKey(s)===sourceKey(r)));
  const issue = identityError(draft,items,identity,tr);
  const busy = review.isPending || save.isPending || fetching;
  const request = {...scope,sources:draft.sources,dates:draft.dates,identity,intent};
  const approved = review.data;
  useEffect(() => {
    if (approved) pane.current?.scrollIntoView({block:"start"});
  },[approved]);

  function resetReview() {review.reset(); save.reset();}
  function update(patch:Partial<Identity>) {resetReview(); setIdentity({...identity,...patch});}
  function change(next:Tables) {
    resetReview();
    if (next.sources.some((s,i) => sourceKey(s) !== sourceKey(draft.sources[i]))) {
      // A new publication or a swap is a new disclosure decision.
      const {comparisons,output_columns} = blankIdentity();
      setIdentity({...identity,comparisons,output_columns});
    }
    setDraft(next);
  }
  return <fieldset disabled={busy} className="min-w-0 space-y-3">
    <div className="flex flex-wrap gap-2">
      <button type="button" className="btn-secondary" onClick={exit}>
        {tr("Volver a relaciones por llaves","Back to key relationships")}
      </button>
      {cancel && <button type="button" className="btn-secondary" onClick={cancel}>
        {tr("Volver a la versión fijada","Back to pinned version")}
      </button>}
    </div>
    <h4 className={heading}>{tr("Resolver identidades","Resolve identities")}</h4>
    <p>{tr("Compara dos fuentes sin una llave común. El informe muestra evidencia por fila sin exponer los valores originales. Evita escribir datos personales en el objetivo.",
      "Compare two sources without a shared key. Review shows evidence by row without exposing original values. Keep personal data out of the goal.")}</p>
    <button type="button" className={accent+" underline"} aria-expanded={!demo.isIdle}
      onClick={() => demo.isIdle ? demo.mutate() : demo.reset()}>
      {demo.isIdle ? tr("Probar ejemplo de identidades","Try identity example") : tr("Cerrar ejemplo de identidades","Close identity example")}
    </button>
    {!demo.isIdle ? <>
      {demo.isPending && <p role="status">{tr("Cargando ejemplo…","Loading example…")}</p>}
      {demo.error && <p role="alert" className={alert}>{friendlyErrorMessage(demo.error,tr("No se pudo cargar el ejemplo.","Could not load example."))}</p>}
      {demo.data && <>
        <p>{tr("Ejemplo sintético de solo lectura","Read-only synthetic example")} · {demo.data.sources.map(s => s.node).join(" ↔ ")}</p>
        <IdentityEvidence data={demo.data.review}/>
      </>}
    </> : <>
      <label className="block">
        <span className="label">{tr("Objetivo de la relación","Relationship goal")}</span>
        <textarea className="input w-full resize-y" rows={2} maxLength={500} value={intent}
          onChange={e => {resetReview(); setIntent(e.target.value);}}/>
      </label>
      <SourceFields identity tables={draft} items={items} change={change} refresh={() => {resetReview(); refresh();}} fetching={fetching}/>
      {source.every(Boolean) && source[0] !== source[1] && <>
        <IdentityFields key={JSON.stringify(draft.sources)} identity={identity} change={update} dates={draft.dates}
          columns={source.map(s => Object.keys(s!.schema))}/>
        <Parameters identity={identity} change={update}/>
      </>}
      {issue && !fetching && <p role="status">{issue}</p>}
      <button type="button" className="btn-primary" disabled={!!issue}
        onClick={() => {save.reset(); review.mutate(request);}}>
        {review.isPending ? tr("Evaluando…","Evaluating…") : tr("Revisar identidades","Review identities")}
      </button>
      {review.error && <p role="alert" className={alert}>{friendlyErrorMessage(review.error,
        tr("No se pudieron revisar las señales.","Could not review signals."))}</p>}
      {approved && !issue && <div className="space-y-2" ref={pane}>
        <IdentityEvidence data={approved}/>
        <section className={card}>
          <label className="block">
            <span className="label">{tr("Nombre de la integración","Integration name")}</span>
            <input className="input w-full" value={name} maxLength={160} onChange={e => {save.reset();setName(e.target.value);}}/>
          </label>
          <p>{tr("Al fijar apruebas las señales, los parámetros y las columnas indicadas. Las publicaciones originales deben seguir disponibles al ejecutar.",
            "Pinning approves these signals, parameters and columns. The original publications must remain available at run time.")}</p>
          <button type="button" className="btn-primary"
            disabled={!name.trim() || !approved.route.safe || approved.route.semantic?.blocked || !approved.identity || !approved.resolution?.matched}
            onClick={() => save.mutate({...request, name,review_fingerprint:approved.fingerprint},{onSuccess:pin})}>
            {save.isPending ? tr("Verificando…","Verifying…") : tr("Fijar versión","Pin version")}
          </button>
          {save.error && <p role="alert" className={alert}>{friendlyErrorMessage(save.error,
            tr("Repite la revisión antes de fijar la versión.","Review again before pinning this version."))}</p>}
        </section>
      </div>}
    </>}
  </fieldset>;
}
