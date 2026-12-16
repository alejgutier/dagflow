import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useMutation } from "@tanstack/react-query";

import { EtlApi } from "../../../../lib/api";
import { friendlyErrorMessage } from "../../../../lib/errors";
import { useTr } from "../../../../lib/i18n";
import type { DatasetCalculation, DatasetFilterOperator, DatasetTransformRecipe, DatasetTransformResult, EtlPreview } from "../../../../lib/types";
import { FILTER_OPERATOR_OPTIONS } from "../nodeConfig/etlConfig";
import type { PreviewSort } from "../previewTable";
import { PreviewDataTable } from "./PreviewDataTable";

const CALCULATIONS = [
  { value: "add", es: "Sumar", en: "Add" },
  { value: "subtract", es: "Restar", en: "Subtract" },
  { value: "multiply", es: "Multiplicar", en: "Multiply" },
  { value: "divide", es: "Dividir", en: "Divide" },
] as const;

type RecipeKind = DatasetTransformRecipe["kind"];
type Form = {
  kind: RecipeKind;
  column: string;
  columns: string[];
  name: string;
  filter: DatasetFilterOperator;
  calculation: DatasetCalculation;
  value: string;
};

const EMPTY_FORM: Form = { kind: "filter", column: "", columns: [], name: "", filter: "==", calculation: "multiply", value: "" };

function recipeFromForm(form: Form, available: string[]): DatasetTransformRecipe | null {
  if (form.kind === "select") {
    return form.columns.length && form.columns.length <= 100 && form.columns.every((column) => available.includes(column))
      ? { kind: form.kind, columns: form.columns } : null;
  }
  if (!available.includes(form.column)) return null;
  if (form.kind === "filter") return { kind: form.kind, column: form.column, operator: form.filter, value: form.value };
  const name = form.name.trim();
  if (!name || available.includes(name)) return null;
  if (form.kind === "rename") return { kind: form.kind, column: form.column, name };
  const value = Number(form.value.trim().replace(",", "."));
  return form.value.trim() && Number.isFinite(value) && (form.calculation !== "divide" || value !== 0)
    ? { kind: form.kind, column: form.column, name, operator: form.calculation, value } : null;
}

function portableForm(value: unknown): { form: Form; label: string } | null {
  if (!value || typeof value !== "object") return null;
  const document = value as Record<string, unknown>;
  if (document.version !== 1 || typeof document.name !== "string" || document.name.length > 255 || !document.recipe || typeof document.recipe !== "object") return null;
  const recipe = document.recipe as Record<string, unknown>;
  const base = { ...EMPTY_FORM };
  if (recipe.kind === "select" && Array.isArray(recipe.columns) && recipe.columns.length <= 100 && recipe.columns.every((item) => typeof item === "string")) {
    return { label: document.name, form: { ...base, kind: "select", columns: recipe.columns } };
  }
  if (typeof recipe.column !== "string") return null;
  const column = recipe.column;
  if (recipe.kind === "rename" && typeof recipe.name === "string") {
    return { label: document.name, form: { ...base, kind: "rename", column, name: recipe.name } };
  }
  const filter = FILTER_OPERATOR_OPTIONS.find(({ value: operator }) => operator === recipe.operator)?.value;
  if (recipe.kind === "filter" && filter && typeof recipe.value === "string") {
    return { label: document.name, form: { ...base, kind: "filter", column, filter, value: recipe.value } };
  }
  const calculation = CALCULATIONS.find(({ value: operator }) => operator === recipe.operator)?.value;
  if (recipe.kind === "calculate" && calculation && typeof recipe.name === "string" && Number.isFinite(recipe.value)) {
    return { label: document.name, form: { ...base, kind: "calculate", column, name: recipe.name, calculation, value: String(recipe.value) } };
  }
  return null;
}

