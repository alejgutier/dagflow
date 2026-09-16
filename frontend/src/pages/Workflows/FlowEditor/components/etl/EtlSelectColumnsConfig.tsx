import type { EtlTransformContext } from "./EtlTransformContext";

interface EtlTransformSectionProps {
  ctx: EtlTransformContext;
}

export function EtlSelectColumnsConfig({ ctx }: EtlTransformSectionProps) {
  const {
    ArrowDown,
    ArrowUp,
    CheckSquare,
    Square,
    availableColumns,
    availableSchema,
    csvList,
    moveListItem,
    parseCsvList,
    setEtlCfg,
    state,
    toggleListItem,
    tr,
    type,
  } = ctx;

  return (
    <>
{type === "etl_select_columns" && (
              <div className="space-y-3">
                <label className="label">{tr("Columnas a conservar", "Columns to keep")}</label>
                {availableColumns.length ? (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-xs font-semibold text-ink-secondary">
                        {parseCsvList(csvList(state.config.columns)).length} / {availableColumns.length}
                      </span>
                      <button type="button" className="btn-secondary" onClick={() => setEtlCfg("columns", availableColumns)}>
                        <CheckSquare className="h-4 w-4" />
                        {tr("Todas", "All")}
                      </button>
                      <button type="button" className="btn-secondary" onClick={() => setEtlCfg("columns", [])}>
                        <Square className="h-4 w-4" />
                        {tr("Ninguna", "None")}
                      </button>
                    </div>
                    <div className="max-h-72 space-y-1.5 overflow-auto rounded-lg border border-line bg-bg-hover/20 p-2">
                      {availableColumns.map((column: any) => {
                        const selectedColumns = parseCsvList(csvList(state.config.columns));
                        const selected = selectedColumns.includes(column);
                        const orderIndex = selectedColumns.indexOf(column);
                        return (
                          <div
                            key={column}
                            className={
                              "grid grid-cols-[auto_1fr_auto] items-center gap-2 rounded-md border px-2 py-1.5 " +
                              (selected ? "border-brand-400/45 bg-brand-500/10" : "border-line bg-bg-input")
                            }
                          >
                            <button
                              type="button"
                              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-secondary transition hover:bg-bg-hover hover:text-ink-primary"
                              onClick={() => setEtlCfg("columns", toggleListItem(selectedColumns, column))}
                              title={selected ? tr("Quitar columna", "Remove column") : tr("Agregar columna", "Add column")}
                            >
                              {selected ? <CheckSquare className="h-4 w-4 text-brand-500" /> : <Square className="h-4 w-4" />}
                            </button>
                            <div className="min-w-0">
                              <div className="truncate font-mono text-xs font-semibold text-ink-primary">{column}</div>
                              {availableSchema[column] && (
                                <div className="font-mono text-[10px] text-ink-muted">{availableSchema[column]}</div>
                              )}
                            </div>
                            <div className="flex items-center gap-1">
                              {selected && (
                                <span className="rounded-md border border-line bg-bg-panel px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                                  {orderIndex + 1}
                                </span>
                              )}
                              <button
                                type="button"
                                className="btn-secondary px-2"
                                disabled={!selected || orderIndex <= 0}
                                onClick={() => setEtlCfg("columns", moveListItem(selectedColumns, orderIndex, -1))}
                                title={tr("Subir", "Move up")}
                              >
                                <ArrowUp className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                className="btn-secondary px-2"
                                disabled={!selected || orderIndex < 0 || orderIndex >= selectedColumns.length - 1}
                                onClick={() => setEtlCfg("columns", moveListItem(selectedColumns, orderIndex, 1))}
                                title={tr("Bajar", "Move down")}
                              >
                                <ArrowDown className="h-4 w-4" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <input
                    className="input-mono mt-1"
                    value={csvList(state.config.columns)}
                    onChange={(event: any) => setEtlCfg("columns", parseCsvList(event.target.value))}
                    placeholder="id, amount, date"
                  />
                )}
              </div>
            )}
    </>
  );
}
