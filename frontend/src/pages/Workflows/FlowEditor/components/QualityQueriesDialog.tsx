import { useQuery } from "@tanstack/react-query";
import { Copy, Loader2 } from "lucide-react";
import { Modal } from "../../../../components/Modal";
import { useToast } from "../../../../components/Toast";
import { ExecutionsApi } from "../../../../lib/api";
import { useTr } from "../../../../lib/i18n";

const SQL_PREFIX = "[Data Quality LZ] SQL: ";
const SQL_DURATION_PREFIX = "[Data Quality LZ] SQL duración: ";

export function QualityQueriesDialog({
  nodeKey,
  executionId,
  onClose,
}: {
  nodeKey: string | null;
  executionId: number | null;
  onClose: () => void;
}) {
  const tr = useTr();
  const toast = useToast();
  const logs = useQuery({
    queryKey: ["quality-queries", executionId, nodeKey],
    queryFn: ({ signal }) => ExecutionsApi.allLogs(executionId!, nodeKey!, signal),
    enabled: Boolean(nodeKey && executionId),
    refetchInterval: 2_000,
  });
  const queries: Array<{ log: NonNullable<typeof logs.data>[number]; duration: string | null }> = [];
  for (const log of logs.data ?? []) {
    if (log.line.startsWith(SQL_PREFIX)) {
      queries.push({ log, duration: null });
    } else if (log.line.startsWith(SQL_DURATION_PREFIX) && queries.length > 0) {
      const latest = queries[queries.length - 1];
      if (latest.duration === null) latest.duration = log.line.slice(SQL_DURATION_PREFIX.length);
    }
  }
  return (
    <Modal
      open={Boolean(nodeKey)}
      onClose={onClose}
      title={tr(`Queries · ejecución #${executionId ?? "—"}`, `Queries · run #${executionId ?? "—"}`)}
      widthClassName="max-w-5xl"
      bodyClassName="max-h-[70vh] overflow-y-auto px-5 py-4"
    >
      {!executionId ? <p className="text-sm text-ink-secondary">{tr("Este nodo aún no tiene una corrida.", "This node has no run yet.")}</p> : null}
      {logs.isLoading ? <p className="flex items-center gap-2 text-sm text-ink-secondary"><Loader2 className="h-4 w-4 animate-spin" />{tr("Cargando consultas...", "Loading queries...")}</p> : null}
      {logs.isError ? <p className="text-sm text-rose-500">{tr("No se pudieron cargar las consultas de esta corrida.", "Could not load queries for this run.")}</p> : null}
      {executionId && !logs.isLoading && !logs.isError && queries.length === 0 ? (
        <p className="text-sm text-ink-secondary">{tr("Esta corrida aún no ha lanzado consultas.", "This run has not issued queries yet.")}</p>
      ) : null}
      <div className="space-y-3">
        {queries.map(({ log, duration }, index) => {
          const sql = log.line.slice(SQL_PREFIX.length);
          return (
            <section key={log.id} className="rounded-lg border border-line bg-bg-base/60 p-3">
              <div className="mb-2 flex items-center justify-between gap-3 text-xs text-ink-secondary">
                <span>#{index + 1} · {new Date(log.timestamp).toLocaleString()}{duration ? ` · ${tr("Tiempo total", "Total time")}: ${duration}` : ""}</span>
                <button type="button" className="btn-secondary" onClick={() => {
                  void navigator.clipboard.writeText(sql).then(
                    () => toast.success(tr("Query copiado", "Query copied")),
                    () => toast.error(tr("No se pudo copiar", "Could not copy")),
                  );
                }}><Copy className="h-3.5 w-3.5" />{tr("Copiar", "Copy")}</button>
              </div>
              <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-md bg-bg-input p-3 font-mono text-xs text-ink-primary">{sql}</pre>
            </section>
          );
        })}
      </div>
    </Modal>
  );
}
