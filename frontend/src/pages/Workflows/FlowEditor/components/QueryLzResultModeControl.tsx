import { Eye, Table2 } from "lucide-react";

type QueryLzResultMode = "preview" | "full";

interface QueryLzResultModeControlProps {
  compact?: boolean;
  resultMode: QueryLzResultMode;
  previewLimit: number;
  maxPreviewCells?: number;
  onModeChange: (mode: QueryLzResultMode) => void;
  onPreviewLimitChange: (limit: number) => void;
  tr: (es: string, en: string) => string;
}

export function QueryLzResultModeControl({
  compact = false,
  resultMode,
  previewLimit,
  maxPreviewCells = 5_000_000,
  onModeChange,
  onPreviewLimitChange,
  tr,
}: QueryLzResultModeControlProps) {
  const previewCellsLabel = new Intl.NumberFormat("es-CO", { notation: "compact", maximumFractionDigits: 1 }).format(
    maxPreviewCells,
  );

  return (
    <div className={compact ? "flex min-w-[22rem] flex-wrap items-center justify-end gap-2" : "rounded-lg border border-line bg-bg-panel p-3"}>
      <div className={compact ? "sr-only" : "mb-2 flex flex-wrap items-center justify-between gap-2"}>
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-muted">
            {tr("Carga del resultado", "Result loading")}
          </div>
          <p className="mt-0.5 text-xs text-ink-secondary">
            {resultMode === "preview"
              ? tr("Dagflow limita por filas y celdas para acelerar tablas anchas.", "Dagflow limits by rows and cells to speed up wide tables.")
              : tr("Dagflow cacheará el resultado completo usando streaming por lotes.", "Dagflow caches the full result using batched streaming.")}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border border-line bg-bg-input p-0.5">
          {(["preview", "full"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              className={
                "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold transition " +
                (resultMode === mode
                  ? "bg-brand-500 text-white shadow-sm"
                  : "text-ink-secondary hover:bg-bg-hover hover:text-ink-primary")
              }
              onClick={() => onModeChange(mode)}
            >
              {mode === "preview" ? <Eye className="h-3.5 w-3.5" /> : <Table2 className="h-3.5 w-3.5" />}
              {mode === "preview" ? tr("Vista previa", "Preview") : tr("Completo", "Full")}
            </button>
          ))}
        </div>
        {resultMode === "preview" && (
          <>
            <label className="flex items-center gap-2 rounded-lg border border-line bg-bg-input px-2.5 py-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wide text-ink-muted">
                {tr("Filas", "Rows")}
              </span>
              <input
                type="number"
                className="w-24 bg-transparent text-right font-mono text-xs font-semibold text-ink-primary outline-none"
                min={1}
                max={1000000}
                value={previewLimit}
                onChange={(event) => onPreviewLimitChange(Math.max(1, Math.min(1000000, Number(event.target.value) || 10000)))}
              />
            </label>
            <span
              className="inline-flex items-center rounded-lg border border-line bg-bg-input px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wide text-ink-muted"
              title={tr(
                "Si el resultado tiene muchas columnas, Dagflow reduce filas efectivas para no saturar memoria ni navegador.",
                "For very wide results, Dagflow reduces effective rows to protect memory and the browser.",
              )}
            >
              {tr("Celdas", "Cells")} {"<="} {previewCellsLabel}
            </span>
          </>
        )}
      </div>
    </div>
  );
}
