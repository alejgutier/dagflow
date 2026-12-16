import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { formatBogotaDate } from "../../../../lib/bogotaTime";
import { friendlyErrorMessage } from "../../../../lib/errors";
import { useTr } from "../../../../lib/i18n";
import { enterpriseApi as api, studyKey } from "../../../../lib/semanticEnterprise";
import type { ImpalaScope } from "../../../../lib/semanticKnowledge";

const header = "concept,column,source,workflow_id,role,entity,aliases,objectives,description";
const template = [header, "Cliente,cliente,,,entity,cliente,customer,,",
  "Uso mensual,uso_mensual,,,feature,,actividad|sesiones,Cancelación,Interacciones del mes"].join("\n");

export function EnterpriseSettings({ reset }: { reset: () => void }) {
  const tr = useTr();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [fileError, setFileError] = useState(false);
  const [summary, setSummary] = useState("");
  const catalog = useQuery({queryKey: [...studyKey, "catalog"], queryFn: api.catalog, enabled: open, retry: false});
  const reports = useQuery({queryKey: [...studyKey, "memory"], queryFn: api.contributions, enabled: open, retry: false});
  const inspect = useMutation({mutationFn: api.inspect});
  const activate = useMutation({mutationFn: api.activate, onSuccess: () => {
    inspect.reset(); setText(""); reset(); void client.invalidateQueries({queryKey: [...studyKey,"catalog"]});
  }});
  function update(value: string) {
    inspect.reset(); activate.reset(); setText(value); setFileError(false);
  }
  function refresh() {
    void client.invalidateQueries({queryKey: [...studyKey,"memory"]});
  }
  const contribute = useMutation({mutationFn: api.contribute, onSuccess: () => { setSummary(""); refresh(); }});
  const forget = useMutation({mutationFn: api.forget, onSuccess: refresh});
  const error = catalog.error || inspect.error || activate.error || reports.error || contribute.error || forget.error;
  const preview = inspect.data;
  return <details className="rounded-md border border-line p-2" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer font-medium text-ink-primary">{tr("Catálogo y memoria del equipo", "Catalog and team memory")}</summary>
    <fieldset className="mt-2 min-w-0 space-y-2" disabled={activate.isPending || inspect.isPending}>
      <p>{tr("Importa solo definiciones en CSV o JSON. Usa | entre alias u objetivos. Los nombres repetidos requieren source y workflow_id. Al activar se reinicia la propuesta abierta.",
        "Import CSV or JSON definitions only. Separate aliases or objectives with |. Repeated names need source and workflow_id. Activation resets the open proposal.")}</p>
      {catalog.data && <p>{tr("Catálogo activo", "Active catalog")} · v{catalog.data.version} · {catalog.data.entries.length} {tr("conceptos", "concepts")}</p>}
      <div className="flex flex-wrap gap-2">
        <button className="underline" type="button" onClick={() => update(template)}>{tr("Ver plantilla", "View template")}</button>
        {!!catalog.data?.entries.length && <button className="underline" type="button" onClick={() => update(JSON.stringify(catalog.data?.entries, null, 2))}>
          {tr("Editar catálogo actual", "Edit active catalog")}
        </button>}
      </div>
      <input type="file" className="w-full" accept=".csv,.json,.tsv" aria-label={tr("Archivo de definiciones", "Definitions file")}
        onChange={async e => {
          const file = e.target.files?.[0];
          if (!file) return;
          e.target.value = "";
          if (file.size > 2000000) { setFileError(true); return; }
          try { update(await file.text()); } catch { setFileError(true); }
        }} />
      {fileError && <p role="alert">{tr("Usa un archivo de texto de hasta 2 MB.", "Use a text file up to 2 MB.")}</p>}
      <textarea aria-label={tr("Definiciones de negocio", "Business definitions")} className="input min-h-24 w-full font-mono text-xs"
        placeholder={header} value={text} maxLength={2000000} onChange={e => update(e.target.value)} />
      {!preview && <button className="btn-secondary" type="button" disabled={!text.trim() || fileError} onClick={() => inspect.mutate(text)}>
        {tr("Revisar catálogo", "Review catalog")}
      </button>}
      {preview && !fileError && <div className="space-y-1.5 break-words rounded-md bg-brand-500/5 p-2">
        <p>{preview.bound}/{preview.total} {tr("vinculados. Se reemplazarán las definiciones actuales", "linked. Current definitions to replace")} · {preview.previous}</p>
        {preview.sample.map((t,i) => <p key={i}>{t.concept} → {t.bound ? "#" + t.workflow_id + " / " + t.source + " / " + t.column : "—"}</p>)}
        {!!preview.unresolved.length && <p>{tr("Pendientes de vincular", "Pending matches")} · {preview.unresolved.join(", ")}</p>}
        <button className="btn-primary" type="button" onClick={() => activate.mutate({text, fingerprint: preview.fingerprint})}>
          {tr("Activar catálogo", "Activate catalog")} v{preview.version + 1}
        </button>
      </div>}
      {activate.isSuccess && <p role="status">{tr("Catálogo actualizado. Vuelve a proponer el dataset.", "Catalog updated. Propose the dataset again.")}</p>}
    </fieldset>
    <fieldset className="mt-3 min-w-0 space-y-2 border-t border-line pt-2" disabled={contribute.isPending || forget.isPending}>
      <h4 className="font-medium text-ink-primary">{tr("Aportes externos", "External contributions")}</h4>
      <p>{tr("Pega un resumen JSON revisado por el equipo. Solo se usa en tu cuenta. Vuelve a proponer para ver cambios.",
        "Paste a team-reviewed JSON summary. It is only used in your account. Propose again to see changes.")}</p>
      <textarea aria-label={tr("Resumen externo", "External summary")} className="input min-h-16 w-full font-mono text-xs" value={summary} maxLength={50000}
        onChange={e => { setSummary(e.target.value); contribute.reset(); }} />
      <button type="button" className="btn-secondary" disabled={!summary.trim()} onClick={() => contribute.mutate(summary)}>
        {tr("Incorporar resumen", "Import summary")}
      </button>
      {reports.data?.map(item => <div key={item.digest} className="flex items-start justify-between gap-2 break-words">
        <span>{item.objective} · {item.entity} · {item.horizon_days} d · {item.metric} · {item.features.length}</span>
        <button className="underline" type="button" onClick={() => forget.mutate(item.digest)}>{tr("Retirar", "Remove")}</button>
      </div>)}
    </fieldset>
    {error && <p role="alert" className="text-rose-600">{friendlyErrorMessage(error, tr("Revisa el formato.", "Check the format."))}</p>}
  </details>;
}

