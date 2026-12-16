import { ArrowUp, Plus, RefreshCw, X } from "lucide-react";
import { useTr } from "../../../../lib/i18n";
import { emptyRef, ref, sourceKey, type Source, type Tables } from "../../../../lib/nexo";

export const card = "min-w-0 space-y-2 rounded-lg border border-line bg-bg-panel p-2.5";
export const heading = "font-semibold text-ink-primary";
export const alert = "break-words text-rose-700 dark:text-rose-300";
export const accent = "font-medium text-sky-700 dark:text-sky-300";

export function SourceFields({tables, items, change, refresh, fetching, identity=false}: {
  tables: Tables; items: Source[]; change: (next: Tables) => void; refresh: () => void; fetching: boolean; identity?: boolean;
}) {
  const tr = useTr();
  const {sources, dates, keys} = tables;
  const rows = sources.map((value,i) => ({source:value, date:dates[i], fields:keys[i]}));
  const update = (next: typeof rows) => change({
    sources:next.map(row => row.source), dates:next.map(row => row.date), keys:next.map(row => row.fields),
  });
  const patch = (index: number, changes: Partial<typeof rows[number]>) =>
    update(rows.map((row,i) => i === index ? {...row,...changes} : row));

  return <section className={card}>
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h4 className={heading}>{tr("Fuentes del análisis","Analysis sources")}</h4>
      <button className="btn-secondary" type="button" onClick={refresh} disabled={fetching}>
        <RefreshCw size={13} className={fetching ? "animate-spin" : ""}/>
        {tr("Actualizar fuentes","Refresh sources")}
      </button>
    </header>
    <p>{identity ? tr("La base conserva todas sus filas. Para comparar a una fecha de corte, elige las dos fechas.",
      "All base rows are retained. To compare as of a cutoff, choose both dates.") :
      tr("La base determina qué filas conservar. Puedes proponer hasta tres columnas por llave o dejar que Nexo las busque.",
      "The base sets which rows to keep. Suggest up to three columns per key or let Nexo find them.")}</p>
    {!fetching && items.length < 2 && <p role="status" className={accent}>{tr(
      "Publica al menos dos tablas completas en Dagflow y actualiza las fuentes. También puedes probar la demostración.",
      "Publish at least two complete tables in Dagflow and refresh sources. You can also try the demo.")}</p>}
    {rows.map(({source, date, fields},i) => {
      const key = sourceKey(source);
      const selected = items.find(item => sourceKey(item) === key);
      const n = i+1;
      const label = tr(`Fuente ${n}`,`Source ${n}`);
      const columns = Object.keys(selected?.schema ?? {});
      return <div key={i} className="space-y-1.5 border-t border-line pt-2">
        <div className="flex items-center gap-1.5">
          <span className="rounded bg-sky-500/10 px-1.5 font-mono text-sky-700 dark:text-sky-300">t{n}</span>
          <span className={heading}>{label}{!i && tr(" · Base"," · Base")}</span>
          <div className="ml-auto flex gap-2">
            {i > 0 && <button type="button" className="flex items-center gap-1 hover:underline"
              aria-label={tr(`Usar fuente ${n} como base`,`Use source ${n} as base`)}
              onClick={() => update([rows[i],...rows.filter((_,j) => j !== i)])}>
              <ArrowUp size={13}/>{tr("Usar como base","Use as base")}
            </button>}
            {!identity && rows.length > 2 && <button type="button" className="rounded p-1 hover:bg-bg-hover"
              aria-label={tr(`Quitar fuente ${n}`,`Remove source ${n}`)}
              onClick={() => update(rows.filter((_,j) => j !== i))}><X size={14} /></button>}
          </div>
        </div>
        <select className="input w-full" aria-label={label} value={key} onChange={event => {
          const item = items.find(s => sourceKey(s) === event.target.value);
          patch(i, {source: item ? ref(item) : emptyRef(), date:null, fields:[]});
        }}>
          <option value="">{tr("Elige una publicación","Select a publication")}</option>
          {key && !selected && <option disabled value={key}>{tr("Publicación no disponible","Unavailable publication")}</option>}
          {items.map(item => <option key={sourceKey(item)} value={sourceKey(item)}>
            {item.workflow} · {item.node}{!!item.execution_id && ` · #${item.execution_id}`}
            {tr(` · ${item.rows} filas`,` · ${item.rows} rows`)}
          </option>)}
        </select>
        {selected && <div className="grid min-w-0 grid-cols-1 gap-2">
          <label className="flex min-w-0 items-center gap-2">
            <span className="shrink-0">{i === 0 ? tr("Corte por fila","Row cutoff") : tr("Disponible el","Available on")}</span>
            <select aria-label={tr(`Fecha ${n}`,`Date ${n}`)} className="input min-w-0 flex-1" value={date ?? ""}
              onChange={e => patch(i,{date:e.target.value || null,fields:fields.filter(field => field !== e.target.value)})}>
              <option value="">{!i ? tr("Sin corte temporal","No time cutoff") : tr("Fuente estática","Static source")}</option>
              {columns.map(column => <option key={column} value={column}>{column} · {selected.schema[column]}</option>)}
            </select>
          </label>
          {!identity && <details>
            <summary className="cursor-pointer break-words">
              {tr(`Llaves de la fuente ${n}`,`Source ${n} keys`)} · <span className={accent}>{fields.length ? fields.join(" + ") : tr("Automáticas","Automatic")}</span>
            </summary>
            <div className="mt-1 max-h-40 space-y-0.5 overflow-y-auto overscroll-contain">
              {columns.map(column => <label key={column} className="flex items-center gap-1.5 break-all py-0.5">
                <input type="checkbox" aria-label={tr(`Llave ${n} · ${column}`,`Key ${n} · ${column}`)}
                  disabled={date === column || (fields.length >= 3 && !fields.includes(column))}
                  checked={fields.includes(column)}
                  onChange={e => patch(i,{fields:e.target.checked ? [...fields,column] : fields.filter(k => k !== column)})}/>
                {column} <span className="text-ink-muted">{selected.schema[column]}</span>
              </label>)}
            </div>
          </details>}
        </div>}
      </div>;
    })}
    {dates.some(Boolean) && <p>{tr(
      "Cada fecha de la base se evalúa en hora Bogotá. Revisa qué fuentes cambian con el tiempo y cuáles son estáticas.",
      "Each base date is evaluated in Bogotá time. Check which sources change over time and which are static.")}</p>}
    {!identity && rows.length < 10 && <button type="button" className="btn-secondary"
      onClick={() => update([...rows,{source:emptyRef(),date:null,fields:[]}])}>
      <Plus size={14} />{tr("Agregar fuente","Add source")}
    </button>}
  </section>;
}
