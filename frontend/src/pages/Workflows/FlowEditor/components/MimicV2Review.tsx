import { useId, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronDown, FlaskConical, Gauge, Workflow } from "lucide-react";

import { friendlyErrorMessage } from "../../../../lib/errors";
import { useTr } from "../../../../lib/i18n";
import { mimicV2, type Benchmark, type Review, type SearchResult, type StageTrace } from "../../../../lib/mimicV2";
import { DemoTables, Rules, ValidationReport } from "./MimicReview";

export function Trace({ stages }: { stages?: StageTrace }) {
  const tr = useTr();
  const target = useId();
  const [open, setOpen] = useState(false);
  if (!stages?.length) return null;
  const label = tr("Recorrido del primer ejemplo", "First example trace");
  const first = stages[0];
  const last = stages[stages.length - 1];
  return <div className="rounded-md border border-line bg-bg-base">
    <button type="button" className="flex w-full flex-wrap items-center gap-2 p-2 text-left"
      aria-expanded={open} aria-controls={target} aria-label={label} onClick={() => setOpen(!open)}>
      <Workflow size={15} className="text-brand-700 dark:text-brand-300" />
      <span className="font-medium text-ink-primary">{label}</span>
      <span className="ml-auto tabular-nums">{stages.length > 1 && <>{first.rows} × {first.columns} → </>}
        {last.rows} × {last.columns}</span>
      <ChevronDown size={14} className={open ? "rotate-180" : ""} />
    </button>
    <div id={target} hidden={!open} className="overflow-x-auto px-2 pb-2">
      <table className="w-full text-right text-xs tabular-nums">
        <thead><tr>
          <th scope="col" className="text-left">{tr("Etapa", "Stage")}</th>
          <th scope="col" className="px-2">{tr("Filas", "Rows")}</th>
          <th scope="col">{tr("Columnas", "Columns")}</th>
        </tr></thead>
        <tbody>{stages.map(({title, rows, columns}, i) => <tr key={i} className="border-t border-line">
          <th scope="row" className="break-words py-1 text-left font-normal">{i + 1}. {title}</th>
          <td className="px-2">{rows}</td><td>{columns}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </div>;
}

export function ReviewRules({ discovery, chosen, choose, personal }: {
  discovery: SearchResult; chosen: string; choose: (id: string) => void; personal?: boolean;
}) {
  const tr = useTr();
  const { deep, witness } = discovery;
  const transfer = personal && discovery.candidates.find(c => c.preferred)?.transfer;
  const reasons = {
    exact: tr("Coincidencia exacta", "Exact match"),
    budget: tr("Límite de exploración", "Exploration limit"),
    depth: tr("Límite de profundidad", "Depth limit"),
    stalled: tr("Sin progreso adicional", "No further progress"),
    exhausted: tr("Sin más rutas viables", "No viable paths left"),
  };
  return <>
    {deep && <div className="space-y-1 rounded-md bg-brand-500/5 p-2">
      <strong className="text-ink-primary">{tr("Alternativas de búsqueda profunda", "Deep search alternatives")}</strong>
      <dl className="grid grid-cols-3 gap-2 tabular-nums">
        {[[tr("Exploradas", "Explored"), deep.explored], [tr("Descartadas", "Pruned"), deep.pruned],
          [tr("Límite", "Limit"), deep.limit]].map(([label, value]) =>
            <div key={label}><dt>{label}</dt><dd className="font-semibold text-ink-primary">{value}</dd></div>)}
      </dl>
      {deep.depth != null && deep.depth_limit != null && <p>
        {tr(`Profundidad explorada · ${deep.depth} de ${deep.depth_limit} etapas intermedias`,
          `Explored depth · ${deep.depth} of ${deep.depth_limit} intermediate stages`)}
        {deep.stop_reason && <> · {reasons[deep.stop_reason]}</>}
      </p>}
    </div>}
    {transfer && <p>{tr(
      `En procesos similares aprobaste este patrón ${transfer.approvals} veces, con ${transfer.corrections} correcciones. Revisa si aplica aquí.`,
      `You approved this pattern ${transfer.approvals} times in similar processes, with ${transfer.corrections} corrections. Check that it applies here.`)}</p>}
    {witness?.verified && <p className="font-medium text-brand-700 dark:text-brand-300">
      {witness.kind === "synthetic" ? tr("Ejemplo sintético verificado", "Verified synthetic example")
        : tr("Prueba verificada en una copia", "Verified test on a copy")}
      {witness.total_pairs != null && witness.distinguished_pairs != null && tr(
        ` · Distingue ${witness.distinguished_pairs} de ${witness.total_pairs} pares de reglas`,
        ` · Distinguishes ${witness.distinguished_pairs} of ${witness.total_pairs} rule pairs`)}
    </p>}
    {discovery.recognized.length > 0 && <p className="break-words">
      <strong>{tr("Interpreté", "Understood")}</strong> · {discovery.recognized.join(" · ")}
    </p>}
    {discovery.notes.length > 0 && <div role="note" className="space-y-1 rounded-md bg-amber-500/10 p-2 text-amber-700 dark:text-amber-300">
      <strong>{tr("Antes de continuar", "Before proceeding")}</strong>
      {discovery.notes.map((note, i) => <p key={i}>{note}</p>)}
    </div>}
    <Rules discovery={discovery} chosen={chosen} choose={choose}
      preferred={personal ? discovery.candidates.filter(c => c.preferred).map(c => c.id) : undefined} />
    {chosen && <Trace key={chosen} stages={discovery.candidates.find(item => item.id === chosen)?.trace} />}
  </>;
}

export function Performance({ report, selected, select, compact = false }: {
  report: Review; selected?: string; select?: (id: string) => void; compact?: boolean;
}) {
  const tr = useTr();
  const options = report.strategies;
  const profiled = options.length > 0 && options.every(s => s.peak_bytes != null);
  const current = options.find(s => s.id === selected);
  const label = tr("Estrategia de ejecución", "Execution strategy");
  return <>
    {!compact && <ValidationReport report={report} />}
    {report.notes.map((note, i) => <p className="break-words" key={i}>{note}</p>)}
    {report.exact && options.length > 0 && <div className="space-y-1.5 rounded-md border border-line bg-bg-panel p-2">
      {select ? <label className="block">
        <span className="label">{label}</span>
        <select className="input w-full" value={selected} onChange={e => select(e.target.value)}>
          {options.map(s => <option key={s.id} value={s.id}>{s.name}
            {s.recommended ? tr(" · Recomendada", " · Recommended") : ""}</option>)}
        </select>
      </label> : <p className="font-medium text-ink-primary">{label}{current && " · " + current.name}</p>}
      {profiled ? <p>{tr(
        "Se muestra la mediana de las mediciones y el mayor tamaño estimado de las tablas de entrada y salida de una etapa. El consumo real de RAM puede variar.",
        "Median run time and largest estimated stage input and output size are shown. Actual RAM usage may differ.")}</p> :
      <p>{tr("El tiempo corresponde a esta prueba. El tamaño estima los bytes de la tabla intermedia y la salida. El pico real de RAM puede ser distinto.",
        "Time applies to this trial. Size estimates the bytes of the intermediate table and output. Actual peak RAM can differ.")}</p>}
      <div className="min-w-0 overflow-x-auto">
        <table className="w-full text-right text-xs tabular-nums">
          <thead><tr><th className="text-left">{tr("Estrategia", "Strategy")}</th>
            {profiled ? <><th>{tr("Pruebas", "Trials")}</th><th>ms</th><th>{tr("Celdas", "Cells")}</th><th>Bytes</th></> :
              <><th>{tr("Pasos", "Steps")}</th><th>ms</th><th>Bytes</th></>}</tr></thead>
          <tbody>{options.map(s => <tr key={s.id} className={"border-t border-line " +
            (s.id === selected ? "bg-brand-500/10 font-medium text-brand-700 dark:text-brand-300" : "")}>
            <td className="py-1 text-left">{s.name}{s.recommended && <span className="ml-1 text-emerald-700 dark:text-emerald-300">
              {tr("Recomendada", "Recommended")}</span>}</td>
            {profiled ? <><td>{s.trials}</td><td>{s.ms}</td><td>{s.cells}</td><td>{s.peak_bytes}</td></> :
              <><td>{s.steps}</td><td>{s.ms}</td><td>{s.bytes}</td></>}
          </tr>)}</tbody>
        </table>
      </div>
    </div>}
  </>;
}

export type DemoMode = "standard" | "deep";

function Demo({ scope, mode }: { scope: (string | number)[]; mode: DemoMode }) {
  const tr = useTr();
  const [chosen, choose] = useState("");
  const result = useQuery({ queryKey: [...scope, "demo", mode], queryFn: mode === "deep" ? mimicV2.deepExample : mimicV2.example,
    retry: false, gcTime: 0, staleTime: Infinity });
  if (result.isPending) return <p role="status">{tr("Preparando ejemplo…", "Preparing example…")}</p>;
  if (result.isError) return <p role="alert">{friendlyErrorMessage(result.error, tr("Error en el ejemplo.", "Example unavailable."))}</p>;
  const { instruction, examples, discovery, holdout, reports } = result.data;
  const report = reports[discovery.candidates.findIndex(c => c.id === chosen)];
  return <div className="space-y-2 rounded-md border border-brand-500/40 bg-bg-panel p-2.5">
    <p>{mode === "deep" ? tr("Elige una regla y revisa cómo cambia la tabla en cada etapa. Esta prueba sintética no guarda versiones.",
      "Choose a rule to see how each stage changes the table. This synthetic example does not save versions.") :
      tr("Prueba cada regla con datos sintéticos. Tu borrador y tus preferencias se conservan.",
      "Try each rule using synthetic data. Your draft and preferences are preserved.")}</p>
    <blockquote className="border-l-2 border-brand-500 pl-2 text-ink-primary">{instruction}</blockquote>
    {examples.map((pair, i) => <DemoTables key={i} pair={pair} />)}
    <ReviewRules discovery={discovery} chosen={chosen} choose={choose} />
    {report && <>
      <h4 className="font-semibold text-ink-primary">{tr("Ejemplo reservado para validar", "Example held out for validation")}</h4>
      <DemoTables pair={holdout} />
      <Performance report={report} />
    </>}
  </div>;
}

function Results({ data }: {data: Benchmark}) {
  const tr = useTr();
  const controls = data.groups.filter(group => group.control);
  const guided = data.groups.filter(group => group.guided && !group.control);
  const unassisted = data.groups.filter(group => !group.guided && !group.control);
  const total = (groups: Benchmark["groups"], metric: "cases" | "exact" | "abstained") =>
    groups.reduce((sum, group) => sum + group[metric], 0);
  return <div className="space-y-2 overflow-x-auto rounded-md border border-line bg-bg-panel p-2">
    <p role="status" className="font-semibold text-ink-primary">{tr(
      `${data.exact} de ${data.cases} casos exactos · ${data.ms} ms`,
      `${data.exact} of ${data.cases} exact cases · ${data.ms} ms`)}</p>
    <p>{tr("Evaluación sintética. No usa tus archivos ni mide la precisión en producción.",
      "Synthetic evaluation. It does not use your files or measure production accuracy.")}</p>
    <dl className="grid grid-cols-3 gap-2 text-xs">
      {([[tr("Exactos sin guía", "Exact without guidance"), unassisted, "exact"],
        [tr("Exactos con guía", "Exact with guidance"), guided, "exact"],
        [tr("Abstenciones en controles", "Control abstentions"), controls, "abstained"]] as const).map(([label, groups, metric]) =>
        <div key={label} className="rounded-md bg-bg-base p-1.5">
          <dt>{label}</dt>
          <dd className="font-semibold tabular-nums text-ink-primary">
            {total(groups, metric)} / {total(groups, "cases")}
          </dd>
        </div>)}
    </dl>
    <p>{tr("En los controles ambiguos o sin solución se espera que Mimic se abstenga. Los fallos incluyen los errores de ejecución.",
      "Mimic should abstain on ambiguous or unsolvable controls. Failures include execution errors.")}</p>
    <table className="w-full text-right text-xs tabular-nums">
      <thead><tr><th className="text-left">{tr("Grupo", "Group")}</th><th>{tr("Casos", "Cases")}</th>
        <th>{tr("Exactos", "Exact")}</th><th>{tr("Abstenciones", "Abstained")}</th>
        <th>{tr("Fallos", "Failures")}</th><th>{tr("Errores", "Errors")}</th></tr></thead>
      <tbody>{[...data.groups, {...data, name: tr("Total", "Total"), guided: false, control: false}].map((group, i) =>
        <tr key={i} className="border-t border-line last:font-medium">
          <td className="py-1 text-left">{group.name}{group.guided && tr(" · Con guía", " · Guided")}
            {group.control && tr(" · Control", " · Control")}</td><td>{group.cases}</td><td>{group.exact}</td>
          <td>{group.abstained}</td><td>{group.wrong}</td><td>{group.errors}</td>
        </tr>)}</tbody>
    </table>
  </div>;
}

export function Lab({ scope, demo, setDemo }: {
  scope: (string | number)[]; demo: DemoMode | null; setDemo: (mode: DemoMode | null) => void;
}) {
  const tr = useTr();
  const benchmark = useMutation({gcTime: 0, mutationFn: mimicV2.benchmark});
  return <>
    <div className="flex flex-wrap gap-2">
      <button type="button" className="btn-secondary" aria-expanded={demo === "standard"}
        onClick={() => setDemo(demo === "standard" ? null : "standard")}>
        <FlaskConical size={14} />{demo === "standard" ? tr("Cerrar demostración", "Close demo") : tr("Probar con datos sintéticos", "Try synthetic data")}
      </button>
      <button type="button" className="btn-secondary" aria-expanded={demo === "deep"} onClick={() => setDemo(demo === "deep" ? null : "deep")}>
        <Workflow size={14} />{demo === "deep" ? tr("Cerrar demostración", "Close demo") : tr("Probar cadena", "Try a chain")}
      </button>
      <button type="button" className="btn-secondary" disabled={benchmark.isPending}
        onClick={() => benchmark.data ? benchmark.reset() : benchmark.mutate()}>
        <Gauge size={14} />{benchmark.isPending ? tr("Evaluando…", "Evaluating…") :
          benchmark.data ? tr("Cerrar evaluación", "Close evaluation") : tr("Evaluar Mimic", "Evaluate Mimic")}
      </button>
    </div>
    {benchmark.error && <p role="alert">{friendlyErrorMessage(benchmark.error, tr("Falló la evaluación.", "Evaluation failed."))}</p>}
    {benchmark.data && <Results data={benchmark.data} />}
    {demo && <Demo key={demo} scope={scope} mode={demo} />}
  </>;
}
