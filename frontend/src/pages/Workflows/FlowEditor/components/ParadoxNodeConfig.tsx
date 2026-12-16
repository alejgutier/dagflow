import { useState } from "react";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Orbit } from "lucide-react";

import { useAuth } from "../../../../hooks/useAuth";
import { DEVELOPMENT_CONSOLE_KEY, DevelopmentNodesApi } from "../../../../lib/api";
import { friendlyErrorMessage } from "../../../../lib/errors";
import { useTr } from "../../../../lib/i18n";
import {
  canSelect, newExperiment, paradox, paradoxKey, sourceKey, validationError, type Experiment, type Plan, type Publication,
} from "../../../../lib/paradox";
import { canOpenParadox } from "../developmentPalette";
import { alert, card, heading, SimulationInputs } from "./ParadoxInputs";
import { Comparison, StressReport } from "./ParadoxReport";
import { SavedPlan } from "./ParadoxSaved";

type Props = {config:Record<string,unknown>; onChange:(patch:Record<string, unknown>) => void;
  applyPlan?: (patch:Record<string,unknown>) => void};
const options = {gcTime:0, refetchOnWindowFocus:false, retry:false};

function Editor({seed, items, refresh, fetching, pin, cancel, canApply}: {
  seed?:Plan; items:Publication[]; refresh:() => void; fetching:boolean;
  pin:(plan:Plan, applyHere:boolean) => void; cancel?:() => void; canApply:boolean;
}) {
  const tr = useTr();
  const [draft, setDraft] = useState<Experiment>(() => seed
    ? {config:seed.config,source:seed.source,instruction:seed.instruction}
    : newExperiment());
  const [selected, setSelected] = useState("");
  const [name, setName] = useState(seed?.name ?? "");
  const [advanced, setAdvanced] = useState(false);
  const guided = canApply && !advanced;
  const compare = useMutation({gcTime:0, mutationFn:paradox.compare, onSuccess:result => {
    if (guided && result.recommended && result.scenarios.some(row => row.variant.id === result.recommended && canSelect(row))) {
      setSelected(result.recommended);
    }
  }});
  const stress = useMutation({gcTime:0, mutationFn:paradox.stress});
  const save = useMutation({gcTime:0, mutationKey:[...paradoxKey,"write"], mutationFn:paradox.pin});
  const error = validationError(draft,items,tr);
  const report = compare.data;
  const selectedRow = report?.scenarios.find(row => row.variant.id === selected && canSelect(row));
  const choice = report && selectedRow ? {...draft,selected,fingerprint:report.fingerprint} : null;
  const measured = report?.stress_variant === selected;
  const tests = measured ? report.stress : stress.data;

  function choose(id:string) {
    stress.reset();
    save.reset();
    setSelected(id);
    if (guided && id && report && report.stress_variant !== id) {
      stress.mutate({...draft,selected:id,fingerprint:report.fingerprint});
    }
  }
  function reset(next:Experiment) {
    compare.reset();
    choose("");
    setDraft(next);
  }
  function saveScenario(applyHere:boolean) {
    if (!choice) return;
    const source = items.find(item => sourceKey(item) === sourceKey(draft.source));
    const defaultName = Array.from(`Paradox · ${source?.node ?? draft.source.node_key} · ${selected}`).slice(0,160).join("");
    save.mutate({...choice,name:name.trim() || defaultName},{onSuccess:plan => pin(plan,applyHere)});
  }
  return <fieldset disabled={compare.isPending || save.isPending || stress.isPending} className="min-w-0 space-y-3">
    {cancel && <button type="button" className="btn-secondary" onClick={cancel}>
      {tr("Volver a la versión fijada","Back to pinned version")}
    </button>}
    {canApply && <button className="underline" type="button" onClick={() => setAdvanced(value => !value)}>
      {guided ? tr("Configuración avanzada","Advanced configuration") : tr("Volver al modo guiado","Back to guided mode")}
    </button>}
    <SimulationInputs draft={draft} items={items} refresh={() => {reset(draft); refresh();}}
      fetching={fetching} guided={guided} change={reset} />
    <button type="button" className="btn-primary" disabled={!!error || fetching}
      onClick={() => {choose(""); compare.mutate(draft);}}>
      {compare.isPending ? tr("Comparando…","Comparing…") : tr("Comparar escenarios","Compare scenarios")}
    </button>
    {!fetching && error && <p role="status">{error}</p>}
    {compare.error && <p className={alert} role="alert">{friendlyErrorMessage(compare.error,
      tr("No se pudieron comparar los escenarios.","Could not compare scenarios."))}</p>}
    {report && <Comparison report={report} selected={selected} choose={choose} guided={guided} />}
    {choice && <>
      {tests ? (guided ? <details className="rounded-md border border-line p-2">
        <summary className="cursor-pointer">{tr("Ver qué haría fallar el escenario","See what would break this scenario")}</summary>
        <StressReport tests={tests} selected={selected} />
      </details> : <StressReport tests={tests} selected={selected} />) : <button className="btn-secondary"
        type="button" onClick={() => stress.mutate(choice)}>
        {stress.isPending ? tr("Probando…","Testing…") : tr("Probar límites","Test limits")}
      </button>}
      {stress.error && <p className={alert} role="alert">{friendlyErrorMessage(stress.error,
        tr("No se pudieron evaluar los límites.","Could not test limits."))}</p>}
      <section className={card}>
        {guided ? <p>{tr("Se aplicará el escenario elegido con el corte y las reglas que revisaste.",
          "Applies the selected scenario with the cutoff and rules you reviewed.")}</p> : <>
        <h4 className={heading}>{tr("Versión a fijar","Version to pin")} · {selected}</h4>
        <label className="block">
          <span className="label">{tr("Nombre del experimento","Experiment name")}</span>
          <input className="input" maxLength={160} value={name} onChange={e => {save.reset(); setName(e.target.value);}} />
        </label>
        <p>{tr("Al fijar se verifican los datos y se guarda la versión privada. Guarda también el nodo para usarla en el flujo.",
          "Pinning verifies the data and saves a private version. Save the node too to use it in this workflow.")}</p>
        <button type="button" className={canApply ? "btn-secondary" : "btn-primary"} disabled={!name.trim() || !!error}
          onClick={() => saveScenario(false)}>
          {save.isPending ? tr("Verificando…","Verifying…") : tr("Fijar versión","Pin version")}
        </button></>}
        {canApply && <button type="button" className="btn-primary" disabled={!!error || !tests}
          onClick={() => saveScenario(true)}>{save.isPending ? tr("Verificando…","Verifying…") :
            tr("Usar en este flujo","Use in this workflow")}</button>}
        {save.error && <p className={alert} role="alert">{friendlyErrorMessage(save.error,
          tr("No se pudo fijar la versión.","Could not pin this version."))}</p>}
      </section>
    </>}
  </fieldset>;
}

