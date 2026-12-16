import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";

import { ExecutionsApi } from "../../../../lib/api";
import { friendlyErrorMessage } from "../../../../lib/errors";
import { useTr } from "../../../../lib/i18n";
import { emptyRef, nexo, nexoKey, ref, sourceKey, tables, type IdentityReview, type Plan, type Route,
  type Selection, type Source, type Tables } from "../../../../lib/nexo";
import { blankIdentity, suggestComparisons } from "../../../../lib/nexoIdentity";
import { isTerminalExecutionStatus } from "../executionState";
import type { EtlDatasetOption } from "../nodeConfig/types";
import type { PanelProps } from "./NexoHost";
import { IdentityEvidence, kindLabel } from "./NexoIdentityEvidence";
import { alert, card, heading } from "./NexoInputs";

type Props = {
  panel: PanelProps;
  items: Source[];
  fetching: boolean;
  refresh: () => void;
  applied: (plan: Plan) => void;
  advanced: (mode?: "keys" | "identity", draft?: Tables) => void;
  previous?: Plan;
};

// References always point to full, successful and owner-scoped publications
// from the canvas workflow. The picker never uses another workflow by name.
export function connectedPublication(items: Source[], workflowId: number, nodeId: string) {
  return items.reduce<Source | undefined>((latest, candidate) =>
    candidate.workflow_id === workflowId && candidate.node_key === nodeId &&
      candidate.execution_id > (latest?.execution_id ?? 0) ? candidate : latest, undefined);
}

function knownRelations(routes: Route[]) {
  return routes.filter(route => route.safe && route.memory !== "rejected" && !route.semantic?.blocked
    && route.target === 1 && route.steps.length === 1 && route.steps[0].left === 0 && route.steps[0].right === 1);
}

function preferredRelation(routes: Route[]) {
  if (routes.length === 1) return routes[0];
  const aligned = routes.filter(route => route.semantic?.status === "aligned");
  return aligned.length === 1 ? aligned[0] : undefined;
}

function keysLabel(route: Route) {
  return route.steps[0].left_on.map((key, i) => key + " ↔ " + route.steps[0].right_on[i]).join(" · ");
}

