import { useEffect, useRef, useState } from "react";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Network } from "lucide-react";

import { useAuth } from "../../../../hooks/useAuth";
import { DEVELOPMENT_CONSOLE_KEY, DevelopmentNodesApi } from "../../../../lib/api";
import { friendlyErrorMessage } from "../../../../lib/errors";
import { useTr } from "../../../../lib/i18n";
import { distinguishFiles } from "../../../../lib/mimicV2";
import { emptyRef, nexo, nexoKey, sourceKey, tables, validationError, type Decision, type Host, type Identity, type Plan,
  type Report, type Route, type Source, type Tables } from "../../../../lib/nexo";
import { canOpenNexo } from "../developmentPalette";
import type { PanelProps } from "./NexoHost";
import { fromHost, joinPatch } from "./nexoJoin";
import { accent, alert, card, heading, SourceFields } from "./NexoInputs";
import { BridgeSuggestions } from "./NexoBridges";
import { IdentityEditor } from "./NexoIdentity";
import { NexoGraph } from "./NexoGraph";
import { Evidence, RelationshipReport, RepairComparison } from "./NexoReport";
import { NexoSaved } from "./NexoSaved";
import { connectedPublication, NexoConnected } from "./NexoConnected";

const options = {gcTime:0, retry:false, refetchOnWindowFocus:false};
const write = {gcTime:0, mutationKey:[...nexoKey,"write"]};

type EditorProps = {panel:PanelProps; seed?:Tables; name?:string; initialIntent?:string|null; initialIdentity?:Identity|null;
  startWithIdentity?:boolean; items:Source[]; fetching:boolean;
  refresh:() => void; pin:(plan:Plan) => void; cancel?:() => void};

