import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ExternalLink, GitBranch, TriangleAlert } from "lucide-react";

import { DEVELOPMENT_CONSOLE_KEY } from "../../../../lib/api";
import { friendlyErrorMessage } from "../../../../lib/errors";
import { useTr } from "../../../../lib/i18n";
import { mimicApi, type DemoPair, type DemoRows, type Discovery, type Report } from "../../../../lib/mimic";

export function StepList({ steps }: { steps: string[] }) {
  return <ol className="space-y-1 break-words">{steps.map((step, i) => (
    <li className="flex items-start gap-2" key={i}>
      <span className="shrink-0 font-mono text-ink-muted">{i + 1}.</span>
      <span className="min-w-0">{step}</span>
    </li>
  ))}</ol>;
}

export function Rules({ discovery, chosen, choose, preferred }: {
  discovery: Discovery; chosen: string; choose: (id: string) => void; preferred?: string[];
}) {
  const tr = useTr();
  const group = useId();
  const { candidates, witness, rows, truncated } = discovery;
  return <div className="min-w-0 space-y-2">
    <p>{candidates.length === 1
      ? tr(`Una regla reproduce los ejemplos con ${rows} filas. Revisa cada paso antes de probarla.`,
        `One rule matches the examples with ${rows} rows. Review each step before testing it.`)
      : candidates.length > 1 ? tr(`Hay ${candidates.length} reglas compatibles con los ejemplos. Elige la que represente tu proceso.`,
        `${candidates.length} rules fit the examples. Choose the one that represents your process.`)
        : tr("No se encontró una regla exacta. Revisa las columnas y la correspondencia entre entradas y resultados.",
          "No exact rule found. Check the columns and how inputs and results are paired.")}</p>
    {truncated && <p className="text-amber-700 dark:text-amber-300">
      {tr("Búsqueda parcial. Es posible que existan otras reglas.", "Partial search. Other rules may exist.")}
    </p>}
    {witness && <div className="rounded-md bg-brand-500/10 p-2 text-ink-primary">
      <p className="mb-1 font-medium text-brand-700 dark:text-brand-300">{tr("Caso para decidir", "A case to help you decide")}</p>
      <p className="break-words">{witness.question}</p>
    </div>}
    <div className="max-h-80 space-y-2 overflow-y-auto">
      {candidates.map(({id, steps}, i) => {
        const label = tr(`Regla ${i + 1}`, `Rule ${i + 1}`);
        return <label key={id} className={"flex cursor-pointer gap-2 rounded-md border p-2 " +
          (chosen === id ? "border-brand-500 bg-brand-500/5" : "border-line bg-bg-panel hover:border-brand-500/60")}>
          <input type="radio" name={group} value={id} aria-label={label} className="mt-0.5 shrink-0 self-start"
            checked={chosen === id} onChange={() => choose(id)} />
          <span className="min-w-0 flex-1 space-y-1">
            <span className="block font-semibold text-ink-primary">{label}
              {preferred?.includes(id) && <span className="ml-2 text-emerald-700 dark:text-emerald-300">
                {tr("Según tus preferencias", "Based on your preferences")}
              </span>}
            </span>
            {witness?.answers[i] != null && <span className="block break-words text-brand-700 dark:text-brand-300">{witness.answers[i]}</span>}
            <span className="block break-words">{steps.join(" → ")}</span>
          </span>
        </label>;
      })}
    </div>
  </div>;
}