export function NexoConnected({ panel, items, fetching, refresh, applied, advanced, previous }: Props) {
  const tr = useTr();
  const [reversed, setReversed] = useState(() => previous?.sources[0]?.node_key === panel.inputs[1].nodeId
    && previous.sources[1]?.node_key === panel.inputs[0].nodeId);
  const [workingOn, setWorkingOn] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const inputs = reversed ? [...panel.inputs].reverse() : panel.inputs;
  const sources = inputs.map(input => connectedPublication(items, panel.scope.workflow_id, input.nodeId));
  const missing = inputs.filter((_, i) => !sources[i]);
  const prepare = useMutation({
    gcTime: 0,
    mutationFn: async ({ inputs, signal }: { inputs: EtlDatasetOption[]; signal: AbortSignal }) => {
      for (const input of inputs) {
        if (signal.aborted) return;
        setWorkingOn(input.label);
        const execution = await panel.prepareInput!(input.nodeId);
        const deadline = Date.now() + 5 * 60_000;
        while (!signal.aborted) {
          const detail = await ExecutionsApi.get(execution.id, signal);
          if (detail.status === "success") break;
          if (isTerminalExecutionStatus(detail.status)) {
            throw new Error(tr(`${input.label} no publicó una tabla. Revisa la ejecución #${execution.id}.`,
              `${input.label} did not publish a table. Check run #${execution.id}.`));
          }
          if (Date.now() > deadline) throw new Error(tr(
            `La ejecución #${execution.id} sigue en curso. Actualiza las tablas cuando termine.`,
            `Run #${execution.id} is still in progress. Refresh the tables when it finishes.`));
          await new Promise(resolve => window.setTimeout(resolve, 750));
        }
      }
    },
    onSettled: (_data, _error, {signal}) => {
      if (!signal.aborted) {setWorkingOn(""); refresh();}
    },
  });

  return <>
    <section className={card} aria-label={tr("Tablas conectadas","Connected tables")}>
      <h4 className={heading}>{tr("Tablas conectadas","Connected tables")}</h4>
      {inputs.map((input, i) => <div key={input.nodeId} className="flex items-baseline justify-between gap-2 border-t border-line pt-1.5">
        <div className="min-w-0 break-words">
          <span className={heading}>{input.label}</span> · {i ? tr("Aporta columnas","Adds columns") : tr("Conserva sus filas","Keeps its rows")}
        </div>
        <span className="shrink-0 tabular-nums">{sources[i] ? tr(
          `${sources[i]!.rows.toLocaleString()} filas · #${sources[i]!.execution_id}`,
          `${sources[i]!.rows.toLocaleString()} rows · #${sources[i]!.execution_id}`,
        ) : tr("Sin publicación","Not published")}</span>
      </div>)}
      <button type="button" className="underline" disabled={prepare.isPending}
        onClick={() => setReversed(value => !value)}>{tr("Intercambiar tabla base","Swap base table")}</button>
    </section>
    {missing.length ? <section className={card}>
      <p>{tr("Para revisar una propuesta, Nexo necesita la salida completa de cada tabla.",
        "Nexo needs a complete output from both tables to review a proposal.")}</p>
      <div className="flex flex-wrap gap-2">
        {panel.prepareInput && <button type="button" className="btn-primary" disabled={prepare.isPending || fetching}
          onClick={() => {
            controller.current = new AbortController();
            prepare.mutate({inputs:missing,signal:controller.current.signal});
          }}>{tr("Ejecutar entradas pendientes","Run unpublished inputs")}</button>}
        <button type="button" className="btn-secondary" onClick={refresh}
          disabled={fetching || prepare.isPending}>{tr("Actualizar tablas","Refresh tables")}</button>
      </div>
      {workingOn && <p role="status">{tr(`Preparando ${workingOn}…`,`Preparing ${workingOn}…`)}</p>}
      {prepare.error && <p role="alert" className={alert}>{friendlyErrorMessage(prepare.error,
        tr("Revisa la ejecución de las tablas conectadas.","Check the runs for the connected tables."))}</p>}
      {prepare.isSuccess && !fetching && <p role="status">{tr("Las entradas que aún faltan deben publicar una tabla completa.",
        "The remaining inputs must publish a complete table.")}</p>}
    </section> : <ConnectedProposal key={JSON.stringify(sources.map(source => sourceKey(source!)))}
      sources={[sources[0]!, sources[1]!]} panel={panel} applied={applied} advanced={advanced}
      previous={previous} refreshing={fetching || prepare.isPending} refresh={refresh} />}
    {!!missing.length && <button type="button" className="underline" disabled={prepare.isPending}
      onClick={() => advanced("keys", tables(sources.map(source => source ?? emptyRef())))}>
      {tr("Configuración avanzada","Advanced configuration")}
    </button>}
  </>;
}

