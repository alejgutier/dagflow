import type { EtlTransformContext } from "./EtlTransformContext";

interface EtlTransformSectionProps {
  ctx: EtlTransformContext;
}

export function EtlRenameColumnsConfig({ ctx }: EtlTransformSectionProps) {
  const {
    ArrowRight,
    GitBranch,
    Plus,
    X,
    availableColumns,
    availableSchema,
    entriesToMapping,
    mappingEntries,
    renameDraftColumn,
    renameDraftName,
    renderColumnControl,
    setEtlCfg,
    setRenameDraftColumn,
    setRenameDraftName,
    state,
    tr,
    type,
  } = ctx;

  return (
    <>
{type === "etl_rename_columns" && (() => {
              const renameRows = mappingEntries(state.config.columns).filter(
                (item: any) => item.left.trim() || item.right.trim(),
              );
              const usedColumns = new Set(renameRows.map((item: any) => item.left).filter(Boolean));
              const draftColumns = availableColumns.filter(
                (column: any) => !usedColumns.has(column) || column === renameDraftColumn,
              );
              const draftColumn = renameDraftColumn.trim();
              const draftName = renameDraftName.trim();
              const canAddRename = Boolean(draftColumn && draftName && draftColumn !== draftName);
              const addRenameRule = () => {
                if (!canAddRename) return;
                const next = [
                  ...renameRows.filter((row: any) => row.left !== draftColumn),
                  { left: draftColumn, right: draftName },
                ];
                setEtlCfg("columns", entriesToMapping(next));
                setRenameDraftColumn("");
                setRenameDraftName("");
              };

              return (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="label">{tr("Renombrar columnas", "Rename columns")}</label>
                    {renameRows.length > 0 && (
                      <button type="button" className="btn-secondary" onClick={() => setEtlCfg("columns", {})}>
                        {tr("Limpiar", "Clear")}
                      </button>
                    )}
                  </div>

                  <div className="rounded-lg border border-brand-300/45 bg-brand-50/70 p-3 dark:border-brand-400/25 dark:bg-brand-500/10">
                    <div className="mb-2 flex items-center justify-between gap-3">
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-wider text-brand-700 dark:text-brand-200">
                          {tr("Nueva regla", "New rule")}
                        </div>
                        <div className="mt-0.5 text-xs text-ink-secondary">
                          {tr("Elige una columna y define cómo se llamará al salir del nodo.", "Choose a column and define its output name.")}
                        </div>
                      </div>
                      <span className="hidden rounded-md border border-brand-300/50 bg-bg-panel px-2 py-1 text-[10px] font-semibold text-brand-700 dark:border-brand-300/30 dark:text-brand-200 sm:inline-flex">
                        {renameRows.length} {tr("activa(s)", "active")}
                      </span>
                    </div>
                    <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] md:items-end">
                      <div>
                        <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                          {tr("Columna actual", "Current column")}
                        </div>
                        {renderColumnControl(
                          renameDraftColumn,
                          setRenameDraftColumn,
                          tr("Elige una columna", "Choose a column"),
                          draftColumns.length ? draftColumns : availableColumns,
                        )}
                      </div>
                      <div className="hidden h-10 w-10 items-center justify-center rounded-lg border border-line bg-bg-panel text-brand-600 md:flex">
                        <ArrowRight className="h-4 w-4" />
                      </div>
                      <div>
                        <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                          {tr("Nuevo nombre", "New name")}
                        </div>
                        <input
                          className="input-mono"
                          value={renameDraftName}
                          onChange={(event: any) => setRenameDraftName(event.target.value)}
                          onKeyDown={(event: any) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              addRenameRule();
                            }
                          }}
                          placeholder={tr("ej. num_doc", "e.g. customer_id")}
                          aria-label={tr("Nuevo nombre de columna", "New column name")}
                        />
                      </div>
                      <button
                        type="button"
                        className="btn-primary h-10 justify-center"
                        disabled={!canAddRename}
                        onClick={addRenameRule}
                      >
                        <Plus className="h-4 w-4" />
                        {tr("Agregar", "Add")}
                      </button>
                    </div>
                    {draftColumn && draftName && draftColumn === draftName && (
                      <div className="mt-2 text-xs text-amber-700 dark:text-amber-200">
                        {tr("El nombre nuevo debe ser diferente al nombre actual.", "The new name must be different from the current name.")}
                      </div>
                    )}
                  </div>

                  {renameRows.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-line bg-bg-hover/20 px-4 py-5 text-center">
                      <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-bg-panel text-ink-muted">
                        <GitBranch className="h-4 w-4" />
                      </div>
                      <div className="mt-2 text-sm font-semibold text-ink-primary">
                        {tr("Sin renombres todavía", "No renames yet")}
                      </div>
                      <div className="mx-auto mt-1 max-w-sm text-xs leading-5 text-ink-secondary">
                        {tr(
                          "Agrega una regla arriba para transformar el nombre de una columna sin escribir mapas manuales.",
                          "Add a rule above to transform a column name without writing mappings manually.",
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                        {tr("Reglas activas", "Active rules")}
                      </div>
                      {renameRows.map((item: any, index: any) => (
                        <div key={`${item.left}-${index}`} className="rounded-lg border border-line bg-bg-panel p-3 shadow-sm">
                          <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] md:items-center">
                            <div>
                              <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                                {tr("Actual", "Current")}
                              </div>
                              {renderColumnControl(
                                item.left,
                                (value: any) => {
                                  const next = renameRows.map((row: any, rowIndex: any) =>
                                    rowIndex === index ? { ...row, left: value } : row,
                                  );
                                  setEtlCfg("columns", entriesToMapping(next));
                                },
                                "",
                              )}
                              {item.left && availableSchema[item.left] && (
                                <div className="mt-1 truncate font-mono text-[10px] text-ink-muted">
                                  {availableSchema[item.left]}
                                </div>
                              )}
                            </div>
                            <div className="hidden h-9 w-9 items-center justify-center rounded-lg border border-line bg-bg-hover/40 text-ink-muted md:flex">
                              <ArrowRight className="h-4 w-4" />
                            </div>
                            <div>
                              <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                                {tr("Destino", "Output")}
                              </div>
                              <input
                                className="input-mono"
                                value={item.right}
                                onChange={(event: any) => {
                                  const next = renameRows.map((row: any, rowIndex: any) =>
                                    rowIndex === index ? { ...row, right: event.target.value } : row,
                                  );
                                  setEtlCfg("columns", entriesToMapping(next));
                                }}
                                placeholder={tr("nuevo nombre", "new name")}
                              />
                            </div>
                            <button
                              type="button"
                              className="btn-secondary h-10 px-2"
                              onClick={() => {
                                const next = renameRows.filter((_: any, rowIndex: any) => rowIndex !== index);
                                setEtlCfg("columns", entriesToMapping(next));
                              }}
                              title={tr("Eliminar regla", "Delete rule")}
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}
    </>
  );
}
