export type PreviewSort = { column: string; direction: "asc" | "desc" } | null;
export type PreviewColumnFilters = Record<string, string>;

export function previewCellValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

export function previewColumnFiltersSignature(filters: PreviewColumnFilters): string {
  return Object.entries(filters)
    .map(([column, value]) => [column, String(value ?? "").trim()] as const)
    .filter(([, value]) => value.length > 0)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([column, value]) => `${column}\u001f${value}`)
    .join("\u001e");
}

export function sortPreviewRows(rows: Record<string, unknown>[], sort: PreviewSort) {
  if (!sort) return rows;
  const direction = sort.direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const left = a[sort.column];
    const right = b[sort.column];
    if (left == null && right == null) return 0;
    if (left == null) return 1;
    if (right == null) return -1;
    const leftNumber = typeof left === "number" ? left : Number(left);
    const rightNumber = typeof right === "number" ? right : Number(right);
    if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) {
      return (leftNumber - rightNumber) * direction;
    }
    return String(left).localeCompare(String(right), undefined, { numeric: true, sensitivity: "base" }) * direction;
  });
}

export function filterPreviewRows(
  rows: Record<string, unknown>[],
  columns: string[],
  globalFilter: string,
  columnFilters: PreviewColumnFilters,
) {
  const globalNeedle = globalFilter.trim().toLowerCase();
  const activeColumnFilters = Object.entries(columnFilters)
    .map(([column, value]) => [column, value.trim().toLowerCase()] as const)
    .filter(([, value]) => value.length > 0);
  if (!globalNeedle && activeColumnFilters.length === 0) return rows;
  return rows.filter((row) => {
    if (
      globalNeedle &&
      !columns.some((column) => previewCellValue(row[column]).toLowerCase().includes(globalNeedle))
    ) {
      return false;
    }
    return activeColumnFilters.every(([column, needle]) =>
      previewCellValue(row[column]).toLowerCase().includes(needle),
    );
  });
}