function Editor({panel, items, fetching, refresh, seed, initialIntent, initialIdentity, startWithIdentity,
  name:initialName, pin, cancel}:EditorProps) {
  const tr = useTr();
  const [identityMode,setIdentityMode] = useState(startWithIdentity ?? Boolean(initialIdentity));
  const [draft, setDraft] = useState<Tables>(() => seed ?? fromHost(panel,items));
  const [intent,setIntent] = useState(initialIntent ?? "");
  const [beforeGraph,setBeforeGraph] = useState<Tables>();
  const [report,setReport] = useState<Report>();
  const [originalPair,setOriginalPair] = useState<Tables>();
  const bridges = useMutation({gcTime:0, mutationFn:nexo.bridges});
  const [name,setName] = useState(initialName ?? "");
  const [applied,setApplied] = useState(false);
  const result = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const search = useMutation({gcTime:0, mutationFn:nexo.discover});
  const repairs = useMutation({gcTime:0, mutationFn:nexo.repairs});
  const comparison = useRef<HTMLDivElement>(null);
  const review = useMutation({gcTime:0, mutationFn:nexo.review});
  const memory = useMutation({...write, mutationFn:nexo.feedback});
  const save = useMutation({...write, mutationFn:nexo.pin});
  const issue = validationError(draft,items,tr);
  const request = {...draft,...panel.scope,intent};
  const validSources = draft.sources.flatMap(ref => items.filter(item => sourceKey(item) === sourceKey(ref)));
  const choose = (id:string) => ({...request, fingerprint:report!.fingerprint, route_id:id});
  const route = report?.routes.find(r => r.id === review.data?.route.id);
  const unsafe = report?.routes.find(r => r.id === repairs.variables?.route_id);
  // Feedback updates the original route. Reviewed corrections have their own measured steps.
  const reviewed = route && review.data && !route.semantic?.blocked && review.data.route.safe ?
    (review.data.repair ? review.data : {...review.data,route}) : null;
  const patch = reviewed && joinPatch(panel,items,request,reviewed);
  const busy = repairs.isPending || bridges.isPending || search.isPending || review.isPending || memory.isPending || save.isPending || fetching;

  useEffect(() => {
    if (search.data) result.current?.scrollIntoView({block:"start"});
  },[search.data]);
  useEffect(() => {
    if (repairs.data) comparison.current?.scrollIntoView({block:"start"});
  },[repairs.data]);
  useEffect(() => {
    if (review.data) pane.current?.scrollIntoView({block:"start"});
  },[review.data]);

  function clearChoice(keepCorrections=false) {
    if (!keepCorrections) repairs.reset();
    review.reset(); memory.reset(); save.reset(); setApplied(false);
  }
  function reset(next: Tables) {
    setDraft(next); setReport(undefined); search.reset(); bridges.reset(); clearChoice();
  }
  function discover(next:Tables) {
    reset(next);
    search.mutate({...next,...panel.scope,intent},{onSuccess:setReport});
  }
  function decide(r: Route, decision: Decision) {
    bridges.reset(); save.reset(); repairs.reset();
    memory.mutate({...choose(r.id),decision},{onSuccess:next => {
      if (next.fingerprint !== report?.fingerprint) review.reset();
      setReport(next);
    }});
  }
  if (identityMode) return <IdentityEditor scope={panel.scope} seed={draft} items={items} fetching={fetching}
    initial={initialIdentity && seed === draft ? initialIdentity : null} name={name} intent={intent} refresh={refresh}
    pin={pin} cancel={cancel} exit={() => setIdentityMode(false)}/>;
  return <fieldset disabled={busy} className="min-w-0 space-y-3">
    {cancel && <button type="button" className="btn-secondary" onClick={cancel}>
      {tr("Volver a la versión fijada","Back to pinned version")}
    </button>}
    <button type="button" className="btn-secondary" onClick={() => setIdentityMode(true)}>
      {tr("Resolver identidades","Resolve identities")}
    </button>
    <NexoGraph key={memory.submittedAt} scope={panel.scope} load={next => {
      setBeforeGraph(draft); setOriginalPair(undefined);
      if (validationError(next,items,tr)) {reset(next); refresh();}
      else discover(next);
    }}/>
    {beforeGraph && <button type="button" className="btn-secondary" onClick={() => {
      reset(beforeGraph); setBeforeGraph(undefined); setOriginalPair(undefined);
    }}>{tr("Recuperar fuentes anteriores","Restore previous sources")}</button>}
    <label className="block">
      <span className="label">{tr("Objetivo de la relación","Relationship goal")}</span>
      <textarea className="input w-full resize-y" rows={2} maxLength={500} value={intent}
        placeholder={tr("Opcional · Quiero asociar a cada cliente su saldo al cierre del mes",
          "Optional · I want to associate each customer with their month-end balance")}
        onChange={e => {setIntent(e.target.value); reset(draft);}}/>
    </label>
    <SourceFields tables={draft} items={items} change={reset} refresh={() => {reset(draft); refresh();}} fetching={fetching}/>
    {issue && !fetching && <p role="status">{issue}</p>}
    {originalPair && <button type="button" className="btn-secondary"
      onClick={() => {reset(originalPair); setOriginalPair(undefined);}}>
      {tr("Volver a las dos fuentes","Back to the two sources")}
    </button>}
    {!issue && draft.sources.length === 2 && panel.scope.context !== "etl_join" && <div className="space-y-2">
      <button type="button" className="btn-secondary" onClick={() => bridges.mutate(request)}>
        {bridges.isPending ? tr("Buscando puentes…","Finding bridges…") :
          tr("Buscar puentes en mi memoria","Find bridges in my memory")}
      </button>
      {bridges.error && <p role="alert" className={alert}>{friendlyErrorMessage(bridges.error,
        tr("No se pudo consultar la memoria.","Could not search memory."))}</p>}
      {bridges.data && <BridgeSuggestions result={bridges.data} draft={draft} items={items}
        evaluate={next => {setOriginalPair(draft); discover(next);}} />}
    </div>}
    <button type="button" className="btn-primary" disabled={!!issue}
      onClick={() => discover(draft)}>
      {search.isPending ? tr("Analizando…","Analyzing…") : tr("Descubrir relaciones","Discover relationships")}
    </button>
    {search.error && <p className={alert} role="alert">{friendlyErrorMessage(search.error,
      tr("No se pudieron analizar las fuentes.","Could not analyze sources."))}</p>}
    {report && !issue && <div className="space-y-2" ref={result}>
      <RelationshipReport report={report} sources={validSources} actions={{
        selected:route?.id ?? unsafe?.id, corrected:reviewed?.repair ? route?.id : undefined,
        repair:id => {clearChoice(); repairs.mutate(choose(id));},
        review:id => {clearChoice(); review.mutate(choose(id));},
        reject:r => decide(r,r.memory === "rejected" ? "clear" : "rejected"),
      }}/>
      {repairs.isPending && <p role="status">{tr("Midiendo correcciones…","Measuring corrections…")}</p>}
      {repairs.error && <p className={alert} role="alert">{friendlyErrorMessage(repairs.error,
        tr("No se pudieron comparar las correcciones.","Could not compare corrections."))}</p>}
      {unsafe && repairs.data && <div ref={comparison}>
        <RepairComparison route={unsafe} result={repairs.data} selected={reviewed?.repair?.id}
          select={id => {clearChoice(true); review.mutate({...choose(unsafe.id),repair_id:id});}}/>
      </div>}
      {review.isPending && <p role="status">{tr("Verificando la ruta…","Verifying path…")}</p>}
      {review.error && <p className={alert} role="alert">{friendlyErrorMessage(review.error,
        tr("Repite el análisis antes de elegir una ruta.","Analyze again before choosing a path."))}</p>}
    </div>}
    {reviewed && !issue && <div ref={pane} className="space-y-2">
      <Evidence key={reviewed.fingerprint} data={reviewed}/>
      {!reviewed.repair && <section className={card}>
        <h4 className={heading}>{tr("Memoria privada","Private memory")}</h4>
        <p>{tr("Tu decisión orienta futuras sugerencias para estas llaves y fuentes. La evidencia se vuelve a medir en cada análisis.",
          "Your decision informs future suggestions for these keys and sources. Each analysis measures the evidence again.")}</p>
        <div className="flex flex-wrap items-center gap-2">
          {reviewed.route.memory && <span className={accent} role="status">
            {reviewed.route.memory === "confirmed" ? tr("Relación confirmada","Relationship confirmed") : tr("Relación descartada","Relationship rejected")}
          </span>}
          {!reviewed.route.memory && <button type="button" className="btn-secondary"
            onClick={() => decide(reviewed.route,"confirmed")}>{tr("Confirmar relación","Confirm relationship")}</button>}
          {reviewed.route.memory !== "rejected" && <button type="button" className="btn-secondary"
            onClick={() => decide(reviewed.route,"rejected")}>{tr("Descartar relación","Reject relationship")}</button>}
          {reviewed.route.memory && <button type="button" className="underline"
            onClick={() => decide(reviewed.route,"clear")}>{tr("Olvidar decisión","Forget decision")}</button>}
        </div>
      </section>}
      {reviewed.route.memory === "rejected" ? <p>{tr("Olvida el descarte para volver a usar esta relación.",
        "Forget your rejection to use this relationship again.")}</p> : <>
        {!reviewed.repair && panel.scope.context === "etl_join" && <section className={card}>
          {patch ? <>
            <p>{tr("Sustituye las llaves del borrador. Conserva las entradas y el tipo de cruce.",
              "Replace draft keys while keeping inputs and join type.")}</p>
            <button type="button" className="btn-secondary" onClick={() => {panel.onChange(patch); setApplied(true);}}>
              {tr("Aplicar llaves al Join","Apply keys to Join")}
            </button>
            {applied && <p role="status">{tr("Llaves aplicadas al borrador. Revisa el Join antes de guardarlo.",
              "Keys applied to the draft. Review the Join before saving it.")}</p>}
          </> : <p>{tr("Para aplicar llaves, revisa una relación directa compatible entre las dos entradas actuales, sin fechas ni normalización.",
            "To apply keys, review a compatible direct relationship between both current inputs without dates or normalization.")}</p>}
        </section>}
        <section className={card}>
          <label className="block">
            <span className="label">{tr("Nombre de la integración","Integration name")}</span>
            <input className="input w-full" value={name} maxLength={160} onChange={e => {save.reset(); setName(e.target.value);}}/>
          </label>
          <p>{reviewed.repair ? tr("Al fijar aceptas la corrección y los cambios de columnas y filas en el resultado.",
            "Pinning accepts the correction and its changes to columns and rows in the result.") :
            tr("Al fijar confirmas la ruta elegida.","Pinning confirms your chosen path.")} {tr(
              "Nexo guarda referencias. Para ejecutar la versión deben seguir disponibles las publicaciones originales.",
              "Nexo saves references. The original publications must remain available to run this version.")}</p>
          <button type="button" className="btn-primary" disabled={!name.trim()}
            onClick={() => save.mutate({...choose(reviewed.route.id),name,review_fingerprint:reviewed.fingerprint,
              ...(reviewed.repair && {repair_id:reviewed.repair.id})},{onSuccess:pin})}>
            {save.isPending ? tr("Verificando…","Verifying…") : tr("Fijar versión","Pin version")}
          </button>
          {save.error && <p className={alert} role="alert">{friendlyErrorMessage(save.error,
            tr("Revisa la ruta y las fuentes antes de fijar otra versión.","Review the path and sources before pinning a version."))}</p>}
        </section>
      </>}
    </div>}
    {memory.error && <p className={alert} role="alert">{friendlyErrorMessage(memory.error,
      tr("No se pudo actualizar la memoria.","Could not update memory."))}</p>}
  </fieldset>;
}

