import type { EtlTransformContext } from "./EtlTransformContext";

interface EtlTransformSectionProps {
  ctx: EtlTransformContext;
}

export function EtlSortRowsConfig({ ctx }: EtlTransformSectionProps) {
  const {
    ArrowDown,
    ArrowUp,
    X,
    applySortRows,
    moveListItem,
    renderColumnControl,
    setEtlCfgMany,
    sortRows,
    state,
    tr,
    type,
  } = ctx;

  return (
    <>
{type === "etl_sort_rows" && (
              <div className="space-y-2">
                <label className="label">{tr("Ordenamiento", "Sort order")}</label>
                {sortRows(state.config).map((item: any, index: any, rows: any) => (
                  <div key={index} className="grid grid-cols-1 gap-2 md:grid-cols-[1fr_138px_auto_auto]">
                    {renderColumnControl(
                      item.column,
                      (value: any) => {
                        const next = rows.map((row: any, rowIndex: any) => rowIndex === index ? { ...row, column: value } : row);
                        setEtlCfgMany(applySortRows(next));
                      },
                      "",
                    )}
                    <select
                      className="input"
                      value={item.descending ? "desc" : "asc"}
                      onChange={(event: any) => {
                        const next = rows.map((row: any, rowIndex: any) =>
                          rowIndex === index ? { ...row, descending: event.target.value === "desc" } : row,
                        );
                        setEtlCfgMany(applySortRows(next));
                      }}
                    >
                      <option value="asc">{tr("Ascendente", "Ascending")}</option>
                      <option value="desc">{tr("Descendente", "Descending")}</option>
                    </select>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        className="btn-secondary px-2"
                        disabled={index <= 0}
                        onClick={() => setEtlCfgMany(applySortRows(moveListItem(rows, index, -1)))}
                          title={tr("Subir en el orden", "Move up")}
                      >
                        <ArrowUp className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        className="btn-secondary px-2"
                        disabled={index >= rows.length - 1}
                        onClick={() => setEtlCfgMany(applySortRows(moveListItem(rows, index, 1)))}
                          title={tr("Bajar en el orden", "Move down")}
                      >
                        <ArrowDown className="h-4 w-4" />
                      </button>
                    </div>
                    <button
                      type="button"
                      className="btn-secondary px-2"
                      onClick={() => setEtlCfgMany(applySortRows(rows.filter((_: any, rowIndex: any) => rowIndex !== index)))}
                      title={tr("Quitar orden", "Remove sort")}
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setEtlCfgMany(applySortRows(sortRows(state.config).concat({ column: "", descending: false })))}
                >
                  {tr("Agregar orden", "Add sort")}
                </button>
              </div>
            )}
    </>
  );
}
