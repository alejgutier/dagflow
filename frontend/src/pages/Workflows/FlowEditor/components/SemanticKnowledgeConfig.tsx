import { NexoSemanticShortcut } from "./NexoHost";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Network, Search } from "lucide-react";
import { friendlyErrorMessage } from "../../../../lib/errors";
import { useTr } from "../../../../lib/i18n";
import { sourceKey, sourceRef, type Source } from "../../../../lib/semanticDataset";
import { eventTypes, fromProposal, knowledgeApi, knowledgeKey, ready, type EventLabel, type KnowledgePlan,
  type KnowledgeReport } from "../../../../lib/semanticKnowledge";
import { enterpriseApi, studyKey, studyValid, type Study, type StudyProposal, type StudyReport } from "../../../../lib/semanticEnterprise";
import { contextApi, accountKey, type ContextProposal } from "../../../../lib/semanticContext";
import { ExternalCatalog, ValidationPanel } from "./SemanticContextControls";
import { ContextHints, ContextQuestions, PlanActions } from "./SemanticContextPanels";
import { EnterpriseSettings, ImpalaTracking } from "./SemanticEnterpriseControls";
import { StudyFields, ExperimentPanel, EnterpriseDemo } from "./SemanticEnterprisePanels";
import { Evidence } from "./SemanticDatasetConfig";
import { ColumnPicker, DatasetFields, SemanticDictionary, SourcePicker } from "./SemanticDatasetFields";
import { KnowledgeDemo, KnowledgeReview, Reasoning } from "./SemanticKnowledgePanels";

function hasExperiment(value: object): value is StudyReport {
  return "experiment" in value && "derived_stats" in value;
}

function LabelFields({ plan, sources, suggested, change }: {
  plan: KnowledgePlan; sources: Source[]; suggested: EventLabel | null; change: (value: KnowledgePlan) => void;
}) {
  const tr = useTr();
  const events = plan.events;
  const source = events ? sources.find(s => sourceKey(s) === sourceKey(events)) : undefined;
  const types = eventTypes(source);
  const empty = { ...sourceRef(), entity_column: "", event_at_column: "", filter_column: null, filter_value: null };
  function switchLabel(generate: boolean) {
    if (generate === !!events) return;
    change({ ...plan, events: generate ? suggested ?? empty : null, task: "auto",
      observations: { ...plan.observations, target_column: generate ? "semantic_target" : "" } });
  }
  return <div className="space-y-2 rounded-md border border-line p-2">
    <label className="block"><span className="label">{tr("Origen de la etiqueta", "Target source")}</span>
      <select className="input w-full" value={events ? "events" : "existing"} onChange={e => switchLabel(e.target.value === "events")}>
        <option value="existing">{tr("Columna existente", "Existing column")}</option>
        <option value="events">{tr("Generar desde eventos", "Generate from events")}</option>
      </select>
    </label>
    {events ? <>
      <p>{tr("Se asigna 1 si ocurre un evento después del corte y hasta el final del horizonte, incluido. En otro caso, 0. Confirma que el registro cubre todo el periodo.",
        "A matching event after cutoff through the end of the horizon counts as 1, otherwise 0. Confirm full event coverage.")}</p>
      <SourcePicker sources={sources.filter(s => sourceKey(s) === sourceKey(events) || (sourceKey(s) !== sourceKey(plan.observations)
        && !plan.histories.some(h => sourceKey(h) === sourceKey(s))))}
        value={sourceKey(events)} label={tr("Fuente de eventos", "Event source")}
        change={s => {
          const candidates = eventTypes(s);
          change({ ...plan, events: { ...empty, ...sourceRef(s), filter_column: candidates.length === 1 ? candidates[0] : null } });
        }} />
      <div className="grid grid-cols-2 gap-2">
        <ColumnPicker source={source} value={events.entity_column} label={tr("Entidad del evento", "Event entity")}
          change={entity_column => change({ ...plan, events: { ...events, entity_column } })} />
        <ColumnPicker source={source} value={events.event_at_column} label={tr("Fecha del evento", "Event date")}
          change={event_at_column => change({ ...plan, events: { ...events, event_at_column } })} />
      </div>
      <ColumnPicker source={source} value={events.filter_column ?? ""}
        label={types.length ? tr("Tipo de evento requerido", "Required event type") : tr("Filtrar por columna (opcional)", "Filter by column (optional)")}
        blocked={[events.entity_column, events.event_at_column, ...(types.length ? Object.keys(source?.schema ?? {}).filter(k => !types.includes(k)) : [])]}
        change={column => change({ ...plan, events: { ...events, filter_column: column || null, filter_value: null } })} />
      {events.filter_column && <label className="block"><span className="label">{tr("Valor exacto del evento", "Exact event value")}</span>
        <input className="input w-full" maxLength={512} value={events.filter_value ?? ""}
          onChange={e => change({ ...plan, events: { ...events, filter_value: e.target.value } })} />
      </label>}
    </> : <label className="block"><span className="label">{tr("Evaluación", "Evaluation")}</span>
      <select className="input w-full" value={plan.task} onChange={e => change({ ...plan, task: e.target.value as KnowledgePlan["task"] })}>
        <option value="auto">{tr("Detectar según la etiqueta", "Infer from target")}</option>
        <option value="classification">{tr("Clasificación", "Classification")}</option>
        <option value="regression">{tr("Regresión", "Regression")}</option>
      </select>
    </label>}
  </div>;
}