export function ImpalaTracking({ scope, valid }: {scope: ImpalaScope; valid: boolean}) {
  const tr = useTr();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [interval, setIntervalMinutes] = useState(60);
  const key = [...studyKey, "monitors"];
  const checks = useQuery({queryKey: key, queryFn: api.monitors, enabled: open, retry: false, refetchInterval: open ? 30000 : false});
  const sync = () => client.invalidateQueries({queryKey: key});
  const add = useMutation({mutationFn: api.subscribe, onSuccess: sync});
  const action = useMutation({mutationFn: api.monitor, onSuccess: sync});
  const error = checks.error || action.error || add.error;
  const labels = {pending: tr("Pendiente", "Pending"), running: tr("Consultando", "Checking"), ok: tr("Completo", "Complete"),
    error: tr("Error de lectura", "Read error"), partial: tr("Lectura parcial", "Partial read"),
    unavailable: tr("Conexión no disponible", "Connection unavailable"), paused: tr("En pausa", "Paused")};
  return <details onToggle={e => setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer font-medium text-ink-primary">{tr("Seguimiento de esquemas", "Schema monitoring")}</summary>
    <fieldset disabled={add.isPending || action.isPending} className="mt-2 min-w-0 space-y-2">
      <p>{tr("Revisa metadatos en este equipo mientras Dagflow esté abierto y la revisión habilitada. La primera lectura completa establece la referencia.",
        "Checks metadata on this device while Dagflow is running and this revision is enabled. The first complete check sets the baseline.")}</p>
      <label className="block"><span className="label">{tr("Intervalo en minutos", "Interval in minutes")}</span>
        <input className="input w-full" type="number" min={5} max={1440} value={interval || ""} onChange={e => setIntervalMinutes(Number(e.target.value))} />
      </label>
      <button type="button" className="btn-secondary" disabled={!valid || !Number.isInteger(interval) || interval < 5 || interval > 1440}
        onClick={() => add.mutate({scope, interval_minutes: interval})}>{tr("Activar seguimiento", "Start monitoring")}</button>
      {(add.isPending || action.isPending || checks.isLoading) && <p role="status">{tr("Consultando…", "Checking…")}</p>}
      {checks.data?.map(m => <div className="space-y-1 break-words border-t border-line pt-2" key={m.id}>
        <p className="font-medium text-ink-primary">#{m.scope.connection_id} · {m.scope.database} · {labels[m.status]} · {m.interval_minutes} min</p>
        <p>{m.scope.tables.join(", ")}</p>
        <p>{tr("Última revisión", "Last check")} · {formatBogotaDate(m.last_check)} · {tr("Siguiente", "Next")} · {formatBogotaDate(m.next_check)}</p>
        {m.status === "ok" && <p>{m.table_count} {tr("tablas", "tables")} · {m.column_count} {tr("columnas", "columns")}</p>}
        {m.change_count > 0 && <details>
          <summary className="cursor-pointer">{tr("Últimos cambios", "Latest changes")} · {m.change_count} · {formatBogotaDate(m.changed_at)}</summary>
          <div className="max-h-52 space-y-1 overflow-y-auto">{m.changes.map((c,i) =>
            <div key={i}><p className="font-medium">{c.table}.{c.column} · {c.before ?? "—"} → {c.after ?? "—"}</p><p>{c.opportunity}</p></div>)}</div>
        </details>}
        <div className="flex flex-wrap gap-3">
          {m.enabled && <button type="button" className="underline" disabled={m.status === "running" || m.status === "unavailable"}
            onClick={() => action.mutate({ id: m.id, action: "check" })}>{tr("Revisar ahora", "Check now")}</button>}
          <button type="button" className="underline" onClick={() => action.mutate({id: m.id, action: m.enabled ? "pause" : "resume"})}>
            {m.enabled ? tr("Pausar", "Pause") : tr("Reanudar", "Resume")}
          </button>
          <button type="button" className="underline" onClick={() => action.mutate({id: m.id, action: "delete"})}>{tr("Eliminar seguimiento", "Remove monitor")}</button>
        </div>
      </div>)}
      {error && <p role="alert" className="text-rose-600">{friendlyErrorMessage(error, tr("Revisa la conexión local.", "Check the local connection."))}</p>}
    </fieldset>
  </details>;
}
