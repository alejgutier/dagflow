import { T, useTr } from "../../../../lib/i18n";
import { Loader2, Table2 } from "lucide-react";
import { useEffect, useState } from "react";

import { Modal } from "../../../../components/Modal";
import type { DatasetTransformResult, EtlPreview } from "../../../../lib/types";
import type { PreviewColumnFilters, PreviewSort } from "../previewTable";
import { EtlReportPreview, hasSpecializedEtlReportPreview } from "./EtlReportPreview";
import { PreviewDataTable } from "./PreviewDataTable";
import { DatasetTransformPanel } from "./DatasetTransformPanel";

export interface EtlPreviewModalContext {
  transform?: { workflowId: number; onSave: (nodeKey: string, name: string, step: DatasetTransformResult) => boolean };
  reportNavigation?: { active: boolean; onReport: () => void; onTable: () => void };
  onInspectQualityResults?: (filters: PreviewColumnFilters) => void;
  columnFilters: PreviewColumnFilters;
  columnOffset: number;
  errorMessage: string;
  formatLabel: (format: string) => string;
  globalFilter: string;
  isError: boolean;
  isPending: boolean;
  nodeLabel: string;
  offset: number;
  onClear: () => void;
  onClose: () => void;
  onColumnFiltersChange: (filters: PreviewColumnFilters) => void;
  onColumnPage: (offset: number) => void;
  onGlobalFilterChange: (value: string) => void;
  onPage: (offset: number) => void;
  onProfileToggle: (enabled: boolean) => void;
  onRefresh: () => void;
  onSort: (sort: PreviewSort) => void;
  open: boolean;
  pageSize: number;
  preview: EtlPreview | null;
  profileEnabled: boolean;
  refreshDisabled: boolean;
  sourceLabel: (source: string) => string;
  sort: PreviewSort;
  title: string;
}

interface EtlPreviewModalProps {
  ctx: EtlPreviewModalContext;
}

