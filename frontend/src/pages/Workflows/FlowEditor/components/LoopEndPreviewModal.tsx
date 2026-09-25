import { useQuery } from "@tanstack/react-query";
import { Clock3, Loader2, RefreshCw } from "lucide-react";
import { useState } from "react";

import { Modal } from "../../../../components/Modal";
import { ExecutionsApi } from "../../../../lib/api";
import { useTr } from "../../../../lib/i18n";
import { formatNodeDurationMs } from "../../../../lib/nodeReuse";
import { loopIterationName, readLoopEndSummary } from "../loopEndSummary";

export function LoopEndPreviewModal({
  nodeKey,
  nodeLabel,
  workflowId,
  executionId,
  onClose,
}: {
  nodeKey: string | null;
  nodeLabel: string;
  workflowId: number;
  executionId: number | null;
  onClose: () => void;
}) {
  const tr = useTr();
  const [visibleCount, setVisibleCount] = useState(100);
  const recentRun = useQuery({
    queryKey: ["loop-end-recent-run", workflowId, nodeKey],
    queryFn: () => ExecutionsApi.recentForNode(workflowId, nodeKey!),
    enabled: Boolean(nodeKey && !executionId),
    retry: false,
  });
  const resolvedExecutionId = executionId ?? recentRun.data?.id ?? null;
  const xcoms = useQuery({
    queryKey: ["loop-end-preview", resolvedExecutionId, nodeKey],
    queryFn: () => ExecutionsApi.xcoms(resolvedExecutionId!, nodeKey!),
    enabled: Boolean(nodeKey && resolvedExecutionId),
    refetchInterval: (query) => query.state.data?.some((item) => item.key === "loop_total_duration_ms") ? false : 2_000,
  });
  const summary = readLoopEndSummary(xcoms.data ?? []);
  const timings = summary.timings;
  const iterationTotalMs = timings.reduce((total, row) => total + row.duration_ms, 0);

  return (
    <Modal
      open={Boolean(nodeKey)}
      onClose={onClose}
      title={`${tr("Previsualizar", "Preview")} · ${nodeLabel}`}
      widthClassName="max-w-5xl"
      bodyClassName="max-h-[75vh] overflow-y-auto px-5 py-4"
      footer={
        <>
          {resolvedExecutionId && (
            <button type="button" className="btn-secondary" onClick={() => void xcoms.refetch()}>
              <RefreshCw className={`h-4 w-4 ${xcoms.isFetching ? "animate-spin" : ""}`} />
              {tr("Actualizar", "Refresh")}
            </button>
          )}
          <button type="button" className="btn-primary" onClick={onClose}>
            {tr("Cerrar", "Close")}
          </button>
        </>
      }
    >
      {!resolvedExecutionId && !recentRun.isPending && (
        <p className="text-sm text-ink-secondary">
          {tr("Este nodo aún no tiene una corrida para previsualizar.", "This node does not have a run to preview yet.")}
        </p>
      )}
      {((recentRun.isPending && !executionId) || (resolvedExecutionId && xcoms.isPending)) && (
        <p className="flex items-center gap-2 text-sm text-ink-secondary">
          <Loader2 className="h-4 w-4 animate-spin" />
          {tr("Cargando iteraciones...", "Loading iterations...")}
        </p>
      )}
      {resolvedExecutionId && xcoms.isError && (
        <p className="text-sm text-rose-500">
          {tr("No se pudo cargar el resumen del loop.", "Could not load the loop summary.")}
        </p>
      )}
      {resolvedExecutionId && xcoms.isSuccess && summary.totalDurationMs === null && timings.length === 0 && (
        <p className="text-sm text-ink-secondary">
          {tr(
            "Esta corrida aún no tiene tiempos por iteración. El desglose se guarda al finalizar una nueva ejecución del loop.",
            "This run has no iteration timings yet. The breakdown is saved when a new loop run finishes.",
          )}
        </p>
      )}
      {resolvedExecutionId && xcoms.isSuccess && (summary.totalDurationMs !== null || timings.length > 0) && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-semibold text-ink-secondary">
              {tr("Ejecución", "Run")} #{resolvedExecutionId}
            </span>
            <span className="text-xs text-ink-secondary">
              {timings.length} / {summary.totalIterations ?? timings.length} {tr("iteraciones registradas", "recorded iterations")}
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-brand-300/60 bg-brand-500/10 p-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-ink-secondary">
                <Clock3 className="h-4 w-4" /> {tr("Tiempo total del loop", "Total loop time")}
              </div>
              <div className="mt-1 font-mono text-xl font-bold text-ink-primary">
                {summary.totalDurationMs === null ? "—" : formatNodeDurationMs(summary.totalDurationMs)}
              </div>
            </div>
            <div className="rounded-lg border border-line bg-bg-panel p-3">
              <div className="text-xs font-semibold text-ink-secondary">
                {tr("Suma de iteraciones", "Sum of iterations")}
              </div>
              <div className="mt-1 font-mono text-xl font-bold text-ink-primary">
                {timings.length > 0 ? formatNodeDurationMs(iterationTotalMs) : "—"}
              </div>
            </div>
            <div className="rounded-lg border border-line bg-bg-panel p-3">
              <div className="text-xs font-semibold text-ink-secondary">
                {tr("Completadas", "Completed")}
              </div>
              <div className="mt-1 font-mono text-xl font-bold text-ink-primary">
                {summary.successfulIterations ?? timings.filter((row) => row.status === "success").length}
                <span className="ml-1 text-sm font-medium text-ink-secondary">
                  / {summary.totalIterations ?? timings.length}
                </span>
              </div>
            </div>
          </div>

          {timings.length > 0 ? (
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full min-w-[480px] text-left text-sm">
                <thead className="bg-bg-subtle text-xs font-semibold text-ink-secondary">
                  <tr>
                    <th scope="col" className="px-4 py-3">{tr("Iteración", "Iteration")}</th>
                    <th scope="col" className="px-4 py-3">{tr("Estado", "Status")}</th>
                    <th scope="col" className="px-4 py-3 text-right">{tr("Duración", "Duration")}</th>
                  </tr>
                </thead>
                <tbody>
                  {timings.slice(0, visibleCount).map((row) => (
                    <tr key={row.iteration} className="border-t border-line">
                      <td className="w-1/2 px-4 py-3">
                        <span className="block max-w-[32rem] truncate font-semibold text-ink-primary" title={loopIterationName(row)}>
                          {loopIterationName(row)}
                        </span>
                        <span className="text-xs text-ink-muted">#{row.iteration}</span>
                      </td>
                      <td className="px-4 py-3">
                        <span className={row.status === "success" ? "text-emerald-600" : "text-amber-600"}>
                          {row.status === "success"
                            ? tr("Éxito", "Success")
                            : row.status === "cancelled"
                              ? tr("Cancelada", "Cancelled")
                              : tr("Fallida", "Failed")}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-ink-primary">
                        {formatNodeDurationMs(row.duration_ms)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {timings.length > visibleCount && (
                <button
                  type="button"
                  className="w-full border-t border-line px-4 py-3 text-left text-xs font-semibold text-brand-700 hover:bg-bg-subtle dark:text-brand-200"
                  onClick={() => setVisibleCount((count) => count + 100)}
                >
                  {tr("Mostrar más iteraciones", "Show more iterations")}
                  {` (${timings.length - visibleCount})`}
                </button>
              )}
            </div>
          ) : (
            <p className="text-sm text-ink-secondary">
              {tr("Esta corrida no incluye el desglose de cada iteración.", "This run does not include per-iteration timings.")}
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