function introduction(context: Host, tr: (es:string,en:string) => string) {
  switch (context) {
    case "semantic": return tr("Usa las observaciones como base. Comprueba los puentes y la disponibilidad antes de modelar.",
      "Use observations as your base. Verify bridge tables and availability before modeling.");
    case "mimic": return tr("Prueba las entradas del ejemplo sin incluir su resultado. Revisa cómo unirlas antes de aprender la regla.",
      "Check how the example inputs join before learning the rule. Keep the expected output separate.");
    case "paradox": return tr("Compara caminos hacia el mismo destino. Elige fechas para evaluar cada ruta a la fecha de cada fila de la base.",
      "Compare paths to the same destination. Set dates to evaluate them at each base row’s cutoff.");
    case "etl_join": return tr("Comprueba la cardinalidad y las llaves de tus dos entradas antes de aplicarlas al borrador.",
      "Check cardinality and keys for both inputs before applying them to the draft.");
    case "etl_group_by": return tr("Revisa la granularidad y las llaves que se repiten antes de agrupar.",
      "Review grain and repeated keys before grouping.");
    case "etl_data_quality_profile": return tr("Busca llaves nulas, duplicados y registros sin correspondencia entre tus publicaciones.",
      "Look for null keys, duplicates and unmatched rows across publications.");
    case "query_lz": return tr("Cruza resultados publicados y revisa una plantilla SQL si la ruta es compatible.",
      "Join published results and review a SQL template if the path is compatible.");
    case "python_script": return tr("Revisa las llaves de tus tablas y la expansión de filas antes de combinarlas en Python.",
      "Check table keys and row expansion before merging in Python.");
    default: return tr("Descubre llaves, encuentra puentes entre tablas y conserva las filas de la base.",
      "Discover keys, find bridge tables and preserve base rows.");
  }
}

