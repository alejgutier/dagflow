import { NexoSemanticShortcut } from "./NexoHost";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DatabaseZap, Search } from "lucide-react";

import { friendlyErrorMessage } from "../../../../lib/errors";
import { useTr } from "../../../../lib/i18n";
import {
  datasetApi, datasetKey, emptyObservations, isComplete, sourceKey, type Dataset, type Proposal,
} from "../../../../lib/semanticDataset";
import { DatasetFields, SemanticDictionary } from "./SemanticDatasetFields";
import { SemanticDatasetReport } from "./SemanticDatasetReport";
import { SemanticExample } from "./SemanticExample";

export function Evidence({ proposal }: { proposal: Proposal }) {
  const tr = useTr();
  const kinds = {
    requested: tr("Solicitada", "Requested"), derived: tr("Calculable", "Derivable"),
    related: tr("Relacionada", "Related"), excluded: tr("Excluida", "Excluded"),
  };
  const { recommendations, missing, questions, entity, objective, skipped_previews } = proposal;
  return <div className="space-y-1.5 rounded-md bg-brand-500/5 p-2 text-xs">
    <p className="break-words font-medium text-ink-primary">{[objective, entity].filter(Boolean).join(" · ")}</p>
    <p>{proposal.sources.length} {tr("fuentes consultadas", "sources reviewed")}</p>
    {proposal.truncated && <p>{tr("Búsqueda parcial por el límite de fuentes o columnas.", "Partial search due to the source or column limit.")}</p>}
    {skipped_previews > 0 && <p>{tr("Vistas previas de Query LZ descartadas", "Skipped Query LZ previews")} · {skipped_previews}</p>}
    {missing.length > 0 && <p className="break-words text-amber-700 dark:text-amber-300">
      {tr("Sin coincidencia utilizable", "No usable match")} · {missing.join(", ")}
    </p>}
    {questions.map(q => <p key={q} className="text-amber-700 dark:text-amber-300">{q}</p>)}
    {recommendations.length > 0 && <details>
      <summary className="cursor-pointer font-medium text-brand-700 dark:text-brand-300">
        {tr("Por qué se propusieron o excluyeron", "Why these were proposed or excluded")} · {recommendations.length}
      </summary>
      <div className="mt-2 max-h-56 space-y-2 overflow-y-auto">
        {recommendations.slice(0, 150).map((r, index) => <div key={index} className="break-words">
          <p className="font-medium text-ink-primary">{kinds[r.kind]} · {r.column} · #{r.execution_id} / {r.node_key}</p>
          <p>{r.reason}</p>
        </div>)}
        {recommendations.length > 150 && <p>{tr("Se muestran las primeras 150.", "Showing the first 150.")}</p>}
      </div>
    </details>}
  </div>;
}