function ConnectedProposal({ sources, panel, applied, advanced, previous, refreshing, refresh }: {
  sources: [Source, Source]; panel: PanelProps; applied: Props["applied"]; advanced: Props["advanced"];
  previous?: Plan; refreshing: boolean; refresh: () => void;
}) {
  const tr = useTr();
  const {scope, nodeKey, persistConnections} = panel;
  const [base, lookup] = sources;
  const fromPrevious = previous && previous.sources[0]?.node_key === base.node_key && previous.sources[1]?.node_key === lookup.node_key
    ? previous : undefined;
  const [mode, setMode] = useState<"keys" | "identity">(() => fromPrevious?.identity ? "identity" : "keys");
  const [selected, setSelected] = useState("");
  const [outputColumns, setOutputColumns] = useState<string[]>(() =>
    (fromPrevious?.identity?.output_columns ?? fromPrevious?.output_columns ?? [])
      .filter(column => Object.hasOwn(lookup.schema, column) && !Object.hasOwn(base.schema, `t2__${column}`)));
  const onApplied = useRef(applied);
  onApplied.current = applied;
  const discovery = useMutation({gcTime:0, mutationFn:async (request: Parameters<typeof nexo.discover>[0]) => {
    await persistConnections?.();
    return nexo.discover(request);
  }});
  const matching = useMutation({gcTime:0, mutationFn:async (request: Parameters<typeof nexo.identityReview>[0]) => {
    await persistConnections?.();
    return nexo.identityReview(request);
  }});
  const save = useMutation({gcTime:0, mutationKey:[...nexoKey,"write"], mutationFn:async (request:
    { exact: Selection; columns: string[] } | { identity: IdentityReview }) => {
    const name = fromPrevious?.name || Array.from(`Nexo · ${base.node} + ${lookup.node}`).slice(0,160).join("");
    if ("identity" in request) return nexo.identityPin({...identityRequest, name, review_fingerprint:request.identity.fingerprint});
    const choice = {...request.exact, output_columns:request.columns, connected_node_key:nodeKey ?? undefined};
    const review = await nexo.review(choice);
    return nexo.pin({...choice, name, review_fingerprint:review.fingerprint});
  }});

  const input = {...scope, ...tables(sources, fromPrevious?.dates), intent:fromPrevious?.intent ?? ""};
  const pairs = fromPrevious?.identity?.comparisons || suggestComparisons(Object.keys(base.schema), Object.keys(lookup.schema));
  const identityRequest = {...input, sources:sources.map(ref), connected_node_key:nodeKey ?? undefined,
    identity:{...blankIdentity(), ...fromPrevious?.identity, comparisons:pairs, output_columns:outputColumns}};
  const routes = knownRelations(discovery.data?.routes ?? []);
  const chosen = routes.find(route => route.id === selected) ?? preferredRelation(routes);
  const proposed = mode === "keys" ? Boolean(discovery.data && chosen) : Boolean(matching.data);
  const measured = mode === "keys" && discovery.data ? chosen : matching.data?.route;
  const ready = measured?.safe && outputColumns.length > 0 && proposed;
  const busy = refreshing || discovery.isPending || matching.isPending || save.isPending;
  const selectedColumns = Object.keys(lookup.schema).filter(column => !Object.hasOwn(base.schema, `t2__${column}`));
  const error = discovery.error || matching.error || save.error;
  function switchMode(next: typeof mode) {
    setMode(next); setSelected(""); discovery.reset(); matching.reset(); save.reset();
    if (next === "identity") setOutputColumns(columns => columns.slice(0, 32));
  }

  return <fieldset disabled={busy} className="min-w-0 space-y-3">
    {mode === "keys" && <button type="button" className="btn-primary"
      onClick={() => {setSelected(""); save.reset(); discovery.mutate(input);}}>
      {discovery.isPending ? tr("Midiendo coincidencias…","Measuring matches…") : tr("Revisar propuesta","Review proposal")}
    </button>}
    {mode === "keys" && discovery.data && !routes.length && <section className={card} role="status">
      <h4 className={heading}>{tr("No encontramos una llave segura","No safe key found")}</h4>
      <p>{tr("Puedes revisar otras señales, como nombre y correo, o abrir las opciones de llaves y duplicados.",
        "Review other signals, such as name and email, or open the key and duplicate options.")}</p>
      {discovery.data.routes[0]?.reasons[0] && <p>{discovery.data.routes[0].reasons[0]}</p>}
    </section>}
    {mode === "keys" && discovery.data && routes.length > 1 && <label className={`${card} block`}>
      <span className={heading}>{tr("¿Qué columnas identifican la relación?","Which columns identify the relationship?")}</span>
      <select className="input w-full" value={chosen?.id ?? ""} onChange={e => {setSelected(e.target.value); save.reset();}}>
        <option value="" disabled>{tr("Elige una relación","Choose a relationship")}</option>
        {routes.map(route => <option key={route.id} value={route.id}>
          {keysLabel(route)} · {tr(`${route.matched} de ${base.rows} filas`,`${route.matched} of ${base.rows} rows`)}
        </option>)}
      </select>
    </label>}
    {mode === "identity" && <section className={card}>
      <h4 className={heading}>{tr("Buscar por señales de identidad","Match by identity evidence")}</h4>
      {pairs.length >= 2 ? <ul>{pairs.map(pair => <li key={pair.left}>
        {kindLabel(pair.kind,tr)} · <code>{pair.left} ↔ {pair.right}</code>
      </li>)}</ul> : <p>{tr("Elige al menos dos señales en la configuración avanzada.",
        "Choose at least two signals in advanced configuration.")}</p>}
    </section>}
    {measured && <section className={card} aria-label={tr("Resultado de la propuesta","Proposal result")}>
      <h4 className={heading}>{tr("Resultado de la propuesta","Proposal result")}</h4>
      {mode === "keys" && <p>{keysLabel(measured)}</p>}
      <p className="tabular-nums"><strong>{tr(`${measured.matched} de ${base.rows} filas vinculadas`,
        `${measured.matched} of ${base.rows} rows matched`)}</strong>
        {" · "}{tr(`${base.rows - measured.matched} sin vincular`,`${base.rows - measured.matched} unmatched`)}</p>
      <p>{tr("La tabla base conserva sus filas. Los campos nuevos quedan vacíos donde no hay vínculo.",
        "All base rows are retained. Added fields are empty for unlinked rows.")}</p>
      {input.dates[0] && <p>{tr("Corte de la base","Base cutoff")} · <code>{input.dates[0]}</code>
        {input.dates[1] && <> · {tr("Disponibilidad","Availability")} · <code>{input.dates[1]}</code></>}</p>}
      {mode === "keys" && measured.semantic?.evidence.length ? <details>
        <summary className="cursor-pointer">{tr("Ver criterios","View criteria")}</summary>
        <ul className="list-disc pl-4">{measured.semantic.evidence.map(message => <li key={message}>{message}</li>)}</ul>
      </details> : null}
    </section>}
    {matching.data && <details>
      <summary className="cursor-pointer">{tr("Ver evidencias y casos sin resolver","View evidence and unresolved cases")}</summary>
      <IdentityEvidence data={matching.data}/>
    </details>}
    {(mode === "identity" ? pairs.length >= 2 : !!chosen) && <section className={card}>
      <h4 className={heading}>{tr("Columnas a añadir","Columns to add")}</h4>
      <div className="max-h-40 space-y-1 overflow-auto">
        {selectedColumns.map(column => <label className="flex items-center gap-2 break-all" key={column}>
          <input type="checkbox" aria-label={tr(`Añadir ${column}`,`Add ${column}`)} checked={outputColumns.includes(column)}
            disabled={mode === "identity" && outputColumns.length >= 32 && !outputColumns.includes(column)}
            onChange={event => {
              const checked = event.currentTarget.checked;
              save.reset(); matching.reset();
              setOutputColumns(current => checked ? [...current,column] : current.filter(value => value !== column));
            }} />
          {column}
        </label>)}
      </div>
      {!selectedColumns.length && <p>{tr("La base ya contiene los nombres de salida de esta tabla.",
        "The base already contains this table's output column names.")}</p>}
      {!!outputColumns.length && <p className="break-words">{tr("Nombres en la salida","Output names")} ·{" "}
        <code>{outputColumns.map(column => `t2__${column}`).join(" · ")}</code></p>}
    </section>}
    {mode === "identity" && pairs.length >= 2 && <button type="button" className="btn-primary"
      disabled={!outputColumns.length} onClick={() => {save.reset(); matching.mutate(identityRequest);}}>
      {matching.isPending ? tr("Midiendo coincidencias…","Measuring matches…") : tr("Revisar propuesta","Review proposal")}
    </button>}
    {proposed && <button type="button" className="btn-primary" disabled={!ready}
      onClick={() => {
        if (mode === "keys" && chosen && discovery.data) {
          save.mutate({exact:{...input, fingerprint:discovery.data.fingerprint, route_id:chosen.id},columns:outputColumns},
            {onSuccess:plan => onApplied.current(plan)});
        } else if (matching.data) save.mutate({identity:matching.data},{onSuccess:plan => onApplied.current(plan)});
      }}>{save.isPending ? tr("Aplicando…","Applying…") : tr("Usar en este flujo","Use in this workflow")}</button>}
    {error && <p role="alert" className={alert}>{friendlyErrorMessage(error,
      tr("Actualiza las tablas y vuelve a revisar la propuesta.","Refresh the tables and review the proposal again."))}</p>}
    <div className="flex flex-wrap gap-x-4 gap-y-2 pt-1">
      <button type="button" className="underline" onClick={() => switchMode(mode === "keys" ? "identity" : "keys")}>
        {mode === "keys" ? tr("Buscar por nombre, correo u otras señales","Match by name, email or other evidence")
          : tr("Volver a las llaves","Back to keys")}
      </button>
      <button type="button" className="underline" onClick={() => {discovery.reset(); matching.reset(); save.reset(); refresh();}}>
        {tr("Actualizar tablas","Refresh tables")}
      </button>
      <button type="button" className="underline" onClick={() => advanced(mode, tables(sources,input.dates))}>
        {tr("Configuración avanzada","Advanced configuration")}
      </button>
    </div>
  </fieldset>;
}
