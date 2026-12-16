import { NexoShortcut } from "./NexoHost";
import { useState } from "react";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Dna, Minus, Plus } from "lucide-react";

import { friendlyErrorMessage } from "../../../../lib/errors";
import { useTr } from "../../../../lib/i18n";
import type { MimicRef, MimicSource } from "../../../../lib/mimic";
import { canUseLatest, distinguishFiles, emptyRef, keyOf, mimicV2, mimicV2Key, newPair, readyPairs,
  type Application, type Pair, type Recipe } from "../../../../lib/mimicV2";
import { NativeWorkflow, StepList, ValidationReport } from "./MimicReview";
import { Lab, Performance, ReviewRules, Trace, type DemoMode } from "./MimicV2Review";
import { PrivateAudit, ScaleAudit } from "./MimicV2Audit";
import { assignedUploadKey, Files, Inputs, sourceName } from "./MimicV2Sources";

type Props = { config: Record<string, unknown>; onChange: (patch: Record<string, unknown>) => void;
  applyPlan?: (patch: Record<string, unknown>) => void; account: string | number };
type Scope = (string | number)[];
const card = "min-w-0 space-y-2 rounded-md border border-line bg-bg-panel p-2.5";
const alert = "break-words text-rose-700 dark:text-rose-300";
const options = { gcTime: 0, retry: false, refetchOnWindowFocus: false };

function Preferences({ enabled, change, count, confirm, setConfirm, forget }: {
  enabled: boolean; change: (v: boolean) => void; count?: number; confirm: boolean; setConfirm: (v: boolean) => void;
  forget: () => void;
}) {
  const tr = useTr();
  return <div className="space-y-1.5">
    <div className="flex flex-wrap justify-between gap-1">
      <label className="flex items-center gap-1.5">
        <input type="checkbox" checked={enabled} onChange={e => {setConfirm(false); change(e.target.checked);}} />
        {tr("Usar mis preferencias", "Use my preferences")}
      </label>
      {enabled && !!count && !confirm && <button type="button" className="underline" onClick={() => setConfirm(true)}>
        {tr("Olvidar preferencias", "Forget preferences")}</button>}
    </div>
    <p>{enabled ? tr("Mimic usa tus elecciones al fijar versiones para sugerir reglas en casos similares.",
      "Mimic uses choices made when pinning versions to suggest rules in similar cases.") :
      tr("Las preferencias no se consultarán ni se actualizarán.", "Preferences will not be used or updated.")}</p>
    {confirm && <div className="space-y-1 rounded-md border border-line p-2">
      <p>{tr(`Se borrarán tus preferencias (${count}). Las recetas se conservarán.`,
        `Your preferences (${count}) will be erased. Recipes will be preserved.`)}</p>
      <button type="button" className="btn-secondary" onClick={forget}>{tr("Confirmar olvido", "Confirm removal")}</button>
      <button type="button" className="ml-2 underline" onClick={() => setConfirm(false)}>{tr("Cancelar", "Cancel")}</button>
    </div>}
  </div>;
}

