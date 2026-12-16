import { subscribeSecretChanges } from "../lib/secretChanges";
import { invalidateSecretQueries } from "../lib/secretQueries";
import { useCallback, useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  LayoutDashboard,
  Boxes,
  BookOpen,
  Braces,
  Cable,
  GitBranch,
  Calendar,
  HardDrive,
  ListTree,
  Search,
  ShieldCheck,
  KeyRound,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import clsx from "clsx";

import {
  AuthApi,
  clearSecretReadCaches,
  DashboardApi,
  ExecutionsApi,
  IntegrationConnectionsApi,
  ProjectsApi,
  SchedulesApi,
  SecretsApi,
  SettingsApi,
  UiBootstrapApi,
  VariablesApi,
  WorkflowsApi,
} from "../lib/api";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { setStoredUser } from "../lib/auth";
import { useAuth } from "../hooks/useAuth";
import { workspaceScope, WorkspaceScopeContext } from "../hooks/useWorkspacePreferences";
import { clearFormDraftsOnScopeChange } from "../hooks/useFormDraft";
import { openCommandPalette } from "../lib/workspaceNavigation";
import { CommandPalette } from "./CommandPalette";
import { LanguageToggle } from "./LanguageToggle";
import { ThemeToggle } from "./ThemeToggle";
import { useLanguage, type MessageKey, useTr } from "../lib/i18n";
import { isTunneledAccess } from "../lib/networkProfile";
import {
  FIRST_FLOW_GUIDE_OPEN_EVENT,
  FIRST_FLOW_GUIDE_OPEN_NEXT_KEY,
  FIRST_FLOW_GUIDE_REQUEST_EVENT,
} from "../lib/firstFlowGuide";
import type { UiBootstrap } from "../lib/types";
import { PageLoading } from "./PageLoading";
import { preloadRouteModule } from "../lib/routeModules";

const NAV = [
  { to: "/dashboard", labelKey: "nav.dashboard", icon: LayoutDashboard, end: true },
  { to: "/workflows", labelKey: "nav.workflows", icon: GitBranch },
  { to: "/projects", labelKey: "nav.projects", icon: Boxes },
  { to: "/connections", labelKey: "nav.connections", icon: Cable },
  { to: "/secrets", labelKey: "nav.secrets", icon: KeyRound },
  { to: "/variables", labelKey: "nav.variables", icon: Braces },
  { to: "/schedules", labelKey: "nav.schedules", icon: Calendar },
  { to: "/executions", labelKey: "nav.executions", icon: ListTree },
  { to: "/resources", labelKey: "nav.resources", icon: HardDrive },
  { to: "/settings", labelKey: "nav.settings", icon: Settings },
  { to: "/help", labelKey: "nav.help", icon: BookOpen },
];

const SIDEBAR_COLLAPSED_KEY = "dagflow.sidebarCollapsed";

function hydrateUiBootstrapCache(qc: QueryClient, payload: UiBootstrap) {
  if (payload.dashboard_bootstrap) {
    qc.setQueryData(["dashboard-bootstrap"], payload.dashboard_bootstrap);
  }
  qc.setQueryData(["workflows"], payload.workflows);
  qc.setQueryData(["projects"], payload.projects);
  qc.setQueryData(["schedules"], payload.schedules);
  qc.setQueryData(["executions", undefined], payload.executions);
  qc.setQueryData(["integration-connections"], payload.connections);
  qc.setQueryData(["variables"], payload.variables ?? []);
}

function prefetchSectionData(qc: QueryClient, path: string, tunneledAccess: boolean) {
  switch (path) {
    case "/dashboard":
      return qc.prefetchQuery({
        queryKey: ["dashboard-bootstrap"],
        queryFn: DashboardApi.bootstrap,
        staleTime: tunneledAccess ? 5 * 60_000 : 10_000,
      });
    case "/workflows":
      return qc.prefetchQuery({
        queryKey: ["workflows", "index"],
        queryFn: ({ signal }) => WorkflowsApi.indexBootstrap(signal),
        staleTime: tunneledAccess ? 15_000 : 30_000,
      });
    case "/projects":
      return qc.prefetchQuery({
        queryKey: ["projects"],
        queryFn: ProjectsApi.list,
        staleTime: tunneledAccess ? 5 * 60_000 : 30_000,
      });
    case "/schedules":
      return qc.prefetchQuery({
        queryKey: ["schedules"],
        queryFn: () => SchedulesApi.list(),
        staleTime: tunneledAccess ? 5 * 60_000 : 30_000,
      });
    case "/executions":
      return qc.prefetchQuery({
        queryKey: ["execution-history", { page: 1 }],
        queryFn: ({ signal }) => ExecutionsApi.history({ page: 1 }, signal),
        staleTime: tunneledAccess ? 2 * 60_000 : 5_000,
      });
    case "/connections":
      return qc.prefetchQuery({
        queryKey: ["integration-connections"],
        queryFn: IntegrationConnectionsApi.list,
        staleTime: tunneledAccess ? 5 * 60_000 : 30_000,
      });
    case "/secrets":
      return qc.prefetchQuery({
        queryKey: ["secrets-vault"],
        queryFn: SecretsApi.vault,
        staleTime: 0,
      });
    case "/variables":
      return qc.prefetchQuery({
        queryKey: ["variables"],
        queryFn: VariablesApi.list,
        staleTime: tunneledAccess ? 5 * 60_000 : 30_000,
      });
    case "/settings":
      return qc.prefetchQuery({
        queryKey: ["settings", "me"],
        queryFn: SettingsApi.me,
        staleTime: 30_000,
      });
    default:
      return undefined;
  }
}

export function Layout() {
  const tr = useTr();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const [verifiedScope, setVerifiedScope] = useState<string | null>(null);
  const draftScope = verifiedScope === workspaceScope(user) ? verifiedScope : null;
  useEffect(() => clearFormDraftsOnScopeChange(draftScope), [draftScope]);
  const { t } = useLanguage();
  const qc = useQueryClient();
  const tunneledAccess = isTunneledAccess();
  const [focusMode, setFocusMode] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1";
  });
  const [bootstrapGateExpired, setBootstrapGateExpired] = useState(false);
  const uiBootstrap = useQuery({
    queryKey: ["ui-bootstrap"],
    queryFn: async () => {
      const payload = await UiBootstrapApi.bootstrap();
      hydrateUiBootstrapCache(qc, payload);
      return payload;
    },
    enabled: Boolean(user) && tunneledAccess,
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  useEffect(() => subscribeSecretChanges(() => {
    clearSecretReadCaches();
    void invalidateSecretQueries(qc);
  }), [qc]);
  const warmNavigation = useCallback(
    (to: string) => {
      preloadRouteModule(to);
      if (user) void prefetchSectionData(qc, to, tunneledAccess)?.catch(() => undefined);
    },
    [qc, tunneledAccess, user],
  );

  useEffect(() => {
    let cancelled = false;
    AuthApi.me()
      .then((freshUser) => {
        if (cancelled) return;
        const changed =
          !user ||
          user.id !== freshUser.id ||
          user.created_at !== freshUser.created_at ||
          user.email !== freshUser.email ||
          user.username !== freshUser.username ||
          user.full_name !== freshUser.full_name ||
          user.role !== freshUser.role ||
          user.is_superuser !== freshUser.is_superuser;
        setVerifiedScope(workspaceScope(freshUser));
        if (changed) setStoredUser(freshUser);
      })
      .catch(() => {
        if (!cancelled) setVerifiedScope(null);
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  useEffect(() => {
    setBootstrapGateExpired(false);
    if (!user || !tunneledAccess || uiBootstrap.data || uiBootstrap.error) return;
    const timer = window.setTimeout(() => setBootstrapGateExpired(true), 800);
    return () => window.clearTimeout(timer);
  }, [tunneledAccess, uiBootstrap.data, uiBootstrap.error, user]);

  useEffect(() => {
    if (!user) return;
    const path = location.pathname;
    if (path === "/executions" && location.search) return;
    // On packaged localhost the API request can start while Windows loads and
    // scans the lazy route chunk. Detail screens are intentionally excluded so
    // their editor/bootstrap request never competes with a list refresh.
    const timer = window.setTimeout(
      () => void prefetchSectionData(qc, path, tunneledAccess)?.catch(() => undefined),
      tunneledAccess ? 200 : 0,
    );
    return () => window.clearTimeout(timer);
  }, [location.pathname, location.search, qc, tunneledAccess, user]);

  useEffect(() => {
    const onFocusMode = (event: Event) => {
      const detail = (event as CustomEvent<{ active?: boolean }>).detail;
      setFocusMode(Boolean(detail?.active));
    };
    window.addEventListener("dagflow:focus-mode", onFocusMode as EventListener);
    return () => window.removeEventListener("dagflow:focus-mode", onFocusMode as EventListener);
  }, []);

  useEffect(() => {
    const onFirstFlowGuideRequest = () => {
      if (/^\/workflows\/(?:\d+|new)(?:\/|$)/.test(location.pathname)) {
        window.dispatchEvent(new Event(FIRST_FLOW_GUIDE_OPEN_EVENT));
        return;
      }
      window.sessionStorage.setItem(FIRST_FLOW_GUIDE_OPEN_NEXT_KEY, "1");
      navigate("/workflows");
    };
    window.addEventListener(FIRST_FLOW_GUIDE_REQUEST_EVENT, onFirstFlowGuideRequest);
    return () => window.removeEventListener(FIRST_FLOW_GUIDE_REQUEST_EVENT, onFirstFlowGuideRequest);
  }, [location.pathname, navigate]);

  useEffect(() => {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, sidebarCollapsed ? "1" : "0");
  }, [sidebarCollapsed]);

  const visibleNav = NAV;

  const initials = (() => {
    const src = user?.full_name?.trim() || user?.username || user?.email || "?";
    const parts = src.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return src.slice(0, 2).toUpperCase();
  })();
  const userDisplayName = user?.full_name || user?.username || user?.email?.split("@")[0] || "Sin sesión";
  const userSecondaryLabel = user?.username ? `@${user.username}` : user?.email ?? "—";
  const compactUserLabel = user?.username || user?.full_name?.split(/\s+/)[0] || user?.email?.split("@")[0] || "Sin sesión";
  const showTunnelBootstrapLoading =
    tunneledAccess &&
    Boolean(user) &&
    uiBootstrap.isPending &&
    !bootstrapGateExpired;
  const sidebarWidthClass = sidebarCollapsed ? "app-sidebar-collapsed" : "app-sidebar-expanded";

  return (
    <div className="dagflow-app-layout flex h-full bg-bg-base">
      <aside
        className={clsx(
          focusMode && "hidden",
          "app-navigation-rail orchestration-rail relative flex shrink-0 flex-col border-r border-line shadow-[8px_0_28px_-28px_rgba(15,23,42,0.45)] transition-[width] duration-200 ease-out",
          sidebarWidthClass,
          sidebarCollapsed && "orchestration-rail-collapsed",
        )}
      >
        {/* Logo */}
        <div
          className={clsx(
            "app-navigation-header relative flex h-[66px] items-center border-b border-line",
            sidebarCollapsed ? "justify-center px-2" : "justify-start px-2.5",
          )}
        >
          <button
            type="button"
            className={clsx(
              "group flex min-w-0 items-center rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/50",
              sidebarCollapsed ? "flex-col justify-center gap-1" : "gap-2.5",
            )}
            onClick={() => navigate("/")}
            aria-label={tr("Ir al dashboard", "Go to dashboard")}
            title="Dagflow"
          >
            <div
              className={clsx(
                "dagflow-home-mark",
                sidebarCollapsed ? "h-[46px] w-[46px]" : "h-[50px] w-[50px]",
              )}
            >
              <img
                src="/dagflow-fox-head.png"
                alt=""
                className="dagflow-home-mark-image"
                draggable={false}
              />
            </div>
            {sidebarCollapsed ? (
              <span className="dagflow-brand-name shrink-0 whitespace-nowrap text-[8px] font-semibold uppercase leading-none tracking-[0.16em] text-ink-muted">
                Dagflow
              </span>
            ) : (
              <span className="dagflow-brand-wordmark flex min-w-0 shrink-0 flex-col items-start">
                <span className="dagflow-brand-name whitespace-nowrap text-[18px] font-bold leading-none tracking-[0.025em] text-ink-primary">
                  Dagflow
                </span>
                <span
                  aria-hidden="true"
                  className="mt-2 h-[2px] w-11 rounded-full bg-gradient-to-r from-brand-500 via-amber-400/90 to-transparent opacity-90"
                />
              </span>
            )}
          </button>
        </div>
        <button
          type="button"
          className="sidebar-collapse-toggle"
          onClick={() => setSidebarCollapsed((value) => !value)}
          aria-label={sidebarCollapsed ? tr("Expandir menú", "Expand menu") : tr("Colapsar menú", "Collapse menu")}
          title={sidebarCollapsed ? tr("Expandir menú", "Expand menu") : tr("Colapsar menú", "Collapse menu")}
        >
          {sidebarCollapsed ? <PanelLeftOpen className="h-3.5 w-3.5" /> : <PanelLeftClose className="h-3.5 w-3.5" />}
        </button>

        {/* Nav */}
        <nav className={clsx("min-h-0 flex-1 space-y-0.5 overflow-y-auto py-2.5", sidebarCollapsed ? "px-1.5 pt-2" : "px-2")}>
          <button
            type="button"
            className={clsx(
              "mb-2 flex w-full items-center rounded-lg border border-line bg-bg-input text-left text-xs text-ink-secondary shadow-sm transition-colors hover:border-brand-500/60 hover:bg-bg-hover hover:text-ink-primary",
              sidebarCollapsed ? "justify-center px-2 py-2" : "gap-1.5 px-2 py-1.5",
            )}
            onClick={openCommandPalette}
            aria-label={t("app.search")}
            title={sidebarCollapsed ? `${t("app.search")} (⌘K)` : undefined}
          >
            <Search className="h-3.5 w-3.5" />
            <span className={clsx("min-w-0 flex-1", sidebarCollapsed && "sr-only")}>{t("app.search")}</span>
            <kbd className={clsx("rounded border border-line bg-bg-base px-1.5 py-0.5 text-[10px] text-ink-muted", sidebarCollapsed && "hidden")}>
              ⌘K
            </kbd>
          </button>
          {visibleNav.map(({ to, labelKey, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              onPointerEnter={() => warmNavigation(to)}
              onFocus={() => warmNavigation(to)}
              title={sidebarCollapsed ? t(labelKey as MessageKey) : undefined}
              className={({ isActive }) =>
                clsx("nav-item", sidebarCollapsed && "nav-item-collapsed", isActive && "active")
              }
            >
              <Icon className="h-4 w-4" />
              <span>{t(labelKey as MessageKey)}</span>
            </NavLink>
          ))}
        </nav>

        {/* Preferences and user card */}
        <div className={clsx("border-t border-line", sidebarCollapsed ? "p-2" : "p-2.5")}>
          <div
            className={clsx("sidebar-footer-preferences", sidebarCollapsed && "sidebar-footer-preferences-collapsed")}
            role="group"
            aria-label={tr("Preferencias de idioma y apariencia", "Language and appearance preferences")}
            data-testid="sidebar-preferences"
          >
            <LanguageToggle />
            <ThemeToggle />
          </div>
          <div
            className={clsx(
              "flex items-center rounded-lg border border-line/70 bg-bg-input/45 transition-colors hover:bg-bg-hover",
              sidebarCollapsed ? "flex-col justify-center gap-1.5 px-1.5 py-2 text-center" : "gap-2 p-2",
            )}
            title={user?.full_name || user?.username || user?.email || tr("Sin sesión", "No session")}
            data-testid="sidebar-user-card"
          >
            <div
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white"
              style={{ background: "linear-gradient(135deg, rgb(var(--color-accent)), rgb(var(--color-accent-strong)))" }}
            >
              {initials}
            </div>
            <div className={clsx("min-w-0", sidebarCollapsed ? "w-full" : "flex-1")}>
              <div
                className={clsx(
                  "truncate font-semibold text-ink-primary",
                  sidebarCollapsed ? "text-[10px] leading-3" : "flex items-center gap-1 text-xs",
                )}
              >
                {sidebarCollapsed ? compactUserLabel : userDisplayName}
                {user?.is_superuser && !sidebarCollapsed && (
                  <ShieldCheck className="h-3 w-3 shrink-0 text-brand-500" />
                )}
              </div>
              {!sidebarCollapsed && <div className="truncate text-[10px] text-ink-muted">{userSecondaryLabel}</div>}
            </div>
          </div>
        </div>
      </aside>

      <WorkspaceScopeContext.Provider value={draftScope}>
        <main data-dagflow-scroll-root className="min-w-0 flex-1 overflow-y-auto">
          <div className={(focusMode ? "px-2 py-2 " : "px-2 py-2 sm:px-3 lg:px-4 lg:py-3 ") + "mx-auto max-w-none"}>
            {showTunnelBootstrapLoading ? (
              <PageLoading description={tr("Preparando datos optimizados para esta conexión...", "Preparing optimized data for this connection...")} />
            ) : (
              <Outlet />
            )}
          </div>
        </main>
        <CommandPalette />
      </WorkspaceScopeContext.Provider>
    </div>
  );
}
