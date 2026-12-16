import { useQueries } from "@tanstack/react-query";
import { History, Star } from "lucide-react";
import { Link } from "react-router-dom";

import { useExecutionResult, useWorkspaceCatalog } from "../hooks/useWorkspaceCatalog";
import { useWorkspacePreferences } from "../hooks/useWorkspacePreferences";
import { ExecutionsApi } from "../lib/api";
import { useTr } from "../lib/i18n";
import { openCommandPalette, workspaceItemHref, workspaceItemKey, type WorkspaceItem } from "../lib/workspaceNavigation";
import { WorkspaceFavoriteButton } from "./WorkspaceFavoriteButton";

export function ResumeWorkspace() {
  const tr = useTr();
  const { available, recent, favorites, toggleFavorite } = useWorkspacePreferences();
  const remembered = [...recent, ...favorites];
  const kinds = [...new Set(remembered.map((item) => item.kind))];
  const { items, loading } = useWorkspaceCatalog(available && remembered.length > 0, kinds);
  const describeExecution = useExecutionResult();
  const byKey = new Map(items.map((item) => [workspaceItemKey(item), item]));
  const missingExecutionIds = [...new Set(remembered
    .filter((item) => item.kind === "execution" && !byKey.has(workspaceItemKey(item)))
    .map((item) => item.id))];
  const olderExecutions = useQueries({
    queries: available && !loading ? missingExecutionIds.map((id) => ({
      queryKey: ["execution", id],
      queryFn: ({ signal }) => ExecutionsApi.get(id, signal),
      staleTime: 60_000,
      retry: false,
    })) : [],
  });
  for (const query of olderExecutions) {
    if (query.isSuccess) {
      const item = describeExecution(query.data);
      byKey.set(workspaceItemKey(item), item);
    }
  }
  const favoriteKeys = new Set(favorites.map(workspaceItemKey));
  const checking = loading || olderExecutions.some((query) => query.isLoading);

  function renderItems(refs: WorkspaceItem[], empty: string, limit?: number) {
    const visible = refs.flatMap((ref) => {
      const item = byKey.get(workspaceItemKey(ref));
      return item ? [item] : [];
    }).slice(0, limit);
    if (visible.length === 0) {
      return <p className="px-2 py-2 text-sm text-ink-secondary">{checking ? tr("Cargando…", "Loading…") : empty}</p>;
    }
    return (
      <ul className="max-h-72 space-y-0.5 overflow-y-auto">
        {visible.map((item) => {
          const key = workspaceItemKey(item);
          const Icon = item.icon;
          return (
            <li key={key} className="flex items-center gap-1 rounded-md hover:bg-bg-hover">
              <Link to={workspaceItemHref(item)} className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm text-ink-primary">
                <Icon aria-hidden="true" className="h-4 w-4 shrink-0 text-brand-500" />
                <span className="min-w-0">
                  <span className="block truncate font-medium">{item.title}</span>
                  <span className="block text-xs text-ink-muted">{item.group}</span>
                </span>
              </Link>
              <WorkspaceFavoriteButton title={item.title} selected={favoriteKeys.has(key)} onToggle={() => toggleFavorite(item)} />
            </li>
          );
        })}
      </ul>
    );
  }

  if (!available) return null;
  return (
    <section aria-labelledby="workspace-resume-heading" className="rounded-2xl border border-line bg-bg-panel p-4 shadow-card md:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="workspace-resume-heading" className="text-lg font-semibold text-ink-primary">{tr("Retomar", "Pick up where you left off")}</h2>
        <button type="button" className="btn-secondary" onClick={openCommandPalette}>{tr("Buscar en Dagflow", "Search Dagflow")}</button>
      </div>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <section aria-labelledby="workspace-favorites-heading" className="min-w-0">
          <h3 id="workspace-favorites-heading" className="mb-1 flex items-center gap-2 px-2 text-sm font-semibold text-ink-primary">
            <Star aria-hidden="true" className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            {tr("Favoritos", "Favorites")}
          </h3>
          {renderItems(favorites, tr("Marca con una estrella un resultado de búsqueda o un elemento reciente.", "Star a search result or a recently opened item."))}
        </section>
        <section aria-labelledby="workspace-recent-heading" className="min-w-0">
          <h3 id="workspace-recent-heading" className="mb-1 flex items-center gap-2 px-2 text-sm font-semibold text-ink-primary">
            <History aria-hidden="true" className="h-4 w-4 text-ink-muted" />
            {tr("Abiertos recientemente", "Recently opened")}
          </h3>
          {renderItems(recent, tr("Aquí aparecerá lo próximo que abras.", "What you open next will appear here."), 6)}
        </section>
      </div>
    </section>
  );
}
