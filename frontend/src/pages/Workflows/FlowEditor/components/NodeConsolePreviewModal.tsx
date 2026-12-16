import { T, useTr } from "../../../../lib/i18n";
import { Loader2, RefreshCw, Terminal } from "lucide-react";

import { Modal } from "../../../../components/Modal";
import { VirtualLogList } from "../../../../components/VirtualLogList";
import { consoleLineClass, type ConsoleLine } from "../nodeObservability";

export function NodeConsolePreviewModal({
  open,
  title,
  nodeLabel,
  subtitle,
  statusClassName,
  statusLabel,
  runLabel,
  runDescription,
  live,
  loading,
  fetching,
  lines,
  outputOnly = false,
  hasOlderLogs,
  loadingOlderLogs,
  onLoadOlderLogs,
  onRefresh,
  onClose,
}: {
  open: boolean;
  title: string;
  nodeLabel: string;
  subtitle: string;
  statusClassName: string;
  statusLabel: string;
  runLabel: string;
  runDescription: string;
  live: boolean;
  loading: boolean;
  fetching: boolean;
  lines: ConsoleLine[];
  outputOnly?: boolean;
  hasOlderLogs: boolean;
  loadingOlderLogs: boolean;
  onLoadOlderLogs: () => void;
  onRefresh: () => void;
  onClose: () => void;
}) {
  const tr = useTr();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      widthClassName="max-w-[calc(100vw-1.5rem)] 2xl:max-w-6xl"
      overlayClassName="px-4 pb-4 pt-2 sm:px-8 sm:pb-8 sm:pt-3"
      panelOffsetClassName="mt-0"
      panelClassName="flex h-[calc(100vh-2rem)] max-h-[calc(100vh-2rem)] flex-col sm:h-[calc(100vh-4rem)] sm:max-h-[calc(100vh-4rem)]"
      bodyClassName="min-h-0 flex-1 overflow-hidden px-4 py-3"
      footer={
        <>
          {hasOlderLogs && (
            <button type="button" className="btn-secondary" disabled={loadingOlderLogs} onClick={onLoadOlderLogs}>
              <T es={loadingOlderLogs ? "Cargando…" : "Cargar anteriores"} en={loadingOlderLogs ? "Loading…" : "Load earlier"} />
            </button>
          )}
          <button
            type="button"
            className="btn-secondary"
            disabled={loading || fetching}
            onClick={onRefresh}
            title={tr("Actualiza los logs sin iniciar una ejecución nueva.", "Refreshes the logs without starting a new run.")}
          >
            {loading || fetching ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            <T es={"Actualizar"} en={"Refresh"} />
          </button>
          <button type="button" className="btn-primary" onClick={onClose}>
            <T es={"Cerrar"} en={"Close"} />
          </button>
        </>
      }
    >
      <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-950 shadow-inner">
        <div className="flex min-h-14 items-center justify-between gap-3 border-b border-slate-800 bg-slate-900/95 px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-violet-300/35 bg-violet-300/10 text-violet-200 shadow-[0_0_18px_rgba(167,139,250,0.28)]">
              <Terminal className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-sm font-semibold text-violet-100">{nodeLabel}</span>
                <span className="font-mono text-[11px] uppercase text-slate-500"><T es={"vista previa de la consola"} en={"console preview"} /></span>
              </div>
              <div className="truncate font-mono text-[11px] text-slate-400">{subtitle}</div>
            </div>
          </div>
          <div className="shrink-0 text-right">
            <div className={`font-mono text-[11px] font-bold ${statusClassName}`}>{statusLabel}</div>
            <div className="font-mono text-[10px] text-slate-500">{runLabel}</div>
          </div>
        </div>
        <div className="flex min-h-0 flex-1 flex-col p-4 font-mono text-xs leading-6">
          {!outputOnly && <div className="mb-4 rounded-lg border border-slate-800 bg-slate-900/70 p-3 font-sans">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold uppercase text-violet-200">{runLabel}</div>
                <div className="mt-1 text-sm text-slate-200">{runDescription}</div>
              </div>
              {live && (
                <span className="rounded-full border border-sky-300/40 bg-sky-400/10 px-2.5 py-1 text-xs font-semibold text-sky-200">
                  <span className="mr-1 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-sky-300" />
                  <T es={"En vivo"} en={"Live"} />
                </span>
              )}
            </div>
          </div>}
          <VirtualLogList
            rows={lines}
            className="min-h-0 flex-1 overflow-auto"
            empty={null}
            render={(line) => <span className={consoleLineClass(line.tone)}>{line.text || " "}</span>}
          />
        </div>
      </div>
    </Modal>
  );
}
