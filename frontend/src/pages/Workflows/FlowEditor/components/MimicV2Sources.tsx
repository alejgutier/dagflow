import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { RefreshCw, Trash2, Upload } from "lucide-react";

import { friendlyErrorMessage } from "../../../../lib/errors";
import { useTr } from "../../../../lib/i18n";
import { refOf, type MimicRef, type MimicSource } from "../../../../lib/mimic";
import { keyOf, mimicV2, validBatch } from "../../../../lib/mimicV2";

export const assignedUploadKey = ["mimic-v2-assigned-upload"];

export function sourceName(s: MimicSource) {
  return s.execution_id > 0 ? `${s.workflow} · ${s.node} · #${s.execution_id}` : s.node;
}

export function Picker({ label, sources, value, change, refresh }: {
  label: string; sources: MimicSource[]; value: MimicRef; change: (ref: MimicRef) => void;
  refresh?: () => Promise<unknown>;
}) {
  const tr = useTr();
  const assign = useRef(change);
  assign.current = change;
  const upload = useMutation({gcTime:0, mutationKey:assignedUploadKey, mutationFn:async (file: File) => {
    if (!validBatch([file])) throw new Error(tr("Elige un CSV o Excel de hasta 16 MiB.", "Choose a CSV or Excel file of up to 16 MiB."));
    const [uploaded] = await mimicV2.upload([file]);
    if (!uploaded) throw new Error(tr("El archivo no se pudo importar.", "Could not import the file."));
    await refresh?.();
    return refOf(uploaded);
  }});
  const key = keyOf(value);
  const selected = sources.find(s => keyOf(s) === key);
  return <div className="min-w-0">
    <label className="block">
      <span className="label">{label}</span>
      <select aria-label={label} className="input w-full" value={key} disabled={upload.isPending}
        onChange={e => change(refOf(sources.find(s => keyOf(s) === e.target.value)))}>
        <option value="">{tr("Elige archivo o publicación", "Choose a file or publication")}</option>
        {key && !selected && <option disabled value={key}>{tr("Fuente no disponible", "Source unavailable")}</option>}
        {sources.map(s => <option key={keyOf(s)} value={keyOf(s)}>{sourceName(s)}</option>)}
      </select>
    </label>
    {refresh && <label className="mt-1 flex items-center gap-2">
      <Upload size={13} aria-hidden />
      <input type="file" accept=".csv,.xlsx" className="min-w-0 text-xs"
        aria-label={tr(`Cargar archivo · ${label}`,`Upload file · ${label}`)} disabled={upload.isPending}
        onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) upload.mutate(file, {onSuccess: ref => assign.current(ref)});
        }} />
    </label>}
    {upload.isPending && <p role="status">{tr("Cargando archivo…","Uploading file…")}</p>}
    {upload.error && <p role="alert">{friendlyErrorMessage(upload.error, tr("Revisa el archivo.","Check the file."))}</p>}
    {selected && <details className="mt-1 text-ink-muted">
      <summary className="cursor-pointer">{tr(`${selected.rows} filas · ${Object.keys(selected.schema).length} columnas`,
        `${selected.rows} rows · ${Object.keys(selected.schema).length} columns`)}</summary>
      <p className="break-words">{Object.entries(selected.schema).map(([k, v]) => k + " (" + v + ")").join(", ")}</p>
    </details>}
  </div>;
}

export function Inputs({ title, sources, inputs, change, output, refresh }: {
  title: string; sources: MimicSource[]; inputs: MimicRef[]; change: (refs: MimicRef[]) => void;
  output?: { value: MimicRef; change: (ref: MimicRef) => void };
  refresh?: () => Promise<unknown>;
}) {
  const tr = useTr();
  return <div className="grid gap-2 sm:grid-cols-2">
    {inputs.map((input, i) => <Picker key={i} sources={sources} value={input} refresh={refresh}
      label={tr(`${title} · Entrada ${i + 1}`, `${title} · Input ${i + 1}`)}
      change={ref => change(inputs.map((v, j) => i === j ? ref : v))} />)}
    {output && <Picker label={tr(`${title} · Resultado`, `${title} · Result`)} sources={sources} refresh={refresh} {...output} />}
  </div>;
}

