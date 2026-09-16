import type { ComponentType } from "react";

import { isLocalAccess } from "./networkProfile";

export type RouteModule = { default: ComponentType };

export type RouteKey =
  | "dashboard"
  | "projects"
  | "connections"
  | "secrets"
  | "variables"
  | "workflows"
  | "workflow-detail"
  | "schedules"
  | "executions"
  | "execution-detail"
  | "resources"
  | "settings"
  | "help";

function pickRouteExport(module: Record<string, unknown>, exportName: string): RouteModule {
  const component = module[exportName] ?? module.default;
  if (!component) {
    throw new Error(`Dagflow no pudo cargar la sección ${exportName}. Recarga la aplicación.`);
  }
  return { default: component as ComponentType };
}

const routeImporters: Record<RouteKey, () => Promise<RouteModule>> = {
  dashboard: () => import("../pages/Dashboard").then((module) => pickRouteExport(module, "Dashboard")),
  projects: () =>
    import("../pages/Projects/ProjectsList").then((module) => pickRouteExport(module, "ProjectsList")),
  connections: () =>
    import("../pages/Connections/ConnectionsList").then((module) => pickRouteExport(module, "ConnectionsList")),
  secrets: () =>
    import("../pages/Secrets/SecretsVault").then((module) => pickRouteExport(module, "SecretsVault")),
  variables: () =>
    import("../pages/Variables/VariablesList").then((module) => pickRouteExport(module, "VariablesList")),
  workflows: () =>
    import("../pages/Workflows/WorkflowsList").then((module) => pickRouteExport(module, "WorkflowsList")),
  "workflow-detail": () =>
    import("../pages/Workflows/WorkflowDetail").then((module) => pickRouteExport(module, "WorkflowDetail")),
  schedules: () =>
    import("../pages/Schedules/SchedulesList").then((module) => pickRouteExport(module, "SchedulesList")),
  executions: () =>
    import("../pages/Executions/ExecutionsList").then((module) => pickRouteExport(module, "ExecutionsList")),
  "execution-detail": () =>
    import("../pages/Executions/ExecutionDetail").then((module) => pickRouteExport(module, "ExecutionDetail")),
  resources: () =>
    import("../pages/Resources/ResourcesGovernance").then((module) => pickRouteExport(module, "ResourcesGovernance")),
  settings: () =>
    import("../pages/Settings/SettingsCenter").then((module) => pickRouteExport(module, "SettingsCenter")),
  help: () =>
    import("../pages/Help/UserGuidePage").then((module) => pickRouteExport(module, "UserGuidePage")),
};

const routeModulePromises = new Map<RouteKey, Promise<RouteModule>>();

export function routeKeyForPath(pathname: string): RouteKey | null {
  const path = pathname.split(/[?#]/, 1)[0].replace(/\/+$/, "") || "/";
  if (/^\/workflows\/[^/]+$/.test(path)) return "workflow-detail";
  if (/^\/executions\/[^/]+$/.test(path)) return "execution-detail";
  if (path === "/" || path === "/dashboard") return "dashboard";
  const section = path.slice(1) as RouteKey;
  return Object.prototype.hasOwnProperty.call(routeImporters, section) ? section : null;
}

export function loadRouteModule(key: RouteKey): Promise<RouteModule> {
  const existing = routeModulePromises.get(key);
  if (existing) return existing;

  const request = routeImporters[key]().catch((error) => {
    routeModulePromises.delete(key);
    throw error;
  });
  routeModulePromises.set(key, request);
  return request;
}

export function preloadRouteModule(pathname: string): void {
  const key = routeKeyForPath(pathname);
  if (!key) return;
  void loadRouteModule(key).catch(() => undefined);
}

const PRIMARY_ROUTE_WARMUP: RouteKey[] = [
  "dashboard",
  "workflows",
  "executions",
  "projects",
  "schedules",
  "connections",
  "secrets",
  "variables",
  "resources",
  "settings",
  "help",
];

let primaryWarmupScheduled = false;

/**
 * Warm the packaged desktop navigation without competing with first paint.
 * Each module is fetched and parsed in a separate idle slice so slower Windows
 * disks and antivirus scanners never receive a burst of route files at once.
 */
export function schedulePrimaryRouteWarmup(): void {
  if (primaryWarmupScheduled || !import.meta.env.PROD || !isLocalAccess()) return;
  primaryWarmupScheduled = true;

  const activeKey = routeKeyForPath(window.location.pathname);
  const pending = PRIMARY_ROUTE_WARMUP.filter((key) => key !== activeKey);
  const browserWindow = window as Window & {
    requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number;
  };

  const warmNext = (index: number) => {
    if (index >= pending.length) return;
    const run = () => {
      void loadRouteModule(pending[index])
        .catch(() => undefined)
        .finally(() => window.setTimeout(() => warmNext(index + 1), 40));
    };
    if (browserWindow.requestIdleCallback) {
      browserWindow.requestIdleCallback(run, { timeout: 1_500 });
    } else {
      window.setTimeout(run, 80);
    }
  };

  const begin = () => window.setTimeout(() => warmNext(0), 600);
  if (document.readyState === "complete") begin();
  else window.addEventListener("load", begin, { once: true });
}