function GuidedDataset({proposal, plan, report, confirm}: {
  proposal: ContextProposal; plan: Study; report?: KnowledgeReport; confirm: (objective: string) => void;
}) {
  const tr = useTr();
  const population = proposal.sources.find(source => sourceKey(source) === sourceKey(plan.observations));
  const variables = [...plan.histories.flatMap(history => history.features.map(feature => feature.output)),
    ...(plan.derived ?? []).map(feature => feature.output)];
  return <section className="space-y-2 rounded-lg border border-line bg-bg-panel p-3" aria-label={tr("Propuesta de dataset","Dataset proposal")}>
    <h4 className="font-semibold text-ink-primary">{report ? tr("Dataset revisado","Dataset reviewed") : tr("Propuesta de dataset","Dataset proposal")}</h4>
    {plan.objective && <p>{plan.objective}{plan.entity && ` · ${plan.entity}`}
      {plan.horizon_days ? tr(` · ${plan.horizon_days} días`,` · ${plan.horizon_days} days`) : ""}</p>}
    {population && <p>{tr("Población","Population")} · {population.workflow} / {population.node}</p>}
    {variables.length > 0 && <p className="break-words">{tr("Variables","Features")} · {variables.slice(0,6).join(", ")}
      {variables.length > 6 && tr(` y ${variables.length - 6} más`,` and ${variables.length - 6} more`)}</p>}
    {report && <p className="tabular-nums">
      {tr(`${report.validation.rows} filas · ${report.validation.features.length} variables de historial`,
        `${report.validation.rows} rows · ${report.validation.features.length} historical features`)}
      {report.labels && tr(` · ${report.labels.positives} casos positivos`,` · ${report.labels.positives} positive cases`)}
    </p>}
    {report && hasExperiment(report) && report.experiment.reason &&
      <p className="text-amber-800 dark:text-amber-200">{report.experiment.reason}</p>}
    {proposal.missing.length > 0 && <p className="break-words">{tr("Faltantes","Missing")} · {proposal.missing.slice(0,3).join(", ")}
      {proposal.missing.length > 3 && tr(` y ${proposal.missing.length - 3} más`,` and ${proposal.missing.length - 3} more`)}</p>}
    <ContextQuestions info={proposal.understanding} confirm={confirm} />
  </section>;
}

