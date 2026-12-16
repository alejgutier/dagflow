import { NexoShortcut } from "./NexoHost";
import { lazy, Suspense, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Dna, Plus, RefreshCw } from "lucide-react";

import { useAuth } from "../../../../hooks/useAuth";
import { DEVELOPMENT_CONSOLE_KEY, DevelopmentNodesApi } from "../../../../lib/api";
import { friendlyErrorMessage } from "../../../../lib/errors";
import { useTr } from "../../../../lib/i18n";
import {
  completePairs, emptyPair, mimicApi, mimicKey, readyToValidate, refKey, refOf,
  type MimicInput, type MimicPair, type MimicPlan, type MimicRef, type MimicSource,
} from "../../../../lib/mimic";
import { mimicRevisions } from "../developmentPalette";
import { MimicDemo, NativeWorkflow, Rules, StepList, ValidationReport } from "./MimicReview";
import { blankLesson, replaceLesson, sampleLesson, teachingPair, type Lesson } from "../../../../lib/mimicTeaching";
import { TeachingGrid } from "./MimicTeaching";

type Props = { config: Record<string, unknown>; onChange: (patch: Record<string, unknown>) => void;
  applyPlan?: (patch: Record<string, unknown>) => void };
const card = "min-w-0 space-y-2 rounded-md border border-line bg-bg-panel p-2.5";
const alert = "break-words text-rose-600 dark:text-rose-300";
const MimicV2Config = lazy(() => import("./MimicV2Config"));

function SourcePicker({ label, sources, value, change, application }: {
  label: string; sources: MimicSource[]; value: MimicRef | null; change: (value: MimicRef) => void; application?: boolean;
}) {
  const tr = useTr();
  const key = refKey(value);
  const selected = sources.find(s => refKey(s) === key);
  return <div>
    <label className="block">
      <span className="label">{label}</span>
      <select value={key} className="input w-full" onChange={e => change(refOf(sources.find(s => refKey(s) === e.target.value)))}>
        <option value="">{tr("Selecciona una publicación", "Select a publication")}</option>
        {key && !selected && <option value={key} disabled>{tr("Ya no está disponible", "Unavailable")} · {key}</option>}
        {sources.map(s => <option key={refKey(s)} value={refKey(s)}
          disabled={!application && (s.rows > 5000 || Object.keys(s.schema).length > 32)}>
          {s.workflow} / {s.node} · #{s.execution_id} · {tr(`${s.rows} filas`, `${s.rows} rows`)}
        </option>)}
      </select>
    </label>
    {selected && <details className="mt-1 break-words text-ink-muted">
      <summary className="cursor-pointer">{selected.node_key} · {tr(`${Object.keys(selected.schema).length} columnas`,
        `${Object.keys(selected.schema).length} columns`)}</summary>
      <dl className="mt-1 max-h-36 overflow-auto">{Object.entries(selected.schema).map(([name, type]) =>
        <div key={name} className="flex justify-between gap-2 border-t border-line py-0.5"><dt>{name}</dt><dd>{type}</dd></div>)}</dl>
    </details>}
  </div>;
}

function PairFields({ index, pair, lookup, sources, change }: {
  index?: number; pair: MimicPair; lookup: boolean; sources: MimicSource[]; change: (next: MimicPair) => void;
}) {
  const tr = useTr();
  return <>
    <SourcePicker label={index ? tr(`Entrada del ejemplo ${index}`, `Input for example ${index}`) : tr("Entrada de validación", "Validation input")}
      value={pair.primary} change={primary => change({...pair, primary})} sources={sources} />
    {lookup && <SourcePicker label={index ? tr(`Referencia del ejemplo ${index}`, `Lookup for example ${index}`) : tr("Referencia de validación", "Validation lookup")}
      value={pair.lookup} change={ref => change({...pair, lookup: ref})} sources={sources} />}
    <SourcePicker label={index ? tr(`Resultado del ejemplo ${index}`, `Result for example ${index}`) : tr("Resultado de validación", "Validation result")}
      value={pair.expected} change={expected => change({...pair, expected})} sources={sources} />
  </>;
}

