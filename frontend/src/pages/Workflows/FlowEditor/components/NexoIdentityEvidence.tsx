import {useTr} from "../../../../lib/i18n";
import {resolutionStates, signalLevels, type Comparison, type Plan, type Review} from "../../../../lib/nexo";
import {accent, alert, card, heading} from "./NexoInputs";
import {Messages, pct} from "./NexoReport";

const kinds = {
  name:["Nombre","Name"], email:["Correo electrónico","Email"], phone:["Teléfono","Phone"],
  document:["Documento","Document"], date:["Fecha","Date"], address:["Dirección","Address"],
  exact:["Coincidencia exacta","Exact match"],
} as const;
const states = {
  matched:["Vinculadas","Matched"], ambiguous:["Ambiguas","Ambiguous"], conflict:["Con conflicto","Conflicts"],
  insufficient:["Sin evidencia suficiente","Insufficient evidence"], unmatched:["Sin coincidencia","Unmatched"],
  overflow:["Exceso de candidatos","Too many candidates"],
} as const;
const rowStates = {...states,matched:["Vinculada","Matched"],ambiguous:["Ambigua","Ambiguous"]} as const;
const levels = {
  exact:["Exacta","Exact"], similar:["Similar","Similar"], different:["Diferente","Different"],
  missing:["Sin dato","Missing"], conflict:["Conflicto","Conflict"],
} as const;
export const kindLabel = (kind:Comparison["kind"],tr:(es:string,en:string)=>string) => tr(kinds[kind][0],kinds[kind][1]);
const estimate = (n:number|null) => n == null ? "—" : n < 1 && n > 0.9999 ? ">99.99%" : pct(n);

