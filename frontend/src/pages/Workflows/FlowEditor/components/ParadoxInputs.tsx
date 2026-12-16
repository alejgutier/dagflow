import { NexoShortcut } from "./NexoHost";
import { Plus, RefreshCw, X } from "lucide-react";

import { useTr } from "../../../../lib/i18n";
import {
  addScenario, sourceKey, suggestScenarioFields, type Experiment, type Publication, type ScenarioConfig, type SourceRef, type Variant,
} from "../../../../lib/paradox";

export const card = "min-w-0 space-y-2 rounded-md border border-line bg-bg-panel p-2.5";
export const heading = "font-semibold text-ink-primary";
export const alert = "break-words text-rose-700 dark:text-rose-300";

type SourceChoice = { label:string; items:Publication[]; current:SourceRef; change:(source:SourceRef) => void };

export function Publications({label, items, current, change}: SourceChoice) {
  const tr = useTr();
  const key = sourceKey(current);
  return <label className="block min-w-0">
    <span className="label">{label}</span>
    <select className="input w-full" aria-label={label} value={key} onChange={event => {
      const found = items.find(item => sourceKey(item) === event.target.value);
      change(found ? {execution_id:found.execution_id,node_key:found.node_key} : {execution_id:0,node_key:""});
    }}>
      <option value="">{tr("Elige una publicación", "Choose a publication")}</option>
      {key && !items.some(item => sourceKey(item) === key) && <option value={key} disabled>
        {tr("No disponible", "Unavailable")} · {key}
      </option>}
      {items.map(source => <option value={sourceKey(source)} key={sourceKey(source)}>
        {source.workflow} · {source.node} · #{source.execution_id} · {tr(`${source.rows} filas`, `${source.rows} rows`)}
      </option>)}
    </select>
  </label>;
}

type NumberProps = { label:string; value:number | null; min:number; max:number; fraction?:boolean; optional?:boolean;
  change:(value:number) => void };

function Numeric({label, value, min, max, fraction, optional, change}: NumberProps) {
  const tr = useTr();
  return <label className="block min-w-0">
    <span className="label">{label}</span>
    <input type="number" className="input w-full" aria-label={label} step={fraction ? "any" : 1} min={min} max={max}
      value={value === null || !Number.isFinite(value) ? "" : value} onChange={e => change(e.target.valueAsNumber)}
      placeholder={optional ? tr("Sin límite", "No limit") : undefined} />
  </label>;
}

function ManualVariant({item, index, change, remove}: {
  item:Variant; index:number; change:(value:Variant) => void; remove:() => void;
}) {
  const tr = useTr();
  const update = (patch:Partial<Variant>) => change({...item,...patch});
  return <fieldset className="min-w-0 space-y-2 border-t border-line py-1">
    <legend className="pr-2 font-medium text-ink-primary">{tr(`Alternativa ${index}`,`Alternative ${index}`)}</legend>
    <div className="flex items-end gap-1.5">
      <label className="min-w-0 flex-1">
        <span className="label">{tr("Identificador","ID")}</span>
        <input maxLength={32} className="input w-full" value={item.id} onChange={e => update({id:e.target.value})} />
      </label>
      <button type="button" className="btn-secondary" aria-label={tr(`Quitar alternativa ${index}`,`Remove alternative ${index}`)}
        onClick={remove}><X size={15} /></button>
    </div>
    <div className="grid grid-cols-2 gap-2">
      <Numeric label={tr("Ventana (días)", "Window (days)")} value={item.days} min={0} max={3650} change={days => update({days})} />
      <Numeric label={tr("Retraso (días)", "Delay (days)")} value={item.lag} min={0} max={365} change={lag => update({lag})} />
    </div>
    <label className="block">
      <span className="label">{tr("Nulos del valor numérico", "Missing numeric values")}</span>
      <select className="input w-full" value={item.impute} onChange={e => update({impute:e.target.value as Variant["impute"]})}>
        <option value="keep">{tr("Conservar", "Keep")}</option>
        <option value="median">{tr("Usar mediana del corte", "Use cutoff median")}</option>
        <option value="zero">{tr("Sustituir por cero", "Fill with zero")}</option>
        <option value="drop">{tr("Excluir la fila", "Drop row")}</option>
      </select>
    </label>
  </fieldset>;
}

