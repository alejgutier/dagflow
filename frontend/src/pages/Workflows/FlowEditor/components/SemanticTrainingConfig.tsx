import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { friendlyErrorMessage } from "../../../../lib/errors";
import { useTr } from "../../../../lib/i18n";
import { SemanticTrainingApi, TRAINING_PLANS_KEY, type TrainingDefinition, type TrainingSource } from "../../../../lib/semanticTraining";

const sourceKey = (source: TrainingSource) => `${source.execution_id}:${source.node_key}`;

export function SemanticTrainingConfig({ config, onChange }: {
  config: Record<string, unknown>;
  onChange: (patch: Record<string, unknown>) => void;
}) {
  const tr = useTr();
  const client = useQueryClient();
  const planId = typeof config.training_plan_id === "number" ? config.training_plan_id : 0;
  const plans = useQuery({ queryKey: TRAINING_PLANS_KEY, queryFn: SemanticTrainingApi.plans, retry: false });
  const current = useQuery({ queryKey: [...TRAINING_PLANS_KEY, planId], queryFn: () => SemanticTrainingApi.plan(planId), enabled: planId > 0, retry: false });
  const [editing, setEditing] = useState(planId === 0);
  const [question, setQuestion] = useState("");
  const [name, setName] = useState("");
  const [horizon, setHorizon] = useState("");
  const [observationKey, setObservationKey] = useState("");
  const [featureKey, setFeatureKey] = useState("");
  const [observations, setObservations] = useState({ entity_column: "", cutoff_column: "", target_column: "", observed_through_column: "" });
  const [features, setFeatures] = useState<{ entity_column: string; available_at_column: string; columns: string[] }>({
    entity_column: "", available_at_column: "", columns: [],
  });

  const discover = useMutation({
    mutationFn: SemanticTrainingApi.discover,
    onSuccess: (data) => {
      setHorizon(data.horizon_days === null ? "" : String(data.horizon_days));
      setObservationKey("");
      setFeatureKey("");
    },
  });
  const save = useMutation({
    mutationFn: SemanticTrainingApi.save,
    onSuccess: (data) => {
      client.setQueryData([...TRAINING_PLANS_KEY, data.id], data);
      void client.invalidateQueries({ queryKey: TRAINING_PLANS_KEY, exact: true });
      onChange({ training_plan_id: data.id });
      setEditing(false);
    },
  });

  const sources = discover.data?.sources ?? [];
  const observationSource = sources.find((source) => sourceKey(source) === observationKey);
  const featureSource = sources.find((source) => sourceKey(source) === featureKey);
  const selectedRoles = new Set(Object.values(observations).map((column) => column.toLowerCase()));
  const featureColumns = Object.keys(featureSource?.schema ?? {}).filter((column) => (
    column !== features.entity_column && column !== features.available_at_column && !selectedRoles.has(column.toLowerCase())
  ));
  const columns = features.columns.filter((column) => featureColumns.includes(column));
  const ready = question.trim() && name.trim() && observationSource && featureSource && Number(horizon) >= 1
    && Object.values(observations).every(Boolean) && features.entity_column && features.available_at_column && columns.length;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || !observationSource || !featureSource) return;
    const definition: TrainingDefinition = {
      name: name.trim(), question: question.trim(), horizon_days: Number(horizon),
      observations: { execution_id: observationSource.execution_id, node_key: observationSource.node_key, ...observations },
      features: { execution_id: featureSource.execution_id, node_key: featureSource.node_key, ...features, columns },
    };
    save.mutate(definition);
  }

  function sourceOptions() {
    return sources.map((source) => <option key={sourceKey(source)} value={sourceKey(source)}>
      {source.workflow} / {source.node} (#{source.execution_id})
    </option>);
  }

  function columnSelect(label: string, source: TrainingSource | undefined, value: string, change: (column: string) => void) {
    return <label className="block min-w-0">
      <span className="label">{label}</span>
      <select className="input w-full" value={value} disabled={!source} required onChange={(event) => change(event.target.value)}>
        <option value="">{tr("Selecciona una columna", "Select a column")}</option>
        {Object.entries(source?.schema ?? {}).map(([column, dtype]) => <option key={column} value={column}>{column} · {dtype}</option>)}
      </select>
    </label>;
  }

  const error = discover.error || save.error || plans.error || current.error;
  const pinned = current.data;
  return <section className="space-y-3 rounded-lg border border-line bg-bg-base p-3">
    <h3 className="text-sm font-semibold text-ink-primary">{tr("Semantic · Dataset de entrenamiento", "Semantic · Training dataset")}</h3>
    <label className="block">
      <span className="label">{tr("Plan fijado en el nodo", "Plan pinned to the node")}</span>
      <select className="input w-full" value={planId} disabled={save.isPending} onChange={(event) => {
        const value = Number(event.target.value);
        onChange({ training_plan_id: value || null });
        setEditing(!value);
      }}>
        <option value={0}>{tr("Selecciona un plan", "Select a plan")}</option>
        {pinned && !plans.data?.some((plan) => plan.id === pinned.id) && <option value={pinned.id}>{pinned.name} · v{pinned.version}</option>}
        {plans.data?.map((plan) => <option key={plan.id} value={plan.id}>{plan.name} · v{plan.version}</option>)}
      </select>
    </label>
    {pinned && <div className="space-y-1 text-xs text-ink-secondary" role="status">
      <p className="font-semibold text-ink-primary">{pinned.name} · v{pinned.version}</p>
      <p>{tr(`${pinned.validation.matched} de ${pinned.validation.rows} observaciones con historial`,
        `${pinned.validation.matched} of ${pinned.validation.rows} observations with history`)}</p>
      <p>{tr(`Etiqueta ${pinned.observations.target_column} · horizonte ${pinned.horizon_days} días`,
        `Target ${pinned.observations.target_column} · horizon ${pinned.horizon_days} days`)}</p>
    </div>}
    {!editing && <button type="button" className="btn-secondary" onClick={() => {
      if (pinned) { setQuestion(pinned.question); setName(pinned.name); }
      setEditing(true);
    }}>{tr("Diseñar un plan", "Design a plan")}</button>}

    {editing && <form className="space-y-3" onSubmit={submit}>
      <label className="block"><span className="label">{tr("¿Qué quieres predecir?", "What do you want to predict?")}</span>
        <textarea className="input min-h-20 w-full" value={question} maxLength={2000} required disabled={discover.isPending || save.isPending}
          placeholder={tr("Quiero predecir la cancelación a 30 días. Variables: uso mensual, antigüedad", "Predict churn in 30 days. Variables: monthly usage, tenure")}
          onChange={(event) => { setQuestion(event.target.value); discover.reset(); }} />
      </label>
      <button type="button" className="btn-secondary" disabled={!question.trim() || discover.isPending || save.isPending}
        onClick={() => discover.mutate(question.trim())}>{discover.isPending ? tr("Buscando…", "Searching…") : tr("Buscar fuentes y variables", "Find sources and features")}</button>
      {discover.data && <div className="space-y-2 text-xs text-ink-secondary" role="status">
        {discover.data.missing.length > 0 && <p>{tr("Variables sin coincidencia", "Variables with no match")} · {discover.data.missing.join(", ")}</p>}
        {sources.length === 0 && <p>{tr("Publica una salida Parquet de Dagflow para consultar sus columnas.", "Publish a Dagflow Parquet output to search its columns.")}</p>}
        {sources.filter((source) => source.matches.length).slice(0, 4).map((source) => <div key={sourceKey(source)}>
          <p className="font-medium text-ink-primary">{source.workflow} / {source.node} (#{source.execution_id})</p>
          <p>{source.matches.slice(0, 8).map((match) => match.requested.length
            ? `${match.column} (${match.requested.join(", ")})` : match.column).join(" · ")}</p>
        </div>)}
      </div>}
      {sources.length > 0 && <>
        <div className="grid gap-2 sm:grid-cols-2">
          <label><span className="label">{tr("Nombre del plan", "Plan name")}</span>
            <input className="input w-full" value={name} required maxLength={160} onChange={(event) => setName(event.target.value)} />
          </label>
          <label><span className="label">{tr("Horizonte en días", "Horizon in days")}</span>
            <input className="input w-full" type="number" min={1} max={3650} required value={horizon} onChange={(event) => setHorizon(event.target.value)} />
          </label>
        </div>
        <fieldset className="grid gap-2 rounded-md border border-line p-2 sm:grid-cols-2">
          <legend className="px-1 text-xs font-medium text-ink-primary">{tr("Observaciones etiquetadas", "Labeled observations")}</legend>
          <label className="sm:col-span-2"><span className="label">{tr("Fuente de observaciones", "Observation source")}</span>
            <select className="input w-full" value={observationKey} required onChange={(event) => {
              setObservationKey(event.target.value); setObservations({ entity_column: "", cutoff_column: "", target_column: "", observed_through_column: "" });
            }}><option value="">{tr("Selecciona una fuente", "Select a source")}</option>{sourceOptions()}</select>
          </label>
          {columnSelect(tr("Entidad", "Entity"), observationSource, observations.entity_column, (entity_column) => setObservations({ ...observations, entity_column }))}
          {columnSelect(tr("Fecha de corte", "Cutoff date"), observationSource, observations.cutoff_column, (cutoff_column) => setObservations({ ...observations, cutoff_column }))}
          {columnSelect(tr("Etiqueta", "Target"), observationSource, observations.target_column, (target_column) => setObservations({ ...observations, target_column }))}
          {columnSelect(tr("Fecha hasta la que se observó la etiqueta", "Label observed through"), observationSource, observations.observed_through_column,
            (observed_through_column) => setObservations({ ...observations, observed_through_column }))}
        </fieldset>
        <fieldset className="grid gap-2 rounded-md border border-line p-2 sm:grid-cols-2">
          <legend className="px-1 text-xs font-medium text-ink-primary">{tr("Historial de variables", "Feature history")}</legend>
          <label className="sm:col-span-2"><span className="label">{tr("Fuente de variables", "Feature source")}</span>
            <select className="input w-full" value={featureKey} required onChange={(event) => {
              setFeatureKey(event.target.value); setFeatures({ entity_column: "", available_at_column: "", columns: [] });
            }}><option value="">{tr("Selecciona una fuente", "Select a source")}</option>{sourceOptions()}</select>
          </label>
          {columnSelect(tr("Entidad en el historial", "Entity in history"), featureSource, features.entity_column, (entity_column) => setFeatures({ ...features, entity_column }))}
          {columnSelect(tr("Disponible desde", "Available since"), featureSource, features.available_at_column, (available_at_column) => setFeatures({ ...features, available_at_column }))}
          {featureSource && <div className="max-h-44 space-y-1 overflow-y-auto text-xs text-ink-secondary sm:col-span-2">
            {featureColumns.map((column) => <label className="flex items-center gap-2" key={column}>
              <input type="checkbox" checked={columns.includes(column)} onChange={(event) => setFeatures({ ...features,
                columns: event.target.checked ? [...columns, column] : columns.filter((selected) => column !== selected),
              })} />
              <span>{column}</span>
              {featureSource.matches.some((match) => match.column === column) && <span className="font-medium text-brand-600 dark:text-brand-300">
                {tr("Coincide con tu pregunta", "Matches your question")}
              </span>}
            </label>)}
          </div>}
        </fieldset>
        <button type="submit" className="btn-primary" disabled={!ready || save.isPending}>
          {save.isPending ? tr("Validando…", "Validating…") : tr("Validar y fijar versión", "Validate and pin version")}
        </button>
      </>}
    </form>}
    {error && <p role="alert" className="text-xs text-rose-600 dark:text-rose-300">{friendlyErrorMessage(error, tr("Semantic requiere atención.", "Semantic requires attention."))}</p>}
  </section>;
}