function PrivateExperiment({config, onChange, applyPlan, account}: Props & {account:string | number}) {
  const tr = useTr();
  const client = useQueryClient();
  const id = typeof config.paradox_plan_id === "number" ? config.paradox_plan_id : 0;
  const generated = !!config.role;
  const [editing, setEditing] = useState(false);
  const [demo, setDemo] = useState(false);
  const scope = [...paradoxKey,account];
  const writing = useIsMutating({mutationKey:[...paradoxKey,"write"]}) > 0;
  const plans = useQuery({...options, queryKey:[...scope,"plans"], queryFn:paradox.plans, enabled:!generated});
  const detail = useQuery({...options, queryKey:[...scope,"plan",id], queryFn:() => paradox.plan(id), enabled:!!id});
  const sources = useQuery({...options, queryKey:[...scope,"sources"], queryFn:paradox.sources, enabled:!generated});
  const example = useQuery({...options, queryKey:[...scope,"example"], queryFn:paradox.example, enabled:demo && !generated});
  const error = plans.error || detail.error || sources.error;
  const current = detail.data;
  const sample = example.data;
  const sourceProps = {items:sources.data ?? [], refresh:() => {void sources.refetch();}, fetching:sources.isFetching};
  function pin(plan:Plan, applyHere:boolean) {
    client.setQueryData([...scope,"plan",plan.id],plan);
    void client.invalidateQueries({queryKey:[...scope,"plans"]});
    if (applyHere && applyPlan) applyPlan({paradox_plan_id:plan.id});
    else {onChange({paradox_plan_id:plan.id}); setEditing(false);}
  }
  return <section aria-label={tr("Paradox revisión 1","Paradox revision 1")}
    className="min-w-0 space-y-3 rounded-lg border border-line bg-bg-base p-3 text-xs text-ink-secondary">
    <header className="space-y-1">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
        <Orbit size={18} className="text-teal-700 dark:text-teal-300" />
        {tr("Paradox · Simulador de escenarios","Paradox · Scenario simulator")}
      </h3>
      <p>{tr("Compara qué habría cambiado con otra ventana, retraso o tratamiento de nulos antes de elegir un dataset.",
        "Before choosing a dataset, compare what would change with a different window, delay or missing-value rule.")}</p>
    </header>
    {!generated && <button type="button" className="btn-secondary" disabled={writing} onClick={() => setDemo(!demo)}>
      {demo ? tr("Cerrar demostración","Close demo") : tr("Probar con datos sintéticos","Try with synthetic data")}
    </button>}
    {demo && !generated && <>
      <p>{tr("Datos sintéticos de solo lectura. Tu borrador se conserva al cerrar la demostración.",
        "Read-only synthetic data. Your draft is preserved when closing this demo.")}</p>
      {example.isLoading && <p role="status">{tr("Simulando…","Simulating…")}</p>}
      {example.error && <p role="alert" className={alert}>{friendlyErrorMessage(example.error,
        tr("No se pudo abrir la demostración.","Could not open demo."))}</p>}
      {sample && <>
        <p>{tr(`${sample.config.periods} cortes · Mínimo ${sample.config.min_rows} filas · Máximo ${sample.config.max_null_pct}% nulos`,
          `${sample.config.periods} cutoffs · Minimum ${sample.config.min_rows} rows · Maximum ${sample.config.max_null_pct}% nulls`)}
          {" · AUC ≥ "}{sample.config.min_auc} · ≤ {sample.config.max_bytes} B</p>
        <Comparison report={sample.report} selected="" />
        <StressReport tests={sample.report.stress} selected={sample.report.stress_variant} />
      </>}
    </>}
    <div hidden={demo} className="min-w-0 space-y-3">
      {!generated && !editing && (!!id || !!plans.data?.length) && <label className="block">
        <span className="label">{tr("Versión de Paradox","Paradox version")}</span>
        <select className="input" value={id} disabled={writing} onChange={e => onChange({paradox_plan_id:Number(e.target.value) || null})}>
          <option value={0}>{tr("Nuevo experimento","New experiment")}</option>
          {!!id && !plans.data?.some(p => p.id === id) && <option value={id}>
            {current ? current.name + " · v" + current.version : "#" + id}
          </option>}
          {plans.data?.map(p => <option key={p.id} value={p.id}>{p.name} · v{p.version}</option>)}
        </select>
      </label>}
      {detail.isLoading && <p role="status">{tr("Cargando versión…","Loading version…")}</p>}
      {error && <p className={alert} role="alert">{friendlyErrorMessage(error,
        tr("Revisa la versión y las fuentes disponibles.","Check version and available sources."))}</p>}
      {!editing && current && <SavedPlan key={current.id} plan={current} {...sourceProps}
        edit={generated ? undefined : () => setEditing(true)} />}
      {!generated && (!id || editing) && <Editor key={"editor-" + id} seed={current} {...sourceProps} pin={pin} canApply={Boolean(applyPlan)}
        cancel={id ? () => setEditing(false) : undefined} />}
    </div>
  </section>;
}

export default function ParadoxNodeConfig({workflowId,...props}:Props & {workflowId?:number}) {
  const tr = useTr();
  const {user} = useAuth();
  const access = useQuery({queryKey:DEVELOPMENT_CONSOLE_KEY, queryFn:DevelopmentNodesApi.console,
    retry:false, refetchOnMount:"always", refetchOnWindowFocus:"always"});
  if (access.isPending || !access.isFetchedAfterMount) return <p role="status">{tr("Comprobando permisos…","Checking access…")}</p>;
  if (access.isError || !canOpenParadox(workflowId, props.config.development_revision, access.data)) {
    return <p role="alert">{tr("Esta revisión está bloqueada. Revisa la consola de nodos de desarrollo.",
      "This revision is locked. Check the development nodes console.")}</p>;
  }
  const account = user?.id ?? "desktop";
  return <PrivateExperiment key={account} account={account} {...props} />;
}
