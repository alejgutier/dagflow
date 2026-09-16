import { T } from "../../../../lib/i18n";
import { BookOpen, CheckSquare, ChevronDown, Square } from "lucide-react";

import { ETL_NODE_DOCS } from "../etlNodeDocs";
import { etlNodeIdFromPath } from "../nodeConfig/etlConfig";
import type { NodeType } from "../../../../lib/types";
import type { EtlDatasetOption } from "../nodeConfig/types";

type Translate = (es: string, en: string) => string;

export function EtlInputSchemaSummary({
  availableColumns,
  availableSchema,
  selectedOption,
  tr,
}: {
  availableColumns: string[];
  availableSchema: Record<string, string>;
  selectedOption: EtlDatasetOption | null | undefined;
  tr: Translate;
}) {
  if (!selectedOption || availableColumns.length === 0) return null;
  return (
    <details className="group rounded-lg border border-line bg-bg-hover/20">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
            {tr("Columnas detectadas", "Detected columns")}
          </div>
          <div className="mt-0.5 text-xs text-ink-secondary">
            {selectedOption.label} · {availableColumns.length} {tr("columna(s)", "column(s)")}
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-md border border-line bg-bg-input px-2 py-1 text-[10px] font-semibold text-ink-muted">
          {tr("detectadas", "detected")}
          <ChevronDown className="h-3.5 w-3.5 transition group-open:rotate-180" />
        </span>
      </summary>
      <div className="flex max-h-28 flex-wrap gap-1.5 overflow-auto border-t border-line px-3 py-3">
        {availableColumns.map((column) => (
          <span
            key={column}
            className="inline-flex max-w-full items-center gap-1 rounded-md border border-line bg-bg-input px-2 py-1 font-mono text-[10px] text-ink-secondary"
            title={availableSchema[column]}
          >
            <span className="truncate">{column}</span>
            {availableSchema[column] && <span className="text-ink-muted">· {availableSchema[column]}</span>}
          </span>
        ))}
      </div>
    </details>
  );
}

