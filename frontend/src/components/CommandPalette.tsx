import { useEffect, useMemo, useRef, useState } from "react";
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
  Play,
  Plus,
  Search,
  Settings,
  X,
  type LucideIcon,
} from "lucide-react";

import {
  ExecutionsApi,
  ProjectsApi,
  SchedulesApi,
  WorkflowsApi,
} from "../lib/api";
import { formatDate } from "../lib/format";
import { useLanguage } from "../lib/i18n";
import { isTunneledAccess } from "../lib/networkProfile";

interface CommandItem {
  id: string;
  title: string;
  subtitle: string;
  group: string;
  icon: LucideIcon;
  to: string;
  keywords: string;
}

function includesAllHaystack(haystack: string, query: string) {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return true;
  return normalized
    .split(/\s+/)
    .every((part) => haystack.toLowerCase().includes(part));
}

export function CommandPalette() {
  const navigate = useNavigate();
  const { language, t } = useLanguage();
  const tunneledAccess = isTunneledAccess();
  const cacheWindow = tunneledAccess ? 5 * 60_000 : 60_000;
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const workflows = useQuery({
    queryKey: ["workflows"],
    queryFn: WorkflowsApi.list,
    enabled: open,
    staleTime: cacheWindow,
    gcTime: 10 * 60_000,
  });
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: ProjectsApi.list,
    enabled: open,
    staleTime: cacheWindow,
    gcTime: 10 * 60_000,
  });
  const schedules = useQuery({
    queryKey: ["schedules"],
    queryFn: () => SchedulesApi.list(),
    enabled: open,
    staleTime: cacheWindow,
    gcTime: 10 * 60_000,
  });
  const executions = useQuery({
    queryKey: ["executions", undefined],
    queryFn: () => ExecutionsApi.list(undefined, 200),
    enabled: open,
    staleTime: cacheWindow,
    gcTime: 10 * 60_000,
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const isCommandK = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";
      if (isCommandK) {
        event.preventDefault();
        setOpen((value) => !value);
      }
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    window.setTimeout(() => inputRef.current?.focus(), 30);
  }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const staticItems: CommandItem[] = [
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
    ];

    const workflowItems =
      workflows.data?.map((workflow) => ({
        id: `workflow-${workflow.id}`,
        title: workflow.name,
        subtitle: `${workflow.access_level === "owner" ? t("command.owner") : t("command.shared")} · ${t("command.updated").replace("{date}", formatDate(workflow.updated_at, language))}`,
        group: t("nav.workflows"),
        icon: GitBranch,
        to: `/workflows/${workflow.id}`,
        keywords: `${workflow.name} ${workflow.description ?? ""} flujo workflow`,
      })) ?? [];

    const projectItems =
      projects.data?.map((project) => ({
        id: `project-${project.id}`,
        title: project.name,
        subtitle: `${project.source} · ${project.entry_point ?? t("command.noEntryPoint")}`,
        group: t("nav.projects"),
        icon: Boxes,
        to: "/projects",
        keywords: `${project.name} ${project.description ?? ""} ${project.entry_point ?? ""}`,
      })) ?? [];

    const scheduleItems =
      schedules.data?.map((schedule) => ({
        id: `schedule-${schedule.id}`,
        title: schedule.name,
        subtitle: `${schedule.is_active ? t("workflows.active") : t("workflows.paused")} · ${t("command.next").replace("{date}", formatDate(schedule.next_run_at, language))}`,
        group: t("nav.schedules"),
        icon: Calendar,
        to: "/schedules",
        keywords: `${schedule.name} ${schedule.frequency} schedule calendario`,
      })) ?? [];

    const executionItems =
      executions.data?.map((execution) => ({
        id: `execution-${execution.id}`,
        title: t("command.executionTitle").replace("{id}", String(execution.id)),
        subtitle: `${execution.status} · workflow #${execution.workflow_id} · ${formatDate(execution.started_at ?? execution.created_at, language)}`,
        group: t("nav.executions"),
        icon: Play,
        to: `/executions/${execution.id}`,
        keywords: `${execution.id} ${execution.status} execution ejecucion workflow ${execution.workflow_id}`,
      })) ?? [];

    return [
      ...staticItems,
      ...workflowItems,
      ...projectItems,
      ...scheduleItems,
      ...executionItems,
    ];
  }, [executions.data, language, projects.data, schedules.data, t, workflows.data]);

  const filtered = useMemo(
    () => items.filter((item) => includesAllHaystack(`${item.title} ${item.subtitle} ${item.keywords}`, query)).slice(0, 30),
    [items, query],
  );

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

  const loading =
    workflows.isLoading || projects.isLoading || schedules.isLoading || executions.isLoading;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center bg-slate-900/30 px-4 py-16 backdrop-blur-md backdrop-saturate-150 dark:bg-slate-950/60"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-2xl overflow-hidden rounded-xl border border-line bg-bg-panel shadow-modal"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-line px-4 py-3">
          <Search className="h-4 w-4 text-ink-muted" />
          <input
            ref={inputRef}
            className="min-w-0 flex-1 bg-transparent text-sm text-ink-primary outline-none placeholder:text-ink-muted"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setActiveIndex((index) => Math.min(index + 1, filtered.length - 1));
              }
              if (event.key === "ArrowUp") {
                event.preventDefault();
                setActiveIndex((index) => Math.max(index - 1, 0));
              }
              if (event.key === "Enter") {
                event.preventDefault();
                runItem(filtered[activeIndex]);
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
          {loading && filtered.length === 0 ? (
            <div className="px-3 py-8 text-center text-sm text-ink-secondary">
              {t("command.loading")}
            </div>
          ) : filtered.length === 0 ? (
            <div className="px-3 py-8 text-center text-sm text-ink-secondary">
              {t("command.noResults")}
            </div>
          ) : (
            grouped.map((group) => (
              <div key={group.group} className="py-1">
                <div className="px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
                  {group.group}
                </div>
                {group.items.map((item) => {
                  const absoluteIndex = filtered.findIndex((candidate) => candidate.id === item.id);
                  const Icon = item.icon;
                  const active = absoluteIndex === activeIndex;
                  return (
                    <button
                      key={item.id}
                      className={
                        "flex w-full items-center gap-3 rounded-md px-2 py-2 text-left transition-colors " +
                        (active ? "bg-brand-500/10 text-ink-primary" : "text-ink-secondary hover:bg-bg-hover hover:text-ink-primary")
                      }
                      onMouseEnter={() => setActiveIndex(absoluteIndex)}
                      onClick={() => runItem(item)}
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-bg-hover text-brand-400">
                        <Icon className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{item.title}</span>
                        <span className="block truncate text-xs text-ink-muted">
                          {item.subtitle}
                        </span>
                      </span>
                    </button>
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
