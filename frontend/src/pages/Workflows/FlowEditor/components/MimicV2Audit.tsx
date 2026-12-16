import { useId, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ChevronDown, Download, Plus } from "lucide-react";

import { friendlyErrorMessage } from "../../../../lib/errors";
import { useTr } from "../../../../lib/i18n";
import type { MimicSource } from "../../../../lib/mimic";
import { auditMetricsJson, scaleMetricsJson, emptyRef, keyOf, mimicV2, newPair, readyPairs, type AuditReport, type Pair } from "../../../../lib/mimicV2";
import { Files, Inputs, Picker } from "./MimicV2Sources";

type AuditProps = {
  planId: number; width: number; sources: MimicSource[]; loading: boolean; refresh: () => Promise<unknown>;
};

function downloadMetrics(metrics: string) {
  const url = URL.createObjectURL(new Blob([metrics], {type: "application/json"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = "mimic-metrics.json";
  document.body.appendChild(link);
  try { link.click(); }
  finally { link.remove(); URL.revokeObjectURL(url); }
}

function Metrics({ report }: { report: AuditReport }) {
  const tr = useTr();
  return <div className="min-w-0 space-y-2 border-t border-line pt-2">
    <p role="status" className="font-semibold text-ink-primary">{tr(
      `${report.exact} de ${report.cases} casos exactos · ${report.ms} ms`,
      `${report.exact} of ${report.cases} exact cases · ${report.ms} ms`)}</p>
    <p>{tr(`${report.wrong} con diferencias · ${report.errors} con error`,
      `${report.wrong} mismatched · ${report.errors} failed`)}</p>
    <div className="overflow-x-auto">
      <table className="w-full text-right text-xs tabular-nums">
        <thead><tr>
          <th scope="col" className="text-left">{tr("Caso", "Case")}</th>
          <th scope="col" className="text-left">{tr("Resultado", "Result")}</th>
          <th scope="col">{tr("Coinciden", "Matched")}</th>
          <th scope="col">{tr("Faltan", "Missing")}</th>
          <th scope="col">{tr("Sobran", "Extra")}</th>
          <th scope="col">ms</th>
        </tr></thead>
        <tbody>{report.results.map(item => <tr key={item.index} className="border-t border-line">
          <th scope="row" className="py-1 text-left">{item.index}</th>
          <td className={"text-left font-medium " + (item.error ? "text-rose-700 dark:text-rose-300" :
            item.exact ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300")}>
            {item.error ? tr("Error", "Error") : item.exact ? tr("Exacto", "Exact") : tr("Diferencias", "Mismatch")}
          </td>
          <td>{item.error ? "—" : item.matched}</td><td>{item.error ? "—" : item.missing}</td>
          <td>{item.error ? "—" : item.extra}</td><td>{item.ms}</td>
        </tr>)}</tbody>
      </table>
    </div>
    {report.errors > 0 && <p>{tr("En los casos con error, revisa los tipos de columnas, el orden de las entradas y los límites de cada tabla.",
      "For failed cases, check column types, input order and table limits.")}</p>}
    <button type="button" className="btn-secondary" onClick={() => downloadMetrics(auditMetricsJson(report))}>
      <Download size={14} />{tr("Descargar métricas JSON", "Download JSON metrics")}</button>
    <p>{tr("Se exportan solo cifras. En cada caso, los campos exact y error usan 1 para sí y 0 para no.",
      "Only numbers are exported. For each case, the exact and error fields use 1 for yes and 0 for no.")}</p>
  </div>;
}

function Cases({ planId, width, sources, loading, refresh }: AuditProps) {
  const tr = useTr();
  const [cases, setCases] = useState<Pair[]>(() => [newPair(width)]);
  const audit = useMutation({gcTime: 0, mutationFn: (items: Pair[]) => mimicV2.audit(planId, items)});
  const ready = readyPairs(cases, new Set(sources.map(keyOf)));
  function edit(next: Pair[]) {
    audit.reset();
    setCases(next);
  }
  function change(index: number, patch: Partial<Pair>) {
    edit(cases.map((pair, i) => index === i ? {...pair, ...patch} : pair));
  }
  return <fieldset disabled={audit.isPending} className="min-w-0 space-y-3 pt-2">
    <p>{tr("La versión fijada se aplica sin volver a aprender. Reserva de uno a cuatro casos distintos de los usados para aprender y validar. Puedes probar la entrada de aplicación con un resultado independiente.",
      "Run this pinned recipe without retraining it. Set aside one to four cases distinct from training and validation. You can test the application input with an independent result.")}</p>
    <p>{tr("Conserva el orden de las fuentes. En cruces usa registros principales nuevos. Cada tabla admite hasta 50.000 filas y un millón de celdas.",
      "Keep sources in the same order. For joins, use fresh primary records. Each table supports up to 50,000 rows and one million cells.")}</p>
    <Files sources={sources} loading={loading} refresh={() => {audit.reset(); return refresh();}} deleted={audit.reset} />
    {cases.map((item, i) => <div className="space-y-2 border-t border-line pt-2" key={i}>
      <Inputs title={tr(`Caso ${i + 1}`, `Case ${i + 1}`)} sources={sources} inputs={item.inputs}
        change={inputs => change(i, {inputs})}
        output={{value: item.expected, change: expected => change(i, {expected})}} />
      {cases.length > 1 && <button type="button" className="underline" onClick={() => edit(cases.filter((_, j) => j !== i))}>
        {tr(`Quitar caso ${i + 1}`, `Remove case ${i + 1}`)}
      </button>}
    </div>)}
    {!ready && cases.every(c => c.inputs.every(keyOf) && keyOf(c.expected)) && <p role="alert">
      {tr("Comprueba que las fuentes estén disponibles. Evita entradas repetidas dentro de cada caso y reserva un resultado distinto por caso.",
        "Check that sources are available. Use distinct inputs within each case and a separate expected result for each case.")}</p>}
    <div className="flex flex-wrap gap-2">
      {cases.length < 4 && <button type="button" className="btn-secondary" onClick={() => edit([...cases, newPair(width)])}>
        <Plus size={14} />{tr("Agregar caso", "Add case")}</button>}
      <button type="button" className="btn-primary" disabled={loading || !ready} onClick={() => audit.mutate(cases)}>
        {audit.isPending ? tr("Evaluando casos…", "Evaluating cases…") : tr("Evaluar casos", "Evaluate cases")}</button>
    </div>
    {audit.error && <p role="alert" className="break-words text-rose-700 dark:text-rose-300">
      {friendlyErrorMessage(audit.error, tr("Revisa los casos de evaluación.", "Check the evaluation cases."))}</p>}
    {ready && audit.data && <Metrics report={audit.data} />}
  </fieldset>;
}

export function PrivateAudit(props: AuditProps) {
  const tr = useTr();
  const section = useId();
  const [open, setOpen] = useState(false);
  return <div className="min-w-0 rounded-md border border-line bg-bg-panel p-2.5">
    <button type="button" className="flex w-full items-center justify-between gap-2 font-semibold text-ink-primary"
      aria-expanded={open} aria-controls={section} onClick={() => setOpen(!open)}>
      {tr("Evaluar con mis datos", "Evaluate with my data")}
      <ChevronDown size={15} className={open ? "rotate-180" : ""} />
    </button>
    <div id={section} hidden={!open}>{open && <Cases key={props.planId} {...props} />}</div>
  </div>;
}

export function ScaleAudit({planId, sources}: Pick<AuditProps, "planId" | "sources">) {
  const tr = useTr();
  const [input, setInput] = useState(emptyRef);
  const [expected, setExpected] = useState(emptyRef);
  const list = useMutation({gcTime: 0, mutationFn: mimicV2.largeSources});
  const audit = useMutation({gcTime: 0, mutationFn: () => mimicV2.scale(planId, input, expected)});
  const report = audit.data;
  const ready = list.data?.some(s => keyOf(s) === keyOf(input)) &&
    sources.some(s => keyOf(s) === keyOf(expected)) && keyOf(input) !== keyOf(expected);
  const error = list.error || audit.error;
  return <details className="min-w-0 rounded-md border border-line bg-bg-panel p-2.5">
    <summary className="cursor-pointer font-semibold text-ink-primary">
      {tr("Evaluar por lotes", "Evaluate in batches")}
    </summary>
    <fieldset disabled={list.isPending || audit.isPending} className="mt-2 space-y-2">
      <p>{tr("Compara el resumen completo con una referencia independiente. Usa un Parquet de Dagflow de 5.001 a 100 millones de filas, hasta 32 columnas y 4 GiB. El resultado admite 50.000 grupos y un millón de celdas.",
        "Compare the full summary to an independent reference. Use a Dagflow Parquet with 5,001 to 100 million rows, up to 32 columns and 4 GiB. The result supports 50,000 groups and one million cells.")}</p>
      <button type="button" className="btn-secondary" onClick={() => {
        setInput(emptyRef()); audit.reset(); list.mutate();
      }}>{list.isPending ? tr("Buscando…", "Searching…") : tr("Buscar publicaciones", "Find publications")}</button>
      {list.data && (list.data.length ? <>
        <Picker label={tr("Publicación grande", "Large publication")} sources={list.data} value={input}
          change={ref => {setInput(ref); audit.reset();}} />
        <Picker label={tr("Resumen independiente", "Independent summary")} sources={sources} value={expected}
          change={ref => {setExpected(ref); audit.reset();}} />
        <button type="button" className="btn-primary" disabled={!ready} onClick={() => audit.mutate()}>
          {audit.isPending ? tr("Procesando lotes…", "Processing batches…") : tr("Comparar resumen", "Compare summary")}
        </button>
      </> : <p>{tr("No hay publicaciones completas con ese tamaño.", "No full publications of that size.")}</p>)}
      {error && <p role="alert">{friendlyErrorMessage(error, tr("Revisa las fuentes.", "Check sources."))}</p>}
      {ready && report && <div className="space-y-1 tabular-nums">
        <strong role="status">{report.exact ? tr("Resumen exacto", "Exact summary") :
          tr("Hay diferencias", "Differences found")}</strong>
        <p>{tr(`${report.input_rows} filas · ${report.batches} lotes · ${report.ms} ms`,
          `${report.input_rows} rows · ${report.batches} batches · ${report.ms} ms`)}</p>
        <p>{tr(`Coinciden ${report.matched} grupos · Faltan ${report.missing} · Sobran ${report.extra}`,
          `${report.matched} groups matched · ${report.missing} missing · ${report.extra} extra`)}</p>
        <button type="button" className="btn-secondary" onClick={() => downloadMetrics(scaleMetricsJson(report))}>
          <Download size={14} />{tr("Descargar métricas JSON", "Download JSON metrics")}</button>
      </div>}
    </fieldset>
  </details>;
}