export function EtlPreviewModal({ ctx }: EtlPreviewModalProps) {
  const tr = useTr();
  const [detail, setDetail] = useState(false);
  useEffect(() => { setDetail(false); }, [ctx.open, ctx.preview?.node_key]);
  const [showTransform, setShowTransform] = useState(false);
  const [transformOpened, setTransformOpened] = useState(false);
  useEffect(() => { setShowTransform(false); setTransformOpened(false); }, [ctx.open, ctx.preview?.node_key]);
  const {
    columnFilters,
    columnOffset,
    errorMessage,
    formatLabel,
    globalFilter,
    isError,
    isPending,
    nodeLabel,
    onClear,
    onClose,
    onColumnFiltersChange,
    onColumnPage,
    onGlobalFilterChange,
    onPage,
    onProfileToggle,
    onRefresh,
    onSort,
    open,
    offset,
    pageSize,
    preview,
    profileEnabled,
    refreshDisabled,
    sourceLabel,
    sort,
    title,
  } = ctx;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      widthClassName="max-w-[calc(100vw-1.5rem)] 2xl:max-w-[calc(100vw-4rem)]"
      overlayClassName="px-4 pb-4 pt-2 sm:px-8 sm:pb-8 sm:pt-3"
      panelOffsetClassName="mt-0"
      panelClassName="flex h-[calc(100vh-2rem)] max-h-[calc(100vh-2rem)] flex-col sm:h-[calc(100vh-4rem)] sm:max-h-[calc(100vh-4rem)]"
      bodyClassName="min-h-0 flex-1 overflow-hidden px-4 py-3"
      footer={
        <>
          {ctx.transform && preview?.transform_source && (
            <button type="button" className="btn-secondary" aria-expanded={showTransform}
              onClick={() => { setTransformOpened(true); setShowTransform((shown) => !shown); }}>
              {showTransform ? tr("Ocultar transformación", "Hide transformation") : tr("Probar transformación", "Test a transformation")}
            </button>
          )}
          <button
            type="button"
            className="btn-secondary"
            disabled={refreshDisabled}
            onClick={onRefresh}
          >
            {isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Table2 className="h-4 w-4" />
            )}
            <T es={"Actualizar"} en={"Refresh"} />
          </button>
          <button type="button" className="btn-primary" onClick={onClose}>
            <T es={"Cerrar"} en={"Close"} />
          </button>
        </>
      }
    >
      <div className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto pr-1 [scrollbar-gutter:stable]">
        {ctx.reportNavigation && <div className="flex gap-2" role="group" aria-label={tr("Vista del resultado", "Result view")}>
          <button type="button" className={ctx.reportNavigation.active ? "btn-primary" : "btn-secondary"} onClick={ctx.reportNavigation.onReport}>{tr("Informe", "Report")}</button>
          <button type="button" className={!ctx.reportNavigation.active ? "btn-primary" : "btn-secondary"} onClick={ctx.reportNavigation.onTable}>{tr("Resultados", "Results")}</button>
        </div>}
        {isPending && (
          <div className="flex min-h-[260px] items-center justify-center rounded-lg border border-line bg-bg-hover/25">
            <div className="flex items-center gap-3 text-sm font-medium text-ink-secondary">
              <Loader2 className="h-5 w-5 animate-spin text-brand-500" />
              <T es={"Leyendo muestra de datos..."} en={"Reading sample data..."} />
            </div>
          </div>
        )}

        {!isPending && isError && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
            {errorMessage}
          </div>
        )}

        {transformOpened && ctx.transform && preview?.transform_source && (
          <div hidden={!showTransform}>
            <DatasetTransformPanel key={preview.node_key} preview={preview} workflowId={ctx.transform.workflowId}
              refreshing={isPending} onSave={(nodeKey, name, step) => {
                const saved = ctx.transform?.onSave(nodeKey, name, step) ?? false;
                if (saved) onClose();
                return saved;
              }} />
          </div>
        )}

        {!isPending && preview && (
          <>
            {!ctx.reportNavigation?.active && (!preview.summary_columns || detail) && <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
              <div className="rounded-lg border border-line bg-bg-hover/30 px-3 py-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es="Tipo" en="Type" /></div>
                <div className="mt-1 text-xs font-semibold text-ink-primary">{formatLabel(preview.format)}</div>
              </div>
              <div className="rounded-lg border border-line bg-bg-hover/30 px-3 py-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"Filas"} en={"Rows"} /></div>
                <div className="mt-1 font-mono text-xs text-ink-primary">
                  {preview.total_rows == null ? `${preview.rows.length}+` : preview.total_rows}
                </div>
              </div>
              <div className="rounded-lg border border-line bg-bg-hover/30 px-3 py-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"fuente"} en={"fountain"} /></div>
                <div className="mt-1 truncate text-xs font-semibold text-ink-primary">{sourceLabel(preview.source)}</div>
              </div>
              <div className="rounded-lg border border-line bg-bg-hover/30 px-3 py-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"Ejecución"} en={"Execution"} /></div>
                <div className="mt-1 font-mono text-xs text-ink-primary">
                  {preview.execution_id ? `#${preview.execution_id}` : tr("sin ejecutar", "not run")}
                </div>
              </div>
            </div>}

            {preview.summary_columns && <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary"><span>{tr("Resultados en español", "Results in Spanish")} · {preview.total_rows ?? preview.rows.length} {tr("registros", "records")}{preview.execution_id ? tr(` · Ejecución #${preview.execution_id}`, ` · Execution #${preview.execution_id}`) : ""}</span><label className="flex items-center gap-2"><input type="checkbox" checked={detail} onChange={(event) => setDetail(event.target.checked)} />{tr("Mostrar detalle técnico", "Show technical details")}</label></div>}

            {(!ctx.reportNavigation || ctx.reportNavigation.active) && <EtlReportPreview
              report={preview.report}
              sort={sort}
              onSort={onSort}
              reportName={nodeLabel}
              onInspectQualityResults={ctx.onInspectQualityResults}
            />}

            {(!ctx.reportNavigation || !ctx.reportNavigation.active) && !(preview.format === "json" && hasSpecializedEtlReportPreview(preview.report)) && (
              <PreviewDataTable
                title={preview.format === "json" && preview.section ? tr(`Sección principal · ${preview.section}`, `Main section ${preview.section}`) : tr("Muestra de datos", "Data sample")}
                subtitle={preview.summary_columns && !detail ? tr("Resumen esencial. Activa el detalle para ver períodos, umbrales y datos de diagnóstico.", "Essential summary. Show details to see periods, thresholds and diagnostic data.") : preview.path}
                columns={preview.summary_columns && !detail ? preview.summary_columns.filter((column) => preview.columns.includes(column)) : preview.columns}
                schema={preview.summary_columns && !detail ? undefined : preview.schema}
                rows={preview.rows}
                sort={sort}
                onSort={(next: PreviewSort) => {
                  onPage(0);
                  onSort(next);
                }}
                remote={{
                  globalFilter,
                  columnFilters,
                  availableColumns: preview.summary_columns && !detail ? preview.summary_columns.filter((column) => preview.columns.includes(column)) : preview.available_columns ?? preview.columns,
                  columnOffset: preview.column_offset ?? columnOffset,
                  columnLimit: preview.column_limit ?? preview.columns.length,
                  offset: preview.offset ?? offset,
                  limit: preview.limit ?? pageSize,
                  totalRows: preview.total_rows,
                  filteredRows: preview.filtered_rows ?? null,
                  hasMore: preview.has_more,
                  loading: isPending,
                  profileEnabled,
                  profile: preview.profile,
                  onGlobalFilterChange: (value: string) => {
                    onPage(0);
                    onGlobalFilterChange(value);
                  },
                  onColumnFilterChange: (column: string, value: string) => {
                    onPage(0);
                    onColumnFiltersChange({ ...columnFilters, [column]: value });
                  },
                  onColumnFiltersChange: (filters: PreviewColumnFilters) => {
                    onPage(0);
                    onColumnFiltersChange(filters);
                  },
                  onColumnPage,
                  onClearFilters: () => {
                    onPage(0);
                    onClear();
                  },
                  onPage,
                  onProfileToggle: (enabled: boolean) => {
                    onPage(0);
                    onProfileToggle(enabled);
                  },
                }}
                containerClassName="flex-1"
                maxHeightClass="min-h-[448px] flex-1"
              />
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