export function DatasetTransformPanel({ preview, workflowId, refreshing, onSave }: {
  preview: EtlPreview;
  workflowId: number;
  refreshing: boolean;
  onSave: (nodeKey: string, label: string, step: DatasetTransformResult) => boolean;
}) {
  const tr = useTr();
  const source = preview.transform_source;
  const available = preview.available_columns ?? preview.columns;
  const [form, setForm] = useState<Form>(() => ({ ...EMPTY_FORM, column: available[0] ?? "" }));
  const [columnSearch, setColumnSearch] = useState("");
  const [label, setLabel] = useState("");
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const [sort, setSort] = useState<PreviewSort>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const recipe = recipeFromForm(form, available);
  const testInput = source && recipe ? { workflow_id: workflowId, node_key: preview.node_key, ...source, recipe } : null;
  const signature = testInput ? JSON.stringify(testInput) : null;
  const test = useMutation({
    mutationFn: async (input: NonNullable<typeof testInput>) => {
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      return { signature: JSON.stringify(input), result: await EtlApi.previewTransform(input, controller.signal) };
    },
  });
  const result = test.isSuccess && test.data.signature === signature ? test.data.result : null;
  const kindLabels: Record<RecipeKind, string> = {
    select: tr("Seleccionar columnas", "Select columns"), rename: tr("Renombrar columna", "Rename column"),
    filter: tr("Filtrar filas", "Filter rows"), calculate: tr("Calcular columna", "Calculate column"),
  };
  const stepName = label.trim() || kindLabels[form.kind];
  const noFilterValue = form.kind === "filter" && (form.filter === "is_null" || form.filter === "is_not_null");
  const shownColumns = available.filter((column) => column.toLowerCase().includes(columnSearch.trim().toLowerCase())).slice(0, 100);
  const missingColumns = form.kind === "select" ? form.columns.filter((column) => !available.includes(column)) : [];

  function update(next: Partial<Form>) {
    request.current?.abort();
    test.reset();
    setSort(null);
    setImportMessage(null);
    setForm((current) => ({ ...current, ...next }));
  }

  async function importRecipe(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    try {
      const parsed = file.size <= 128 * 1024 ? portableForm(JSON.parse(await file.text())) : null;
      if (!parsed) throw new Error("Invalid transformation file");
      update(parsed.form);
      setLabel(parsed.label);
      setImportMessage(tr("Paso importado. Revisa las columnas y pruébalo con este dataset.", "Step imported. Review the columns and test it on this dataset."));
    } catch {
      setImportMessage(tr("El archivo no contiene una transformación de Dagflow válida.", "The file does not contain a valid Dagflow transformation."));
    }
  }

  function downloadRecipe() {
    if (!recipe || !result) return;
    const blob = new Blob([JSON.stringify({ version: 1, name: stepName, recipe }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "dagflow-transformacion.json";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  return (
    <section className="shrink-0 space-y-3 rounded-lg border border-line bg-bg-base p-4" aria-label={tr("Transformación de muestra", "Sample transformation")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink-primary">{tr("Transformación de muestra", "Sample transformation")}</h3>
          <p className="text-xs text-ink-secondary">{tr("La prueba usa las primeras 200 filas del dataset. El paso guardado se aplica a toda la entrada del flujo.", "The test uses the first 200 rows of the dataset. The saved step applies to the full workflow input.")}</p>
        </div>
        <label className="btn-secondary cursor-pointer focus-within:ring-2 focus-within:ring-brand-500">
          {tr("Importar paso", "Import step")}
          <input type="file" className="sr-only" accept=".json,application/json" onChange={(event) => void importRecipe(event)} />
        </label>
      </div>

      <div className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <label className="text-xs font-medium text-ink-secondary">
          {tr("Operación", "Operation")}
          <select className="input mt-1 w-full" value={form.kind} onChange={(event) => update({ ...EMPTY_FORM, kind: event.target.value as RecipeKind, column: available[0] ?? "" })}>
            {Object.entries(kindLabels).map(([kind, name]) => <option key={kind} value={kind}>{name}</option>)}
          </select>
        </label>
        {form.kind !== "select" && (
          <label className="text-xs font-medium text-ink-secondary">
            {tr("Columna de origen", "Source column")}
            <select className="input mt-1 w-full" value={available.includes(form.column) ? form.column : ""} onChange={(event) => update({ column: event.target.value })}>
              <option value="" disabled>{tr("Elige una columna", "Choose a column")}</option>
              {available.map((column) => <option key={column} value={column}>{column}</option>)}
            </select>
          </label>
        )}
        {form.kind === "filter" && (
          <label className="text-xs font-medium text-ink-secondary">
            {tr("Condición", "Condition")}
            <select className="input mt-1 w-full" value={form.filter} onChange={(event) => update({ filter: event.target.value as DatasetFilterOperator })}>
              {FILTER_OPERATOR_OPTIONS.map(({ value, labelEs, labelEn }) => <option key={value} value={value}>{tr(labelEs, labelEn)}</option>)}
            </select>
          </label>
        )}
        {form.kind === "calculate" && (
          <label className="text-xs font-medium text-ink-secondary">
            {tr("Cálculo", "Calculation")}
            <select className="input mt-1 w-full" value={form.calculation} onChange={(event) => update({ calculation: event.target.value as DatasetCalculation })}>
              {CALCULATIONS.map(({ value, es, en }) => <option key={value} value={value}>{tr(es, en)}</option>)}
            </select>
          </label>
        )}
        {(form.kind === "filter" && !noFilterValue || form.kind === "calculate") && (
          <label className="text-xs font-medium text-ink-secondary">
            {form.kind === "calculate" ? tr("Valor numérico", "Numeric value") : tr("Valor del filtro", "Filter value")}
            <input className="input mt-1 w-full" maxLength={4096} inputMode={form.kind === "calculate" ? "decimal" : undefined}
              value={form.value} onChange={(event) => update({ value: event.target.value })} />
          </label>
        )}
        {(form.kind === "rename" || form.kind === "calculate") && (
          <label className="text-xs font-medium text-ink-secondary">
            {tr("Nombre de la columna nueva", "New column name")}
            <input className="input mt-1 w-full" maxLength={512} value={form.name} onChange={(event) => update({ name: event.target.value })} />
          </label>
        )}
      </div>

      {form.kind === "select" && (
        <div className="space-y-2">
          <input type="search" className="input" aria-label={tr("Buscar columnas", "Find columns")}
            placeholder={tr("Buscar columnas", "Find columns")} value={columnSearch} onChange={(event) => setColumnSearch(event.target.value)} />
          <p className="text-xs text-ink-secondary">{tr(`${form.columns.length} de 100 columnas seleccionadas`, `${form.columns.length} of 100 columns selected`)}</p>
          {missingColumns.length > 0 && (
            <p className="text-xs text-ink-secondary">
              {tr("Columnas ausentes en este dataset", "Columns missing from this dataset")} · {missingColumns.join(", ")}{" "}
              <button type="button" className="underline" onClick={() => update({ columns: form.columns.filter((column) => available.includes(column)) })}>
                {tr("Quitar columnas ausentes", "Remove missing columns")}
              </button>
            </p>
          )}
          <div className="flex max-h-32 flex-wrap gap-2 overflow-y-auto">
            {shownColumns.map((column) => {
              const selected = form.columns.includes(column);
              return <label key={column} className="flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs text-ink-primary">
                <input type="checkbox" checked={selected} disabled={!selected && form.columns.length >= 100}
                  onChange={() => update({ columns: selected ? form.columns.filter((item) => item !== column) : [...form.columns, column] })} />
                {column}
              </label>;
            })}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs font-medium text-ink-secondary">
          {tr("Nombre del paso", "Step name")}
          <input className="input mt-1 block w-full" maxLength={255} placeholder={kindLabels[form.kind]} value={label} onChange={(event) => setLabel(event.target.value)} />
        </label>
        <button type="button" className="btn-secondary" disabled={refreshing || test.isPending || !testInput} onClick={() => testInput && test.mutate(testInput)}>
          {test.isPending ? tr("Probando…", "Testing…") : tr("Probar en la muestra", "Test on sample")}
        </button>
        {result && <>
          <button type="button" className="btn-primary" disabled={refreshing} onClick={() => onSave(preview.node_key, stepName, result)}>
            {tr("Guardar paso en el flujo", "Save step to workflow")}
          </button>
          <button type="button" className="btn-secondary" onClick={downloadRecipe}>{tr("Descargar paso", "Download step")}</button>
        </>}
      </div>
      {importMessage && <p role="status" className="text-xs text-ink-secondary">{importMessage}</p>}
      {test.isError && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{friendlyErrorMessage(test.error, tr("No se pudo probar el paso.", "Could not test the step."))}</p>}
      {result && <PreviewDataTable
        title={tr("Resultado de la transformación", "Transformation result")}
        subtitle={tr(`${result.input_rows} filas de entrada · ${result.output_rows} filas de salida · ${result.columns.length} de ${result.output_columns} columnas visibles`,
          `${result.input_rows} input rows · ${result.output_rows} output rows · ${result.columns.length} of ${result.output_columns} columns shown`)}
        columns={result.columns} schema={result.schema} rows={result.rows} sort={sort} onSort={setSort} maxHeightClass="max-h-56" />}
    </section>
  );
}