function Editor({ scope, seed, pin, cancel, sources, refresh, fetching, canApply }: {
  scope: Scope; seed?: Recipe; pin: (recipe: Recipe, applyHere: boolean) => void; cancel?: () => void; canApply: boolean;
  sources: MimicSource[]; refresh: () => Promise<unknown>; fetching: boolean;
}) {
  const tr = useTr();
  const client = useQueryClient();
  const [examples, setExamples] = useState<Pair[]>(() => seed?.examples ?? [newPair()]);
  const [instruction, setInstruction] = useState("");
  const [deepSearch, setDeepSearch] = useState(seed?.deep_search === true);
  const [personal, setPersonal] = useState(true);
  const [confirm, setConfirm] = useState(false);
  const [chosen, choose] = useState("");
  const [replaces, setReplaces] = useState("");
  const [holdout, setHoldout] = useState<Pair>(() => seed?.holdout ?? newPair());
  const [application, setApplication] = useState<Application>(() => seed?.application ?? {inputs: [emptyRef()], latest: false});
  const [name, setName] = useState(seed?.name ?? "");
  const [strategy, setStrategy] = useState("");
  const [advanced, setAdvanced] = useState(false);
  const guided = canApply && !advanced;

  const memory = useQuery({...options, queryKey: [...scope, "memory"], queryFn: mimicV2.memory, enabled: personal});
  const forget = useMutation({gcTime: 0, mutationFn: mimicV2.forget, onSuccess: () => {
    client.setQueryData([...scope, "memory"], {count: 0});
    setConfirm(false);
    clearSearch();
  }});
  const learn = useMutation({gcTime: 0, mutationFn: mimicV2.learn, onSuccess: data =>
    choose(data.candidates.length === 1 ? data.candidates[0].id : "")});
  const validate = useMutation({gcTime: 0, mutationFn: mimicV2.validate, onSuccess: data =>
    setStrategy((data.strategies.find(s => s.recommended) ?? data.strategies[0])?.id ?? "")});
  const save = useMutation({gcTime: 0, mutationFn: mimicV2.pin});
  const uploading = useIsMutating({mutationKey:assignedUploadKey}) > 0;
  const busy = uploading || learn.isPending || validate.isPending || save.isPending || forget.isPending;
  const error = forget.error || learn.error || validate.error || save.error;
  const discovery = learn.data;
  const report = validate.data;
  const slots = examples[0].inputs.length;
  const available = new Set(sources.map(keyOf));
  const training = {examples, instruction: instruction.trim(), use_memory: personal, deep_search: deepSearch};
  const ready = readyPairs(examples, available);
  const payload = discovery && chosen && readyPairs(examples, available, holdout, application)
    ? {...training, holdout, application, candidate_id: chosen, fingerprint: discovery.fingerprint,
      ...(personal && deepSearch && replaces ? {replaces} : {})} : null;

  function clearReview() {
    validate.reset(); save.reset(); setStrategy("");
  }
  function clearSearch() {
    learn.reset(); choose(""); setReplaces(""); clearReview();
  }
  function changeExamples(items: Pair[]) {
    setExamples(items); clearSearch();
  }
  function changeInputs(inputs: MimicRef[]) {
    setApplication({inputs, latest: application.latest && canUseLatest(inputs)}); clearReview();
  }
  // One position denotes the same logical input across every example, the
  // independent check and the application. Preserve the other positions.
  function resize(add: boolean) {
    const adjust = (refs: MimicRef[]) => add ? [...refs, emptyRef()] : refs.slice(0, -1);
    changeExamples(examples.map(pair => ({...pair, inputs: adjust(pair.inputs)})));
    setHoldout({...holdout, inputs: adjust(holdout.inputs)});
    changeInputs(adjust(application.inputs));
  }
  function changeExample(index: number, patch: Partial<Pair>) {
    changeExamples(examples.map((pair, i) => index === i ? {...pair, ...patch} : pair));
  }
  const firstInput = sources.find(source => keyOf(source) === keyOf(examples[0].inputs[0]));
  const expected = sources.find(source => keyOf(source) === keyOf(examples[0].expected));
  const recipeName = name.trim() || Array.from(`Mimic · ${firstInput?.node ?? ""} → ${expected?.node ?? ""}`).slice(0,160).join("");
  function saveRecipe(applyHere: boolean) {
    if (!payload || !report?.exact || !strategy) return;
    save.mutate({...payload, name:applyHere ? recipeName : name.trim(), strategy, validation_fingerprint:report.fingerprint},
      {onSuccess: recipe => pin(recipe, applyHere)});
  }
  return <fieldset className="min-w-0 space-y-3" disabled={busy}>
    {cancel && <div className="flex items-center justify-between gap-1">
      <strong>{tr("Preparando otra versión", "Preparing another version")}</strong>
      <button type="button" className="underline" onClick={cancel}>{tr("Volver a la versión fijada", "Back to pinned version")}</button>
    </div>}
    {canApply && <button type="button" className="underline" onClick={() => setAdvanced(value => !value)}>
      {guided ? tr("Configuración avanzada","Advanced configuration") : tr("Volver al modo guiado","Back to guided mode")}
    </button>}
    {!guided && <Files sources={sources} refresh={refresh} loading={fetching} deleted={clearSearch} />}
    <div className={card}>
      <h4 className="font-semibold text-ink-primary">{tr("1. Enseña el resultado esperado", "1. Teach the expected result")}</h4>
      <p>{guided ? tr("Carga o elige los datos originales y cómo deben quedar. Los archivos se guardan en tu perfil privado.",
        "Upload or choose the original data and its expected output. Files are stored in your private profile.") :
        tr("Elige de una a cuatro entradas y un resultado. Mantén el orden de las fuentes. Cada tabla de ejemplo admite hasta 5.000 filas y 32 columnas.",
          "Choose one to four inputs and a result. Keep the source order. Each sample table supports up to 5,000 rows and 32 columns.")}</p>
      {(!guided || slots > 1) && <div className="flex flex-wrap gap-2">
        {slots < 4 && <button type="button" className="btn-secondary" onClick={() => resize(true)}>
          <Plus size={13} />{tr("Agregar fuente", "Add source")}</button>}
        {slots > 1 && <button type="button" className="btn-secondary" onClick={() => resize(false)}>
          <Minus size={13} />{tr("Quitar última fuente", "Remove last source")}</button>}
      </div>}
      {examples.map((pair, i) => <div key={i} className="space-y-1 border-t border-line pt-2">
        <Inputs title={tr(`Ejemplo ${i + 1}`, `Example ${i + 1}`)} sources={sources} inputs={pair.inputs}
          refresh={guided ? refresh : undefined}
          change={inputs => changeExample(i, {inputs})}
          output={{value: pair.expected, change: expected => changeExample(i, {expected})}} />
        {examples.length > 1 && <button type="button" className="underline"
          onClick={() => changeExamples(examples.filter((_, j) => j !== i))}>
          {tr(`Quitar ejemplo ${i + 1}`, `Remove example ${i + 1}`)}</button>}
      </div>)}
      {examples[0]?.inputs.length > 1 && <NexoShortcut sources={examples[0].inputs} />}
      {!ready && examples.every(p => p.inputs.every(keyOf) && keyOf(p.expected)) &&
        <p role="alert">{tr("Elige entradas distintas en cada conjunto. Reserva cada resultado exclusivamente para ese ejemplo.",
          "Use distinct inputs within a set. Reserve each expected result for its own example.")}</p>}
      {examples.length < 4 && <button type="button" className="btn-secondary" onClick={() => changeExamples([...examples, newPair(slots)])}>
        <Plus size={14} />{tr("Agregar ejemplo", "Add example")}</button>}
      <label className="block"><span className="label">{tr("Instrucción opcional", "Optional instruction")}</span>
        <textarea value={instruction} rows={2} maxLength={500} className="input w-full resize-y"
          placeholder={tr("Ej. conserva el registro más reciente por cliente", "E.g. latest record per customer")}
          onChange={e => {setInstruction(e.target.value); clearSearch();}} />
      </label>
      {!guided && <><div className="space-y-1.5">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={deepSearch} onChange={e => {setDeepSearch(e.target.checked); clearSearch();}} />
          {tr("Búsqueda profunda", "Deep search")}
        </label>
        <p>{tr("Amplía la búsqueda por etapas si hace falta. Puede explorar hasta 12 pasos intermedios según el tamaño y el progreso.",
          "Deepen the search as needed. Up to 12 intermediate steps depending on sample size and progress.")}</p>
      </div>
      <Preferences enabled={personal} change={value => {setPersonal(value); clearSearch(); forget.reset();}}
        count={memory.data?.count} confirm={confirm} setConfirm={setConfirm} forget={() => forget.mutate()} />
      {personal && memory.isError && <p role="alert">{tr("No se pudieron consultar tus preferencias.", "Could not load preferences.")}</p>}
      {forget.isSuccess && <p role="status">{tr("Preferencias eliminadas.", "Preferences deleted.")}</p>}
      </>}
      {!discovery && <button type="button" className="btn-primary" disabled={!ready || fetching}
        onClick={() => learn.mutate(training)}>{learn.isPending ? tr("Aprendiendo…", "Learning…") : tr("Aprender reglas", "Learn rules")}</button>}
    </div>
    {discovery && <div className={card}>
      <h4 className="font-semibold text-ink-primary">{tr("2. Revisa la regla", "2. Review the rule")}</h4>
      <ReviewRules discovery={discovery} chosen={chosen} personal={personal} choose={id => {choose(id); setReplaces(""); clearReview();}} />
      {deepSearch && personal && chosen && discovery.candidates.length > 1 && <label className="block">
        <span className="label">{tr("Regla que estás corrigiendo", "Rule you are correcting")}</span>
        <select className="input w-full" value={replaces}
          onChange={e => {setReplaces(e.target.value); clearReview();}}>
          <option value="">{tr("Ninguna", "None")}</option>
          {discovery.candidates.map(({id}, i) => id !== chosen && <option key={id} value={id}>
            {tr(`Regla ${i + 1}`, `Rule ${i + 1}`)}</option>)}
        </select>
        <span className="mt-1 block">{tr(
          "Opcional. Al fijar la versión, Mimic recordará qué operación preferiste y cuál descartaste para sugerir reglas en otros procesos.",
          "Optional. When pinned, Mimic remembers the operation you chose and the one you rejected to suggest rules in other processes.")}</span>
      </label>}
    </div>}
    {chosen && discovery && <>
      <div className={card}>
        <h4 className="font-semibold text-ink-primary">{tr("3. Comprueba con otro caso", "3. Check on a separate case")}</h4>
        <p>{tr("Usa datos reservados y su resultado esperado. Este caso se mantiene fuera del aprendizaje.",
          "Use held-out inputs and their expected result. This case is kept out of learning.")}</p>
        <Inputs title={tr("Validación", "Validation")} sources={sources} inputs={holdout.inputs}
          refresh={guided ? refresh : undefined}
          change={inputs => {setHoldout({...holdout, inputs}); clearReview();}}
          output={{value: holdout.expected, change: expected => {setHoldout({...holdout, expected}); clearReview();}}} />
      </div>
      <div className={card}>
        <h4 className="font-semibold text-ink-primary">{tr("4. Elige dónde aplicar la receta", "4. Choose where to apply the recipe")}</h4>
        <Inputs title={tr("Aplicación", "Application")} sources={sources} inputs={application.inputs}
          change={changeInputs} refresh={guided ? refresh : undefined} />
        <label className="flex items-center gap-2">
          <input type="checkbox" disabled={!canUseLatest(application.inputs)} checked={application.latest}
            onChange={e => {setApplication({...application, latest: e.target.checked}); clearReview();}} />
          {tr("Usar la publicación más reciente", "Use the latest publication")}
        </label>
        {(!guided || application.latest) && <p>{application.latest ? tr("Cada ejecución buscará los datos más recientes de los mismos nodos.",
          "Each run looks for the latest data from the same nodes.") :
          tr("Las entradas quedan fijas. Para actualizarlas al ejecutar, elige solo publicaciones y activa la opción.",
            "The inputs stay fixed. To refresh them on each run, use only publications and enable this option.")}</p>}
        {!payload && holdout.inputs.every(keyOf) && keyOf(holdout.expected) && application.inputs.every(keyOf) && <p role="alert">
          {tr("Comprueba las fuentes. Evita entradas repetidas en el mismo conjunto y separa los resultados de las entradas.",
            "Check the sources. Avoid duplicate inputs within each set and keep results separate from inputs.")}</p>}
        {!report && <button type="button" className="btn-primary" disabled={!payload || fetching} onClick={() => payload && validate.mutate(payload)}>
          {validate.isPending ? tr("Validando…", "Validating…") : tr("Validar regla", "Validate rule")}</button>}
      </div>
      {report && (guided ? <>
        <ValidationReport report={report} />
        <details className="rounded-md border border-line p-2">
          <summary className="cursor-pointer">{tr("Estrategia y rendimiento","Strategy and performance")}</summary>
          <Performance report={report} selected={strategy} select={id => {setStrategy(id); save.reset();}} compact />
        </details>
      </> : <Performance report={report} selected={strategy} select={id => {setStrategy(id); save.reset();}} />)}
      {payload && report?.exact && <>
        {!guided && <><label className="block"><span className="label">{tr("Nombre de la receta", "Recipe name")}</span>
          <input value={name} className="input w-full" maxLength={160} onChange={e => {setName(e.target.value); save.reset();}} />
        </label>
        <p>{tr("La versión se guarda en tu cuenta al fijarla. Guarda la configuración del nodo para usarla en el flujo.",
          "Pinning saves this version to your account. Save the node configuration to use it in this workflow.")}</p>
        <button type="button" className={canApply ? "btn-secondary" : "btn-primary"} disabled={!name.trim() || !strategy || fetching}
          onClick={() => saveRecipe(false)}>
          {save.isPending ? tr("Verificando…", "Checking…") : tr("Fijar versión", "Pin version")}</button>
        </>}
        {canApply && <button type="button" className="btn-primary" disabled={!strategy || fetching}
          onClick={() => saveRecipe(true)}>{save.isPending ? tr("Aplicando…","Applying…") :
            tr("Usar en este flujo","Use in this workflow")}</button>}
      </>}
    </>}
    {error && <p role="alert" className={alert}>{friendlyErrorMessage(error, tr("Revisa los ejemplos.", "Check the examples."))}</p>}
    {(save.isError || validate.isError) && <button type="button" className="underline" onClick={clearSearch}>
      {tr("Recalcular desde los ejemplos", "Recalculate from examples")}</button>}
  </fieldset>;
}

