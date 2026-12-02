import { useInfiniteQuery } from "@tanstack/react-query";
import { History, Loader2 } from "lucide-react";
import { ExecutionsApi } from "../../../../lib/api";
import { formatDate } from "../../../../lib/format";
import { useLanguage, useTr } from "../../../../lib/i18n";
import type { Execution } from "../../../../lib/types";

export type CanvasRunSummary = Pick<Execution, "id" | "created_at" | "started_at">;
const PAGE_SIZE = 50;

export function CanvasExecutionPicker({ workflowId, latestId, recent, selected, onSelect, active }: {
  workflowId: number;
  latestId: number | null;
  recent: CanvasRunSummary[];
  selected: CanvasRunSummary | null;
  onSelect: (run: CanvasRunSummary | null) => void;
  active: boolean;
}) {
  const tr = useTr();
  const { language } = useLanguage();
  const history = useInfiniteQuery({
    queryKey: ["canvas-execution-history", workflowId],
    queryFn: ({ pageParam, signal }) => ExecutionsApi.canvasHistory(workflowId, PAGE_SIZE + 1, pageParam, signal),
    initialPageParam: null as number | null,
    getNextPageParam: (page) => page.length > PAGE_SIZE ? page[PAGE_SIZE - 1].id : undefined,
    enabled: active && latestId !== null,
    staleTime: 30_000,
    retry: 1,
  });
  const runs = new Map<number, CanvasRunSummary>();
  if (selected) runs.set(selected.id, selected);
  for (const page of history.data?.pages ?? []) {
    for (const run of page.slice(0, PAGE_SIZE)) runs.set(run.id, run);
  }
  for (const run of recent) runs.set(run.id, run);
  const latest = latestId === null ? undefined : runs.get(latestId);
  const label = (run: CanvasRunSummary) => `#${run.id} · ${formatDate(run.started_at ?? run.created_at, language)}`;
  const canLoad = history.hasNextPage || history.isError;
  return (
    <div className="flex min-w-0 max-w-full items-center gap-1.5">
      <History className="h-4 w-4 shrink-0 text-brand-500" aria-hidden="true" />
      <select className="input h-8 w-auto min-w-0 max-w-full py-0 text-xs font-semibold"
        aria-label={tr("Elegir ejecución", "Choose run")} value={selected?.id ?? ""}
        disabled={runs.size === 0 && latestId === null}
        onChange={(event) => onSelect(runs.get(Number(event.currentTarget.value)) ?? null)}>
        <option value="">{latest ? `${label(latest)} · ` : latestId === null ? "" : `#${latestId} · `}{tr("Más reciente", "Most recent")}</option>
        {[...runs.values()].filter((run) => run.id !== latestId || selected?.id === run.id)
          .sort((a, b) => b.id - a.id).map((run) => <option key={run.id} value={run.id}>{label(run)}</option>)}
      </select>
      {canLoad && (
        <button className="btn-ghost shrink-0" type="button" disabled={history.isFetching}
          onClick={() => void (history.isError && !history.isFetchNextPageError ? history.refetch() : history.fetchNextPage())}>
          {history.isFetchingNextPage && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
          {history.isError ? tr("Reintentar historial", "Retry history") : tr("Más ejecuciones", "More runs")}
        </button>
      )}
    </div>
  );
}
