import { useTr } from "./lib/i18n";
import { lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Layout } from "./components/Layout";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { PageLoading } from "./components/PageLoading";
import { SettingsApi } from "./lib/api";
import { isTunneledAccess } from "./lib/networkProfile";
import { loadRouteModule, type RouteKey } from "./lib/routeModules";

type RouteModule = { default: ComponentType };

const CHUNK_RELOAD_KEY = "dagflow-route-chunk-reload";

function isChunkLoadError(error: unknown) {
  const message = String((error as { message?: unknown })?.message ?? error ?? "");
  return /Importing a module script failed|Failed to fetch dynamically imported module|Loading chunk|ChunkLoadError|dynamically imported module|Unable to preload|tardó demasiado|conexión del túnel/i.test(message);
}

function wait(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function importWithTimeout<T>(loader: () => Promise<T>, timeoutMs: number) {
  return Promise.race([
    loader(),
    wait(timeoutMs).then(() => {
      throw new Error("Dagflow tardó demasiado cargando esta sección por la conexión del túnel.");
    }),
  ]);
}

async function resilientRouteImport<T extends RouteModule>(
  label: string,
  loader: () => Promise<T>,
): Promise<T> {
  const tunneled = isTunneledAccess();
  const attempts = tunneled ? 3 : 2;
  const timeoutMs = tunneled ? 60_000 : 20_000;
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const mod = await importWithTimeout(loader, timeoutMs);
      window.sessionStorage.removeItem(CHUNK_RELOAD_KEY);
      return mod;
    } catch (error) {
      lastError = error;
      if (!isChunkLoadError(error)) throw error;
      await wait(500 + attempt * 900);
    }
  }
  if (isChunkLoadError(lastError) && window.sessionStorage.getItem(CHUNK_RELOAD_KEY) !== label) {
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, label);
    window.location.reload();
    return new Promise<T>(() => undefined);
  }
  throw new Error("Dagflow no pudo cargar esta sección por una interrupción del túnel. Intenta de nuevo.");
}

const loadRoute = (key: RouteKey) => () =>
  resilientRouteImport(key, () => loadRouteModule(key));

const loadWorkflowDetail = loadRoute("workflow-detail");
const loadExecutionDetail = loadRoute("execution-detail");
const loadDashboard = loadRoute("dashboard");
const loadProjects = loadRoute("projects");
const loadConnections = loadRoute("connections");
const loadSecrets = loadRoute("secrets");
const loadVariables = loadRoute("variables");
const loadWorkflows = loadRoute("workflows");
const loadSchedules = loadRoute("schedules");
const loadExecutions = loadRoute("executions");
const loadResources = loadRoute("resources");
const loadSettings = loadRoute("settings");
const loadHelp = loadRoute("help");

const Dashboard = lazy(loadDashboard);
const ProjectsList = lazy(loadProjects);
const ConnectionsList = lazy(loadConnections);
const SecretsVault = lazy(loadSecrets);
const VariablesList = lazy(loadVariables);
const WorkflowsList = lazy(loadWorkflows);
const SchedulesList = lazy(loadSchedules);
const ExecutionsList = lazy(loadExecutions);
const ResourcesGovernance = lazy(loadResources);
const SettingsCenter = lazy(loadSettings);
const UserGuidePage = lazy(loadHelp);
const WorkflowDetail = lazy(loadWorkflowDetail);
const DevelopmentNodesConsole = lazy(() => import("./pages/Admin/DevelopmentNodesConsole").then(({ DevelopmentNodesConsole }) => ({ default: DevelopmentNodesConsole })));
const ExecutionDetail = lazy(loadExecutionDetail);

function RouteFallback() {
  const tr = useTr();
  return <PageLoading description={tr("Abriendo la sección...", "Opening the section...")} />;
}

function StartPageRedirect() {
  const tr = useTr();
  const settings = useQuery({
    queryKey: ["settings", "me"],
    queryFn: SettingsApi.me,
    staleTime: 30_000,
    retry: false,
  });
  const target = settings.data?.settings.general.start_page ?? "dashboard";
  const to =
    target === "workflows"
      ? "/workflows"
      : target === "executions"
        ? "/executions"
        : target === "projects"
          ? "/projects"
          : "/dashboard";

  if (settings.isPending) {
    return <PageLoading description={tr("Abriendo tu página inicial...", "Opening your home page...")} />;
  }
  return <Navigate to={to} replace />;
}

function LazyPage({ children }: { children: ReactNode }) {
  const location = useLocation();

  return (
    <ErrorBoundary key={location.pathname} label="route">
      <Suspense fallback={<RouteFallback />}>{children}</Suspense>
    </ErrorBoundary>
  );
}

export default function App() {
  return (
    <ErrorBoundary label="app">
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<StartPageRedirect />} />
          <Route path="dashboard" element={<LazyPage><Dashboard /></LazyPage>} />
          <Route path="projects" element={<LazyPage><ProjectsList /></LazyPage>} />
          <Route path="connections" element={<LazyPage><ConnectionsList /></LazyPage>} />
          <Route path="secrets" element={<LazyPage><SecretsVault /></LazyPage>} />
          <Route path="variables" element={<LazyPage><VariablesList /></LazyPage>} />
          <Route path="pools" element={<Navigate to="/workflows" replace />} />
          <Route path="queues" element={<Navigate to="/workflows" replace />} />
          <Route path="workflows" element={<LazyPage><WorkflowsList /></LazyPage>} />
          <Route path="workflows/:id" element={<LazyPage><WorkflowDetail /></LazyPage>} />
          <Route path="schedules" element={<LazyPage><SchedulesList /></LazyPage>} />
          <Route path="executions" element={<LazyPage><ExecutionsList /></LazyPage>} />
          <Route path="executions/:id" element={<LazyPage><ExecutionDetail /></LazyPage>} />
          <Route path="resources" element={<LazyPage><ResourcesGovernance /></LazyPage>} />
          <Route path="settings" element={<LazyPage><SettingsCenter /></LazyPage>} />
          <Route path="admin/development-nodes" element={<LazyPage><DevelopmentNodesConsole /></LazyPage>} />
          <Route path="help" element={<LazyPage><UserGuidePage /></LazyPage>} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </ErrorBoundary>
  );
}