export function EtlLineagePanel({
  config,
  etlInputOptions,
  selectedSingleInputOption,
  selectedUnionDatasetOptions,
  tr,
  type,
}: {
  config: Record<string, unknown>;
  etlInputOptions: EtlDatasetOption[];
  selectedSingleInputOption: EtlDatasetOption | null | undefined;
  selectedUnionDatasetOptions: EtlDatasetOption[];
  tr: Translate;
  type: string;
}) {
  const readTypes = ["etl_read_csv", "etl_read_excel", "etl_read_parquet"];
  if (readTypes.includes(type)) {
    return (
      <div className="rounded-lg border border-line bg-bg-hover/20 p-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
              {tr("Origen de datos", "Data origin")}
            </div>
            <div className="mt-0.5 text-xs text-ink-secondary">
              {tr("Nodo de entrada desde archivo local.", "Input node from a local file.")}
            </div>
          </div>
          <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-ink-muted">
            <T es="Archivo" en="File" />
          </span>
        </div>
        <div className="mt-2 truncate font-mono text-[11px] text-ink-muted">
          {String(config.path ?? "") || tr("Selecciona un archivo para iniciar el linaje.", "Select a file to start lineage.")}
        </div>
      </div>
    );
  }

  const optionFor = (pathKey: string, nodeKey: string) => {
    const nodeId = String(config[nodeKey] ?? etlNodeIdFromPath(config[pathKey]) ?? "");
    return etlInputOptions.find((option) => option.nodeId === nodeId) ?? null;
  };

  const items: Array<{ role: string; option: EtlDatasetOption | null }> = [];
  if (type === "etl_join" || type === "etl_dataset_comparison") {
    items.push(
      { role: "Left", option: optionFor("left_path", "left_node_key") },
      { role: "Right", option: optionFor("right_path", "right_node_key") },
    );
  } else if (type === "etl_union") {
    selectedUnionDatasetOptions.forEach((option, index) => items.push({ role: `Input ${index + 1}`, option }));
  } else if (selectedSingleInputOption) {
    items.push({ role: tr("Entrada", "Input"), option: selectedSingleInputOption });
  }

  return (
    <div className="rounded-lg border border-line bg-bg-hover/20 p-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
            {tr("Origen de datos", "Data origin")}
          </div>
          <div className="mt-0.5 text-xs text-ink-secondary">
            {items.length
              ? tr("Datasets que alimentan este nodo.", "Datasets feeding this node.")
              : tr("Conecta datasets para completar el linaje.", "Connect datasets to complete lineage.")}
          </div>
        </div>
        <span className="rounded-md border border-line bg-bg-input px-2 py-1 font-mono text-[10px] text-ink-muted">
          {items.length} in
        </span>
      </div>
      <div className="mt-3 space-y-2">
        {items.length ? (
          items.map(({ role, option }, index) => {
            const columns = option?.schema?.columns ?? [];
            return (
              <div key={`${role}-${option?.nodeId ?? index}`} className="rounded-md border border-line bg-bg-input px-2 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-bg-panel px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-ink-muted">
                    {role}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink-primary">
                    {option?.label ?? tr("Dataset sin seleccionar", "No dataset selected")}
                  </span>
                  <span className="font-mono text-[10px] text-ink-muted">
                    {columns.length ? `${columns.length} cols` : tr("sin columnas", "no columns")}
                  </span>
                </div>
                {columns.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {columns.slice(0, 8).map((column) => (
                      <span key={column} className="max-w-full truncate rounded border border-line bg-bg-panel px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
                        {column}
                      </span>
                    ))}
                    {columns.length > 8 && (
                      <span className="rounded border border-line bg-bg-panel px-1.5 py-0.5 text-[10px] text-ink-muted">
                        +{columns.length - 8}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })
        ) : (
          <div className="rounded-md border border-dashed border-line px-2 py-3 text-xs text-ink-muted">
            {tr("Arrastra conexiones desde nodos ETL anteriores.", "Drag connections from previous ETL nodes.")}
          </div>
        )}
      </div>
    </div>
  );
}

export function EtlColumnChecklist({
  columns,
  emptyMessage,
  onChange,
  schema,
  selected,
}: {
  columns: string[];
  emptyMessage: string;
  onChange: (next: string[]) => void;
  schema: Record<string, string>;
  selected: string[];
}) {
  if (!columns.length) {
    return (
      <div className="rounded-lg border border-dashed border-line bg-bg-hover/20 px-3 py-4 text-xs text-ink-muted">
        {emptyMessage}
      </div>
    );
  }
  return (
    <div className="max-h-56 space-y-1.5 overflow-auto rounded-lg border border-line bg-bg-hover/20 p-2">
      {columns.map((column) => {
        const active = selected.includes(column);
        const next = active ? selected.filter((item) => item !== column) : [...selected, column];
        return (
          <button
            key={column}
            type="button"
            className={
              "grid w-full grid-cols-[auto_1fr] items-center gap-2 rounded-md border px-2 py-1.5 text-left transition " +
              (active ? "border-brand-400/45 bg-brand-500/10" : "border-line bg-bg-input hover:bg-bg-hover")
            }
            onClick={() => onChange(next)}
          >
            {active ? <CheckSquare className="h-4 w-4 text-brand-500" /> : <Square className="h-4 w-4 text-ink-muted" />}
            <span className="min-w-0">
              <span className="block truncate font-mono text-xs font-semibold text-ink-primary">{column}</span>
              {schema[column] && <span className="block font-mono text-[10px] text-ink-muted">{schema[column]}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function EtlNodeGuidePanel({
  language,
  tr,
  type,
}: {
  language: "es" | "en";
  tr: Translate;
  type: string;
}) {
  const doc = ETL_NODE_DOCS[type as NodeType];
  if (!doc) return null;
  const pick = (value: { es: string; en: string }) => (language === "en" ? value.en : value.es);
  const sections: Array<[string, typeof doc.inputs]> = [
    [tr("Entradas", "Inputs"), doc.inputs],
    [tr("Salidas", "Outputs"), doc.outputs],
    [tr("Qué configurar", "What to configure"), doc.config],
  ];
  return (
    <details className="group rounded-lg border border-line bg-bg-hover/20">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2">
        <span className="inline-flex min-w-0 items-center gap-2">
          <BookOpen className="h-4 w-4 shrink-0 text-brand-500" />
          <span className="text-xs font-bold uppercase tracking-wider text-ink-secondary">
            {tr("Ayuda rápida", "Quick help")}
          </span>
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-ink-muted transition group-open:rotate-180" />
      </summary>
      <div className="space-y-3 border-t border-line px-3 py-3">
        <p className="text-xs leading-5 text-ink-secondary">{pick(doc.purpose)}</p>
        {sections.map(([label, items]) => (
          <div key={String(label)}>
            <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">{String(label)}</div>
            <ul className="mt-1 space-y-1">
              {items.map((item, index) => (
                <li key={index} className="text-xs leading-5 text-ink-secondary">
                  {pick(item)}
                </li>
              ))}
            </ul>
          </div>
        ))}
        <div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
            {tr("Ejemplo", "Example")}
          </div>
          <div className="mt-1 rounded-md border border-line bg-bg-input px-2 py-1.5 font-mono text-[11px] leading-5 text-ink-primary">
            {pick(doc.example)}
          </div>
        </div>
      </div>
    </details>
  );
}
