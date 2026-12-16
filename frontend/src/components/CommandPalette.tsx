import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import {
  Boxes,
  BookOpen,
  Braces,
  Cable,
  Calendar,
  GitBranch,
  HardDrive,
  LayoutDashboard,
  ListTree,
  Plus,
  Search,
  Settings,
  X,
  type LucideIcon,
} from "lucide-react";

import { useExecutionResult, useWorkspaceCatalog } from "../hooks/useWorkspaceCatalog";
import { useWorkspacePreferences } from "../hooks/useWorkspacePreferences";
import { ExecutionsApi } from "../lib/api";
import { useLanguage } from "../lib/i18n";
import {
  normalizeWorkspaceSearch,
  OPEN_COMMAND_PALETTE,
  positiveId,
  workspaceItemHref,
  workspaceItemKey,
  type WorkspaceItem,
} from "../lib/workspaceNavigation";
import { WorkspaceFavoriteButton } from "./WorkspaceFavoriteButton";

interface CommandItem {
  id: string;
  title: string;
  subtitle: string;
  group: string;
  icon: LucideIcon;
  to: string;
  keywords: string;
  workspace?: WorkspaceItem;
}

export function CommandPalette() {
  const navigate = useNavigate();
  const { t } = useLanguage();
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const { items: workspace, loading } = useWorkspaceCatalog(open);
  const { available, favorites, toggleFavorite } = useWorkspacePreferences();
  const favoriteKeys = useMemo(() => new Set(favorites.map(workspaceItemKey)), [favorites]);
  const describeExecution = useExecutionResult();
  const normalizedQuery = normalizeWorkspaceSearch(query);
  const executionId = positiveId(normalizedQuery.match(/^(?:(?:execution|ejecucion)\s+)?#?(\d+)$/)?.[1] ?? null);
  const [lookupId, setLookupId] = useState<number>();
  const listedExecution = workspace.some((item) => item.kind === "execution" && item.id === executionId);
  useEffect(() => {
    const timer = window.setTimeout(() => setLookupId(open && !listedExecution ? executionId : undefined), 200);
    return () => window.clearTimeout(timer);
  }, [executionId, listedExecution, open]);
  const executionLookup = useQuery({
    queryKey: ["execution", lookupId],
    queryFn: ({ signal }) => ExecutionsApi.get(lookupId!, signal),
    enabled: open && lookupId !== undefined && lookupId === executionId && !listedExecution && !loading,
    staleTime: 60_000,
    placeholderData: undefined,
    retry: false,
  });

  useEffect(() => {
    const show = () => {
      setQuery("");
      setActiveIndex(0);
      setOpen(true);
    };
    const onKey = (event: KeyboardEvent) => {
      const isCommandK = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";
      if (!isCommandK) return;
      event.preventDefault();
      if (open) setOpen(false);
      else show();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_COMMAND_PALETTE, show);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_COMMAND_PALETTE, show);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(false);
      if (previousFocus instanceof HTMLElement) previousFocus.focus();
    };
    window.addEventListener("keydown", dismiss, true);
    inputRef.current?.focus();
    return () => window.removeEventListener("keydown", dismiss, true);
  }, [open]);

  const staticItems = useMemo<CommandItem[]>(() => [
    {
      id: "nav-dashboard",
      title: t("command.openDashboard"),
      subtitle: t("command.dashboardSubtitle"),
      group: t("command.navigation"),
      icon: LayoutDashboard,
      to: "/dashboard",
      keywords: "dashboard inicio home metricas",
    },
    {
      id: "nav-workflows",
      title: t("command.openWorkflows"),
      subtitle: t("command.workflowsSubtitle"),
      group: t("command.navigation"),
      icon: GitBranch,
      to: "/workflows",
      keywords: "flujos workflows grafo",
    },
    {
      id: "nav-projects",
      title: t("command.openProjects"),
      subtitle: t("command.projectsSubtitle"),
      group: t("command.navigation"),
      icon: Boxes,
      to: "/projects",
      keywords: "proyectos projects python repos",
    },
    {
      id: "nav-connections",
      title: t("command.openConnections"),
      subtitle: t("command.connectionsSubtitle"),
      group: t("command.navigation"),
      icon: Cable,
      to: "/connections",
      keywords: "conexiones outlook graph microsoft integrations",
    },
    {
      id: "nav-variables",
      title: t("command.openVariables"),
      subtitle: t("command.variablesSubtitle"),
      group: t("command.navigation"),
      icon: Braces,
      to: "/variables",
      keywords: "variables entorno parametros config global",
    },
    {
      id: "nav-schedules",
      title: t("command.openSchedules"),
      subtitle: t("command.schedulesSubtitle"),
      group: t("command.navigation"),
      icon: Calendar,
      to: "/schedules",
      keywords: "schedules calendario calendarizacion",
    },
    {
      id: "nav-executions",
      title: t("command.openExecutions"),
      subtitle: t("command.executionsSubtitle"),
      group: t("command.navigation"),
      icon: ListTree,
      to: "/executions",
      keywords: "ejecuciones executions runs logs",
    },
    {
      id: "nav-resources",
      title: t("command.openResources"),
      subtitle: t("command.resourcesSubtitle"),
      group: t("command.navigation"),
      icon: HardDrive,
      to: "/resources",
      keywords: "recursos resources cache memoria cpu disco gobierno",
    },
    {
      id: "nav-settings",
      title: t("command.openSettings"),
      subtitle: t("command.settingsSubtitle"),
      group: t("command.navigation"),
      icon: Settings,
      to: "/settings",
      keywords: "configuracion settings preferencias canvas cache etl seguridad",
    },
    {
      id: "nav-help",
      title: t("command.openHelp"),
      subtitle: t("command.helpSubtitle"),
      group: t("command.navigation"),
      icon: BookOpen,
      to: "/help",
      keywords: "ayuda manual documentacion guia tutorial soporte uso usuario",
    },
    {
      id: "create-workflow",
      title: t("command.createWorkflow"),
      subtitle: t("command.createWorkflowSubtitle"),
      group: t("command.actions"),
      icon: Plus,
      to: "/workflows",
      keywords: "crear nuevo flujo workflow",
    },
  ], [t]);

  const filtered = useMemo(() => {
    const matchingWorkspace =
      executionLookup.isSuccess && executionLookup.data.id === executionId && !listedExecution
        ? [...workspace, describeExecution(executionLookup.data)]
        : workspace;
    const commands = matchingWorkspace.map((item): CommandItem => ({
      ...item,
      id: workspaceItemKey(item),
      to: workspaceItemHref(item),
      workspace: { kind: item.kind, id: item.id },
    }));
    if (!normalizedQuery) return [...staticItems, ...commands].slice(0, 30);

    const terms = normalizedQuery.split(/\s+/);
    const rank = (item: CommandItem) => {
      const title = normalizeWorkspaceSearch(item.title);
      if (title === normalizedQuery || (item.workspace?.kind === "execution" && item.workspace.id === executionId)) return 0;
      return title.startsWith(normalizedQuery) ? 1 : 2;
    };
    return [...staticItems, ...commands]
      .filter((item) => {
        if (item.workspace?.kind === "execution" && item.workspace.id === executionId) return true;
        const searchable = normalizeWorkspaceSearch(`${item.title} ${item.subtitle} ${item.keywords} ${item.workspace?.id ?? ""}`);
        return terms.every((term) => searchable.includes(term));
      })
      .sort((first, second) => rank(first) - rank(second))
      .slice(0, 30);
  }, [describeExecution, executionId, executionLookup.data, executionLookup.isSuccess, listedExecution, normalizedQuery, staticItems, workspace]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const grouped = useMemo(() => {
    const groups: Array<{ group: string; items: CommandItem[] }> = [];
    for (const item of filtered) {
      const last = groups[groups.length - 1];
      if (last?.group === item.group) {
        last.items.push(item);
      } else {
        groups.push({ group: item.group, items: [item] });
      }
    }
    return groups;
  }, [filtered]);

  const runItem = (item: CommandItem | undefined) => {
    if (!item) return;
    setOpen(false);
    navigate(item.to);
  };

  if (!open) return null;

  const searching = loading || executionLookup.isLoading || (executionId !== undefined && !listedExecution && lookupId !== executionId);

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center bg-slate-900/30 px-4 py-16 backdrop-blur-md backdrop-saturate-150 dark:bg-slate-950/60"
      onClick={() => setOpen(false)}
    >
      <div
        role="dialog"
        aria-label={t("command.placeholder")}
        aria-modal="true"
        className="w-full max-w-2xl overflow-hidden rounded-xl border border-line bg-bg-panel shadow-modal"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-line px-4 py-3">
          <Search className="h-4 w-4 text-ink-muted" />
          <input
            ref={inputRef}
            className="min-w-0 flex-1 bg-transparent text-sm text-ink-primary outline-none placeholder:text-ink-muted"
            aria-label={t("command.placeholder")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setActiveIndex((index) => Math.min(index + 1, Math.max(filtered.length - 1, 0)));
              }
              if (event.key === "ArrowUp") {
                event.preventDefault();
                setActiveIndex((index) => Math.max(index - 1, 0));
              }
              if (event.key === "Enter") {
                event.preventDefault();
                runItem(filtered[Math.min(activeIndex, filtered.length - 1)]);
              }
            }}
            placeholder={t("command.placeholder")}
          />
          <button
            className="rounded-md p-1.5 text-ink-secondary transition-colors hover:bg-bg-hover hover:text-ink-primary"
            onClick={() => setOpen(false)}
            aria-label={t("command.close")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[520px] overflow-y-auto p-2">
          {searching && filtered.length === 0 ? (
            <div className="px-3 py-8 text-center text-sm text-ink-secondary">
              {t("command.loading")}
            </div>
          ) : filtered.length === 0 ? (
            <div className="px-3 py-8 text-center text-sm text-ink-secondary">
              {t("command.noResults")}
            </div>
          ) : (
            grouped.map((group) => (
              <div key={group.items[0].id} className="py-1">
                <div className="px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
                  {group.group}
                </div>
                {group.items.map((item) => {
                  const absoluteIndex = filtered.findIndex((candidate) => candidate.id === item.id);
                  const Icon = item.icon;
                  const active = absoluteIndex === activeIndex;
                  return (
                    <div
                      key={item.id}
                      className={`flex items-center rounded-md pr-1 ${active ? "bg-brand-500/10" : "hover:bg-bg-hover"}`}
                      onMouseEnter={() => setActiveIndex(absoluteIndex)}
                    >
                      <button
                        type="button"
                        className={`flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-2 text-left ${active ? "text-ink-primary" : "text-ink-secondary"}`}
                        onClick={() => runItem(item)}
                      >
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-bg-hover text-brand-400">
                          <Icon className="h-4 w-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{item.title}</span>
                          <span className="block truncate text-xs text-ink-muted">{item.subtitle}</span>
                        </span>
                      </button>
                      {item.workspace && available && (
                        <WorkspaceFavoriteButton
                          title={item.title}
                          selected={favoriteKeys.has(item.id)}
                          onToggle={() => item.workspace && toggleFavorite(item.workspace)}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="flex items-center justify-between border-t border-line bg-bg-base/40 px-4 py-2 text-[11px] text-ink-muted">
          <span>{t("command.enterToOpen")}</span>
          <span>{t("command.navigateHint")}</span>
        </div>
      </div>
    </div>
  );
}
