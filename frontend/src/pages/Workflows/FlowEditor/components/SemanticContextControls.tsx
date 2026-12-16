import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { friendlyErrorMessage } from "../../../../lib/errors";
import { useTr } from "../../../../lib/i18n";
import { contextApi as api, accountKey } from "../../../../lib/semanticContext";

const catalogSample = [
  "Concepto,Campo,Nodo Dagflow,Tabla origen,Rol,Objetivo,Definición,Relaciones",
  "Uso mensual,uso_mensual,actividad,demo.uso,feature,Cancelación,Sesiones en el último mes,Antigüedad",
  "Antigüedad,antiguedad,actividad,demo.uso,feature,Cancelación,Meses desde el alta,",
].join("\n");
const suiteSample = JSON.stringify({ k: 5, cases: [
  {question: "Predecir cancelación de clientes en 30 días usando uso mensual y antigüedad",
    objective: "Cancelación", entity: "cliente", horizon_days: 30, expected: ["uso_mensual", "antiguedad"], forbidden: ["correo"]},
  {question: "¿Qué ocurrirá el próximo mes?", abstain: true},
]}, null, 2);
const percentage = (n: number | null) => n == null ? "—" : (100 * n).toFixed(1) + "%";

function FileInput({ change, json = false }: { change: (text: string) => void; json?: boolean }) {
  const tr = useTr();
  const [error, setError] = useState(false);
  const [pending, setPending] = useState(false);
  return <div>
    <input className="block w-full" type="file" accept={json ? ".json" : ".json,.csv,.tsv"} disabled={pending}
      aria-label={json ? tr("Archivo de casos", "Case file") : tr("Archivo de definiciones", "Definitions file")}
      onChange={async event => {
        const file = event.currentTarget.files?.[0];
        if (!file) return;
        event.currentTarget.value = "";
        setPending(true); setError(false);
        try {
          if (file.size > 2_000_000) throw new Error();
          change(await file.text());
        } catch { setError(true); } finally { setPending(false); }
      }} />
    {error && <p role="alert">{tr("Revisa el archivo. El límite es 2 MB.", "Check the file. The limit is 2 MB.")}</p>}
  </div>;
}