function Pinned({ recipe, role, edit, sources, loading, refresh }: {
  recipe: Recipe; role: string; edit: () => void; sources: MimicSource[];
  loading: boolean; refresh: () => Promise<unknown>;
}) {
  const tr = useTr();
  return <>
    <div className={card}>
      <h4 className="break-words font-semibold text-ink-primary">{recipe.name} · v{recipe.version}</h4>
      {role && <p>{tr("Etapa de solo lectura del flujo privado.", "Read-only private workflow stage.")}</p>}
      {recipe.deep_search && <p className="font-medium text-brand-700 dark:text-brand-300">{tr("Búsqueda profunda", "Deep search")}</p>}
      <StepList steps={recipe.steps} />
      <Trace stages={recipe.trace} />
      <p className="border-t border-line pt-1 font-medium">{recipe.application.latest ?
        tr("Publicación más reciente de cada nodo", "Latest publication from each node") :
        tr("Entradas fijas", "Fixed inputs")}</p>
      <ol>{recipe.application.inputs.map((ref, i) => {
        const item = sources.find(s => keyOf(s) === keyOf(ref));
        return <li className="break-words" key={i}>{i + 1}. {item ? sourceName(item) :
          tr("Fuente sin identificar", "Unidentified source")}</li>;
      })}</ol>
    </div>
    <Performance report={recipe.report} selected={recipe.strategy} />
    {!role && <>
      <button type="button" className="btn-secondary" onClick={edit}>
        {tr("Preparar otra versión", "Prepare another version")}</button>
      <NativeWorkflow plan={recipe} clientApi={mimicV2} />
      {recipe.scale_supported && <ScaleAudit key={recipe.id} planId={recipe.id} sources={sources} />}
      <PrivateAudit planId={recipe.id} width={recipe.application.inputs.length}
        sources={sources} loading={loading} refresh={refresh} />
    </>}
  </>;
}

