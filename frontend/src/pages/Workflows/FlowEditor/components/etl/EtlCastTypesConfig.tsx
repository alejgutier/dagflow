import { useTr } from "../../../../../lib/i18n";
import type { EtlTransformContext } from "./EtlTransformContext";

interface EtlTransformSectionProps {
  ctx: EtlTransformContext;
}

export function EtlCastTypesConfig({ ctx }: EtlTransformSectionProps) {
  const {
    ArrowRight,
    DATA_TYPE_OPTIONS,
    Plus,
    RefreshCw,
    X,
    availableColumns,
    availableSchema,
    castDraftColumn,
    castDraftType,
    entriesToMapping,
    mappingEntries,
    renderColumnControl,
    setCastDraftColumn,
    setCastDraftType,
    setEtlCfg,
    state,
    suggestedCastMapping,
    suggestedCastType,
    tr,
    type,
  } = ctx;

  return (
    <>
{type === "etl_cast_types" && (() => {
              const castRows = mappingEntries(state.config.types).filter(
                (item: any) => item.left.trim() || item.right.trim(),
              );
              const usedColumns = new Set(castRows.map((item: any) => item.left).filter(Boolean));
              const draftColumns = availableColumns.filter(
                (column: any) => !usedColumns.has(column) || column === castDraftColumn,
              );
              const draftColumn = castDraftColumn.trim();
              const inferredDraftType = draftColumn ? suggestedCastType(draftColumn, availableSchema[draftColumn]) : "";
              const draftTargetType = castDraftType || inferredDraftType;
              const canAddCast = Boolean(draftColumn && draftTargetType);
              const addCastRule = () => {
                if (!canAddCast) return;
                const next = [
                  ...castRows.filter((row: any) => row.left !== draftColumn),
                  { left: draftColumn, right: draftTargetType },
                ];
                setEtlCfg("types", entriesToMapping(next));
                setCastDraftColumn("");
                setCastDraftType("");
              };
              const renderTypeSelect = (
                value: string,
                onChange: (value: string) => void,
                placeholder = tr("tipo destino", "target type"),
              ) => {
                const normalizedValue = DATA_TYPE_OPTIONS.includes(value) ? value : "";
                return (
                  <select className="input" value={normalizedValue} onChange={(event: any) => onChange(event.target.value)}>
                    <option value="">{placeholder}</option>
                    {DATA_TYPE_OPTIONS.map((dtype: any) => (
                      <option key={dtype} value={dtype}>{dtype}</option>
                    ))}
                  </select>
                );
              };

              return (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="label">{tr("Tipos de columna", "Column types")}</label>
                    <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-[10px] font-semibold text-ink-secondary">
                      {castRows.length} {tr("conversión(es)", "conversion(s)")}
                    </span>
                  </div>

                  <div className="rounded-lg border border-brand-300/45 bg-brand-50/70 p-3 dark:border-brand-400/25 dark:bg-brand-500/10">
                    <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                      <div className="min-w-0">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-brand-700 dark:text-brand-200">
                          {tr("Plan de conversión", "Conversion plan")}
                        </div>
                        <div className="mt-1 text-xs font-medium text-ink-secondary">
                          {tr(
                            "Define solo las columnas que deben cambiar de tipo. Las demás conservan su tipo actual.",
                            "Define only the columns that must change type. The rest keep their current type.",
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-wrap gap-2">
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={!availableColumns.length}
                          onClick={() => setEtlCfg("types", suggestedCastMapping(availableColumns, availableSchema))}
                        >
                          <RefreshCw className="h-4 w-4" />
                          {tr("Sugerir tipos", "Suggest types")}
                        </button>
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => setEtlCfg("types", {})}
                        >
                          {tr("Limpiar", "Clear")}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg border border-line bg-bg-hover/20 p-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                          {tr("Nueva conversión", "New conversion")}
                        </div>
                        <div className="mt-0.5 text-xs text-ink-secondary">
                          {tr("Elige una columna, revisa el tipo detectado y selecciona el tipo destino.", "Choose a column, review the detected type, and select the target type.")}
                        </div>
                      </div>
                    </div>
                    <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] md:items-end">
                      <div>
                        <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                          {tr("Columna", "Column")}
                        </div>
                        {renderColumnControl(
                          castDraftColumn,
                          (value: any) => {
                            setCastDraftColumn(value);
                            setCastDraftType(value ? suggestedCastType(value, availableSchema[value]) : "");
                          },
                          "",
                          draftColumns.length ? draftColumns : availableColumns,
                        )}
                        <div className="mt-1 truncate font-mono text-[10px] text-ink-muted">
                          {draftColumn
                            ? `${tr("detectado", "detected")}: ${availableSchema[draftColumn] ?? "Unknown"}`
                            : tr("sin columna seleccionada", "no column selected")}
                        </div>
                      </div>
                      <div className="hidden h-10 w-10 items-center justify-center rounded-lg border border-line bg-bg-panel text-brand-600 md:flex">
                        <ArrowRight className="h-4 w-4" />
                      </div>
                      <div>
                        <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                          {tr("Tipo destino", "Target type")}
                        </div>
                        {renderTypeSelect(draftTargetType, setCastDraftType)}
                      </div>
                      <button
                        type="button"
                        className="btn-primary h-10 justify-center"
                        disabled={!canAddCast}
                        onClick={addCastRule}
                      >
                        <Plus className="h-4 w-4" />
                        {tr("Agregar", "Add")}
                      </button>
                    </div>
                  </div>

                  {castRows.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-line bg-bg-hover/20 px-4 py-5 text-center">
                      <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-bg-panel text-ink-muted">
                        <RefreshCw className="h-4 w-4" />
                      </div>
                      <div className="mt-2 text-sm font-semibold text-ink-primary">
                        {tr("Sin conversiones todavía", "No conversions yet")}
                      </div>
                      <div className="mx-auto mt-1 max-w-sm text-xs leading-5 text-ink-secondary">
                        {tr(
                          "Agrega una conversión manual o usa las sugerencias para preparar un plan inicial.",
                          "Add a manual conversion or use suggestions to prepare an initial plan.",
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                        {tr("Conversiones activas", "Active conversions")}
                      </div>
                      {castRows.map((item: any, index: any) => {
                        const currentDtype = item.left ? availableSchema[item.left] ?? "Unknown" : "";
                        const targetDtype = item.right || (item.left ? suggestedCastType(item.left, currentDtype) : "");
                        return (
                          <div key={`${item.left}-${index}`} className="rounded-lg border border-line bg-bg-panel p-3 shadow-sm">
                            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2">
                                <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-bg-hover/60 font-mono text-[11px] font-bold text-ink-secondary">
                                  {index + 1}
                                </span>
                                <div className="min-w-0">
                                  <div className="text-xs font-semibold text-ink-primary">
                                    {tr("Conversión", "Conversion")} {index + 1}
                                  </div>
                                  <div className="truncate font-mono text-[10px] text-ink-muted">
                                    {item.left
                                      ? tr(`${item.left} · ${currentDtype || "Unknown"} → ${targetDtype || tr("sin destino", "no target")}`, `${item.left} · ${currentDtype || "Unknown"} → ${targetDtype || tr("sin destino", "no target")}`)
                                      : tr("Sin columna seleccionada", "No column selected")}
                                  </div>
                                </div>
                              </div>
                              <button
                                type="button"
                                className="btn-secondary h-8 px-2"
                                onClick={() => {
                                  const next = castRows.filter((_: any, rowIndex: any) => rowIndex !== index);
                                  setEtlCfg("types", entriesToMapping(next));
                                }}
                                title={tr("Eliminar conversión", "Delete conversion")}
                              >
                                <X className="h-4 w-4" />
                              </button>
                            </div>

                            <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:items-start">
                              <div>
                                <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                                  {tr("Columna", "Column")}
                                </div>
                                {renderColumnControl(
                                  item.left,
                                  (value: any) => {
                                    const next = castRows.map((row: any, rowIndex: any) =>
                                      rowIndex === index
                                        ? { ...row, left: value, right: value ? suggestedCastType(value, availableSchema[value]) : "" }
                                        : row,
                                    );
                                    setEtlCfg("types", entriesToMapping(next));
                                  },
                                  "",
                                )}
                                <div className="mt-1 truncate font-mono text-[10px] text-ink-muted">
                                  {tr("detectado", "detected")}: {currentDtype || "Unknown"}
                                </div>
                              </div>
                              <div className="hidden h-9 w-9 items-center justify-center rounded-lg border border-line bg-bg-hover/40 text-ink-muted md:flex">
                                <ArrowRight className="h-4 w-4" />
                              </div>
                              <div>
                                <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                                  {tr("Destino", "Output")}
                                </div>
                                {renderTypeSelect(targetDtype, (value: any) => {
                                  const next = castRows.map((row: any, rowIndex: any) =>
                                    rowIndex === index ? { ...row, right: value } : row,
                                  );
                                  setEtlCfg("types", entriesToMapping(next));
                                })}
                                <div className="mt-1 truncate font-mono text-[10px] text-ink-muted">
                                  {tr("destino", "target")}: {targetDtype || tr("sin seleccionar", "not selected")}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}
    </>
  );
}
