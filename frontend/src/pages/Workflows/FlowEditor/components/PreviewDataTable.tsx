import { T, useTr } from "../../../../lib/i18n";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownAZ,
  ArrowUpAZ,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Search,
} from "lucide-react";

import type { EtlPreview } from "../../../../lib/types";
import {
  filterPreviewRows,
  previewCellValue,
  previewColumnFiltersSignature,
  sortPreviewRows,
  type PreviewColumnFilters,
  type PreviewSort,
} from "../previewTable";

export type PreviewRemoteControls = {
  globalFilter: string;
  columnFilters: PreviewColumnFilters;
  availableColumns?: string[];
  columnOffset?: number;
  columnLimit?: number;
  offset: number;
  limit: number;
  totalRows: number | null;
  filteredRows: number | null;
  hasMore?: boolean;
  loading?: boolean;
  profileEnabled?: boolean;
  profile?: EtlPreview["profile"];
  globalFilterPlaceholder?: string;
  onGlobalFilterChange: (value: string) => void;
  onColumnFilterChange: (column: string, value: string) => void;
  onColumnFiltersChange?: (filters: PreviewColumnFilters) => void;
  onColumnPage?: (offset: number) => void;
  onClearFilters: () => void;
  onPage: (offset: number) => void;
  onProfileToggle?: (enabled: boolean) => void;
};

const PREVIEW_ROW_HEIGHT = 33;
const PREVIEW_OVERSCAN_ROWS = 12;
const PREVIEW_REMOTE_FILTER_DEBOUNCE_MS = 420;

