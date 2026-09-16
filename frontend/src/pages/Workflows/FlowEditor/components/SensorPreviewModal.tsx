import { T, useTr } from "../../../../lib/i18n";
import { Loader2, Table2 } from "lucide-react";

import { Modal } from "../../../../components/Modal";
import { friendlyErrorMessage } from "../../../../lib/errors";
import type { ExecutionStatus } from "../../../../lib/types";

export interface SensorPreviewRow {
  executionId: number;
  runId: string;
  trigger: string;
  status: ExecutionStatus;
  sensorState: string;
  executedAt: string | null;
  finishedAt: string | null;
  result: string;
  matched: boolean | null;
  nextPokeAt: string | null;
  durationMs: number | null;
  returnCode: number | null;
}

export interface SensorPreviewModalContext {
  conditionMetCount: number;
  error: unknown;
  historyLimit: number;
  isError: boolean;
  isPending: boolean;
  onClose: () => void;
  onRefresh: () => void;
  open: boolean;
  refreshDisabled: boolean;
  rows: SensorPreviewRow[];
  title: string;
  waitingCount: number;
  formatCondition: (matched: boolean | null) => string;
  formatDate: (value: string | null) => string;
  formatDuration: (value: number | null) => string;
  statusClassName: (row: SensorPreviewRow) => string;
}

interface SensorPreviewModalProps {
  ctx: SensorPreviewModalContext;
}

export function SensorPreviewModal({ ctx }: SensorPreviewModalProps) {
  const tr = useTr();
  const {
    conditionMetCount,
    error,
    historyLimit,
    isError,
    isPending,
    onClose,
    onRefresh,
    open,
    refreshDisabled,
    rows,
    title,
    waitingCount,
    formatCondition,
    formatDate,
    formatDuration,
    statusClassName,
  } = ctx;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      widthClassName="w-[calc(100vw-1.5rem)] max-w-7xl"
      bodyClassName="max-h-[72vh] overflow-y-auto px-4 py-3"
      footer={
        <>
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
      <div className="space-y-3">
        {isPending && (
          <div className="flex min-h-[220px] items-center justify-center rounded-lg border border-line bg-bg-hover/25">
            <div className="flex items-center gap-3 text-sm font-medium text-ink-secondary">
              <Loader2 className="h-5 w-5 animate-spin text-brand-500" />
              <T es={"Cargando historial del Sensor..."} en={"Loading Sensor history..."} />
            </div>
          </div>
        )}

        {!isPending && isError && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
            {friendlyErrorMessage(error, tr("No se pudo cargar el historial del Sensor.", "Sensor history could not be loaded."))}
          </div>
        )}

        {!isPending && !isError && (
          <>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
              <div className="rounded-lg border border-line bg-bg-hover/30 px-3 py-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"Ejecuciones"} en={"Executions"} /></div>
                <div className="mt-1 font-mono text-xs text-ink-primary">{rows.length}</div>
              </div>
              <div className="rounded-lg border border-line bg-bg-hover/30 px-3 py-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es="Condición cumplida" en="Condition met" /></div>
                <div className="mt-1 font-mono text-xs text-ink-primary">{conditionMetCount}</div>
              </div>
              <div className="rounded-lg border border-line bg-bg-hover/30 px-3 py-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es="En espera/pausa" en="Waiting/paused" /></div>
                <div className="mt-1 font-mono text-xs text-ink-primary">{waitingCount}</div>
              </div>
              <div className="rounded-lg border border-line bg-bg-hover/30 px-3 py-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"Muestra"} en={"Sample"} /></div>
                <div className="mt-1 text-xs font-semibold text-ink-primary"><T es={"Últimas"} en={"Latest"} /> {historyLimit}</div>
              </div>
            </div>

            {rows.length === 0 ? (
              <div className="rounded-lg border border-dashed border-line bg-bg-hover/25 px-4 py-10 text-center text-sm text-ink-secondary">
                <T es={"Todavía no hay ejecuciones registradas para este Sensor."} en={"There are no runs recorded for this Sensor yet."} />
              </div>
            ) : (
              <div className="overflow-hidden rounded-lg border border-line bg-bg-panel">
                <div className="overflow-x-auto">
                  <table className="min-w-[980px] w-full border-collapse text-left text-xs">
                    <thead className="border-b border-line bg-bg-hover/60 text-[10px] uppercase tracking-wider text-ink-muted">
                      <tr>
                        <th className="px-3 py-2 font-bold"><T es={"Fecha y hora"} en={"Date and time"} /></th>
                        <th className="px-3 py-2 font-bold"><T es={"Estado"} en={"Status"} /></th>
                        <th className="px-3 py-2 font-bold"><T es={"Condición"} en={"Condition"} /></th>
                        <th className="px-3 py-2 font-bold"><T es={"Resultado"} en={"Result"} /></th>
                        <th className="px-3 py-2 font-bold"><T es={"Próximo intento"} en={"Next try"} /></th>
                        <th className="px-3 py-2 font-bold"><T es={"Desencadenar"} en={"Trigger"} /></th>
                        <th className="px-3 py-2 font-bold"><T es={"Duración"} en={"Duration"} /></th>
                        <th className="px-3 py-2 font-bold"><T es={"Ejecución"} en={"Execution"} /></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {rows.map((row) => (
                        <tr key={`${row.executionId}-${row.sensorState}`} className="align-top hover:bg-bg-hover/35">
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-ink-primary">
                            {formatDate(row.executedAt)}
                          </td>
                          <td className="px-3 py-2">
                            <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${statusClassName(row)}`}>
                              {row.sensorState || row.status}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-ink-secondary">
                            {formatCondition(row.matched)}
                          </td>
                          <td className="max-w-[360px] px-3 py-2 text-ink-secondary">
                            <span className="line-clamp-3 break-words" title={row.result}>{row.result}</span>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-ink-secondary">
                            {formatDate(row.nextPokeAt)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-ink-secondary">
                            {row.trigger}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-ink-secondary">
                            {formatDuration(row.durationMs)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-ink-secondary">
                            #{row.executionId}
                            {row.returnCode !== null ? ` · rc ${row.returnCode}` : ""}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