export function ExternalCatalog({ reset }: { reset: () => void }) {
  const tr = useTr();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const key = [...accountKey(), "catalog"];
  const catalog = useQuery({queryKey: key, queryFn: api.catalog, enabled: open, retry: false});
  const columns = useMutation({mutationFn: api.columns, onSuccess: result => setMapping(result.mapping)});
  const inspect = useMutation({mutationFn: api.inspect});
  const activate = useMutation({mutationFn: api.activate, onSuccess: () => {
    columns.reset(); inspect.reset(); setText(""); reset();
    void client.invalidateQueries({queryKey: key});
  }});
  const fields: Record<string, string> = {
    concept: tr("Concepto", "Concept"), column: tr("Columna", "Column"), description: tr("Definición", "Definition"),
    origin: tr("Tabla de origen", "Source table"), related: tr("Conceptos relacionados", "Related concepts"),
    objectives: tr("Objetivos", "Objectives"), aliases: tr("Sinónimos", "Aliases"), role: tr("Rol", "Role"),
    entity: tr("Entidad de la clave", "Key entity"), source: tr("Nodo de Dagflow", "Dagflow node"),
    workflow_id: tr("ID del flujo", "Workflow ID"),
  };
  const review = inspect.data;
  const error = catalog.error || columns.error || inspect.error || activate.error;
  function update(value: string) {
    columns.reset(); inspect.reset(); activate.reset(); setText(value);
  }
  return <details className="rounded-md border border-line p-2" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer font-medium text-ink-primary">{tr("Catálogo externo", "External catalog")}
      {!!catalog.data?.version && " · v" + catalog.data.version}</summary>
    <fieldset disabled={columns.isPending || inspect.isPending || activate.isPending} className="mt-2 min-w-0 space-y-2">
      <p>{tr("Usa solo definiciones autorizadas, sin registros de clientes ni credenciales. Puedes importar un archivo de Atlas u otro catálogo sin conectar el sistema de origen.",
        "Use approved definitions only, without customer records or credentials. Import an Atlas or other catalog file without connecting the source system.")}</p>
      <p>{tr("Una tabla de origen requiere también un nodo de Dagflow para vincular datos. Separa alias, relaciones y objetivos con |.",
        "A source table also requires a Dagflow node to bind data. Separate aliases, relations and objectives with |.")}</p>
      <FileInput change={update} />
      <label className="block"><span className="label">{tr("Definiciones CSV o JSON", "CSV or JSON definitions")}</span>
        <textarea className="input min-h-24 w-full font-mono text-xs" value={text} maxLength={2000000} onChange={e => update(e.target.value)} /></label>
      <div className="flex flex-wrap gap-2">
        {!text && <button type="button" className="underline" onClick={() => update(catalogSample)}>{tr("Plantilla de ejemplo", "Sample template")}</button>}
        {!text && !!catalog.data?.entries.length && <button type="button" className="underline" onClick={() => update(JSON.stringify(catalog.data.entries, (_k, v) =>
          v === "" || v === null || (Array.isArray(v) && !v.length) ? undefined : v))}>{tr("Editar catálogo actual", "Edit current catalog")}</button>}
        {!columns.data && <button className="btn-secondary" type="button" disabled={!text.trim()} onClick={() => columns.mutate(text)}>{tr("Leer encabezados", "Read headers")}</button>}
      </div>
      {columns.data && <>
        <p>{columns.data.rows} {tr("definiciones. Confirma qué significa cada encabezado.", "definitions. Review each header mapping.")}</p>
        <div className="grid grid-cols-2 gap-2">{Object.entries(fields).map(([key,label]) => <label key={key} className="min-w-0">
          <span className="label">{label}</span>
          <select className="input w-full" value={mapping[key] ?? ""} onChange={e => {
            const next = { ...mapping };
            if (e.target.value) next[key] = e.target.value; else delete next[key];
            setMapping(next); inspect.reset(); activate.reset();
          }}>
            <option value="">{tr("Omitir", "Skip")}</option>
            {columns.data.headers.map(h => <option key={h} value={h}>{h}</option>)}
          </select>
        </label>)}</div>
        <button type="button" className="btn-secondary" onClick={() => inspect.mutate({text, mapping})}>{tr("Revisar catálogo", "Review catalog")}</button>
      </>}
      {review && <div className="space-y-2 break-words">
        <p>{review.bound}/{review.total} {tr("vinculadas", "bound")} · {review.relations} {tr("relaciones", "relationships")}</p>
        {!!review.unresolved.length && <p>{tr("Sin vínculo", "Unbound")} · {review.unresolved.join(", ")}</p>}
        {!!review.missing_count && <p>{tr("Relaciones pendientes", "Missing relations")} ({review.missing_count}) · {review.missing_relations.join(", ")}</p>}
        {review.truncated && <p>{tr("Fuentes parciales. Especifica el flujo y el nodo.", "Partial source list. Specify workflow and node.")}</p>}
        <ul className="max-h-40 overflow-y-auto">{review.sample.map((t,i) => <li className="border-t border-line py-1" key={i}>
          <strong>{t.concept}</strong> · {[t.role, t.origin, t.column].filter(Boolean).join(" / ")}
          {t.bound && <p>→ {t.workflow_id} / {t.source}</p>}
          <p>{t.description}</p>
          {!!t.related.length && <p>↔ {t.related.join(", ")}</p>}
        </li>)}</ul>
        {!!review.previous && <p>{tr("Reemplaza las definiciones actuales. Los planes con definiciones modificadas requerirán otra validación.",
          "Replaces current definitions. Plans with changed definitions will need revalidation.")}</p>}
        <button className="btn-primary" type="button" onClick={() => activate.mutate({text, mapping, fingerprint: review.fingerprint})}>
          {tr("Activar catálogo", "Activate catalog")} v{review.version + 1}</button>
      </div>}
      {activate.isSuccess && <p role="status">{tr("Catálogo actualizado", "Catalog updated")} · v{activate.data.version}</p>}
      {error && <p role="alert">{friendlyErrorMessage(error, tr("Revisa las definiciones.", "Check the definitions."))}</p>}
    </fieldset>
  </details>;
}

