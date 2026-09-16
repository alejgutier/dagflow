import { T } from "../../../../../lib/i18n";
import type { EtlTransformContext } from "./EtlTransformContext";

interface EtlTransformSectionProps {
  ctx: EtlTransformContext;
}

export function EtlDropDuplicatesConfig({ ctx }: EtlTransformSectionProps) {
  const {
    CheckCircle2,
    CheckSquare,
    KEEP_DUPLICATE_OPTIONS,
    KeyRound,
    ListTree,
    ShieldCheck,
    Square,
    availableColumns,
    availableSchema,
    csvList,
    parseCsvList,
    setEtlCfg,
    state,
    toggleListItem,
    tr,
    type,
  } = ctx;

  return (
    <>
{type === "etl_drop_duplicates" && (() => {
              const selectedSubset = parseCsvList(csvList(state.config.subset));
              const allDetectedColumnsSelected =
                availableColumns.length > 0 &&
                selectedSubset.length === availableColumns.length &&
                availableColumns.every((column: any) => selectedSubset.includes(column));
              const scopeAllColumns = selectedSubset.length === 0 || allDetectedColumnsSelected;
              const customSubset = scopeAllColumns ? [] : selectedSubset;
              const keepMode = String(state.config.keep ?? "first");
              const keepMeta = KEEP_DUPLICATE_OPTIONS.find((option: any) => option.value === keepMode) ?? KEEP_DUPLICATE_OPTIONS[0];
              const keepDetails: Record<string, { labelEs: string; labelEn: string; descriptionEs: string; descriptionEn: string; accent: string }> = {
                first: {
                  labelEs: "Primera",
                  labelEn: "First",
                  descriptionEs: "Conserva el primer registro encontrado por cada grupo duplicado.",
                  descriptionEn: "Keeps the first record found in each duplicate group.",
                  accent: "border-emerald-300 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200",
                },
                last: {
                  labelEs: "Última",
                  labelEn: "Last",
                  descriptionEs: "Conserva el último registro encontrado por cada grupo duplicado.",
                  descriptionEn: "Keeps the last record found in each duplicate group.",
                  accent: "border-sky-300 bg-sky-500/10 text-sky-700 dark:text-sky-200",
                },
                none: {
                  labelEs: "Ninguna",
                  labelEn: "None",
                  descriptionEs: "Elimina todos los registros que pertenezcan a un grupo duplicado.",
                  descriptionEn: "Removes every record that belongs to a duplicate group.",
                  accent: "border-rose-300 bg-rose-500/10 text-rose-700 dark:text-rose-200",
                },
              };
              const activeKeepDetail = keepDetails[keepMode] ?? keepDetails.first;
              const selectedKnownColumns = customSubset.filter((column: any) => availableColumns.includes(column));
              const selectedUnknownColumns = customSubset.filter((column: any) => !availableColumns.includes(column));
              const selectedColumnCount = scopeAllColumns ? availableColumns.length : customSubset.length;
              const duplicateScopeLabel = scopeAllColumns
                ? tr("Toda la fila", "Full row")
                : `${customSubset.length} ${tr("columna(s)", "column(s)")}`;
              const detectedColumnLabel = availableColumns.length === 1
                ? tr("detectada", "detected")
                : tr("detectadas", "detected");
              return (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
                    <div className="rounded-lg border border-line bg-bg-panel p-3">
                      <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                        <KeyRound className="h-3.5 w-3.5" />
                        {tr("Criterio", "Criterion")}
                      </div>
                      <div className="mt-2 text-sm font-bold text-ink-primary">{duplicateScopeLabel}</div>
                      <div className="mt-1 text-xs text-ink-muted">
                        {scopeAllColumns
                          ? tr("Compara el registro completo.", "Compares the full record.")
                          : tr("Compara solo columnas seleccionadas.", "Compares only selected columns.")}
                      </div>
                    </div>
                    <div className="rounded-lg border border-line bg-bg-panel p-3">
                      <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                        <ListTree className="h-3.5 w-3.5" />
                        {tr("Columnas", "Columns")}
                      </div>
                      <div className="mt-2 text-sm font-bold text-ink-primary">
                        {availableColumns.length
                          ? scopeAllColumns
                            ? `${availableColumns.length} ${detectedColumnLabel}`
                            : `${selectedColumnCount} / ${availableColumns.length}`
                          : tr("Entrada manual", "Manual input")}
                      </div>
                      <div className="mt-1 text-xs text-ink-muted">
                        {availableColumns.length
                          ? tr("Schema detectado desde la entrada.", "Schema detected from the input.")
                          : tr("Escribe columnas separadas por coma.", "Type comma-separated columns.")}
                      </div>
                    </div>
                    <div className="rounded-lg border border-line bg-bg-panel p-3">
                      <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        {tr("Resultado", "Result")}
                      </div>
                      <div className="mt-2 text-sm font-bold text-ink-primary">{tr(keepMeta.labelEs, keepMeta.labelEn)}</div>
                      <div className="mt-1 text-xs text-ink-muted">{tr(activeKeepDetail.descriptionEs, activeKeepDetail.descriptionEn)}</div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(280px,0.75fr)]">
                    <div className="rounded-lg border border-line bg-bg-panel p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="text-sm font-bold text-ink-primary">{tr("Llave de duplicado", "Duplicate key")}</div>
                          <div className="mt-1 text-xs text-ink-muted">
                            {tr("Define qué columnas forman un duplicado.", "Define which columns make a duplicate.")}
                          </div>
                        </div>
                        {availableColumns.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              className={
                                "rounded-md border px-3 py-1.5 text-xs font-bold transition " +
                                (scopeAllColumns
                                  ? "border-brand-400/50 bg-brand-500/10 text-brand-700 dark:text-brand-100"
                                  : "border-line bg-bg-input text-ink-secondary hover:bg-bg-hover")
                              }
                              onClick={() => setEtlCfg("subset", [])}
                            >
                              {tr("Toda la fila", "Full row")}
                            </button>
                            {!scopeAllColumns && (
                              <button
                                type="button"
                                className="rounded-md border border-line bg-bg-input px-3 py-1.5 text-xs font-bold text-ink-secondary transition hover:bg-bg-hover"
                                onClick={() => setEtlCfg("subset", [])}
                              >
                                {tr("Limpiar subset", "Clear subset")}
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {availableColumns.length ? (
                        <div className="mt-4 max-h-72 space-y-2 overflow-auto pr-1">
                          {availableColumns.map((column: any) => {
                            const selected = !scopeAllColumns && customSubset.includes(column);
                            return (
                              <button
                                key={column}
                                type="button"
                                className={
                                  "grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-lg border px-3 py-2 text-left transition " +
                                  (selected
                                    ? "border-brand-400/55 bg-brand-500/10 shadow-sm shadow-brand-900/5"
                                    : "border-line bg-bg-input hover:bg-bg-hover")
                                }
                                onClick={() => setEtlCfg("subset", scopeAllColumns ? [column] : toggleListItem(customSubset, column))}
                              >
                                {selected ? (
                                  <CheckSquare className="h-4 w-4 text-brand-500" />
                                ) : (
                                  <Square className="h-4 w-4 text-ink-muted" />
                                )}
                                <span className="min-w-0">
                                  <span className="block truncate font-mono text-xs font-semibold text-ink-primary">{column}</span>
                                </span>
                                <span className="max-w-[86px] truncate rounded-full border border-line bg-bg-panel px-2 py-0.5 font-mono text-[10px] font-semibold text-ink-muted">
                                  {availableSchema[column] ?? tr("tipo desconocido", "unknown type")}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="mt-4">
                          <label className="label">{tr("Columnas clave", "Key columns")}</label>
                          <input
                            className="input-mono mt-1"
                            value={csvList(state.config.subset)}
                            onChange={(e: any) => setEtlCfg("subset", parseCsvList(e.target.value))}
                            placeholder="id_cliente, fecha_corte"
                          />
                        </div>
                      )}

                      {!scopeAllColumns && selectedUnknownColumns.length > 0 && (
                        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-100">
                          <span className="font-bold">{tr("Columnas no detectadas", "Undetected columns")}:</span>{" "}
                          {selectedUnknownColumns.join(", ")}
                        </div>
                      )}
                    </div>

                    <div className="rounded-lg border border-line bg-bg-panel p-4">
                      <div className="text-sm font-bold text-ink-primary">{tr("Qué conservar", "What to keep")}</div>
                      <div className="mt-3 space-y-2">
                        {KEEP_DUPLICATE_OPTIONS.map((option: any) => {
                          const detail = keepDetails[option.value] ?? keepDetails.first;
                          const selected = keepMode === option.value;
                          return (
                            <button
                              key={option.value}
                              type="button"
                              className={
                                "w-full rounded-lg border px-3 py-3 text-left transition " +
                                (selected ? detail.accent : "border-line bg-bg-input hover:bg-bg-hover")
                              }
                              onClick={() => setEtlCfg("keep", option.value)}
                            >
                              <span className="flex items-start gap-2">
                                {selected ? (
                                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                                ) : (
                                  <span className="mt-0.5 h-4 w-4 shrink-0 rounded-full border border-line bg-bg-panel" />
                                )}
                                <span className="min-w-0">
                                  <span className="block text-sm font-bold">{tr(detail.labelEs, detail.labelEn)}</span>
                                  <span className="mt-0.5 block text-xs opacity-80">{tr(detail.descriptionEs, detail.descriptionEn)}</span>
                                </span>
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      <div className="mt-4 rounded-lg border border-line bg-bg-hover/25 p-3">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                          {tr("Resumen", "Summary")}
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
                          <span className="rounded-full border border-line bg-bg-input px-2 py-1">{duplicateScopeLabel}</span>
                          <span className="text-ink-muted"><T es={"→"} en={"→"} /></span>
                          <span className="rounded-full border border-line bg-bg-input px-2 py-1">{tr(activeKeepDetail.labelEs, activeKeepDetail.labelEn)}</span>
                          {!scopeAllColumns && selectedKnownColumns.length > 0 && (
                            <span className="rounded-full border border-brand-300/50 bg-brand-500/10 px-2 py-1 font-mono text-[11px] text-brand-700 dark:text-brand-100">
                              {selectedKnownColumns.slice(0, 3).join(", ")}
                              {selectedKnownColumns.length > 3 ? ` +${selectedKnownColumns.length - 3}` : ""}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}
    </>
  );
}