export function SemanticDatasetConfig({ config, onChange }: {
  config: Record<string, unknown>; onChange: (patch: Record<string, unknown>) => void;
}) {
  const tr = useTr();
  const client = useQueryClient();
  const id = typeof config.dataset_plan_id === "number" ? config.dataset_plan_id : 0;
  const plans = useQuery({ queryKey: datasetKey, queryFn: datasetApi.plans, retry: false });
  const current = useQuery({ queryKey: [...datasetKey, id], queryFn: () => datasetApi.plan(id), enabled: id > 0, retry: false });
  const [editing, setEditing] = useState(!id);
  const [demo, setDemo] = useState(false);
  const [question, setQuestion] = useState("");
  const [draft, setDraft] = useState<Dataset | null>(null);
  const preview = useMutation({ mutationFn: datasetApi.validate });
  const pin = useMutation({
    mutationFn: datasetApi.pin,
    onSuccess: data => {
      client.setQueryData([...datasetKey, data.id], data);
      void client.invalidateQueries({ queryKey: datasetKey, exact: true });
      onChange({ dataset_plan_id: data.id });
      setEditing(false);
      setDraft(null);
    },
  });
  function change(value: Dataset | null) {
    preview.reset();
    pin.reset();
    setDraft(value);
  }
  const pinned = id ? current.data : null;
  const [restored, setRestored] = useState<boolean | null>(null);
  const discover = useMutation({
    mutationFn: ({ query }: { query: string; restore?: boolean }) => datasetApi.discover(query),
    onSuccess: (data, { query, restore }) => {
      if (restore && pinned) {
        const available = pinned.lineage.every(ref => data.sources.some(s =>
          sourceKey(s) === sourceKey(ref) && ref.workflow_id === s.workflow_id));
        setRestored(available);
        if (available) {
          change({ question: query, name: pinned.name, horizon_days: pinned.horizon_days,
            observations: pinned.observations, histories: pinned.histories });
          return;
        }
      } else setRestored(null);
      change({ question: query, name: pinned?.name ?? (data.objective || query).slice(0, 160), horizon_days: data.horizon_days ?? 0,
        observations: data.observations ?? emptyObservations(), histories: data.histories });
    },
  });
  const reuse = useMutation({
    mutationFn: datasetApi.plan,
    onSuccess: data => {
      if (draft) change({ ...draft, histories: data.histories });
    },
  });
  const proposal = discover.data;
  const busy = discover.isPending || reuse.isPending || pin.isPending || preview.isPending;
  const error = plans.error || current.error || (editing && (discover.error || preview.error || pin.error || reuse.error));
  const example = tr("Predecir la cancelación de clientes en los próximos 30 días usando uso mensual, antigüedad y promedio de saldo de los últimos 90 días",
    "Predict customer churn in the next 30 days using monthly usage, tenure and average balance over the last 90 days");

  function start(text: string) {
    setDemo(false);
    setQuestion(text);
    change(null);
    discover.reset();
    reuse.reset();
    setEditing(true);
  }

  return <section className="space-y-3 rounded-lg border border-line bg-bg-base p-3 text-xs text-ink-secondary">
    <header className="flex items-center gap-2">
      <DatabaseZap size={17} className="text-brand-600 dark:text-brand-300" />
      <h3 className="text-sm font-semibold text-ink-primary">{tr("Semantic · Asistente de modelación", "Semantic · Modeling assistant")}</h3>
    </header>
    {(id > 0 || !!plans.data?.length) && <label className="block">
      <span className="label">{tr("Versión del nodo", "Pinned plan")}</span>
      <select className="input w-full" value={id} disabled={busy} onChange={e => {
        const next = Number(e.target.value);
        onChange({ dataset_plan_id: next || null });
        start("");
        setEditing(!next);
      }}>
        <option value={0}>{tr("Nuevo dataset", "New dataset")}</option>
        {pinned && !plans.data?.some(p => p.id === pinned.id) && <option value={pinned.id}>{pinned.name} · v{pinned.version}</option>}
        {plans.data?.map(p => <option key={p.id} value={p.id}>{p.name} · v{p.version}</option>)}
      </select>
    </label>}
    {!editing && pinned && <>
      <p className="break-words">{pinned.question}</p>
      <SemanticDatasetReport plan={pinned} report={pinned} />
      <button type="button" className="btn-secondary" onClick={() => {
        start(pinned.question);
        discover.mutate({ query: pinned.question, restore: true });
      }}>{tr("Preparar otra versión", "Prepare another version")}</button>
    </>}
    {editing && <>
      <fieldset className="min-w-0 space-y-2" disabled={busy}>
        <label className="block">
          <span className="label">{tr("¿Qué quieres modelar?", "What do you want to model?")}</span>
          <textarea className="input min-h-24 w-full" value={question} maxLength={2000} placeholder={example}
            onChange={e => start(e.target.value)} />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-primary" disabled={!question.trim()} onClick={() => discover.mutate({ query: question.trim() })}>
            <Search size={14} />{discover.isPending ? tr("Consultando…", "Searching…") : tr("Proponer dataset", "Propose dataset")}
          </button>
          {!question && <button className="underline" type="button" onClick={() => start(example)}>{tr("Usar ejemplo", "Use example")}</button>}
          {!question && <button className="underline" type="button" aria-expanded={demo} onClick={() => setDemo(!demo)}>
            {demo ? tr("Cerrar demostración", "Close demo") : tr("Probar con datos sintéticos", "Try synthetic data")}
          </button>}
          {id > 0 && <button type="button" className="underline" onClick={() => setEditing(false)}>{tr("Volver al plan fijado", "Back to pinned plan")}</button>}
        </div>
        {demo && <SemanticExample />}
        {!proposal && !demo && <p>{tr("Busca en las salidas Parquet de tu cuenta. Solo consulta esquemas y metadatos hasta que decidas validar.",
          "Search your Parquet outputs. Only schemas and metadata are used until you validate.")}</p>}
        {proposal && draft && <>
          <Evidence proposal={proposal} />
          {restored === true && <p>{tr("Se conservaron las fuentes y cálculos de la versión fijada.", "Kept the sources and calculations from the pinned version.")}</p>}
          {restored === false && <p className="text-amber-700 dark:text-amber-300">{tr("Cambió el catálogo. Revisa la nueva propuesta antes de sustituir la versión anterior.",
            "The catalog changed. Review the new proposal before replacing the previous version.")}</p>}
          {!proposal.sources.length ? <p>{tr("Publica observaciones etiquetadas e historiales completos para empezar.", "Publish labeled observations and complete histories to get started.")}</p> : <>
            {proposal.similar.length > 0 && <details>
              <summary className="cursor-pointer font-medium text-ink-primary">{tr("Tus planes similares", "Your similar plans")} · {proposal.similar.length}</summary>
              {proposal.similar.map(p => <div key={p.id} className="mt-2 space-y-1 rounded-md border border-line p-2">
                <p>{p.name} · v{p.version} · {p.question}</p>
                <button type="button" className="underline" onClick={() => reuse.mutate(p.id)}>{tr("Usar solo sus historiales y variables", "Use only its histories and features")}</button>
              </div>)}
            </details>}
            <SemanticDictionary sources={proposal.sources} refresh={() => discover.mutate({ query: question.trim() })} />
            <NexoSemanticShortcut plan={draft} />
            <DatasetFields plan={draft} change={change} proposal={proposal} />
            <p>{tr("Confirma que la etiqueta corresponde al horizonte y que la disponibilidad refleja cuándo se conoció cada dato.",
              "Confirm that labels match the horizon and that availability reflects when each value became known.")}</p>
            {!preview.data && <button type="button" className="btn-primary" disabled={!isComplete(draft)} onClick={() => preview.mutate(draft)}>
              {preview.isPending ? tr("Comprobando fuentes…", "Checking sources…") : tr("Validar dataset", "Validate dataset")}
            </button>}
          </>}
        </>}
      </fieldset>
      {preview.data && draft && <>
        <SemanticDatasetReport report={preview.data} plan={draft} />
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn-primary" type="button" disabled={busy} onClick={() => pin.mutate({ plan: draft, fingerprint: preview.data!.fingerprint })}>
            {pin.isPending ? tr("Verificando…", "Verifying…") : tr("Fijar versión", "Pin version")}
          </button>
          <button type="button" className="underline" disabled={busy} onClick={() => change(draft)}>{tr("Revisar de nuevo", "Review again")}</button>
        </div>
      </>}
    </>}
    {error && <p role="alert" className="text-rose-600 dark:text-rose-300">{friendlyErrorMessage(error, tr("Revisa la propuesta.", "Review the proposal."))}</p>}
  </section>;
}