function PrivateNexo({account, ...panel}:PanelProps & {account:string|number}) {
  const tr = useTr();
  const client = useQueryClient();
  const {config, scope:{context}} = panel;
  const standalone = context === "nexo";
  const key = [...nexoKey,account];
  const [attached,setAttached] = useState(0);
  const [seed,setSeed] = useState<Tables>();
  const [demo,setDemo] = useState(false);
  const [connectedMode,setConnectedMode] = useState<"default"|"connected"|"keys"|"identity">("default");
  const id = standalone ? Number(config.nexo_plan_id || 0) : attached;
  const role = standalone && typeof config.role === "string" ? config.role : undefined;
  const connected = Boolean(standalone && !role && panel.applyPlan && panel.nodeKey && panel.inputs.length === 2 &&
    panel.inputs[0].nodeId !== panel.inputs[1].nodeId);
  const guided = connected && !seed && (connectedMode === "connected" || (connectedMode === "default" && !id));
  const writing = useIsMutating({mutationKey:[...nexoKey,"write"]}) > 0;
  const plans = useQuery({...options,queryKey:[...key,"plans"],queryFn:nexo.plans,enabled:!role});
  const sources = useQuery({...options,queryKey:[...key,"sources"],queryFn:nexo.sources,select:distinguishFiles,enabled:!role});
  const detail = useQuery({...options,queryKey:[...key,"plan",id],queryFn:() => nexo.plan(id),enabled:id>0});
  const sample = useQuery({...options,queryKey:[...key,"example"],queryFn:nexo.example,enabled:demo && !role});
  const current = detail.data;
  const guidedEditor = guided && (!id || Boolean(current));
  const error = sources.error || detail.error || plans.error;
  const refresh = () => {
    void sources.refetch();
    if (context === "mimic" || context === "paradox") {
      const host = context === "mimic" && panel.scope.revision === 2 ? "mimic-v2" : context;
      void client.invalidateQueries({queryKey:[host,account,"sources"], exact:true});
    }
  };
  function select(value:number) {
    if (standalone) panel.onChange({nexo_plan_id:value || null});
    else setAttached(value);
    setSeed(undefined);
    setConnectedMode("default");
  }
  function pin(plan:Plan) {
    client.setQueryData([...key,"plan",plan.id], plan);
    void client.invalidateQueries({queryKey:[...key,"plans"]});
    select(plan.id);
  }
  function apply(plan:Plan) {
    client.setQueryData([...key,"plan",plan.id], plan);
    void client.invalidateQueries({queryKey:[...key,"plans"]});
    panel.applyPlan?.(plan.id);
  }
  function showAdvanced(mode: "keys" | "identity" = "keys", draft?: Tables) {
    setConnectedMode(mode);
    setSeed(draft ?? tables(panel.inputs.map(input =>
      connectedPublication(sources.data ?? [], panel.scope.workflow_id, input.nodeId) ?? emptyRef())));
  }
  return <section aria-label={tr("Nexo revisión 1","Nexo revision 1")}
    className="min-w-0 space-y-3 rounded-lg border border-line bg-bg-base p-3 text-xs text-ink-secondary">
    <header className="space-y-1">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
        <Network className={accent} size={17}/>{tr("Nexo · Inteligencia relacional","Nexo · Relationship discovery")}
      </h3>
      <p>{introduction(context,tr)}</p>
    </header>
    {!role && <button type="button" className="btn-secondary" disabled={writing} onClick={() => setDemo(!demo)}>
      {demo ? tr("Cerrar demostración","Close demo") : tr("Probar con datos sintéticos","Try with synthetic data")}
    </button>}
    {demo && !role && <>
      <p>{tr("Demostración de solo lectura. Observa cómo aparecen los segmentos a través de la tabla de titulares y qué cruce multiplicaría las filas.",
        "Read-only demo. See how account holders bridge to segments and which join would multiply rows.")}</p>
      {sample.isPending && <p role="status">{tr("Analizando el ejemplo…","Analyzing sample…")}</p>}
      {sample.error && <p role="alert" className={alert}>{friendlyErrorMessage(sample.error,
        tr("No se pudo abrir la demostración.","Could not open demo."))}</p>}
      {sample.data && <RelationshipReport sources={sample.data.sources} report={sample.data.report}/>}
    </>}
    <div className="min-w-0 space-y-3" hidden={demo}>
      {!role && !guided && !seed && (!!id || !!plans.data?.length) && <label className="block">
        <span className="label">{tr("Versión de Nexo","Nexo version")}</span>
        <select className="input w-full" aria-label={tr("Versión de Nexo","Nexo version")} disabled={writing} value={id}
          onChange={e => select(Number(e.target.value))}>
          <option value={0}>{tr("Nueva integración","New integration")}</option>
          {!!id && !plans.data?.some(p => p.id === id) && <option value={id}>
            {current ? current.name+" · v"+current.version : "#"+id}
          </option>}
          {plans.data?.map(plan => <option key={plan.id} value={plan.id}>{plan.name} · v{plan.version}</option>)}
        </select>
      </label>}
      {(detail.isLoading || sources.isLoading) && <p role="status">{tr("Consultando fuentes y versiones…","Loading sources and versions…")}</p>}
      {error && <p role="alert" className={alert}>{friendlyErrorMessage(error,
        tr("Revisa las fuentes y los permisos de Nexo.","Check Nexo sources and permissions."))}</p>}
      {current && !guided && !seed && <NexoSaved key={current.id} plan={current} items={sources.data ?? []} host={context}
        role={role} refresh={refresh} edit={refs => {
          if (connected && current.connected_node_key) setConnectedMode("connected");
          else setSeed({sources:refs, keys:current.identity ? [[],[]] : current.keys,dates:current.dates});
          refresh();
        }} />}
      {connected && current && !guided && !seed && <button type="button" className="btn-secondary"
        onClick={() => {setConnectedMode("connected"); refresh();}}>
        {tr("Revisar tablas conectadas","Review connected tables")}
      </button>}
      {connected && !id && !guided && <button type="button" className="btn-secondary"
        onClick={() => {setSeed(undefined); setConnectedMode("connected");}}>
        {tr("Volver a las tablas conectadas","Back to connected tables")}
      </button>}
      {guidedEditor && !sources.isLoading && <NexoConnected key={JSON.stringify(panel.inputs.map(input => input.nodeId))}
        panel={panel} items={sources.data ?? []} fetching={sources.isFetching} refresh={refresh}
        applied={apply} advanced={showAdvanced} previous={current} />}
      {guided && current && <button type="button" className="btn-secondary" disabled={writing}
        onClick={() => setConnectedMode("default")}>{tr("Volver a la versión fijada","Back to pinned version")}</button>}
      {!guided && !role && (!id || seed) && !sources.isLoading && <Editor key={id} panel={panel} seed={seed} items={sources.data ?? []}
        fetching={sources.isFetching} refresh={refresh} pin={pin} name={current?.name} initialIntent={current?.intent} initialIdentity={current?.identity}
        startWithIdentity={connectedMode === "default" ? undefined : connectedMode === "identity"}
        cancel={id ? () => {setSeed(undefined); setConnectedMode("default");} : undefined} />}
    </div>
  </section>;
}

export default function NexoNodeConfig(panel: PanelProps) {
  const {user} = useAuth();
  const tr = useTr();
  const access = useQuery({queryKey:DEVELOPMENT_CONSOLE_KEY,queryFn:DevelopmentNodesApi.console,
    retry:false, refetchOnMount:"always",refetchOnWindowFocus:"always"});
  if (access.isPending || !access.isFetchedAfterMount) return <p role="status">{tr("Verificando permisos…","Checking access…")}</p>;
  const {workflow_id,context,revision} = panel.scope;
  if (access.isError || !canOpenNexo(workflow_id,context,revision,access.data)) {
    return <p role="alert">{tr("Revisa la consola de desarrollo para acceder a Nexo.","Check the development console for Nexo access.")}</p>;
  }
  const account = user?.id ?? "desktop";
  return <PrivateNexo key={account} account={account} {...panel} />;
}