export function SimulationInputs({draft, items, change, refresh, fetching, guided=false}: {
  draft:Experiment; items:Publication[]; change:(value:Experiment) => void; refresh:() => void; fetching:boolean; guided?:boolean;
}) {
  const tr = useTr();
  const {source,config,instruction} = draft;
  const selected = items.find(item => sourceKey(item) === sourceKey(source));
  const update = (patch:Partial<ScenarioConfig>) => change({...draft,config:{...config,...patch}});
  const variants = config.scenarios;
  const columns = Object.entries(selected?.schema ?? {});
  const presets: { label: string; options: Variant[] }[] = [
    {label:tr("Ventanas de 30 y 60 días","30- and 60-day windows"), options:[
      {id:"ventana_30",days:30,impute:"keep",lag:0}, {id:"ventana_60",days:60,impute:"keep",lag:0},
    ]},
    {label:tr("Retraso de 2 días","2-day delay"),options:[{id:"retraso_2",days:0,impute:"keep",lag:2}]},
    {label:tr("Completar nulos con mediana","Fill missing values with the median"),options:[
      {id:"con_mediana",days:0,impute:"median",lag:0},
    ]},
  ];
  function field(key:"date"|"available"|"value"|"target", label:string, fallback:string) {
    return <label className="block min-w-0">
      <span className="label">{label}</span>
      <select className="input w-full" aria-label={label} disabled={!selected} value={config[key] ?? ""}
        onChange={e => {
          const value = e.target.value;
          if (key === "available") update({available:value && value !== config.date ? value : null});
          if (key === "date") update({date:value, available:value === config.available ? null : config.available});
          if (key === "value") update({value});
          if (key === "target") update({target:value || null, min_auc:value ? config.min_auc : null});
        }}>
        <option value="">{fallback}</option>
        {columns.map(([name,type]) => <option key={name} value={name}>{name} · {type}</option>)}
      </select>
    </label>;
  }
  return <>
    <section className={card}>
      <div className="flex items-center justify-between gap-2">
        <h4 className={heading}>{guided ? tr("Datos para comparar","Data to compare") :
          tr("1. Reconstruye el histórico", "1. Replay the history")}</h4>
        <button className="btn-secondary" type="button" disabled={fetching} onClick={refresh}>
          <RefreshCw size={13} className={fetching ? "animate-spin" : ""} />
          {tr("Actualizar fuentes", "Refresh sources")}
        </button>
      </div>
      {!guided && <p>{tr("Se usa una publicación fija. El flujo de origen no se ejecuta ni se modifica.",
        "Uses a fixed publication. The source workflow is neither run nor changed.")}</p>}
      {selected && <NexoShortcut sources={[source]} dates={[config.date || null]} />}
      <Publications items={items} current={source} label={tr("Publicación de entrada","Input publication")}
        change={next => {
          const item = items.find(item => sourceKey(item) === sourceKey(next));
          const schema = item?.cutoff_column
            ? Object.fromEntries(Object.entries(item.schema).filter(([name]) => name !== item.cutoff_column))
            : item?.schema;
          const fields = guided && schema ? suggestScenarioFields(schema) : {date:"",available:null,value:""};
          change({...draft,source:next,config:{...config,...fields,cutoff:item?.cutoff ?? config.cutoff,target:null,min_auc:null}});
        }} />
      {!items.length && !fetching && <p role="status">{tr(
        "Ejecuta un nodo que publique una tabla completa. Hasta 100.000 filas, 64 columnas, 3 millones de celdas y 64 MiB.",
        "Run a node that publishes a complete table. Up to 100,000 rows, 64 columns, 3 million cells and 64 MiB.")}</p>}
      <div className="grid grid-cols-2 gap-2">
        {field("date", tr("Fecha del evento","Event date"), tr("Elige fecha","Choose a date"))}
        {field("available", tr("Fecha disponible","Available on"), tr("Fecha del evento","Event date"))}
        {field("value", tr("Valor numérico","Numeric value"), tr("Elige columna","Choose a column"))}
        {(!guided || config.target) && field("target", tr("Etiqueta binaria","Binary target"), tr("Sin etiqueta","No target"))}
        <label className="block min-w-0">
          <span className="label">{tr("Fecha de corte","Cutoff date")}</span>
          <input className="input w-full min-w-0" type="date" min="1900-01-01" max="2200-12-31" value={config.cutoff} onChange={e => update({cutoff:e.target.value})} />
        </label>
        {(!guided || config.periods > 1) && <Numeric label={tr("Número de cortes","Number of cutoffs")}
          value={config.periods} min={1} max={6} change={periods => update({periods})} />}
      </div>
      {selected && guided && <p>{tr("Confirma la fecha y el valor. Si una fila llegó después del evento, indica cuándo estuvo disponible.",
        "Confirm the date and value. If a row arrived after the event, specify when it became available.")}</p>}
      {!guided && <p>{tr("De 1 a 6 cortes inclusivos en hora Bogotá, cada 30 días hacia atrás. Usa la fecha disponible si una fila llegó después del evento.",
        "1 to 6 inclusive cutoff dates in Bogotá time, 30 days apart going backwards. Use availability if records arrived after the event.")}</p>}
      {config.target && <p>{tr("El AUC evalúa el valor numérico como puntaje. Cada corte requiere ambas clases, 0 y 1.",
        "AUC evaluates the numeric value as a score. Each cutoff needs both classes, 0 and 1.")}</p>}
    </section>
    <section className={card}>
      <h4 className={heading}>{guided ? tr("¿Qué quieres probar?","What would you like to test?") :
        tr("2. Diseña las alternativas","2. Design alternatives")}</h4>
      {guided && <div className="flex flex-wrap gap-2">
        {presets.map(({label,options}) => {
          const chosen = !config.auto && !instruction.trim() && variants.length === options.length + 1 &&
            options.every(({id,days,lag,impute}, i) => {
              const variant = variants[i+1];
              return variant.id === id && variant.days === days && variant.lag === lag && variant.impute === impute && !variant.exclude;
            });
          return <button type="button" className={chosen ? "btn-primary" : "btn-secondary"} aria-pressed={chosen}
            key={label} onClick={() => change({...draft,instruction:"",config:{...config,auto:false,
              scenarios:[variants[0],...options]}})}>{label}</button>;
        })}
        {!config.auto && <button type="button" className="underline" onClick={() =>
          change({...draft,instruction:"",config:{...config,auto:true,scenarios:[variants[0]]}})}>
          {tr("Volver a sugerencias automáticas","Restore automatic suggestions")}
        </button>}
      </div>}
      {!guided && <><p className="rounded-md bg-bg-base p-2"><strong>{tr("Original", "Original")}</strong>
        {tr(" · Historial disponible hasta el corte, sin retraso adicional y conservando nulos.",
          " · All available records up to the cutoff with no added delay, keeping missing values.")}</p>
      <label className="flex items-center gap-1.5">
        <input type="checkbox" checked={config.auto} onChange={e => update({auto:e.target.checked})} />
        {tr("Generar alternativas","Generate alternatives")}
      </label></>}
      <label className="block">
        <span className="label">{tr("Instrucción opcional","Optional instruction")}</span>
        <textarea className="input w-full resize-y" rows={2} maxLength={500} value={instruction}
          placeholder={tr("Prueba ventanas de 30, 60 y 90 días con mediana y retraso de 2 días",
            "In Spanish, e.g. Prueba ventanas de 30 y 60 días con mediana")}
          onChange={e => change({...draft,instruction:e.target.value})} />
      </label>
      {!guided && <><p>{tr("Para excluir un grupo, añade «excluye segmento = 'prueba'» con una columna de texto distinta de las anteriores.",
        "To exclude a group, add “excluye segmento = 'prueba'” with a separate text column.")}</p>
      {variants.length > 1 && <p>{tr("Ventana 0 usa todo el historial. El retraso simula días extra hasta recibir cada registro.",
        "A zero window uses all history. Delay simulates extra days before each record becomes available.")}</p>}
      {variants.slice(1).map((variant,i) => <ManualVariant key={i} item={variant} index={i+1}
        change={next => update({scenarios:variants.map((v,n) => n === i+1 ? next : v)})}
        remove={() => update({scenarios:variants.filter((_,n) => n !== i+1)})} />)}
      {variants.length < 6 && <button type="button" className="btn-secondary" onClick={() => update({scenarios:addScenario(variants)})}>
        <Plus size={13} />{tr("Agregar escenario","Add scenario")}
      </button>}</>}
    </section>
    {!guided && <section className={card}>
      <h4 className={heading}>{tr("3. Define límites por corte","3. Set limits for each cutoff")}</h4>
      <div className="grid grid-cols-2 gap-2">
        <Numeric label={tr("Mínimo de filas","Minimum rows")} min={1} max={100000} value={config.min_rows}
          change={min_rows => update({min_rows})} />
        <Numeric label={tr("Máximo de nulos (%)","Max. missing (%)")} min={0} max={100} fraction value={config.max_null_pct}
          change={max_null_pct => update({max_null_pct})} />
        <Numeric label={tr("Tamaño máximo (bytes)","Max. size (bytes)")} min={1} max={2147483647} optional value={config.max_bytes}
          change={n => update({max_bytes:Number.isFinite(n) ? n : null})} />
        {config.target && <Numeric label={tr("AUC mínimo (0 a 1)","Min. AUC (0 to 1)")} min={0} max={1} fraction optional
          value={config.min_auc} change={n => update({min_auc:Number.isFinite(n) ? n : null})} />}
      </div>
    </section>}
  </>;
}