export function SemanticKnowledgeConfig({ config, onChange, applyPlan, enterprise = false, context = false }: {
  enterprise?: boolean; context?: boolean;
  config: Record<string, unknown>; onChange: (patch: Record<string, unknown>) => void;
  applyPlan?: (patch: Record<string, unknown>) => void;
}) {
  const tr = useTr();
  const client = useQueryClient();
  const field = context ? "context_plan_id" : enterprise ? "enterprise_plan_id" : "knowledge_plan_id";
  const id = typeof config[field] === "number" ? config[field] : 0;
  const api: typeof knowledgeApi = context ? contextApi : enterprise ? enterpriseApi : knowledgeApi;
  const queryRoot = context ? accountKey() : enterprise ? studyKey : knowledgeKey;
  const plans = useQuery({ queryKey: queryRoot, queryFn: api.plans, retry: false });
  const current = useQuery({ queryKey: [...queryRoot, id], queryFn: () => api.plan(id), enabled: id > 0, retry: false });
  const pinned = id ? current.data : null;
  const [editing, setEditing] = useState(!id);
  const [question, setQuestion] = useState("");
  const [catalogEpoch, setCatalogEpoch] = useState(0);
  const [demo, setDemo] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const guided = context && Boolean(applyPlan) && !advanced;
  const [impala, setImpala] = useState(false);
  const [connection, setConnection] = useState(0);
  const [database, setDatabase] = useState("");
  const [tables, setTables] = useState("");
  const [draft, setDraft] = useState<KnowledgePlan | null>(null);
  const [restored, setRestored] = useState<boolean | null>(null);
  const connections = useQuery({ queryKey: [...queryRoot, "connections"], queryFn: api.connections,
    enabled: editing && impala, retry: false });
  const preview = useMutation({ mutationFn: api.preview });
  const pin = useMutation({ mutationFn: ({plan, fingerprint}: Parameters<typeof api.pin>[0] & {applyHere?: boolean}) =>
    api.pin({plan, fingerprint}), onSuccess: (data, {applyHere}) => {
    client.setQueryData([...queryRoot, data.id], data);
    void client.invalidateQueries({ queryKey: queryRoot, exact: true });
    const patch = {[field]:data.id};
    if (applyHere && applyPlan) applyPlan(patch);
    else {
      onChange(patch);
      setEditing(false);
      setDraft(null);
    }
  } });
  function change(plan: KnowledgePlan | null) {
    preview.reset();
    pin.reset();
    setDraft(plan);
  }
  const discover = useMutation({
    mutationFn: ({ input }: { input: Parameters<typeof contextApi.discover>[0]; restore?: boolean }) => api.discover(input),
    onSuccess: (proposal, { input, restore }) => {
      const next = fromProposal(proposal, input.question, restore && pinned ? pinned : undefined);
      const same = restore && pinned ? next.observations === pinned.observations : null;
      setRestored(same);
      if (enterprise) {
        const result = proposal as StudyProposal;
        const previous = same ? pinned as (Study & typeof pinned) | null : null;
        const study: Study = { ...next, name: pinned?.name ?? next.name, catalog_version: result.catalog_version,
          objective: previous?.objective ?? result.objective, entity: previous?.entity ?? result.entity, derived: previous?.derived ?? [] };
        change(study);
        if (guided && !input.impala && !(proposal as ContextProposal).understanding.ambiguous
            && ready(study, proposal.sources) && studyValid(study)) {
          preview.mutate(study);
        }
        return;
      }
      change({ ...next, name: pinned?.name ?? next.name });
    },
  });
  function reset() {
    setDemo(false);
    discover.reset();
    change(null);
  }
  const proposal = discover.data;
  const scope = impala ? { connection_id: connection, database: database.trim(), tables: tables.split(",").map(t => t.trim()).filter(Boolean) } : null;
  const invalidScope = scope && (!connections.data?.some(c => c.id === connection) || !scope.database || scope.tables.length > 12);
  const busy = discover.isPending || preview.isPending || pin.isPending;
  const error = plans.error || current.error || (editing && ((impala && connections.error) || discover.error || preview.error || pin.error));
  const ambiguous = context && !!(proposal as ContextProposal | undefined)?.understanding.ambiguous;
  const complete = Boolean(proposal && draft && ready(draft, proposal.sources) && (!enterprise || studyValid(draft as Study)));
  const example = tr("Quiero predecir la cancelación de clientes en los próximos 30 días usando uso mensual y antigüedad",
    "Predict which customers will leave in the next 30 days using monthly usage and tenure");
  function search() { propose(); }
  function propose(objective?: string) {
    change(null);
    discover.mutate({ input: { question: question.trim(), impala: scope, ...(objective ? { objective } : {}) } });
  }
  const settings = proposal && draft && <>
    {context && <ContextHints proposal={proposal as ContextProposal} plan={draft as Study} change={change} confirm={propose} />}
    <NexoSemanticShortcut plan={draft} />
    <Evidence proposal={proposal} />
    <Reasoning proposal={proposal} draft={draft} change={change} />
    {enterprise && <StudyFields plan={draft as Study} proposal={proposal as StudyProposal} change={change} />}
    {impala && !proposal.remote.length && <p>{tr("No se encontraron tablas disponibles.", "No available tables found.")}</p>}
    {restored === true && <p>{tr("Se conservaron las fuentes y cálculos de la versión fijada.", "Kept the sources and calculations of the pinned version.")}</p>}
    {restored === false && <p>{tr("Cambió el catálogo. Revisa la nueva propuesta.", "The catalog changed. Review the new proposal.")}</p>}
    {!!proposal.sources.length && <>
      <SemanticDictionary sources={proposal.sources} refresh={search} describe={api.describe} />
      <LabelFields plan={draft} suggested={proposal.events} sources={proposal.sources} change={change} />
      <DatasetFields plan={draft} generated={!!draft.events} change={updated => change({ ...draft, ...updated })}
        proposal={draft.events ? { ...proposal, sources: proposal.sources.filter(s => sourceKey(s) !== sourceKey(draft.events!)) } : proposal} />
    </>}
  </>;
  return <section className="space-y-3 rounded-lg border border-line bg-bg-base p-3 text-xs text-ink-secondary">
    <header className="flex items-center gap-2">
      <Network size={17} className="text-brand-600 dark:text-brand-300" />
      <h3 className="text-sm font-semibold text-ink-primary">{context ? tr("Semantic · Modelación asistida", "Semantic · Assisted modeling") : enterprise ? tr("Semantic · Laboratorio de modelación", "Semantic · Modeling lab") : tr("Semantic · Inteligencia semántica", "Semantic · Semantic intelligence")}</h3>
    </header>
    {(id > 0 || !!plans.data?.length) && <label className="block">
      <span className="label">{tr("Versión del nodo", "Pinned plan")}</span>
      <select className="input w-full" disabled={busy} value={id} onChange={e => {
        const next = Number(e.target.value);
        onChange({ [field]: next || null });
        reset();
        setEditing(!next);
        setQuestion("");
        setImpala(false);
      }}>
        <option value={0}>{tr("Nuevo dataset", "New dataset")}</option>
        {pinned && !plans.data?.some(p => p.id === pinned.id) && <option value={pinned.id}>{pinned.name} · v{pinned.version}</option>}
        {plans.data?.map(p => <option key={p.id} value={p.id}>{p.name} · v{p.version}</option>)}
      </select>
    </label>}
    {!editing && current.isLoading && <p role="status">{tr("Cargando plan…", "Loading plan…")}</p>}
    {!editing && pinned && <>
      <p className="break-words">{pinned.question}</p>
      {context && <PlanActions key={pinned.id} plan={pinned} />}
      {enterprise && hasExperiment(pinned) && <ExperimentPanel report={pinned} />}
      <KnowledgeReview plan={pinned} report={pinned} />
      <button type="button" className="btn-secondary" onClick={() => {
        reset();
        setQuestion(pinned.question);
        setImpala(false);
        setEditing(true);
        discover.mutate({ input: { question: pinned.question, impala: null }, restore: true });
      }}>{tr("Preparar otra versión", "Prepare another version")}</button>
    </>}
    {editing && <>
      <fieldset disabled={busy} className="min-w-0 space-y-2">
        {context && applyPlan && !demo && <button className="underline" type="button" onClick={() => setAdvanced(value => !value)}>
          {guided ? tr("Configuración avanzada","Advanced configuration") : tr("Volver al modo guiado","Back to guided mode")}</button>}
        {context && !guided && !demo && <><ExternalCatalog reset={() => { reset(); setCatalogEpoch(value => value + 1); }} /><ValidationPanel key={catalogEpoch} /></>}
        {enterprise && !context && !demo && <EnterpriseSettings reset={reset} />}
        <label className="block">
          <span className="label">{tr("¿Qué quieres modelar?", "What do you want to model?")}</span>
          <textarea className="input min-h-24 w-full" value={question} maxLength={2000} placeholder={example}
            onChange={e => { reset(); setQuestion(e.target.value); }} />
        </label>
        {!demo && (!guided || impala) && <label className="flex items-center gap-2">
          <input type="checkbox" checked={impala} onChange={e => { reset(); setImpala(e.target.checked); }} />
          {tr("Explorar Impala", "Explore Impala")}
        </label>}
        {impala && <div className="space-y-2 rounded-md border border-line p-2">
          <p>{tr("Se consultan nombres, tipos y comentarios con tu conexión ODBC. La pregunta se procesa localmente.",
            "Fetch names, types and comments using your ODBC connection. The question is processed locally.")}</p>
          {connections.isPending && <p role="status">{tr("Cargando conexiones…", "Loading connections…")}</p>}
          {connections.data?.length === 0 && <p>{tr("Configura una conexión activa de Impala ODBC en Conexiones.", "Set up an active Impala ODBC connection in Connections.")}</p>}
          <label className="block"><span className="label">{tr("Conexión Impala", "Impala connection")}</span>
            <select className="input w-full" value={connection} onChange={e => {
              reset(); setConnection(Number(e.target.value)); setDatabase(""); setTables("");
            }}>
              <option value={0}>{tr("Elige una conexión", "Select a connection")}</option>
              {connections.data?.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="block"><span className="label">{tr("Base de datos", "Database")}</span>
            <input className="input w-full" maxLength={128} value={database} onChange={e => { reset(); setDatabase(e.target.value); }} />
          </label>
          <label className="block"><span className="label">{tr("Tablas opcionales, separadas por coma (máximo 12)", "Optional comma-separated tables (up to 12)")}</span>
            <input className="input w-full" value={tables} onChange={e => { reset(); setTables(e.target.value); }} />
          </label>
          {scope && scope.tables.length > 12 && <p role="alert">{tr("Reduce la búsqueda a 12 tablas.", "Limit your search to 12 tables.")}</p>}
          {enterprise && !context && scope && <ImpalaTracking scope={scope} valid={!invalidScope} />}
        </div>}
        <div className="flex flex-wrap items-center gap-2">
          {!demo && <button type="button" className="btn-primary" disabled={!question.trim() || !!invalidScope} onClick={search}>
            <Search size={14} />{discover.isPending ? tr("Consultando…", "Searching…") : tr("Proponer dataset", "Propose dataset")}
          </button>}
          {!question && !demo && <button className="underline" type="button" onClick={() => setQuestion(example)}>{tr("Usar ejemplo", "Use example")}</button>}
          {!question && !impala && <button className="underline" type="button" aria-expanded={demo} onClick={() => setDemo(!demo)}>
            {demo ? tr("Cerrar demostración", "Close demo") : tr("Probar con datos sintéticos", "Try synthetic data")}
          </button>}
          {id > 0 && <button type="button" className="underline" onClick={() => setEditing(false)}>{tr("Volver al plan fijado", "Back to pinned plan")}</button>}
        </div>
        {demo && (context ? <EnterpriseDemo api={contextApi} queryRoot={accountKey()} /> : enterprise ? <EnterpriseDemo /> : <KnowledgeDemo />)}
        {!proposal && !demo && <p>{guided ? tr("Describe a quién o qué quieres predecir, qué debe ocurrir y en cuánto tiempo.",
          "Describe what you want to predict, for whom, and how far ahead.") :
          tr("Busca en los esquemas y el diccionario de tus publicaciones Parquet. La validación lee los datos de las fuentes elegidas.",
            "Search schemas and the dictionary of your published Parquet files. Validation reads the chosen sources.")}</p>}
        {proposal && draft && <>
          {guided ? <>
            <GuidedDataset proposal={proposal as ContextProposal} plan={draft as Study} report={preview.data} confirm={propose} />
            <details className="space-y-2 rounded-md border border-line p-2" open={!complete && !ambiguous && !!proposal.sources.length}>
              <summary className="cursor-pointer">{tr("Ajustar fuentes, etiqueta y variables","Adjust sources, target, and features")}</summary>
              {settings}
            </details>
          </> : settings}
          {!proposal.sources.length ? <p>{tr("Publica tu población con cortes, un historial y las etiquetas o eventos para construir el dataset.",
            "Publish a population with cutoffs, a history and labels or events to build the dataset.")}</p> :
            !preview.data && <button className="btn-primary" type="button" disabled={!complete || (guided && ambiguous)} onClick={() => preview.mutate(draft)}>
              {preview.isPending ? tr("Evaluando…", "Evaluating…") : tr("Validar dataset", "Validate dataset")}
            </button>}
        </>}
      </fieldset>
      {preview.data && draft && <>
        {guided ? <details className="space-y-2 rounded-md border border-line p-2">
          <summary className="cursor-pointer">{tr("Ver validación y evaluación temporal","View validation and temporal evaluation")}</summary>
          {hasExperiment(preview.data) && <ExperimentPanel report={preview.data} />}
          <KnowledgeReview plan={draft} report={preview.data} />
        </details> : <>
          {enterprise && hasExperiment(preview.data) && <ExperimentPanel report={preview.data} />}
          <KnowledgeReview plan={draft} report={preview.data} />
        </>}
        <div className="flex flex-wrap items-center gap-2">
          {context && applyPlan && <button className="btn-primary" type="button" disabled={busy} onClick={() => pin.mutate({
            plan: draft, fingerprint: preview.data!.fingerprint, applyHere: true,
          })}>{pin.isPending ? tr("Verificando…", "Verifying…") : tr("Usar en este flujo","Use in this workflow")}</button>}
          {!guided && <button className={context && applyPlan ? "btn-secondary" : "btn-primary"} type="button"
            disabled={busy} onClick={() => pin.mutate({plan: draft, fingerprint: preview.data!.fingerprint})}>
            {pin.isPending ? tr("Verificando…", "Verifying…") : tr("Fijar versión", "Pin version")}</button>}
          <button type="button" className="underline" disabled={busy} onClick={() => change(draft)}>{tr("Revisar de nuevo", "Review again")}</button>
        </div>
      </>}
    </>}
    {error && <p role="alert" className="text-rose-600 dark:text-rose-300">{friendlyErrorMessage(error, tr("Revisa la propuesta.", "Review the proposal."))}</p>}
  </section>;
}