export function ValidationReport({ report }: { report: Report }) {
  const tr = useTr();
  const { matched, missing, extra, exact } = report;
  const Icon = exact ? CheckCircle2 : TriangleAlert;
  return <div role="status" className="space-y-2 rounded-lg border border-line bg-bg-panel p-3">
    <h4 className={"flex items-center gap-2 font-semibold " + (exact ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300")}>
      <Icon size={16} />{exact ? tr("Validación exacta", "Exact match") : tr("Hay diferencias", "Differences found")}
    </h4>
    <dl className="grid grid-cols-3 gap-2 text-xs">
      {[[tr("Coinciden", "Matched"), matched], [tr("Faltan", "Missing"), missing], [tr("Sobran", "Extra"), extra]].map(([label, value]) =>
        <div key={label}><dt>{label}</dt><dd className="text-base font-semibold tabular-nums text-ink-primary">{value}</dd></div>)}
    </dl>
    {!exact && <p>{tr("Revisa otra regla o agrega un ejemplo y reserva datos distintos para volver a validar.",
      "Review another rule or add an example and set aside fresh data to validate again.")}</p>}
    {exact && <div className="break-words border-t border-line pt-2">
      <p className="font-medium text-ink-primary">{tr("Salida de aplicación al validar", "Application output at validation")} · {tr(`${report.rows} filas`, `${report.rows} rows`)}</p>
      <p>{report.columns.join(", ")}</p>
    </div>}
  </div>;
}

function DemoTable({ title, rows }: { title: string; rows: DemoRows }) {
  const columns = Object.keys(rows[0] ?? {});
  return <div className="max-h-48 min-w-0 overflow-auto rounded-md border border-line">
    <table className="w-full whitespace-nowrap text-left text-xs">
      <caption className="bg-bg-panel px-2 py-1 text-left font-medium text-ink-primary">{title}</caption>
      <thead><tr>{columns.map(c => <th key={c} className="px-2 py-1 font-medium text-ink-secondary">{c}</th>)}</tr></thead>
      <tbody>{rows.map((row, i) => <tr key={i} className="border-t border-line tabular-nums">
        {columns.map(c => <td className="px-2 py-1" key={c}>{row[c] == null ? "∅" : String(row[c])}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}

export function DemoTables({ pair }: { pair: DemoPair }) {
  const tr = useTr();
  return <div className="grid min-w-0 grid-cols-2 gap-2">
    <DemoTable title={tr("Entrada", "Input")} rows={pair.primary} />
    {pair.lookup && <DemoTable title={tr("Referencia", "Lookup")} rows={pair.lookup} />}
    <DemoTable title={tr("Resultado esperado", "Expected result")} rows={pair.expected} />
  </div>;
}

export function MimicDemo({ scope }: { scope: readonly (string | number)[] }) {
  const tr = useTr();
  const [chosen, choose] = useState("");
  const demo = useQuery({ queryKey: [...scope, "demo"], queryFn: mimicApi.example, retry: false, gcTime: 0 });
  if (demo.isPending) return <p role="status">{tr("Buscando reglas…", "Finding rules…")}</p>;
  if (demo.isError) return <p role="alert">{friendlyErrorMessage(demo.error, tr("No se pudo cargar el ejemplo.", "Could not load the example."))}</p>;
  const { examples, discovery, holdout, reports } = demo.data;
  const report = reports[discovery.candidates.findIndex(c => c.id === chosen)];
  return <div className="space-y-3">
    <p>{tr("Datos sintéticos. Prueba cada regla con un segundo caso. La demostración no guarda recetas ni crea flujos.",
      "Synthetic data. Test each rule with a separate case. The demo does not save recipes or create workflows.")}</p>
    {examples.map((pair, i) => <DemoTables key={i} pair={pair} />)}
    <Rules discovery={discovery} chosen={chosen} choose={choose} />
    {report && <>
      <h4 className="font-semibold text-ink-primary">{tr("Ejemplo reservado para validar", "Example held out for validation")}</h4>
      <DemoTables pair={holdout} />
      <ValidationReport report={report} />
    </>}
  </div>;
}

export function NativeWorkflow({ plan, clientApi = mimicApi }: {
  plan: {id: number; application: {latest: boolean}}; clientApi?: Pick<typeof mimicApi, "workflow" | "generate">;
}) {
  const tr = useTr();
  const client = useQueryClient();
  const preview = useMutation({ gcTime: 0, mutationFn: () => clientApi.workflow(plan.id) });
  const create = useMutation({ gcTime: 0, mutationFn: (fingerprint: string) => clientApi.generate(plan.id, fingerprint),
    onSuccess: () => {
      void client.invalidateQueries({queryKey: DEVELOPMENT_CONSOLE_KEY});
      void client.invalidateQueries({queryKey: ["workflows"]});
    }});
  const draft = preview.data;
  const existingId = create.data?.workflow_id ?? draft?.workflow_id;
  const error = preview.error || create.error;
  return <fieldset className="min-w-0 space-y-2 rounded-md border border-line p-2" disabled={preview.isPending || create.isPending}>
    <h4 className="flex items-center gap-2 font-semibold text-ink-primary">
      <GitBranch size={15} />{tr("Flujo con nodos de Dagflow", "Workflow with Dagflow nodes")}
    </h4>
    {plan.application.latest && clientApi === mimicApi ? <p>{tr("Para crear un flujo editable, prepara otra versión con entradas fijas. La publicación más reciente se puede usar directamente desde Mimic.",
      "To create an editable workflow, prepare a new version with fixed inputs. You can run Mimic directly using the latest publication.")}</p> : <>
      {!draft && <p>{clientApi !== mimicApi ? tr("Revisa las etapas antes de crear el flujo privado. Quedará sin ejecutar.",
        "Review the stages before creating the private workflow. It will not run automatically.") :
        tr("Comprueba si la receta puede convertirse en pasos editables. El nuevo flujo quedará privado y sin ejecutar.",
        "Check whether this recipe can become editable steps. The new workflow will be private and will not run automatically.")}</p>}
      {draft && <>
        <p className="break-words font-medium text-ink-primary">{draft.name}</p>
        <StepList steps={draft.steps} />
        {existingId ? <Link className="btn-primary" to={`/workflows/${existingId}`} target="_blank" rel="noopener">
          {tr("Abrir flujo privado", "Open private workflow")} <ExternalLink size={14} /></Link>
          : <button type="button" className="btn-primary" onClick={() => create.mutate(draft.fingerprint)}>
            {create.isPending ? tr("Creando…", "Creating…") : tr("Crear flujo privado", "Create private workflow")}
          </button>}
      </>}
      {error && <p role="alert" className="break-words text-amber-700 dark:text-amber-300">
        {friendlyErrorMessage(error, tr("No se pudo preparar el flujo.", "Could not prepare the workflow."))}
      </p>}
      {(!draft || error) && <button type="button" className="btn-secondary" onClick={() => {create.reset(); preview.mutate();}}>
        {preview.isPending ? tr("Revisando…", "Checking…") : tr("Proponer flujo", "Propose workflow")}
      </button>}
    </>}
  </fieldset>;
}
