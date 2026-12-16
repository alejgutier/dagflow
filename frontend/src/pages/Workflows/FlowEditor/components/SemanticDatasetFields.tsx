import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { friendlyErrorMessage } from "../../../../lib/errors";
import { useTr } from "../../../../lib/i18n";
import {
  datasetApi, emptyHistory, emptyObservations, sourceKey, sourceName, sourceRef,
  type ColumnRole, type Dataset, type Feature, type History, type Proposal, type Source,
} from "../../../../lib/semanticDataset";
import { useOperations } from "./SemanticDatasetReport";

export function SourcePicker({ sources, value, label, change }: {
  sources: Source[]; value: string; label: string; change: (source?: Source) => void;
}) {
  const tr = useTr();
  return <label className="block min-w-0"><span className="label">{label}</span>
    <select className="input w-full" value={value} onChange={e => change(sources.find(s => sourceKey(s) === e.target.value))}>
      <option value="">{tr("Selecciona una fuente", "Select a source")}</option>
      {sources.map(s => <option key={sourceKey(s)} value={sourceKey(s)}>{sourceName(s)}</option>)}
    </select>
  </label>;
}

export function ColumnPicker({ source, value, label, change, blocked = [] }: {
  source?: Source; value: string; label: string; change: (column: string) => void; blocked?: string[];
}) {
  const tr = useTr();
  const skip = new Set(blocked);
  return <label className="block min-w-0"><span className="label">{label}</span>
    <select className="input w-full" value={value} disabled={!source} onChange={e => change(e.target.value)}>
      <option value="">{tr("Elige una columna", "Select a column")}</option>
      {Object.entries(source?.schema ?? {}).filter(([key]) => !skip.has(key) || key === value)
        .map(([key, type]) => <option key={key} value={key}>{key} · {type}</option>)}
    </select>
  </label>;
}

export function SemanticDictionary({ sources, refresh, describe }: {
  sources: Source[]; refresh: () => void; describe?: typeof datasetApi.describe;
}) {
  const tr = useTr();
  const [source, setSource] = useState<Source>();
  const [column, setColumn] = useState("");
  const [role, setRole] = useState<ColumnRole>("");
  const [aliases, setAliases] = useState("");
  const [entity, setEntity] = useState("");
  const [description, setDescription] = useState("");
  const save = useMutation({ mutationFn: describe ?? datasetApi.describe, onSuccess: refresh });
  function select(key: string) {
    setColumn(key);
    const meaning = source?.metadata[key];
    setRole(meaning?.role ?? "");
    setAliases(meaning?.aliases?.join(", ") ?? "");
    setEntity(meaning?.entity ?? "");
    setDescription(meaning?.description ?? "");
    save.reset();
  }
  function submit(remove: boolean) {
    if (!source || !column) return;
    save.mutate({ ...sourceRef(source), columns: { [column]: remove ? null : {
      description, role, aliases: aliases.split(",").map(a => a.trim()).filter(Boolean), entity: role === "entity" ? entity : "",
    } } });
  }
  return <details className="text-xs">
    <summary className="cursor-pointer font-medium text-ink-primary">{tr("Diccionario de columnas", "Column dictionary")}</summary>
    <fieldset className="mt-2 space-y-2 rounded-lg border border-line p-2" disabled={save.isPending}>
      <p>{tr("Define cómo interpretar una columna en este nodo de origen. Se reutiliza en tus futuras consultas. Al guardar se vuelve a generar la propuesta.",
        "Define a column for this source node in future queries. Saving regenerates the proposal.")}</p>
      <SourcePicker sources={sources} value={source ? sourceKey(source) : ""} label={tr("Origen del diccionario", "Dictionary source")}
        change={s => { setSource(s); select(""); }} />
      <ColumnPicker source={source} value={column} label={tr("Columna del diccionario", "Dictionary column")} change={select} />
      {column && <>
        <label className="block"><span className="label">{tr("Función", "Role")}</span>
          <select className="input w-full" value={role} onChange={e => setRole(e.target.value as ColumnRole)}>
            <option value="">{tr("Inferir por nombre", "Infer by name")}</option>
            <option value="entity">{tr("Entidad", "Entity")}</option><option value="cutoff">{tr("Corte", "Cutoff")}</option>
            <option value="target">{tr("Etiqueta", "Target")}</option><option value="observed_through">{tr("Fin de observación", "Observed through")}</option>
            <option value="available_at">{tr("Disponible desde", "Available since")}</option>
            {describe && <option value="event_at">{tr("Fecha del evento", "Event date")}</option>}
            {describe && <option value="event_type">{tr("Tipo de evento", "Event type")}</option>}
            <option value="feature">{tr("Variable", "Feature")}</option><option value="exclude">{tr("Excluir", "Exclude")}</option>
          </select>
        </label>
        {role === "entity" && <label className="block"><span className="label">{tr("Entidad de negocio", "Business entity")}</span>
          <input className="input w-full" placeholder={tr("Ej. cliente", "E.g. customer")} value={entity} maxLength={100} onChange={e => setEntity(e.target.value)} />
        </label>}
        <label className="block"><span className="label">{tr("Alias separados por coma", "Comma-separated aliases")}</span>
          <input className="input w-full" value={aliases} onChange={e => setAliases(e.target.value)} />
        </label>
        <label className="block"><span className="label">{tr("Definición de negocio", "Business definition")}</span>
          <textarea className="input w-full" value={description} maxLength={600} onChange={e => setDescription(e.target.value)} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary" onClick={() => submit(false)}>{tr("Guardar y proponer de nuevo", "Save and rebuild proposal")}</button>
          {source?.metadata[column] && <button type="button" className="underline" onClick={() => submit(true)}>{tr("Restablecer", "Reset")}</button>}
        </div>
      </>}
      {save.error && <p role="alert" className="text-rose-600">{friendlyErrorMessage(save.error, tr("Revisa el diccionario.", "Check the dictionary."))}</p>}
    </fieldset>
  </details>;
}