export function Files({ sources, refresh, deleted, loading }: {
  sources: MimicSource[]; refresh: () => Promise<unknown>; deleted: () => void; loading: boolean;
}) {
  const tr = useTr();
  const [invalid, setInvalid] = useState(false);
  const [confirm, setConfirm] = useState("");
  const upload = useMutation({gcTime: 0, mutationFn: mimicV2.upload, onSuccess: refresh});
  const remove = useMutation({gcTime: 0, mutationFn: mimicV2.remove,
    onSuccess: async () => { setConfirm(""); deleted(); await refresh(); }});
  const error = upload.error || remove.error;
  const files = sources.filter(s => !s.execution_id);
  return <fieldset disabled={loading || upload.isPending || remove.isPending} className="min-w-0 space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-1">
      <h4 className="font-semibold text-ink-primary">{tr("Fuentes privadas", "Private sources")}</h4>
      <button type="button" className="inline-flex items-center gap-1 text-brand-700 dark:text-brand-300" onClick={() => void refresh()}>
        <RefreshCw className={loading ? "animate-spin" : ""} size={13} />{tr("Actualizar fuentes", "Refresh sources")}
      </button>
    </div>
    <label className="block space-y-1 rounded-md border border-dashed border-brand-500/60 bg-brand-500/5 p-2">
      <span className="flex items-center gap-1.5 font-medium text-ink-primary"><Upload size={14} />
        {tr("Archivos CSV o XLSX", "CSV or XLSX files")}</span>
      <input className="block w-full text-xs" type="file" multiple accept=".csv,.xlsx"
        aria-label={tr("Archivos CSV o XLSX", "CSV or XLSX files")}
        onChange={e => {
          const batch = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (!batch.length) return;
          remove.reset(); upload.reset(); setConfirm("");
          setInvalid(!validBatch(batch));
          if (validBatch(batch)) upload.mutate(batch);
        }} />
      <span className="block">{tr("Hasta 5 archivos de 16 MiB cada uno. CSV UTF-8 con coma, punto y coma o tabulador. Excel usa la primera hoja.",
        "Up to 5 files of 16 MiB each. UTF-8 CSV with commas, semicolons or tabs. Excel uses the first sheet.")}</span>
    </label>
    <p>{tr("También puedes usar publicaciones de Dagflow. Los archivos se guardan en tu cuenta hasta que los elimines, incluso si cancelas el borrador.",
      "You can also use Dagflow publications. Files stay in your account until deleted, even if you cancel your draft.")}</p>
    {invalid && <p role="alert">{tr("Revisa el formato, tamaño y número de archivos. No se admiten archivos vacíos.",
      "Check the file format, size and count. Empty files are not supported.")}</p>}
    {upload.isPending && <p role="status">{tr("Importando archivos…", "Importing files…")}</p>}
    {upload.isSuccess && <p role="status" className="break-words text-emerald-700 dark:text-emerald-300">
      {tr("Importación completa", "Import complete")} · {upload.data.map(item =>
        files.find(file => file.node_key === item.node_key)?.node ?? item.node).join(", ")}</p>}
    {error && <p role="alert">{friendlyErrorMessage(error, tr("Revisa los archivos.", "Check the files."))}</p>}
    {!!files.length && <details>
      <summary className="cursor-pointer font-medium text-ink-primary">{tr("Gestionar archivos", "Manage files")} ({files.length})</summary>
      <ul className="max-h-52 divide-y divide-line overflow-y-auto">{files.map(file => <li className="py-2" key={file.node_key}>
        <div className="flex items-center justify-between gap-2">
          <span className="break-all">{file.node} · {tr(`${file.rows} filas`, `${file.rows} rows`)}</span>
          <button type="button" className="shrink-0 text-rose-700 dark:text-rose-300"
            aria-label={tr(`Eliminar ${file.node}`, `Delete ${file.node}`)} onClick={() => {remove.reset(); setConfirm(file.node_key);}}>
            <Trash2 size={15} /></button>
        </div>
        {confirm === file.node_key && <div className="mt-2 space-y-1">
          <p>{tr("Eliminar el archivo es irreversible. Las recetas y flujos que lo necesiten dejarán de funcionar.",
            "This permanently deletes the file. Recipes and workflows that need it will stop working.")}</p>
          <button type="button" className="btn-secondary" onClick={() => {upload.reset(); remove.mutate(file.node_key);}}>
            {tr("Confirmar eliminación", "Confirm deletion")}</button>
          <button type="button" className="ml-2 underline" onClick={() => setConfirm("")}>{tr("Cancelar", "Cancel")}</button>
        </div>}
      </li>)}</ul>
    </details>}
  </fieldset>;
}