export function PreviewDataTable({
  title,
  subtitle,
  columns,
  schema,
  rows,
  sort,
  onSort,
  remote,
  containerClassName = "",
  maxHeightClass = "max-h-[560px]",
}: {
  title: string;
  subtitle?: string;
  columns: string[];
  schema?: Record<string, string>;
  rows: Record<string, unknown>[];
  sort: PreviewSort;
  onSort: (next: PreviewSort) => void;
  remote?: PreviewRemoteControls;
  containerClassName?: string;
  maxHeightClass?: string;
}) {
  const tr = useTr();
  const [localGlobalFilter, setLocalGlobalFilter] = useState("");
  const [localColumnFilters, setLocalColumnFilters] = useState<PreviewColumnFilters>({});
  const [remoteGlobalFilterDraft, setRemoteGlobalFilterDraft] = useState(remote?.globalFilter ?? "");
  const [remoteColumnFilterDrafts, setRemoteColumnFilterDrafts] = useState<PreviewColumnFilters>(
    remote?.columnFilters ?? {},
  );
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const remoteControlsRef = useRef<PreviewRemoteControls | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(560);
  remoteControlsRef.current = remote ?? null;
  const globalFilter = remote ? remoteGlobalFilterDraft : localGlobalFilter;
  const columnFilters = remote ? remoteColumnFilterDrafts : localColumnFilters;
  const remoteColumnFilterSignature = useMemo(
    () => previewColumnFiltersSignature(remote?.columnFilters ?? {}),
    [remote?.columnFilters],
  );
  const remoteColumnFilterDraftSignature = useMemo(
    () => previewColumnFiltersSignature(remoteColumnFilterDrafts),
    [remoteColumnFilterDrafts],
  );
  useEffect(() => {
    if (!remote) return;
    setRemoteGlobalFilterDraft(remote.globalFilter);
  }, [remote?.globalFilter]);
  useEffect(() => {
    if (!remote) return;
    setRemoteColumnFilterDrafts(remote.columnFilters);
  }, [remoteColumnFilterSignature]);
  useEffect(() => {
    if (!remote) return;
    if (remoteGlobalFilterDraft === remote.globalFilter) return;
    const handle = window.setTimeout(() => {
      remoteControlsRef.current?.onGlobalFilterChange(remoteGlobalFilterDraft);
    }, PREVIEW_REMOTE_FILTER_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [remoteGlobalFilterDraft, remote?.globalFilter]);
  useEffect(() => {
    if (!remote) return;
    if (remoteColumnFilterDraftSignature === remoteColumnFilterSignature) return;
    const handle = window.setTimeout(() => {
      const controls = remoteControlsRef.current;
      if (!controls) return;
      if (controls.onColumnFiltersChange) {
        controls.onColumnFiltersChange(remoteColumnFilterDrafts);
        return;
      }
      Object.entries(remoteColumnFilterDrafts).forEach(([column, value]) => {
        controls.onColumnFilterChange(column, value);
      });
    }, PREVIEW_REMOTE_FILTER_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [remoteColumnFilterDraftSignature, remoteColumnFilterSignature, remoteColumnFilterDrafts]);
  useEffect(() => {
    if (remote) return;
    setLocalColumnFilters((current) => {
      const available = new Set(columns);
      const next = Object.fromEntries(Object.entries(current).filter(([column]) => available.has(column)));
      return Object.keys(next).length === Object.keys(current).length ? current : next;
    });
  }, [columns, remote]);
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const updateHeight = () => setViewportHeight(element.clientHeight || 560);
    updateHeight();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateHeight);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const activeFilterCount = useMemo(
    () => (globalFilter.trim() ? 1 : 0) + Object.values(columnFilters).filter((value) => value.trim()).length,
    [columnFilters, globalFilter],
  );
  const localFilteredRows = useMemo(
    () => (remote ? rows : filterPreviewRows(rows, columns, globalFilter, columnFilters)),
    [columnFilters, columns, globalFilter, remote, rows],
  );
  const localSortedRows = useMemo(
    () => (remote ? rows : sortPreviewRows(localFilteredRows, sort)),
    [localFilteredRows, remote, rows, sort],
  );
  const sortedRows = remote ? rows : localSortedRows;
  const visibleRowCount = remote ? remote.filteredRows : sortedRows.length;
  const knownVisibleRowCount = typeof visibleRowCount === "number" ? visibleRowCount : null;
  const visibleRowCountLabel = knownVisibleRowCount !== null
    ? String(knownVisibleRowCount)
    : rows.length > 0
      ? `${(remote?.offset ?? 0) + rows.length}+`
      : "0";
  const totalRowCount = remote ? remote.totalRows : rows.length;
  const totalRowCountLabel = typeof totalRowCount === "number" ? String(totalRowCount) : "dataset";
  const pageLimit = Math.max(1, remote?.limit ?? (sortedRows.length || 1));
  const pageOffset = remote?.offset ?? 0;
  const canPageBack = Boolean(remote && pageOffset > 0);
  const pageEnd = pageOffset + rows.length;
  const displayPageEnd = knownVisibleRowCount !== null ? Math.min(pageEnd, knownVisibleRowCount) : pageEnd;
  const canPageForward = Boolean(
    remote &&
      (typeof remote.hasMore === "boolean"
        ? remote.hasMore
        : knownVisibleRowCount !== null
          ? pageEnd < knownVisibleRowCount
          : rows.length >= pageLimit),
  );
  const availableColumnCount = remote?.availableColumns?.length ?? columns.length;
  const columnOffset = Math.max(0, remote?.columnOffset ?? 0);
  const columnLimit = Math.max(1, (remote?.columnLimit ?? columns.length) || 1);
  const columnStart = columns.length > 0 ? Math.min(availableColumnCount, columnOffset + 1) : 0;
  const columnEnd = Math.min(availableColumnCount, columnOffset + columns.length);
  const canPageColumnsBack = Boolean(remote?.onColumnPage && columnOffset > 0);
  const canPageColumnsForward = Boolean(
    remote?.onColumnPage && columnOffset + columnLimit < availableColumnCount,
  );
  useEffect(() => {
    const element = scrollRef.current;
    if (element) element.scrollTop = 0;
    setScrollTop(0);
  }, [columnFilters, globalFilter, pageOffset, rows, sort?.column, sort?.direction]);
  const virtualWindow = useMemo(() => {
    const rowCount = sortedRows.length;
    if (rowCount === 0) {
      return { start: 0, end: 0, top: 0, bottom: 0, rows: [] as Record<string, unknown>[] };
    }
    const visibleRows = Math.max(12, Math.ceil(viewportHeight / PREVIEW_ROW_HEIGHT));
    const start = Math.max(0, Math.floor(scrollTop / PREVIEW_ROW_HEIGHT) - PREVIEW_OVERSCAN_ROWS);
    const end = Math.min(rowCount, start + visibleRows + PREVIEW_OVERSCAN_ROWS * 2);
    return {
      start,
      end,
      top: start * PREVIEW_ROW_HEIGHT,
      bottom: Math.max(0, (rowCount - end) * PREVIEW_ROW_HEIGHT),
      rows: sortedRows.slice(start, end),
    };
  }, [scrollTop, sortedRows, viewportHeight]);
  const clearFilters = useCallback(() => {
    if (remote) {
      setRemoteGlobalFilterDraft("");
      setRemoteColumnFilterDrafts({});
      remote.onClearFilters();
      return;
    }
    setLocalGlobalFilter("");
    setLocalColumnFilters({});
  }, [remote]);
  const updateGlobalFilter = useCallback(
    (value: string) => {
      if (remote) {
        setRemoteGlobalFilterDraft(value);
        return;
      }
      setLocalGlobalFilter(value);
    },
    [remote],
  );
  const updateColumnFilter = useCallback(
    (column: string, value: string) => {
      if (remote) {
        setRemoteColumnFilterDrafts((current) => ({
          ...current,
          [column]: value,
        }));
        return;
      }
      setLocalColumnFilters((current) => ({
        ...current,
        [column]: value,
      }));
    },
    [remote],
  );
  return (
    <div className={`flex min-h-0 min-w-0 flex-col rounded-lg border border-line bg-bg-panel ${containerClassName}`}>
      <div className="flex flex-col gap-3 border-b border-line px-3 py-2 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-ink-primary">{title}</div>
          {subtitle && <div className="mt-0.5 truncate font-mono text-[11px] text-ink-muted">{subtitle}</div>}
        </div>
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
          <label className="relative min-w-[220px] flex-1 lg:max-w-sm">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
            <input
              value={globalFilter}
              onChange={(event) => updateGlobalFilter(event.target.value)}
              className="input h-8 pl-8 text-xs"
              placeholder={
                remote?.globalFilterPlaceholder ??
                (remote ? tr("Buscar en el dataset...", "Search the dataset...") : tr("Buscar en toda la muestra...", "Search the entire sample..."))
              }
              aria-label={tr("Filtrar vista previa global", "Filter global preview")}
            />
          </label>
          {remote?.onProfileToggle && (
            <button
              type="button"
              className={remote.profileEnabled ? "btn-primary h-8 px-2 text-xs" : "btn-secondary h-8 px-2 text-xs"}
              onClick={() => remote.onProfileToggle?.(!remote.profileEnabled)}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              <T es={"Perfil rápido"} en={"Quick profile"} />
            </button>
          )}
          {activeFilterCount > 0 && (
            <button
              type="button"
              className="btn-secondary h-8 px-2 text-xs"
              onClick={clearFilters}
            >
              <T es="Limpiar filtros" en="Clear filters" />
            </button>
          )}
          {remote?.onColumnPage && availableColumnCount > columns.length && (
            <span className="inline-flex shrink-0 items-center overflow-hidden rounded-md border border-line bg-bg-input">
              <button
                type="button"
                className="inline-flex h-7 w-7 items-center justify-center text-ink-muted transition-colors hover:text-ink-primary disabled:cursor-not-allowed disabled:opacity-35"
                disabled={!canPageColumnsBack || remote.loading}
                aria-label={tr("Columnas anteriores", "Previous columns")}
                onClick={() => remote.onColumnPage?.(Math.max(0, columnOffset - columnLimit))}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="inline-flex h-7 items-center gap-1 border-x border-line px-2 text-[10px] font-semibold text-ink-secondary">
                <Columns3 className="h-3.5 w-3.5" />
                {columnStart}-{columnEnd} <T es={"de"} en={"of"} /> {availableColumnCount}
              </span>
              <button
                type="button"
                className="inline-flex h-7 w-7 items-center justify-center text-ink-muted transition-colors hover:text-ink-primary disabled:cursor-not-allowed disabled:opacity-35"
                disabled={!canPageColumnsForward || remote.loading}
                aria-label={tr("Columnas siguientes", "Next columns")}
                onClick={() => remote.onColumnPage?.(columnOffset + columnLimit)}
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </span>
          )}
          <span className="shrink-0 rounded-md border border-line bg-bg-input px-2 py-1 text-[10px] font-semibold text-ink-secondary">
            {visibleRowCountLabel} <T es={"de"} en={"of"} /> {totalRowCountLabel} <T es={"visibles"} en={"visible"} />
          </span>
        </div>
      </div>
      {remote?.profileEnabled && remote.profile?.columns?.length ? (
        <div className="grid grid-cols-1 gap-2 border-b border-line bg-bg-hover/20 px-3 py-2 md:grid-cols-3">
          {remote.profile.columns
            .slice()
            .sort((a, b) => b.null_pct - a.null_pct || b.unique_count - a.unique_count)
            .slice(0, 6)
            .map((column) => (
              <div key={column.column} className="rounded-md border border-line bg-bg-input px-2.5 py-2 text-xs">
                <div className="truncate font-semibold text-ink-primary">{column.column}</div>
                <div className="mt-1 flex flex-wrap gap-1.5 text-[10px] text-ink-muted">
                  <span>{column.dtype}</span>
                  <span>{column.null_pct}<T es={"% nulo"} en={"% null"} /></span>
                  <span>{column.unique_count} <T es={"únicos"} en={"unique"} /></span>
                </div>
              </div>
            ))}
        </div>
      ) : null}
      {columns.length === 0 ? (
        <div className="px-4 py-10 text-center text-sm text-ink-muted">
          <T es={"No hay columnas para mostrar."} en={"There are no columns to display."} />
        </div>
      ) : (
        <div
          ref={scrollRef}
          data-testid="preview-data-scroll"
          className={`${maxHeightClass} min-w-0 overflow-auto [scrollbar-gutter:stable]`}
          onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        >
          <table className="w-max min-w-full border-separate border-spacing-0 text-left text-xs">
            <thead className="sticky top-0 z-10 bg-bg-panel">
              <tr>
                <th className="sticky left-0 z-20 border-b border-r border-line bg-bg-panel px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                  #
                </th>
                {columns.map((column) => (
                  <th
                    key={column}
                    className="whitespace-nowrap border-b border-line px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted"
                    title={schema?.[column]}
                  >
                    <div className="flex min-w-[140px] items-center justify-between gap-2">
                      <span className="truncate">
                        {column}
                        {schema?.[column] && (
                          <span className="ml-2 font-normal normal-case text-ink-muted/70">
                            {schema[column]}
                          </span>
                        )}
                      </span>
                      <button
                        type="button"
                        className={
                          "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition-colors " +
                          (sort?.column === column
                            ? "border-brand-400 bg-brand-500/12 text-brand-500"
                            : "border-line bg-bg-input text-ink-muted hover:text-ink-primary")
                        }
                        title={`Ordenar ${column}`}
                        onClick={() =>
                          onSort(
                            sort?.column === column
                              ? { column, direction: sort.direction === "asc" ? "desc" : "asc" }
                              : { column, direction: "asc" },
                          )
                        }
                      >
                        {sort?.column === column && sort.direction === "desc" ? (
                          <ArrowDownAZ className="h-3.5 w-3.5" />
                        ) : (
                          <ArrowUpAZ className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </th>
                ))}
              </tr>
              <tr>
                <th className="sticky left-0 z-20 border-b border-r border-line/60 bg-bg-base/35 px-3 py-2 font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-muted/50">
                  <T es={"Filtros"} en={"Filters"} />
                </th>
                {columns.map((column) => (
                  <th
                    key={`${column}-filter`}
                    className="border-b border-line/60 bg-bg-base/35 px-3 py-2"
                  >
                    <input
                      value={columnFilters[column] ?? ""}
                      onChange={(event) => updateColumnFilter(column, event.target.value)}
                      className="h-7 min-w-[140px] rounded-md border border-line/70 bg-bg-input/45 px-2 font-mono text-[11px] text-ink-secondary/80 outline-none transition-colors placeholder:text-ink-muted/45 focus:border-brand-300/70 focus:bg-bg-input focus:text-ink-primary"
                      placeholder={`Filtrar ${column}`}
                      aria-label={tr(`Filtrar columna ${column}`, `Filter column ${column}`)}
                    />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sortedRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={columns.length + 1}
                    className="px-4 py-10 text-center text-sm text-ink-muted"
                  >
                    <T es={"No hay filas que cumplan los filtros actuales."} en={"There are no rows that match the current filters."} />
                  </td>
                </tr>
              ) : (
                <>
                  {virtualWindow.top > 0 && (
                    <tr aria-hidden="true">
                      <td
                        colSpan={columns.length + 1}
                        style={{ height: virtualWindow.top }}
                        className="border-0 p-0"
                      />
                    </tr>
                  )}
                  {virtualWindow.rows.map((row, offset) => {
                    const index = virtualWindow.start + offset;
                    return (
                      <tr key={index} className="odd:bg-bg-hover/20" style={{ height: PREVIEW_ROW_HEIGHT }}>
                        <td className="sticky left-0 border-r border-line bg-bg-panel px-3 py-2 font-mono text-[11px] text-ink-muted">
                          {pageOffset + index + 1}
                        </td>
                        {columns.map((column) => (
                          <td
                            key={`${index}-${column}`}
                            className="max-w-[420px] whitespace-nowrap border-b border-line/45 px-3 py-2 font-mono text-[11px] text-ink-primary"
                            title={previewCellValue(row[column])}
                          >
                            <span className="block truncate">{previewCellValue(row[column]) || "NULL"}</span>
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                  {virtualWindow.bottom > 0 && (
                    <tr aria-hidden="true">
                      <td
                        colSpan={columns.length + 1}
                        style={{ height: virtualWindow.bottom }}
                        className="border-0 p-0"
                      />
                    </tr>
                  )}
                </>
              )}
            </tbody>
          </table>
        </div>
      )}
      {remote && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2 text-xs text-ink-secondary">
          <div>
            <T es={"Página"} en={"Page"} /> {Math.floor(pageOffset / pageLimit) + 1} <T es={"· filas"} en={"· rows"} />{" "}
            {rows.length
              ? `${pageOffset + 1}-${displayPageEnd}`
              : "0"} <T es={"de"} en={"of"} /> {visibleRowCountLabel}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn-secondary h-8 px-2 text-xs"
              disabled={!canPageBack || remote.loading}
              onClick={() => remote.onPage(Math.max(0, pageOffset - pageLimit))}
            >
              <T es="Anterior" en="Previous" />
            </button>
            <button
              type="button"
              className="btn-secondary h-8 px-2 text-xs"
              disabled={!canPageForward || remote.loading}
              onClick={() => remote.onPage(pageOffset + pageLimit)}
            >
              <T es={"Siguiente"} en={"Next"} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