function SavedRecipe({ plan, role, edit }: { plan: MimicPlan; role: unknown; edit: () => void }) {
  const tr = useTr();
  if (role === "primary" || role === "lookup") {
    const source = plan.application[role];
    return <div className={card}>
      <h4 className="font-medium text-ink-primary">{role === "primary" ? tr("Entrada fija", "Fixed input") : tr("Referencia fija", "Fixed lookup")}</h4>
      <p>{plan.name} · v{plan.version} · {source?.node_key} / #{source?.execution_id}</p>
      <p>{tr("Este paso del flujo generado publica únicamente la tabla indicada. Para cambiar el origen, prepara otra versión en el nodo Mimic original.",
        "This step of the generated workflow publishes only the designated table. To change the source, prepare a new version in the original Mimic node.")}</p>
    </div>;
  }
  return <>
    <div className={card}>
      <h4 className="font-semibold text-ink-primary">{plan.name} · v{plan.version}</h4>
      <StepList steps={plan.steps} />
      <p className="border-t border-line pt-2 font-medium">{plan.application.latest ?
        tr("Última publicación al ejecutar", "Latest publication at run time") : tr("Entradas fijas", "Fixed inputs")}</p>
      {[plan.application.primary, plan.application.lookup].map((ref, i) => ref && <p className="break-words" key={i}>
        {i ? tr("Referencia", "Lookup") : tr("Entrada", "Input")} · {ref.node_key} / #{ref.execution_id}</p>)}
      {plan.taught ? <p><strong>{tr("Ejemplos descartados", "Examples discarded")}</strong> · {tr("La receta conserva los valores de los filtros aprobados.",
        "The recipe retains approved filter values.")}</p> : plan.holdout && <details>
        <summary className="cursor-pointer">{tr("Ejemplos y validación", "Examples and validation")}</summary>
        <ol className="mt-1 list-inside list-decimal break-words">
          {[...plan.examples, plan.holdout].map((p, i) => <li key={i}>
            {i === plan.examples.length && <strong>{tr("Validación", "Validation")} · </strong>}
            {refKey(p.primary)}{p.lookup && " + " + refKey(p.lookup)} → {refKey(p.expected)}
          </li>)}
        </ol>
      </details>}
    </div>
    <ValidationReport report={plan.report} />
    <NativeWorkflow plan={plan} />
    <button type="button" className="btn-secondary" onClick={edit}>{tr("Preparar otra versión", "Prepare another version")}</button>
  </>;
}

function RecipeEditor({ scope, seed, pin, cancel }: {
  scope: readonly (string | number)[]; seed?: MimicPlan; pin: (record: MimicPlan) => void; cancel?: () => void;
}) {
  const tr = useTr();
  const [examples, setExamples] = useState<MimicPair[]>(() => seed?.examples.length ? seed.examples : [emptyPair()]);
  const [teaching, setTeaching] = useState(!!seed?.taught);
  const [lesson, setLesson] = useState(blankLesson);
  const [testLesson, setTestLesson] = useState(blankLesson);
  const [withLookup, setLookup] = useState(!!seed?.application.lookup);
  const [holdout, setHoldout] = useState<MimicPair>(() => seed?.holdout ?? emptyPair());
  const [application, setApplication] = useState<MimicInput>(() => seed?.application ?? {primary: refOf(), lookup: null, latest: false});
  const [chosen, setChosen] = useState("");
  const [name, setName] = useState(seed?.name ?? "");
  const [demo, setDemo] = useState(false);
  const catalog = useQuery({queryKey: [...scope, "sources"], queryFn: mimicApi.sources, retry: false, gcTime: 0,
    refetchOnWindowFocus: false});
  const learn = useMutation({gcTime: 0, mutationFn: mimicApi.learn, onSuccess: result => {
    setChosen(result.candidates.length === 1 ? result.candidates[0].id : "");
  }});
  const validate = useMutation({gcTime: 0, mutationFn: mimicApi.validate});
  const save = useMutation({gcTime: 0, mutationFn: mimicApi.pin});
  const busy = learn.isPending || validate.isPending || save.isPending || catalog.isFetching;
  const sources = catalog.data ?? [];
  const available = new Set(sources.map(refKey));
  const taught = teaching && teachingPair(lesson);
  const test = teaching && teachingPair(testLesson);
  const training = teaching ? (taught ? [taught] : null) : completePairs(examples, withLookup, available) ? examples : null;
  const discovery = learn.data;
  const readyForTest = teaching ? test && available.has(refKey(application.primary)) : readyToValidate(examples, holdout, application, withLookup, available);
  const payload = discovery && chosen && training && readyForTest
    ? {examples: training, fingerprint: discovery.fingerprint, candidate_id: chosen, holdout: test || holdout,
      application: teaching ? {...application, lookup: null} : application} : null;
  const report = validate.data;
  const error = catalog.error || learn.error || validate.error || save.error;

  function clearReview() {
    validate.reset();
    save.reset();
  }
  function updateExamples(next: MimicPair[]) {
    setExamples(next);
    learn.reset();
    setChosen("");
    clearReview();
  }
  function changeLesson(value: Lesson) {
    setLesson(value);
    updateExamples(examples);
  }
  function replaceBoth(synthetic: boolean) {
    changeLesson(replaceLesson(lesson, synthetic ? sampleLesson(false) : blankLesson()));
    setTestLesson(replaceLesson(testLesson, synthetic ? sampleLesson(true) : blankLesson()));
  }
  function switchMode(value: boolean) {
    setTeaching(value);
    updateExamples(examples);
  }
  function toggleLookup(value: boolean) {
    setLookup(value);
    updateExamples(examples.map(p => ({...p, lookup: null})));
    setHoldout({...holdout, lookup: null});
    setApplication({...application, lookup: null});
  }
  return <fieldset className="min-w-0 space-y-3" disabled={busy}>
    {cancel && <button type="button" className="underline" onClick={cancel}>{tr("Volver a la versión fijada", "Back to pinned version")}</button>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <button type="button" className="text-brand-700 underline dark:text-brand-300" aria-expanded={demo} onClick={() => setDemo(!demo)}>
        {demo ? tr("Cerrar demostración", "Close demo") : tr("Probar con datos sintéticos", "Try synthetic data")}
      </button>
      {!demo && <button type="button" className="inline-flex items-center gap-1" onClick={() => {
        updateExamples(examples); void catalog.refetch();
      }}><RefreshCw size={12} />{tr("Actualizar fuentes", "Refresh sources")}</button>}
    </div>
    {demo ? <MimicDemo scope={scope} /> : <>
      <div className="grid grid-cols-2 gap-1 rounded-lg border border-line bg-bg-panel p-1">
        {[false, true].map(value => <button type="button" key={String(value)} aria-pressed={teaching === value}
          onClick={() => value !== teaching && switchMode(value)}
          className={"rounded-md px-2 py-1.5 font-medium " + (teaching === value ? "bg-brand-500/10 text-brand-700 dark:text-brand-300" : "hover:bg-bg-base")}>
          {value ? tr("Aprende de mí", "Learn from me") : tr("Publicaciones", "Publications")}
        </button>)}
      </div>
      {catalog.isFetching && <p role="status">{tr("Buscando publicaciones…", "Finding publications…")}</p>}
      {!teaching && catalog.isSuccess && !catalog.isFetching && !sources.length && <p>{tr("Ejecuta los nodos que publican los Parquet de entrada y de resultado. Después actualiza las fuentes.",
        "Run the nodes that publish input and result Parquet files, then refresh sources.")}</p>}
      {(teaching || !!sources.length) && <>
        <h4 className="font-semibold text-ink-primary">{tr("1. Enseña la transformación", "1. Teach the transformation")}</h4>
        {teaching ? <>
          <p>{tr("Usa datos ficticios. Las tablas se procesan en memoria y se descartan al fijar la versión. Solo los valores que definen un filtro aprobado se conservan en la receta.",
            "Use fictional data. Tables are processed in memory and discarded when pinned. Only values defining an approved filter remain in the recipe.")}</p>
          <p>{tr("Escribe o pega una tabla con encabezados en cualquier celda. Copia la entrada y edita el resultado que quieres obtener.",
            "Type or paste a table with headers into any cell. Copy the input and edit the result you want.")}</p>
          <details>
            <summary className="cursor-pointer">{tr("Formato y límites", "Format and limits")}</summary>
            <p>{tr("Hasta 12 filas y 6 columnas. Para reemplazar una tabla, pega celdas separadas por tabulaciones. Vacío significa nulo. Usa true o false para booleanos y un apóstrofo inicial para forzar texto.",
              "Up to 12 rows and 6 columns. Paste tab-separated cells to replace a table. Blank means null. Use true or false for booleans and a leading apostrophe to force text.")}</p>
          </details>
          <div className="flex flex-wrap gap-3">
            <button type="button" className="underline" onClick={() => replaceBoth(true)}>
              {tr("Usar caso sintético", "Use synthetic case")}</button>
            <button type="button" className="underline" onClick={() => replaceBoth(false)}>
              {tr("Vaciar ambos ejemplos", "Clear both examples")}</button>
          </div>
          <TeachingGrid lesson={lesson} change={changeLesson} />
        </> : <>
        <p>{tr("Elige pares de publicaciones de tu cuenta. Reserva otro par para validar. Cada tabla de ejemplo admite hasta 5.000 filas y 32 columnas.",
          "Choose pairs of publications from your account. Set aside a separate pair for validation. Each example table can have up to 5,000 rows and 32 columns.")}</p>
        <label className="flex items-center gap-2"><input type="checkbox" checked={withLookup} onChange={e => toggleLookup(e.target.checked)} />
          {tr("Cruzar con otra tabla", "Join another table")}</label>
        {examples.map((pair, i) => <div key={i} className={card}>
          {examples.length > 1 && <div className="flex items-center justify-between">
            <strong>{tr(`Ejemplo ${i + 1}`, `Example ${i + 1}`)}</strong>
            <button type="button" className="underline" onClick={() => updateExamples(examples.filter((_, j) => j !== i))}>
              {tr("Quitar", "Remove")}</button>
          </div>}
          <PairFields index={i + 1} pair={pair} lookup={withLookup} sources={sources}
            change={next => updateExamples(examples.map((item, j) => i === j ? next : item))} />
        </div>)}
        {withLookup && examples[0]?.lookup && <NexoShortcut sources={[examples[0].primary, examples[0].lookup]} />}
        {!training && examples.every(p => refKey(p.primary) && refKey(p.expected) && (!withLookup || refKey(p.lookup))) &&
          <p role="alert">{tr("Revisa que las publicaciones estén disponibles y sean distintas. Solo la referencia puede repetirse.",
            "Make sure publications are available and distinct. Only the lookup can be reused.")}</p>}
        </>}
        <div className="flex flex-wrap items-center gap-2">
          {!teaching && examples.length < 4 && <button type="button" className="btn-secondary" onClick={() => updateExamples([...examples, emptyPair()])}>
            <Plus size={13} />{tr("Agregar ejemplo", "Add example")}</button>}
          {!discovery && <button type="button" className="btn-primary" disabled={!training} onClick={() => training && learn.mutate(training)}>
            {learn.isPending ? tr("Buscando reglas…", "Finding rules…") : tr("Aprender reglas", "Learn rules")}</button>}
        </div>
        {discovery && <>
          <h4 className="font-semibold text-ink-primary">{tr("2. Revisa la regla", "2. Review the rule")}</h4>
          <Rules discovery={discovery} chosen={chosen} choose={id => { setChosen(id); clearReview(); }} />
        </>}
        {discovery && !!chosen && <>
          <h4 className="font-semibold text-ink-primary">{tr("3. Comprueba con datos reservados", "3. Check held-out data")}</h4>
          <p>{tr("Usa un caso diferente de los ejemplos de aprendizaje. Mimic compara todas las filas y sus repeticiones, sin depender del orden.",
            "Use a case outside the learning examples. Mimic compares all rows and their counts, regardless of order.")}</p>
          {teaching ? <TeachingGrid lesson={testLesson} validation change={next => {setTestLesson(next); clearReview();}} /> : <div className={card}>
            <PairFields pair={holdout} lookup={withLookup} sources={sources} change={next => {setHoldout(next); clearReview();}} />
          </div>}
          <h4 className="font-semibold text-ink-primary">{tr("4. Elige dónde aplicar la receta", "4. Choose where to apply the recipe")}</h4>
          <div className={card}>
            {teaching && !sources.length && <p>{tr("Publica una entrada Parquet en Dagflow y actualiza las fuentes para aplicar esta regla.",
              "Publish a Parquet input in Dagflow and refresh sources to apply this rule.")}</p>}
            <SourcePicker label={tr("Entrada para aplicar", "Application input")} application value={application.primary}
              sources={sources} change={primary => {setApplication({...application, primary}); clearReview();}} />
            {!teaching && withLookup && <SourcePicker label={tr("Referencia para aplicar", "Application lookup")} application value={application.lookup}
              sources={sources} change={lookup => {setApplication({...application, lookup}); clearReview();}} />}
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={application.latest}
                onChange={e => {setApplication({...application, latest: e.target.checked}); clearReview();}} />
              {tr("Usar la publicación más reciente", "Use the latest publication")}
            </label>
            <p>{application.latest ? tr("Cada ejecución buscará los datos más recientes de los mismos nodos. Esta opción requiere ejecutar la receta desde Mimic.",
              "Each run uses the latest data from the same nodes. This option requires running the recipe in Mimic.") :
              tr("La receta usará estas publicaciones fijas. Puedes probar su conversión a un flujo editable después de fijar la versión.",
                "The recipe will use these fixed publications. You can try converting it into an editable workflow once pinned.")}</p>
          </div>
          {!teaching && !payload && refKey(holdout.primary) && refKey(holdout.expected) && refKey(application.primary)
            && (!withLookup || (refKey(holdout.lookup) && refKey(application.lookup))) &&
            <p role="alert">{tr("Separa el par de validación de los ejemplos y evita usar resultados esperados como entradas de aplicación.",
              "Keep the validation pair separate from the examples and avoid using expected results as application inputs.")}</p>}
          {!report && <button type="button" className="btn-primary" disabled={!payload} onClick={() => payload && validate.mutate(payload)}>
            {validate.isPending ? tr("Validando…", "Validating…") : tr("Validar regla", "Validate rule")}
          </button>}
          {report && <ValidationReport report={report} />}
          {report?.exact && payload && <>
            <label className="block"><span className="label">{tr("Nombre de la receta", "Recipe name")}</span>
              <input className="input w-full" value={name} maxLength={160} onChange={e => {setName(e.target.value); save.reset();}} />
            </label>
            <button type="button" className="btn-primary" disabled={!name.trim()}
              onClick={() => save.mutate({...payload, name: name.trim(), validation_fingerprint: report.fingerprint}, {onSuccess: pin})}>
              {save.isPending ? tr("Verificando…", "Checking…") : tr("Fijar versión", "Pin version")}
            </button>
          </>}
        </>}
      </>}
      {error && <p role="alert" className={alert}>{friendlyErrorMessage(error, tr("Revisa las publicaciones.", "Check the publications."))}</p>}
      {(save.isError || validate.isError) && <button type="button" className="underline" onClick={() => updateExamples(examples)}>
        {tr("Recalcular desde los ejemplos", "Recalculate from examples")}</button>}
    </>}
  </fieldset>;
}

function PrivateRecipe({ config, onChange, account }: Props & { account: number | string }) {
  const tr = useTr();
  const client = useQueryClient();
  const scope = [...mimicKey, account];
  const id = typeof config.mimic_plan_id === "number" ? config.mimic_plan_id : 0;
  const [editing, setEditing] = useState(false);
  const sourceOnly = config.role === "primary" || config.role === "lookup";
  const plans = useQuery({queryKey: [...scope, "plans"], queryFn: mimicApi.plans, retry: false, enabled: !sourceOnly, gcTime: 0});
  const detail = useQuery({queryKey: [...scope, "plan", id], queryFn: () => mimicApi.plan(id), enabled: !!id, retry: false, gcTime: 0});
  const current = detail.data;
  function pin(record: MimicPlan) {
    void client.invalidateQueries({queryKey: [...scope, "plans"]});
    onChange({mimic_plan_id: record.id});
    setEditing(false);
  }
  return <section className="min-w-0 space-y-3 rounded-lg border border-line bg-bg-base p-3 text-xs text-ink-secondary">
    <header className="flex items-center gap-2 font-semibold text-ink-primary">
      <Dna size={18} className="text-brand-600 dark:text-brand-300" />
      <h3 className="text-sm">{tr("Mimic · Aprender con ejemplos", "Mimic · Learn from examples")}</h3>
    </header>
    {!sourceOnly && !editing && (!!id || !!plans.data?.length) && <label className="block">
      <span className="label">{tr("Versión de Mimic", "Mimic version")}</span>
      <select className="input w-full" value={id} onChange={e => onChange({mimic_plan_id: Number(e.target.value) || null})}>
        <option value={0}>{tr("Nueva receta", "New recipe")}</option>
        {current && !plans.data?.some(p => p.id === id) && <option value={id}>{current.name} · v{current.version}</option>}
        {plans.data?.map(p => <option key={p.id} value={p.id}>{p.name} · v{p.version}</option>)}
      </select>
    </label>}
    {detail.isLoading && <p role="status">{tr("Cargando receta…", "Loading recipe…")}</p>}
    {(plans.error || detail.error) && <p role="alert" className={alert}>
      {friendlyErrorMessage(plans.error || detail.error, tr("Revisa la receta.", "Check the recipe."))}</p>}
    {!editing && current && <SavedRecipe key={`saved-${id}`} plan={current} role={config.role} edit={() => setEditing(true)} />}
    {!sourceOnly && (!id || editing) && <RecipeEditor key={`editor-${id}`} scope={scope} seed={current}
      pin={pin} cancel={id ? () => setEditing(false) : undefined} />}
  </section>;
}

export function MimicNodeConfig(props: Props) {
  const tr = useTr();
  const { user } = useAuth();
  const access = useQuery({queryKey: DEVELOPMENT_CONSOLE_KEY, queryFn: DevelopmentNodesApi.console, retry: false,
    refetchOnMount: "always", refetchOnWindowFocus: "always"});
  // Gate the initial render on a fresh grant. Subsequent focus checks leave
  // the editor mounted, preserving its draft unless the grant is lost.
  if (access.isPending || !access.isFetchedAfterMount) {
    return <p role="status">{tr("Comprobando permisos…", "Checking access…")}</p>;
  }
  const revisions = mimicRevisions(access.data);
  const revision = props.config.development_revision;
  if (access.isError || typeof revision !== "number" || !revisions.includes(revision)) {
    return <p role="alert">{tr("Esta revisión está bloqueada. Revisa la consola de nodos de desarrollo.",
      "This revision is locked. Check the development nodes console.")}</p>;
  }
  const account = user?.id ?? "desktop";
  return <>
    {revisions.length > 1 && !props.config.role && !props.config.mimic_plan_id && <label className="block">
      <span className="label">{tr("Modo de Mimic", "Mimic mode")}</span>
      <select className="input w-full" value={revision} onChange={e => props.onChange({development_revision: Number(e.target.value), mimic_plan_id: null})}>
        <option value={1}>{tr("Aprender con ejemplos", "Learn from examples")}</option>
        <option value={2}>{tr("Aprendizaje con varias fuentes", "Multi-source learning")}</option>
      </select>
    </label>}
    {revision === 2 ? <Suspense fallback={<p role="status">{tr("Cargando Mimic…", "Loading Mimic…")}</p>}>
      <MimicV2Config key={account} {...props} account={account} />
    </Suspense> : <PrivateRecipe key={account} {...props} account={account} />}
  </>;
}