function HistoryFields({ history, change, remove, proposal, plan }: {
  history: History; change: (value: History) => void; remove: () => void; proposal: Proposal; plan: Dataset;
}) {
  const tr = useTr();
  const operations = useOperations();
  const source = proposal.sources.find(s => sourceKey(s) === sourceKey(history));
  const items = proposal.recommendations.filter(item => sourceKey(item) === sourceKey(history));
  const blocked = [history.entity_column, history.available_at_column, plan.observations.target_column,
    ...items.filter(item => item.kind === "excluded").map(item => item.column)];
  function update(index: number, feature: Feature) {
    change({ ...history, features: history.features.map((item, i) => i === index ? feature : item) });
  }
  return <div className="space-y-2 rounded-md border border-line p-2">
    <div className="flex items-center justify-between gap-1">
      <span className="break-words font-medium text-ink-primary">{source?.node ?? tr("Nuevo historial", "New history")} · {history.features.length}</span>
      <button type="button" className="shrink-0 underline" onClick={remove}>{tr("Quitar fuente", "Remove source")}</button>
    </div>
    <SourcePicker label={tr("Fuente de variables", "Feature source")} value={sourceKey(history)}
      sources={proposal.sources.filter(s => s === source || !plan.histories.some(h => sourceKey(h) === sourceKey(s)))}
      change={s => change(emptyHistory(s))} />
    <div className="grid grid-cols-2 gap-2">
      <ColumnPicker label={tr("Entidad", "Entity")} source={source} value={history.entity_column} change={entity_column => change({ ...history, entity_column })} />
      <ColumnPicker label={tr("Disponible desde", "Available since")} source={source} value={history.available_at_column} change={available_at_column => change({ ...history, available_at_column })} />
    </div>
    {history.features.map((f, i) => {
      const evidence = items.find(item => item.column === f.column);
      return <div className="space-y-1.5 border-t border-line pt-2" key={i}>
        <div className="grid grid-cols-2 gap-2">
          <ColumnPicker label={tr("Variable", "Feature")} source={source} value={f.column} blocked={blocked}
            change={column => update(i, { ...f, column, output: column, operation: "latest", window_days: null })} />
          <label className="min-w-0"><span className="label">{tr("Cálculo", "Calculation")}</span>
            <select className="input w-full" value={f.operation} onChange={e => {
              const operation = e.target.value as Feature["operation"];
              const days = operation === "latest" ? null : f.window_days;
              update(i, { ...f, operation, window_days: days, output: operation === "latest" ? f.column : f.column + "_" + operation + (days ? "_" + days + "d" : "") });
            }}>
              {Object.entries(operations).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
            </select>
          </label>
        </div>
        <div className="flex items-end gap-2">
          {f.operation !== "latest" && <label className="w-24 shrink-0"><span className="label">{tr("Días previos", "Prior days")}</span>
            <input className="input w-full" type="number" min={1} max={3650} value={f.window_days || ""} onChange={e => {
              const days = Number(e.target.value) || null;
              const base = f.column + "_" + f.operation;
              const automatic = f.output === base + (f.window_days ? "_" + f.window_days + "d" : "");
              update(i, { ...f, window_days: days, output: automatic ? base + (days ? "_" + days + "d" : "") : f.output });
            }} />
          </label>}
          <label className="min-w-0 flex-1"><span className="label">{tr("Nombre de salida", "Output name")}</span>
            <input className="input w-full" maxLength={255} value={f.output} onChange={e => update(i, { ...f, output: e.target.value })} />
          </label>
          <button type="button" className="pb-2 underline" onClick={() => change({ ...history, features: history.features.filter((_, index) => i !== index) })}>{tr("Quitar", "Remove")}</button>
        </div>
        {evidence && <p>{evidence.reason}</p>}
        {source?.schema[f.column] === "String" && !["latest", "count"].includes(f.operation) &&
          <p>{tr("Se validará el texto como Float64. Para conservar precisión decimal, convierte el tipo antes de Semantic.",
            "Text is validated as Float64. Cast to decimal upstream to preserve decimal precision.")}</p>}
      </div>;
    })}
    <button type="button" className="btn-secondary" disabled={!source || plan.histories.reduce((n, h) => n + h.features.length, 0) >= 64}
      onClick={() => change({ ...history, features: [...history.features, { column: "", output: "", operation: "latest", window_days: null }] })}>
      {tr("Agregar variable", "Add feature")}
    </button>
  </div>;
}

export function DatasetFields({ plan, proposal, change, generated = false }: {
  plan: Dataset; proposal: Proposal; change: (plan: Dataset) => void; generated?: boolean;
}) {
  const tr = useTr();
  const obs = plan.observations;
  const source = proposal.sources.find(s => sourceKey(s) === sourceKey(obs));
  const fields = { entity_column: tr("Entidad", "Entity"), cutoff_column: tr("Fecha de corte", "Cutoff"),
    target_column: tr("Etiqueta", "Target"), observed_through_column: tr("Fin de observación", "Observed through") };
  return <div className="space-y-2 text-xs">
    <div className="grid grid-cols-[minmax(0,1fr)_8rem] gap-2">
      <label className="min-w-0"><span className="label">{tr("Nombre del plan", "Plan name")}</span>
        <input className="input w-full" maxLength={160} value={plan.name} onChange={e => change({ ...plan, name: e.target.value })} />
      </label>
      <label className="min-w-0"><span className="label">{tr("Horizonte en días", "Horizon in days")}</span>
        <input className="input w-full" type="number" min={1} max={3650} value={plan.horizon_days || ""} onChange={e => change({ ...plan, horizon_days: Number(e.target.value) })} />
      </label>
    </div>
    <div className="space-y-2 rounded-md border border-line p-2">
      <h4 className="font-medium text-ink-primary">{generated ? tr("Población y cortes", "Population and cutoffs") : tr("Observaciones etiquetadas", "Labeled observations")}</h4>
      <SourcePicker label={tr("Fuente de observaciones", "Observation source")} sources={proposal.sources}
        value={sourceKey(obs)} change={s => change({ ...plan, observations: { ...emptyObservations(s), target_column: generated ? obs.target_column : "" } })} />
      <div className="grid grid-cols-2 gap-2">
        {(Object.keys(fields) as (keyof typeof fields)[]).map(key => generated && key === "target_column"
          ? <label key={key} className="min-w-0"><span className="label">{tr("Nueva etiqueta", "New target")}</span>
            <input className="input w-full" value={obs.target_column} maxLength={255}
              onChange={e => change({ ...plan, observations: { ...obs, target_column: e.target.value } })} /></label>
          : <ColumnPicker key={key} label={fields[key]} source={source} value={obs[key]}
          change={column => change({ ...plan, observations: { ...obs, [key]: column } })} />)}
      </div>
    </div>
    <h4 className="font-medium text-ink-primary">{tr("Historiales de variables", "Feature histories")}</h4>
    <p>{tr("La disponibilidad es el instante en que podías conocer el valor. Cada ventana termina en el corte y excluye el instante inicial.",
      "Availability is when the value was knowable. Each window ends at cutoff and excludes its start.")}</p>
    {plan.histories.map((h, i) => <HistoryFields key={i} history={h} plan={plan} proposal={proposal}
      change={value => change({ ...plan, histories: plan.histories.map((item, index) => index === i ? value : item) })}
      remove={() => change({ ...plan, histories: plan.histories.filter((_, index) => index !== i) })} />)}
    {plan.histories.length < Math.min(8, proposal.sources.length) &&
      <button type="button" className="btn-secondary" onClick={() => change({ ...plan, histories: [...plan.histories, emptyHistory()] })}>
        {tr("Agregar historial", "Add history")}
      </button>}
  </div>;
}
