import { useState, type ClipboardEvent } from "react";
import { Copy, Plus, Undo2, X } from "lucide-react";

import { useTr } from "../../../../lib/i18n";
import {
  editSheet, maxColumns, maxRows, parseSheet, pasteSheet, resizeSheet, undoLesson,
  type Lesson, type Sheet,
} from "../../../../lib/mimicTeaching";

function TableEditor({ label, sheet, change }: {
  label: string; sheet: Sheet; change: (next: Sheet, field?: string) => void;
}) {
  const tr = useTr();
  const [invalidPaste, setInvalidPaste] = useState(false);
  const {columns, rows} = sheet;
  const result = parseSheet(sheet);
  const issue = "issue" in result && result.issue;
  function paste(event: ClipboardEvent<HTMLTableElement>) {
    const text = event.clipboardData.getData("text/plain");
    if (!/[\t\r\n]/.test(text)) return;
    event.preventDefault();
    const table = pasteSheet(text);
    setInvalidPaste(!table);
    if (table) change(table);
  }
  function edit(col: number, row: number, value: string) {
    setInvalidPaste(false);
    change(row === -1
      ? {...sheet, columns: columns.map((c,i) => i === col ? value : c)}
      : {...sheet, rows: rows.map((r,i) => row === i ? r.map((cell,j) => col === j ? value : cell) : r)},
      row + "/" + col);
  }
  const headerLabel = (col: number) => label + " · " + tr("encabezado", "header") + " " + (col + 1);
  const cellLabel = (row: number, col: number) => label + " · " + tr("fila", "row") + " " + (row + 1) +
    " · " + tr("columna", "column") + " " + (col + 1);
  const remove = "shrink-0 rounded p-1 text-ink-muted hover:bg-rose-500/10 hover:text-rose-600 disabled:opacity-30";
  const input = "w-full min-w-0 rounded-sm bg-transparent px-1.5 py-1 text-xs text-ink-primary outline-none focus:ring-2 focus:ring-inset focus:ring-brand-500";
  return <div className="min-w-0 space-y-1.5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h5 className="font-medium text-ink-primary">{label}</h5>
      <span className="font-mono text-ink-muted">{rows.length} × {columns.length}</span>
    </div>
    <div className="max-h-72 max-w-full overflow-auto rounded-md border border-line">
      <table aria-label={label} className="w-full border-separate border-spacing-0 text-left" onPaste={paste}>
        <thead className="sticky top-0 z-10 bg-bg-base">
          <tr><th className="w-6 border-b border-line px-1.5 text-center text-ink-muted">#</th>
            {columns.map((name, j) => (
              <th key={j} className="min-w-28 border-b border-l border-line">
                <div className="flex items-center">
                  <input aria-label={headerLabel(j)} className={input} maxLength={80} autoComplete="off" spellCheck={false}
                    placeholder={tr("Campo", "Field") + " " + (j + 1)} value={name} onChange={e => edit(j, -1, e.target.value)} />
                  <button type="button" className={remove} disabled={columns.length === 1}
                    aria-label={label + " · " + tr("Quitar columna", "Remove column") + " " + (j + 1)}
                    onClick={() => change(resizeSheet(sheet, "column", j))}><X size={12} /></button>
                </div>
              </th>))}
            <th className="w-6 border-b border-line" />
          </tr>
        </thead>
        <tbody>{rows.map((row, i) => <tr key={i} className="even:bg-bg-base/60">
          <th scope="row" className="px-1.5 text-center font-mono text-[10px] font-normal text-ink-muted">{i + 1}</th>
          {row.map((value, j) => <td key={j} className="min-w-28 border-l border-line">
            <input aria-label={cellLabel(i,j)} className={input + " font-mono"} type="text" maxLength={160}
              autoComplete="off" spellCheck={false} value={value} onChange={e => edit(j, i, e.target.value)} />
          </td>)}
          <td className="border-l border-line px-0.5 text-center">
            <button type="button" className={remove} disabled={rows.length === 1}
              aria-label={label + " · " + tr("Quitar fila", "Remove row") + " " + (i + 1)}
              onClick={() => change(resizeSheet(sheet, "row", i))}><X size={12} /></button>
          </td>
        </tr>)}</tbody>
      </table>
    </div>
    <div className="flex flex-wrap gap-3 text-brand-700 dark:text-brand-300">
      <button type="button" className="inline-flex items-center gap-1 disabled:opacity-40" disabled={rows.length >= maxRows}
        onClick={() => change(resizeSheet(sheet,"row"))}><Plus size={12} />{tr("Agregar fila", "Add row")}</button>
      <button type="button" className="inline-flex items-center gap-1 disabled:opacity-40" disabled={columns.length >= maxColumns}
        onClick={() => change(resizeSheet(sheet,"column"))}><Plus size={12} />{tr("Agregar columna", "Add column")}</button>
    </div>
    {invalidPaste && <p role="alert" className="text-rose-600 dark:text-rose-300">
      {tr("Pega una tabla rectangular con encabezados, hasta 6 columnas y 12 filas de datos, sin saltos de línea dentro de una celda.",
        "Paste a rectangular table with headers, up to 6 columns and 12 data rows, with no line breaks inside a cell.")}
    </p>}
    {issue && <p className="break-words text-amber-700 dark:text-amber-300">
      {issue === "headers" ? tr("Escribe encabezados únicos sin espacios al inicio o al final.", "Enter unique headers with no surrounding spaces.") :
        issue === "numeric" ? tr("Número fuera de rango. Usa un apóstrofo inicial para conservarlo como texto.", "Number out of range. Prefix with an apostrophe to keep it as text.") :
          issue === "mixed" ? tr("Usa un tipo por columna. Puedes dejar celdas vacías.", "Use one type per column. You can leave cells empty.") :
            tr("Revisa el tamaño de la tabla.", "Check the table size.")}
      {result.field && " · " + result.field}
    </p>}
  </div>;
}

export function TeachingGrid({ lesson, change, validation = false }: {
  lesson: Lesson; change: (next: Lesson) => void; validation?: boolean;
}) {
  const tr = useTr();
  const {current: {input, output}} = lesson;
  return <div className="min-w-0 space-y-3 rounded-lg border border-line bg-bg-panel p-2.5">
    <TableEditor label={validation ? tr("Entrada de validación", "Validation input") : tr("Entrada", "Input")} sheet={input}
      change={(sheet,field) => change(editSheet(lesson, "input", sheet, field))} />
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2">
      <button type="button" className="btn-secondary" onClick={() => change(editSheet(lesson, "output", input))}>
        <Copy size={13} />{validation ? tr("Copiar entrada de validación", "Copy validation input") : tr("Copiar entrada", "Copy input")}
      </button>
      <button type="button" className="inline-flex items-center gap-1 disabled:opacity-40" disabled={!lesson.history.length}
        onClick={() => change(undoLesson(lesson))}><Undo2 size={13} />
        {validation ? tr("Deshacer en validación", "Undo in validation") : tr("Deshacer", "Undo")}
      </button>
    </div>
    <TableEditor label={validation ? tr("Resultado de validación", "Validation result") : tr("Resultado", "Result")} sheet={output}
      change={(sheet,field) => change(editSheet(lesson, "output", sheet, field))} />
  </div>;
}