export function IdentityEvidence({data}: {data:Review|Plan}) {
  const tr = useTr();
  const {identity, resolution:summary,route} = data;
  if (!identity || !summary) return <p role="alert" className={alert}>
    {tr("No se pudo verificar la resolución. Revisa las fuentes.","Could not verify the resolution. Check sources.")}
  </p>;
  const state = (s:typeof resolutionStates[number]) => tr(states[s][0],states[s][1]);
  const level = (s:typeof signalLevels[number]) => tr(levels[s][0],levels[s][1]);
  const pair = (index:number) => {
    const field = identity.comparisons[index];
    return field && <span className="break-all">{kindLabel(field.kind,tr)} · <code>{field.left} ↔ {field.right}</code></span>;
  };
  return <section className={card}>
    <h4 className={heading}>{tr("Resolución de identidades","Identity resolution")}</h4>
    <p className="tabular-nums">
      <b className={accent}>{summary.matched} / {summary.rows} · {pct(summary.coverage)}</b>
      {tr(" de la base vinculada"," of base rows matched")}
      {" · "}{tr(`${summary.compared} pares evaluados`,`${summary.compared} pairs compared`)}
    </p>
    <dl className="grid grid-cols-2 gap-1">
      {resolutionStates.map(s => <div key={s} className="rounded border border-line px-2 py-1">
        <dt>{state(s)}</dt><dd className={heading}>{summary.counts[s] ?? 0}</dd>
      </div>)}
    </dl>
    <p className="font-medium text-amber-800 dark:text-amber-300">{tr(
      "La probabilidad es una estimación del modelo sin calibración local. No equivale a precisión medida. Valida los casos con datos etiquetados.",
      "Model probabilities are estimates without local calibration. Validate cases on labeled data before drawing conclusions about accuracy.")}</p>
    <p className="tabular-nums">{tr("Umbral","Threshold")} {pct(identity.threshold)}
      {" · "}{tr("Previa","Prior")} {pct(identity.prior)}{" · "}{tr("Margen","Margin")} {pct(identity.margin)}</p>
    {!route.safe && <p role="status" className={alert}>{tr("Sin vínculos aprobables. Revisa las señales y las fuentes.",
      "No eligible matches. Check the signals and sources.")}</p>}
    {!!route.semantic?.evidence?.length && <div className={route.semantic.blocked ? alert : ""}>
      <Messages items={route.semantic.evidence}/>
    </div>}
    <Messages items={[...new Set([...route.reasons,...data.advice])]}/>
    <details className="space-y-2">
      <summary className="cursor-pointer">{tr("Supuestos y pesos del modelo","Model assumptions and weights")}</summary>
      <Messages items={summary.notes}/>
      {[...new Set(identity.comparisons.map(c => c.kind))].map(kind => {
        const weights = summary.weights_log2?.[kind];
        if (!weights) return null;
        return <p key={kind} className="tabular-nums"><b>{kindLabel(kind,tr)}</b> · {signalLevels.flatMap(s => {
          const w = weights[s];
          return w == null ? [] : [level(s)+" "+(w > 0 ? "+" : "")+w+" bits"];
        }).join(" · ")}</p>;
      })}
    </details>
    <p className={heading}>{tr("Señales por campo","Evidence by field")}</p>
    {identity.comparisons.map((_,i) => {
      const field = summary.fields.find(f => f.index === i);
      return <div key={i} className="space-y-1 border-t border-line pt-1">
        {pair(i)}
        {field && <p className="tabular-nums">{signalLevels.map(s => level(s)+" "+(field[s] ?? 0)).join(" · ")}</p>}
      </div>;
    })}
    {!!summary.examples.length && <details className="space-y-2">
      <summary className="cursor-pointer">{tr("Evidencia por fila","Row evidence")} · {tr(
        `${summary.examples.length} de ${summary.rows}`,`${summary.examples.length} of ${summary.rows}`)}</summary>
      {summary.examples.length < summary.rows && <p>{tr(
        "La muestra incluye hasta 20 filas de distintos estados. Los totales corresponden a toda la base.",
        "The sample includes up to 20 rows across different outcomes. Totals cover the full base.")}</p>}
      <p>{tr("El peso en bits indica cuánto aporta cada señal a favor (+) o en contra (−) del candidato.",
        "Weights in bits show how much each signal supports (+) or opposes (−) the candidate.")}</p>
      <div className="max-h-72 space-y-2 overflow-auto">
        {summary.examples.map((row,i) => <article key={i} className="space-y-1 rounded border border-line bg-bg-base p-2">
          <p className={heading}>{tr("Fila","Row")} {row.row} · {tr(rowStates[row.state][0],rowStates[row.state][1])}</p>
          <p>{tr("Primer candidato","Best candidate")} {estimate(row.probability)}
            {" · "}{tr("Segundo","Second")} {estimate(row.runner_up)}</p>
          {row.separation != null && <p>{tr("Brecha de apoyo antes de normalizar","Support gap before normalization")} · {pct(row.separation)}</p>}
          <p>{row.reason}</p>
          {row.signals.map(signal => <div className="flex flex-wrap justify-between gap-1" key={signal.index}>
            {pair(signal.index)}<span className="tabular-nums">{level(signal.level)} · {signal.weight > 0 && "+"}{Number(signal.weight.toFixed(3))} bits</span>
          </div>)}
        </article>)}
      </div>
    </details>}
    <p>{tr("Solo las filas vinculadas reciben nexo_probabilidad y los valores de la segunda fuente. Las demás conservan su estado y esos campos quedan nulos.",
      "Only linked rows receive nexo_probabilidad and values from the second source. Other rows retain their status with those fields set to null.")}</p>
    <p className="break-all">{tr("Columnas de la segunda fuente","Columns from the second source")} · {identity.output_columns.join(" · ")}</p>
    <details>
      <summary className="cursor-pointer">{tr("Columnas de salida","Output columns")} · {data.columns.length}</summary>
      <p className="max-h-40 overflow-y-auto break-all py-1 font-mono">{data.columns.join(" · ")}</p>
    </details>
  </section>;
}
