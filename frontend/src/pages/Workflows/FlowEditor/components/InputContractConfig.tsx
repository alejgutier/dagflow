import { useId } from "react";
import { Plus, ShieldCheck, Trash2 } from "lucide-react";

type Column = { name: string; type: string };
const TYPES = ["any", "string", "integer", "number", "boolean", "date", "datetime", "binary"];
const LABELS: Record<string, [string, string]> = {
  any: ["Cualquier tipo", "Any type"], string: ["Texto", "Text"], integer: ["Entero", "Integer"],
  number: ["Número", "Number"], boolean: ["Booleano", "Boolean"], date: ["Fecha", "Date"],
  datetime: ["Fecha y hora", "Date and time"], binary: ["Binario", "Binary"],
};

export function InputContractConfig({ value, onChange, slots, columns, tr }: {
  value: unknown; onChange: (value: Record<string, Column[]>) => void;
  slots: { key: string; label: string }[]; columns: string[]; tr: (es: string, en: string) => string;
}) {
  const id = useId();
  const raw = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  // Imported JSON can contain incomplete declarations. Keep the editor usable
  // so the user can repair them; preflight remains authoritative for execution.
  const contract: Record<string, Column[]> = Object.fromEntries(Object.entries(raw).map(([slot, rows]) => [slot,
    Array.isArray(rows) ? rows.map((row) => row && typeof row === "object"
      ? { name: typeof row.name === "string" ? row.name : "", type: String(row.type || "any") }
      : { name: "", type: "any" }) : [],
  ]));
  const set = (slot: string, items: Column[]) => {
    const next = { ...contract };
    if (items.length) next[slot] = items; else delete next[slot];
    onChange(next);
  };
  const total = Object.values(contract).reduce((count, rows) => count + (Array.isArray(rows) ? rows.length : 0), 0);
  return <details className="rounded-xl border border-line bg-bg-panel p-3" open={total > 0 ? true : undefined}>
    <summary className="cursor-pointer text-xs font-semibold"><ShieldCheck className="mr-1 inline h-4 w-4 text-brand-400" />{tr("Contrato de entrada", "Input contract")} · {total ? tr(`${total} columna(s) requerida(s)`, `${total} required column(s)`) : tr("Opcional", "Optional")}</summary>
    <p className="my-2 text-xs text-ink-muted">{tr("Exige columnas y tipos antes de procesar. Se comprueba el dataset real en cada ejecución, sin cargar todas las filas. Admite entradas Parquet y Arrow; no modifica los datos.", "Require columns and types before processing. Each run checks the actual dataset without loading all rows. Supports Parquet and Arrow inputs; data is unchanged.")}</p>
    <datalist id={id}>{columns.map((name) => <option key={name} value={name} />)}</datalist>
    {slots.map((slot) => {
      const rows = Array.isArray(contract[slot.key]) ? contract[slot.key] : [];
      return <div key={slot.key} className="mt-3">
        <div className="mb-1 flex items-center justify-between gap-2"><strong className="text-xs">{slot.label}</strong><button type="button" className="btn-secondary" disabled={rows.length >= 300} onClick={() => set(slot.key, [...rows, { name: "", type: "any" }])}><Plus className="h-3 w-3" />{tr("Columna", "Column")}</button></div>
        {rows.map((row, index) => <div key={index} className="my-1 grid grid-cols-[minmax(0,1fr)_minmax(90px,0.7fr)_28px] items-center gap-2">
          <input className="input" list={id} aria-label={tr(`Columna requerida ${index + 1} · ${slot.label}`, `Required column ${index + 1} · ${slot.label}`)} value={String(row.name ?? "")} placeholder={tr("Nombre exacto", "Exact name")}
            onChange={(event) => set(slot.key, rows.map((item, position) => position === index ? { ...item, name: event.target.value } : item))} />
          <select className="input" aria-label={tr(`Tipo requerido ${index + 1} · ${slot.label}`, `Required type ${index + 1} · ${slot.label}`)} value={row.type || "any"} onChange={(event) => set(slot.key, rows.map((item, position) => position === index ? { ...item, type: event.target.value } : item))}>
            {TYPES.map((type) => <option key={type} value={type}>{tr(...LABELS[type])}</option>)}
          </select>
          <button type="button" className="text-rose-400" aria-label={tr(`Eliminar columna ${index + 1}`, `Remove column ${index + 1}`)} onClick={() => set(slot.key, rows.filter((_, position) => position !== index))}><Trash2 className="h-4 w-4" /></button>
        </div>)}
        {rows.some((row, index) => !row.name?.trim() || rows.some((other, position) => position !== index && other.name?.trim() === row.name?.trim())) && <p role="alert" className="text-xs text-rose-400">{tr("Completa los nombres y elimina columnas duplicadas antes de ejecutar.", "Complete names and remove duplicate columns before running.")}</p>}
      </div>;
    })}
    {!!total && <button type="button" className="btn-secondary mt-3" onClick={() => onChange({})}>{tr("Quitar contrato", "Remove contract")}</button>}
  </details>;
}