export function ValidationPanel() {
  const tr = useTr();
  const [text, setText] = useState("");
  const check = useMutation({mutationFn: api.validate});
  const summary = check.data?.summary;
  function change(value: string) {
    check.reset(); setText(value);
  }
  return <details className="rounded-md border border-line p-2">
    <summary className="cursor-pointer font-medium text-ink-primary">{tr("Evaluar recomendaciones", "Evaluate recommendations")}</summary>
    <fieldset className="mt-2 min-w-0 space-y-2" disabled={check.isPending}>
      <p>{tr("Prueba la búsqueda sin incorporar las respuestas esperadas ni tus votos al cálculo. Usa el catálogo activo y tus publicaciones locales, o cinco casos sintéticos independientes.",
        "Evaluate retrieval without giving the ranker your answers or votes. Use the current catalog and local publications, or five separate synthetic cases.")}</p>
      <button className="btn-secondary" type="button" onClick={() => check.mutate(null)}>{tr("Evaluar 5 casos sintéticos", "Evaluate 5 synthetic cases")}</button>
      <FileInput change={change} json />
      <label className="block"><span className="label">{tr("Casos con respuesta esperada en JSON", "Cases and expected answers in JSON")}</span>
        <textarea className="input min-h-20 w-full font-mono text-xs" value={text} maxLength={2000000} onChange={e => change(e.target.value)} /></label>
      <div className="flex flex-wrap gap-2">
        {!text && <button type="button" className="underline" onClick={() => change(suiteSample)}>{tr("Ver plantilla de casos", "Show case template")}</button>}
        <button className="btn-secondary" type="button" disabled={!text.trim()} onClick={() => check.mutate(text)}>{tr("Evaluar mis casos", "Evaluate my cases")}</button>
      </div>
      {check.isPending && <p role="status">{tr("Evaluando…", "Evaluating…")}</p>}
      {check.isError && <p role="alert">{check.error instanceof SyntaxError ? tr("Revisa la sintaxis JSON.", "Check JSON syntax.") :
        friendlyErrorMessage(check.error, tr("Revisa los casos.", "Check the cases."))}</p>}
      {summary && <div className="space-y-2 break-words">
        <p className="font-semibold text-ink-primary">{summary.synthetic ? tr("Prueba sintética", "Synthetic test") :
          tr("Catálogo local", "Local catalog") + " v" + summary.catalog_version} · {summary.passed}/{summary.cases} {tr("exactos", "exact")}</p>
        <div className="grid grid-cols-2 gap-1 rounded bg-bg-base p-2">
          <p>{tr("Precisión", "Precision")}@{summary.k} · {percentage(summary.precision)}</p>
          <p>{tr("Cobertura", "Recall")}@{summary.k} · {percentage(summary.recall)}</p>
          <p>{tr("Objetivo", "Objective")} · {percentage(summary.objective_accuracy)}</p>
          <p>{tr("Abstenciones", "Abstentions")} · {percentage(summary.abstention_accuracy)}</p>
          <p>{tr("Prohibidas", "Forbidden")} · {summary.forbidden_hits}</p>
          <p>{tr("Fuentes", "Sources")} · {summary.sources}</p>
          <p>p50 · {summary.p50_ms} ms</p><p>p95 · {summary.p95_ms} ms</p>
        </div>
        <p>{tr("Tiempos por pregunta, sin cargar el catálogo ni entrenar.", "Per-question times, excluding catalog loading and training.")}</p>
        {summary.truncated && <p>{tr("Catálogo o coincidencias parciales.", "Catalog or matches truncated.")}</p>}
        {!!summary.timed_pairs && <p>{tr("Mediana de minutos ahorrados", "Median minutes saved")} · {summary.median_minutes_saved} ({summary.timed_pairs})</p>}
        {check.data?.results.map(item => <details key={item.case} className="border-t border-line pt-1">
          <summary className="cursor-pointer">{item.passed ? "✓" : "×"} {tr("Caso", "Case")} {item.case} · {item.elapsed_ms} ms</summary>
          {!item.matched_context && <p>{tr("Revisa el objetivo, la entidad o el horizonte.", "Review objective, entity or horizon.")}</p>}
          <p>{tr("Faltantes", "Missing")} · {item.missing.join(", ") || "—"}</p>
          <p>{tr("Adicionales", "Extra")} · {item.unexpected.join(", ") || "—"}</p>
          <p>{tr("Prohibidas", "Forbidden")} · {item.forbidden.join(", ") || "—"}</p>
        </details>)}
        <a className="inline-block underline" download="semantic-6.json" href={"data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(summary, null, 2))}>
          {tr("Descargar métricas sin preguntas ni columnas", "Download metrics without questions or columns")}
        </a>
      </div>}
    </fieldset>
  </details>;
}