export default function MimicV2Config({ config, onChange, applyPlan, account }: Props) {
  const tr = useTr();
  const client = useQueryClient();
  const scope = [...mimicV2Key, account];
  const id = typeof config.mimic_plan_id === "number" ? config.mimic_plan_id : 0;
  const role = typeof config.role === "string" ? config.role : "";
  const [editing, setEditing] = useState(false);
  const [demo, setDemo] = useState<DemoMode | null>(null);
  const plans = useQuery({...options, queryKey: [...scope, "plans"], queryFn: mimicV2.plans, enabled: !role});
  const detail = useQuery({...options, queryKey: [...scope, "plan", id], queryFn: () => mimicV2.plan(id), enabled: !!id});
  const sources = useQuery({...options, queryKey: [...scope, "sources"], queryFn: mimicV2.sources, select: distinguishFiles});
  const current = detail.data;
  const error = plans.error || detail.error || sources.error;
  function pin(recipe: Recipe, applyHere: boolean) {
    client.setQueryData([...scope, "plan", recipe.id], recipe);
    void client.invalidateQueries({queryKey: [...scope, "plans"]});
    void client.invalidateQueries({queryKey: [...scope, "memory"]});
    if (applyHere && applyPlan) applyPlan({mimic_plan_id:recipe.id});
    else {onChange({mimic_plan_id: recipe.id}); setEditing(false);}
  }
  return <section aria-label={tr("Mimic revisión 2", "Mimic revision 2")}
    className="min-w-0 space-y-3 rounded-lg border border-line bg-bg-base p-3 text-xs text-ink-secondary">
    <header className="flex items-center gap-2 font-semibold text-ink-primary">
      <Dna size={18} className="text-brand-600 dark:text-brand-300" />
      <h3 className="text-sm">{tr("Mimic · Aprendizaje con varias fuentes", "Mimic · Multi-source learning")}</h3>
    </header>
    {!role && <Lab scope={scope} demo={demo} setDemo={setDemo} />}
    <div hidden={demo !== null} className="min-w-0 space-y-3">
      {!role && !editing && (!!id || !!plans.data?.length) && <label className="block">
        <span className="label">{tr("Versión de Mimic", "Mimic version")}</span>
        <select className="input w-full" value={id} onChange={e => onChange({mimic_plan_id: Number(e.target.value) || null})}>
          <option value={0}>{tr("Nueva receta", "New recipe")}</option>
          {id > 0 && !plans.data?.some(p => p.id === id) && <option value={id}>
            {current ? current.name + " · v" + current.version : "#" + id}</option>}
          {plans.data?.map(p => <option key={p.id} value={p.id}>{p.name} · v{p.version}</option>)}
        </select>
      </label>}
      {detail.isLoading && <p role="status">{tr("Cargando receta…", "Loading recipe…")}</p>}
      {error && <p role="alert" className={alert}>
        {friendlyErrorMessage(error, tr("Revisa las fuentes y la receta.", "Check the sources and recipe."))}</p>}
      {!editing && current && <Pinned key={`saved-${id}`} recipe={current} role={role} sources={sources.data ?? []}
        loading={sources.isFetching} refresh={() => sources.refetch()} edit={() => setEditing(true)} />}
      {!role && (!id || editing) && <Editor key={`editor-${id}`} scope={scope} seed={current}
        sources={sources.data ?? []} refresh={() => sources.refetch()} fetching={sources.isFetching}
        pin={pin} canApply={Boolean(applyPlan)} cancel={id ? () => setEditing(false) : undefined} />}
    </div>
  </section>;
}
